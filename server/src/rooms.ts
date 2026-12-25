import { randomInt, randomUUID } from 'node:crypto';
import type { EndReason, GameMode, GameState, HexCoord, PieceColor } from '../../src/types';
import { WATCH_ONLY, type OnlineColor, type RoomResponse, type SeatStatus } from '../../src/utils/onlineProtocol';
import { applyMove, createInitialGameState } from '../../src/utils/gameRules';
import { UNKNOWN_CLIENT } from './clientAddress';

// 部屋・席・対局の管理（通信に依存しない）。
// 着手はサーバーが判定し、クライアントから送られた盤面は受け取らない。
//
// 部屋の進み方: 待機（gameState が null）→ 対局中 → 決着 →（再戦なら）対局中
// - 対局は、両方の席が埋まり、両方がつながった時点で始まる
// - 対局が始まった後に空いた席には、ほかの人を座らせない
// - 対局中の席は切断しても空けない。戻らなければ、手番の時間切れで決着する
// - 待機中と決着後は、切断した席を seatGraceMs だけ残す
// - 部屋の数が上限に達したら、決着していて誰もつながっていない部屋を、古い順に閉じて空ける。
//   待機中と対局中の部屋は、戻ってくる人がいるので閉じない

export interface RoomLimits {
  seatGraceMs: number;
  turnMs: number;
  firstTurnMs: number; // 1局目の最初の1手。部屋を作った人が、まだ別のアプリを見ていることがある
  maxRooms: number;
  roomsPerClient: number;
  roomsForUnknown: number; // 接続元が分からない人が、まとめて持てる部屋の数
}

interface Seat {
  token: string;
  client: string; // 席に着いた時点の接続元（部屋の数の上限に使う）。別の回線で戻っても変えない
  socketId: string | null; // 切断中は null。token で戻れる
  leftAt: number; // 席を残す時間を数え始めた時刻
}

interface Room {
  id: string;
  gameMode: GameMode;
  seats: Record<PieceColor, Seat | null>;
  spectators: Set<string>;
  gameState: GameState | null;
  firstTurn: PieceColor;
  turnEndsAt: number;
  rematch: Set<PieceColor>;
}

// 部屋に起きた変化。app.ts がこれを部屋の人へ知らせる
export interface Change {
  roomId: string;
  board: boolean; // 盤面か勝敗が変わった
  seats: PieceColor[]; // 様子が変わった席
  closed: boolean; // 部屋が無くなった
}

type Failure = Extract<RoomResponse, { success: false }>;

const COLORS: PieceColor[] = ['black', 'white'];
// 部屋を作った人の席と、友達の席
const HOST: PieceColor = 'black';
const GUEST: PieceColor = 'white';
// 端末が作った合言葉の形
const CLIENT_TOKEN = /^[0-9a-f]{32}$/;
// 読み間違えやすい文字（0/O, 1/I）は使わない
const ROOM_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_SPECTATORS = 20;

const otherColor = (color: PieceColor): PieceColor => (color === 'black' ? 'white' : 'black');
const isPlaying = (room: Room): boolean => room.gameState !== null && room.gameState.winner === null;
const fail = (error: Failure['error']): Failure => ({ success: false, error });

// 部屋を数えるときの持ち主。部屋を作った人が退室した後は、残った人に移る
const ownerOf = (room: Room): string | undefined => (room.seats[HOST] ?? room.seats[GUEST])?.client;

// 上限に達したときに閉じてよい部屋を、席に残る人が最後に離れた時刻の古い順に（退室した人と観戦の人は、戻る席が無いので数えない）
function closableRooms(rooms: Room[]): Room[] {
  const emptySince = (room: Room) => Math.max(...COLORS.map(c => room.seats[c]?.leftAt ?? 0));
  return rooms
    .filter(room => room.gameState?.winner && room.spectators.size === 0 && COLORS.every(c => !room.seats[c]?.socketId))
    .sort((a, b) => emptySince(a) - emptySince(b));
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private roomOfSocket = new Map<string, string>();
  private limits: RoomLimits;

  constructor(limits: RoomLimits) {
    this.limits = limits;
  }

  get size(): number {
    return this.rooms.size;
  }

  getState(roomId: string): GameState | null {
    return this.rooms.get(roomId)?.gameState ?? null;
  }

  turnLeftMs(roomId: string): number | null {
    const room = this.rooms.get(roomId);
    return room && isPlaying(room) ? Math.max(0, room.turnEndsAt - Date.now()) : null;
  }

  seatStatus(roomId: string, color: PieceColor): SeatStatus {
    const room = this.rooms.get(roomId);
    const seat = room?.seats[color];
    return { connected: Boolean(seat?.socketId), left: Boolean(room?.gameState) && !seat };
  }

  // evicted: 上限に達していたため、代わりに閉じた部屋
  create(socketId: string, gameMode: unknown, client: string): { res: RoomResponse; evicted: Change[] } {
    if (gameMode !== 'wrestle' && gameMode !== 'lineup') return { res: fail('INVALID_REQUEST'), evicted: [] };
    const all = [...this.rooms.values()];
    const owned = all.filter(room => ownerOf(room) === client);
    const limit = client === UNKNOWN_CLIENT ? this.limits.roomsForUnknown : this.limits.roomsPerClient;
    const isOwnedFull = owned.length >= limit;
    const [counted, max] = isOwnedFull ? [owned, limit] : [all, this.limits.maxRooms];
    // 相手の退室で部屋を引き継ぐと上限を超えることがあるので、必要な数だけ閉じる
    const excess = Math.max(0, counted.length + 1 - max);
    const closing = closableRooms(counted).slice(0, excess);
    if (closing.length < excess) return { res: fail(isOwnedFull ? 'TOO_MANY_ROOMS' : 'SERVER_BUSY'), evicted: [] };
    const evicted = closing.map(room => this.close(room));

    let id: string;
    do {
      id = Array.from({ length: 6 }, () => ROOM_ID_CHARS[randomInt(ROOM_ID_CHARS.length)]).join('');
    } while (this.rooms.has(id));

    const room: Room = {
      id,
      gameMode,
      seats: { black: null, white: null },
      spectators: new Set(),
      gameState: null,
      firstTurn: 'black',
      turnEndsAt: 0,
      rematch: new Set(),
    };
    this.rooms.set(id, room);
    this.sit(room, HOST, socketId, client, randomUUID());
    return { res: this.respond(room, HOST), evicted };
  }

  // 席の合言葉を持っているか（持っていれば、その席に戻れる）
  holdsSeat(roomId: unknown, token: unknown): boolean {
    return this.seatOf(roomId, token) !== undefined;
  }

  // 合言葉の席に残っている接続
  holderOf(roomId: unknown, token: unknown): string | undefined {
    return this.seatOf(roomId, token)?.socketId ?? undefined;
  }

  private seatOf(roomId: unknown, token: unknown): Seat | undefined {
    const room = typeof roomId === 'string' ? this.rooms.get(roomId) : undefined;
    const seats = room ? COLORS.map(c => room.seats[c]) : [];
    return seats.find(seat => typeof token === 'string' && seat?.token === token) ?? undefined;
  }

  // mayReplace: 同じ席に残っている接続から、席を取ってよいか
  // replaced: 同じ席に残っていた古い接続（あれば、呼び出し側が切る）
  join(
    socketId: string, roomId: unknown, token: unknown, client: string,
    mayReplace: (holder: string) => boolean = () => true
  ): { res: RoomResponse; change: Change | null; replaced: string | null } {
    const answer = (res: RoomResponse) => ({ res, change: null, replaced: null });
    if (typeof roomId !== 'string') return answer(fail('INVALID_REQUEST'));
    const room = this.rooms.get(roomId);
    if (!room) return answer(fail('ROOM_NOT_FOUND'));

    const current = this.colorOf(room, socketId);
    if (current) return answer(this.respond(room, current));

    if (typeof token === 'string') {
      const color = COLORS.find(c => room.seats[c]?.token === token);
      if (color) {
        // 電波の切り替わりなどで、古い接続の切断より先に戻ってくることがある。席は新しい接続に渡す
        const replaced = room.seats[color]!.socketId;
        if (replaced && !mayReplace(replaced)) return answer(fail('SEAT_TAKEN'));
        if (replaced) this.roomOfSocket.delete(replaced);
        room.spectators.delete(socketId);
        room.seats[color]!.socketId = socketId;
        this.roomOfSocket.set(socketId, room.id);
        return { ...this.entered(room, color), replaced };
      }
    }

    // 開始前なら、切断中の友達の席にも次の人を座らせる（アプリの中で開いた招待リンクを、
    // 普段のブラウザで開き直すことがある）。待っている観戦者も、入り直せば座れる
    if (!room.gameState && token !== WATCH_ONLY && !room.seats[GUEST]?.socketId) {
      room.spectators.delete(socketId);
      const isClientToken = typeof token === 'string' && CLIENT_TOKEN.test(token);
      this.sit(room, GUEST, socketId, client, isClientToken ? token : randomUUID());
      return { ...this.entered(room, GUEST), replaced: null };
    }

    if (room.spectators.has(socketId)) return answer(this.respond(room, 'spectator'));
    if (room.spectators.size >= MAX_SPECTATORS) return answer(fail('ROOM_FULL'));
    room.spectators.add(socketId);
    this.roomOfSocket.set(socketId, room.id);
    return answer(this.respond(room, 'spectator'));
  }

  move(socketId: string, pieceId: unknown, to: unknown): Change | null {
    const room = this.roomFor(socketId);
    const color = room && this.colorOf(room, socketId);
    if (!room?.gameState || !color) return null;
    if (room.gameState.currentTurn !== color) return null;
    if (typeof pieceId !== 'string' || !isCoord(to)) return null;

    const next = applyMove(room.gameState, pieceId, to);
    if (!next) return null;
    room.gameState = { ...room.gameState, ...next };
    room.turnEndsAt = Date.now() + this.limits.turnMs;
    if (next.winner) this.startSeatGrace(room);
    return this.changed(room, { board: true });
  }

  resign(socketId: string): Change | null {
    const room = this.roomFor(socketId);
    const color = room && this.colorOf(room, socketId);
    if (!room || !color || !isPlaying(room)) return null;
    this.settle(room, otherColor(color), 'resign');
    return this.changed(room, { board: true });
  }

  // 決着後の再戦の申し込み。両者がそろうと、先手を入れ替えて始める
  offerRematch(socketId: string): { color: PieceColor; change: Change } | null {
    const room = this.roomFor(socketId);
    const color = room && this.colorOf(room, socketId);
    if (!room?.gameState?.winner || !color || !room.seats[otherColor(color)]) return null;
    room.rematch.add(color);
    const board = COLORS.every(c => room.rematch.has(c));
    if (board) this.start(room, otherColor(room.firstTurn), this.limits.turnMs);
    return { color, change: this.changed(room, { board }) };
  }

  // 接続が切れた（席は残す）／自分から退室した（席を空け、対局中なら負け）。
  // isBeforeStart: 対局が始まる前に届いた退室。扱うまでの間に始まっていたら、勝敗を付けずに部屋を閉じる
  leave(socketId: string, keepSeat: boolean, isBeforeStart = false): Change | null {
    const room = this.roomFor(socketId);
    this.roomOfSocket.delete(socketId);
    if (!room) return null;

    room.spectators.delete(socketId);
    const color = this.colorOf(room, socketId);
    if (!color) return this.changed(room, {});

    room.rematch.delete(color);
    if (keepSeat) {
      Object.assign(room.seats[color]!, { socketId: null, leftAt: Date.now() });
      return this.changed(room, { seats: [color] });
    }
    const board = isPlaying(room);
    if (board && isBeforeStart) return this.close(room);
    if (board) this.settle(room, otherColor(color), 'left');
    room.seats[color] = null;
    return this.closeIfAbandoned(room) ?? this.changed(room, { board, seats: [color] });
  }

  // 次に expire を呼ぶべき時刻。待つものが無ければ null
  nextDeadline(roomId: string): number | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    if (isPlaying(room)) return room.turnEndsAt;
    const away = COLORS.map(c => room.seats[c]).filter(seat => seat !== null && seat.socketId === null);
    return away.length > 0 ? Math.min(...away.map(seat => seat!.leftAt)) + this.limits.seatGraceMs : null;
  }

  // 時間切れの処理: 対局中は手番の人の負け。それ以外は、戻らない席を空ける
  expire(roomId: string): Change | null {
    const room = this.rooms.get(roomId);
    const deadline = this.nextDeadline(roomId);
    if (!room || deadline === null || Date.now() < deadline) return null;

    if (isPlaying(room)) {
      this.settle(room, otherColor(room.gameState!.currentTurn), 'timeout');
      return this.changed(room, { board: true });
    }
    const freed = COLORS.filter(c => {
      const seat = room.seats[c];
      return seat && seat.socketId === null && Date.now() - seat.leftAt >= this.limits.seatGraceMs;
    });
    for (const color of freed) room.seats[color] = null;
    return this.closeIfAbandoned(room) ?? this.changed(room, { seats: freed });
  }

  private sit(room: Room, color: PieceColor, socketId: string, client: string, token: string): void {
    room.seats[color] = { token, client, socketId, leftAt: 0 };
    this.roomOfSocket.set(socketId, room.id);
  }

  // 席に着いた（戻った）後の共通処理。両方がつながっていれば対局を始める
  private entered(room: Room, color: PieceColor): { res: RoomResponse; change: Change } {
    const board = !room.gameState && COLORS.every(c => room.seats[c]?.socketId);
    if (board) this.start(room, room.firstTurn, this.limits.firstTurnMs);
    return { res: this.respond(room, color), change: this.changed(room, { board, seats: [color] }) };
  }

  private start(room: Room, firstTurn: PieceColor, firstTurnMs: number): void {
    room.firstTurn = firstTurn;
    room.gameState = createInitialGameState(room.gameMode, firstTurn);
    room.turnEndsAt = Date.now() + firstTurnMs;
    room.rematch.clear();
  }

  private settle(room: Room, winner: PieceColor, endReason: EndReason): void {
    room.gameState = { ...room.gameState!, winner, endReason };
    this.startSeatGrace(room);
  }

  // 切断したまま決着した人が、戻って結果を見られるように、席を残す時間を決着時から数え直す
  private startSeatGrace(room: Room): void {
    for (const color of COLORS) {
      const seat = room.seats[color];
      if (seat?.socketId === null) seat.leftAt = Date.now();
    }
  }

  // 待機中に部屋を作った人がいなくなったか、両方の席が空いたら、部屋を消す
  private closeIfAbandoned(room: Room): Change | null {
    const abandoned = room.gameState ? COLORS.every(c => !room.seats[c]) : !room.seats[HOST];
    return abandoned ? this.close(room) : null;
  }

  private close(room: Room): Change {
    this.rooms.delete(room.id);
    for (const color of COLORS) {
      const socketId = room.seats[color]?.socketId;
      if (socketId) this.roomOfSocket.delete(socketId);
    }
    room.spectators.forEach(socketId => this.roomOfSocket.delete(socketId));
    return this.changed(room, { closed: true });
  }

  private changed(room: Room, change: Partial<Change>): Change {
    return { roomId: room.id, board: false, seats: [], closed: false, ...change };
  }

  private respond(room: Room, color: OnlineColor): RoomResponse {
    return {
      success: true,
      roomId: room.id,
      color,
      token: color === 'spectator' ? null : room.seats[color]!.token,
      gameState: room.gameState,
      turnLeftMs: this.turnLeftMs(room.id),
      seats: { black: this.seatStatus(room.id, 'black'), white: this.seatStatus(room.id, 'white') },
      rematch: [...room.rematch],
    };
  }

  private roomFor(socketId: string): Room | undefined {
    const id = this.roomOfSocket.get(socketId);
    return id ? this.rooms.get(id) : undefined;
  }

  private colorOf(room: Room, socketId: string): PieceColor | null {
    return COLORS.find(c => room.seats[c]?.socketId === socketId) ?? null;
  }
}

function isCoord(value: unknown): value is HexCoord {
  if (typeof value !== 'object' || value === null) return false;
  const { q, r } = value as Record<string, unknown>;
  return Number.isInteger(q) && Number.isInteger(r);
}
