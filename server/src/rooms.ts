import { randomInt, randomUUID } from 'node:crypto';
import type { GameMode, GameState, HexCoord, PieceColor } from '../../src/types';
import type { OnlineColor, RoomResponse } from '../../src/utils/onlineProtocol';
import { applyMove, createInitialGameState } from '../../src/utils/gameRules';

// 部屋・席・対局の管理（通信に依存しない）。
// 着手はサーバーが判定し、クライアントから送られた盤面は受け取らない。

interface Seat {
  token: string;
  socketId: string | null; // 切断中は null。猶予時間内なら token で戻れる
  leftAt: number; // 切断した時刻
}

interface Room {
  id: string;
  gameMode: GameMode;
  seats: Record<PieceColor, Seat | null>;
  spectators: Set<string>;
  gameState: GameState | null;
}

const COLORS: PieceColor[] = ['black', 'white'];
// 読み間違えやすい文字（0/O, 1/I）は使わない
const ROOM_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 2000;

const otherColor = (color: PieceColor): PieceColor => (color === 'black' ? 'white' : 'black');

export class RoomManager {
  private rooms = new Map<string, Room>();
  private roomOfSocket = new Map<string, string>();

  get size(): number {
    return this.rooms.size;
  }

  getState(roomId: string): GameState | null {
    return this.rooms.get(roomId)?.gameState ?? null;
  }

  create(socketId: string, gameMode: unknown): RoomResponse {
    if (gameMode !== 'wrestle' && gameMode !== 'lineup') return { success: false, error: 'INVALID_REQUEST' };
    if (this.rooms.size >= MAX_ROOMS) return { success: false, error: 'SERVER_BUSY' };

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
    };
    this.rooms.set(id, room);
    return this.sit(room, 'black', socketId);
  }

  join(socketId: string, roomId: unknown, token: unknown): RoomResponse {
    if (typeof roomId !== 'string') return { success: false, error: 'INVALID_REQUEST' };
    const room = this.rooms.get(roomId);
    if (!room) return { success: false, error: 'ROOM_NOT_FOUND' };

    const current = this.colorOf(room, socketId);
    if (current) return this.respond(room, current);

    if (typeof token === 'string') {
      const color = COLORS.find(c => room.seats[c]?.token === token);
      if (color) {
        // 電波の切り替わりなどで、古い接続の切断より先に戻ってくることがある。席は新しい接続に渡す
        const old = room.seats[color]!.socketId;
        if (old) this.roomOfSocket.delete(old);
        room.seats[color]!.socketId = socketId;
        this.roomOfSocket.set(socketId, room.id);
        return this.respond(room, color);
      }
    }

    const free = COLORS.find(c => room.seats[c] === null);
    if (free) return this.sit(room, free, socketId);

    room.spectators.add(socketId);
    this.roomOfSocket.set(socketId, room.id);
    return this.respond(room, 'spectator');
  }

  move(socketId: string, pieceId: unknown, to: unknown): string | null {
    const room = this.roomFor(socketId);
    const color = room && this.colorOf(room, socketId);
    if (!room?.gameState || !color) return null;
    if (room.gameState.currentTurn !== color) return null;
    if (typeof pieceId !== 'string' || !isCoord(to)) return null;

    const next = applyMove(room.gameState, pieceId, to);
    if (!next) return null;
    room.gameState = { ...room.gameState, ...next };
    return room.id;
  }

  // 決着後に、対局者だけがもう一度始められる
  reset(socketId: string): string | null {
    const room = this.roomFor(socketId);
    if (!room?.gameState?.winner || !this.colorOf(room, socketId)) return null;
    room.gameState = createInitialGameState(room.gameMode);
    return room.id;
  }

  // 接続が切れた（席は残す）／自分から退出した（席を空ける）
  leave(socketId: string, keepSeat: boolean): { roomId: string; color: PieceColor | null } | null {
    const room = this.roomFor(socketId);
    this.roomOfSocket.delete(socketId);
    if (!room) return null;

    room.spectators.delete(socketId);
    const color = this.colorOf(room, socketId);
    if (color) {
      if (keepSeat) Object.assign(room.seats[color]!, { socketId: null, leftAt: Date.now() });
      else room.seats[color] = null;
    }
    return { roomId: room.id, color };
  }

  // 猶予時間を過ぎても戻らない席を空け、誰もいない部屋を消す
  cleanUp(roomId: string, seatGraceMs: number): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    for (const color of COLORS) {
      const seat = room.seats[color];
      if (seat && seat.socketId === null && Date.now() - seat.leftAt >= seatGraceMs) room.seats[color] = null;
    }
    if (COLORS.every(c => room.seats[c] === null)) this.rooms.delete(roomId);
  }

  private sit(room: Room, color: PieceColor, socketId: string): RoomResponse {
    room.seats[color] = { token: randomUUID(), socketId, leftAt: 0 };
    this.roomOfSocket.set(socketId, room.id);
    if (!room.gameState && COLORS.every(c => room.seats[c])) {
      room.gameState = createInitialGameState(room.gameMode);
    }
    return this.respond(room, color);
  }

  private respond(room: Room, color: OnlineColor): RoomResponse {
    return {
      success: true,
      roomId: room.id,
      color,
      token: color === 'spectator' ? null : room.seats[color]!.token,
      gameState: room.gameState,
      opponentConnected: color === 'spectator'
        ? COLORS.every(c => Boolean(room.seats[c]?.socketId))
        : Boolean(room.seats[otherColor(color)]?.socketId),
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
