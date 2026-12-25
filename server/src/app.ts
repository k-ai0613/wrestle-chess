import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  WATCH_ONLY, type ActionResponse, type ClientToServerEvents, type RoomResponse, type ServerToClientEvents,
} from '../../src/utils/onlineProtocol';
import { UNKNOWN_CLIENT, clientNetwork } from './clientAddress';
import { RoomManager, type Change, type RoomLimits } from './rooms';

interface Options extends Partial<RoomLimits> {
  allowedOrigins: string[]; // 空なら制限しない（開発用）
  // 中継サーバーが接続元のアドレスを入れるヘッダー。無ければ、直接つないできた相手のアドレスを使う
  clientIpHeader?: string;
  rateWindowMs?: number; // 操作の数を数える区切り
  askMs?: number; // 席に残っている画面が、まだいるかどうかの返事を待つ時間
}

const MINUTE = 60_000;

// 10秒間に受け付ける操作の数。1つの回線の全部の操作と、
// 1つの接続元（大勢が同じアドレスを共有することがある）からの部屋の作成・入室の合計
const RATE_LIMIT = 60;
const CLIENT_RATE_LIMIT = 600;
// 1つの回線でこれを超えたら切る
const FLOOD_LIMIT = 600;
const CONNECTIONS_PER_CLIENT = 200;
// 接続元が分からない人はまとめて1つに数えるので、接続元ごとの上限をこの倍率で広げる
const UNKNOWN_FACTOR = 10;
const limitFor = (client: string, limit: number) => (client === UNKNOWN_CLIENT ? limit * UNKNOWN_FACTOR : limit);

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export function createGameServer({
  allowedOrigins,
  clientIpHeader,
  seatGraceMs = 10 * MINUTE,
  turnMs = 3 * MINUTE,
  firstTurnMs = 10 * MINUTE,
  maxRooms = 2000,
  roomsPerClient = 20, // 携帯回線や学校では、多くの人が同じアドレスを共有する
  roomsForUnknown = 200,
  rateWindowMs = 10_000,
  askMs = 3_000,
}: Options): {
  httpServer: HttpServer;
  close: () => Promise<void>;
} {
  const rooms = new RoomManager({ seatGraceMs, turnMs, firstTurnMs, maxRooms, roomsPerClient, roomsForUnknown });
  const httpServer = createServer((req, res) => {
    // 稼働確認用
    const ok = req.url === '/' || req.url === '/health';
    res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ok ? { status: 'ok', rooms: rooms.size } : { status: 'not found' }));
  });

  let warnedAt = -Infinity;
  const clientOf = (req: IncomingMessage): string => {
    const client = clientNetwork(clientIpHeader ? req.headers[clientIpHeader.toLowerCase()] : req.socket.remoteAddress);
    if (client === UNKNOWN_CLIENT && Date.now() - warnedAt > 10 * MINUTE) {
      warnedAt = Date.now();
      console.warn(`接続元が分からない接続があります。${clientIpHeader ?? '接続元のアドレス'} を確かめてください`);
    }
    return client;
  };

  // つながっている回線と、その接続元
  const connections = new Map<GameSocket['conn'], string>();
  const hasRoomFor = (client: string) =>
    [...connections.values()].filter(c => c === client).length < limitFor(client, CONNECTIONS_PER_CLIENT);

  // 今の10秒間の操作の数（回線ごと・接続元ごと）。接続元のアドレスを残さないよう、区切りが終わったら消す
  const used = new Map<GameSocket['conn'] | string, number>();
  let windowTimer: ReturnType<typeof setTimeout> | undefined;
  const countUp = (key: GameSocket['conn'] | string): number => {
    windowTimer ??= setTimeout(() => {
      windowTimer = undefined;
      used.clear();
    }, rateWindowMs);
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return count;
  };

  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: allowedOrigins.length > 0 ? allowedOrigins : true },
    // CORS は WebSocket には効かないので、接続そのものをここで確かめる
    allowRequest: (req, decide) => {
      const isAllowed = allowedOrigins.length === 0 || allowedOrigins.includes(req.headers.origin ?? '');
      decide(null, isAllowed && hasRoomFor(clientOf(req)));
    },
    maxHttpBufferSize: 10_000,
    // 電波が切れたことに、20秒以内に気づく
    pingInterval: 10_000,
    pingTimeout: 10_000,
  });

  io.engine.on('connection', (conn: GameSocket['conn']) => {
    connections.set(conn, clientOf(conn.request));
    conn.once('close', () => {
      connections.delete(conn);
      used.delete(conn);
    });
  });

  // 部屋ごとに1つ。次の時間切れ（手番か、席を残す時間）で動く
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const schedule = (roomId: string) => {
    clearTimeout(timers.get(roomId));
    timers.delete(roomId);
    const deadline = rooms.nextDeadline(roomId);
    if (deadline === null) return;
    timers.set(roomId, setTimeout(() => {
      const change = rooms.expire(roomId);
      if (change) publish(change);
      else schedule(roomId);
    }, Math.max(0, deadline - Date.now())));
  };

  // 部屋の変化を全員に知らせる。except には、応答で同じ内容を受け取る人を渡す
  const publish = ({ roomId, board, seats, closed }: Change, except?: GameSocket) => {
    if (closed) {
      io.to(roomId).emit('roomClosed');
      io.in(roomId).socketsLeave(roomId);
    } else {
      const target = except ? except.to(roomId) : io.to(roomId);
      if (board) target.emit('gameState', rooms.getState(roomId)!, rooms.turnLeftMs(roomId));
      for (const color of seats) target.emit('playerStatus', { color, ...rooms.seatStatus(roomId, color) });
    }
    schedule(roomId);
  };

  let arrivals = 0;
  io.on('connection', (socket) => {
    const client = connections.get(socket.conn) ?? UNKNOWN_CLIENT;
    const arrival = ++arrivals; // 何番目につながったか
    socket.data.arrival = arrival;
    // 想定外の頻度・形の呼び出しは無視する（不正な入力でサーバーを止めない）
    const accepts = (callback: unknown): boolean => {
      const count = countUp(socket.conn);
      if (count > FLOOD_LIMIT) socket.disconnect(true);
      return count <= RATE_LIMIT && typeof callback === 'function';
    };
    // 部屋の作成と入室は、接続元の合計でも制限する。対局中の操作と、席に戻る人は数えない
    // （同じアドレスのほかの人に、対局を止められないように）
    const acceptsEntry = () => countUp(client) <= limitFor(client, CLIENT_RATE_LIMIT);

    const leaveCurrentRoom = (keepSeat: boolean, isBeforeStart = false): boolean => {
      const change = rooms.leave(socket.id, keepSeat, isBeforeStart);
      if (!change) return false;
      void socket.leave(change.roomId);
      publish(change);
      return true;
    };

    socket.on('createRoom', (gameMode, callback) => {
      if (!accepts(callback) || !acceptsEntry()) return;
      leaveCurrentRoom(false);
      const { res, evicted } = rooms.create(socket.id, gameMode, client);
      evicted.forEach(change => publish(change));
      if (res.success) void socket.join(res.roomId);
      callback(res);
    });

    // 同じ画面の接続なら、何番目につながったか。別の画面の接続なら 0
    const { tab } = socket.handshake.auth;
    const ownArrival = (id: string): number => {
      const other = io.sockets.sockets.get(id);
      return typeof tab === 'string' && other?.handshake.auth.tab === tab ? other.data.arrival : 0;
    };

    // 席に着く。画面は前の接続を使うのをやめてから次をつなぐので、同じ画面の接続どうしは、後の方が、今使っている接続。
    // 前の接続への操作が遅れて届いても、後の接続からは席を取らない
    const sit = (roomId: string, token: string | null, mayReplace: (holder: string) => boolean = () => true) =>
      rooms.join(socket.id, roomId, token, client, holder => mayReplace(holder) && ownArrival(holder) <= arrival);

    const join = (
      roomId: string, token: string | null, callback: (res: RoomResponse) => void, mayReplace?: (holder: string) => boolean
    ) => {
      if (!accepts(callback) || !(rooms.holdsSeat(roomId, token) || acceptsEntry())) return;
      if (!socket.rooms.has(roomId)) leaveCurrentRoom(false);
      const { res, change, replaced } = sit(roomId, token, mayReplace);
      if (res.success) void socket.join(res.roomId);
      callback(res);
      if (replaced) io.in(replaced).disconnectSockets(true);
      if (change) publish(change, socket);
    };
    socket.on('joinRoom', (roomId, token, callback) => join(roomId, token, callback));

    // 席に戻れるかを聞いている部屋と、その間に届いた退室
    let asking: { roomId: string; leaves: (() => void)[] } | null = null;
    socket.on('returnToSeat', (roomId, token, callback) => {
      const holder = io.sockets.sockets.get(rooms.holderOf(roomId, token) ?? '');
      if (!holder || ownArrival(holder.id)) return join(roomId, token, callback);
      if (!accepts(callback)) return;
      if (asking) return callback({ success: false, error: 'SEAT_TAKEN' });
      const leaves: (() => void)[] = [];
      const question = (asking = { roomId, leaves });
      const decide = (isGone: boolean) => {
        holder.off('disconnect', onGone);
        if (asking !== question) return;
        asking = null;
        // 聞いている間に、この画面の前の接続が先に席に着いていることがある。その接続からは、席を取ってよい
        const mayReplace = (id: string) => (isGone && id === holder.id) || ownArrival(id) > 0;
        if (leaves.length === 0) {
          if (socket.connected) join(roomId, token, callback, mayReplace);
          return;
        }
        // 席に戻して、間を空けずに退室させる（もう切れていても）。何もしないと席が残り、相手が時間切れまで待つ。
        // 閉じかけている接続は、返事を送るとすぐ切断になるので、間を空けても席が残る。
        // 自分の席がもう無ければ、空いた友達の席には座らせない。いない人との対局が始まってしまう
        leaveCurrentRoom(false);
        const seat = rooms.holdsSeat(roomId, token) ? token : WATCH_ONLY;
        const { res, replaced } = sit(roomId, seat, mayReplace);
        callback(res);
        leaves.forEach(leave => leave());
        if (replaced) io.in(replaced).disconnectSockets(true);
      };
      // 電波が切れた画面は、最長20秒、まだつながって見える。いるかどうかを聞いてから決める。
      // その画面が切れるか、ほかの画面が席に戻ってその画面を切ったら、待たずに決める。
      // 待ち続けると、後から席に着いた画面に、前の退室が効いてしまう
      const onGone = () => decide(true);
      holder.once('disconnect', onGone);
      holder.timeout(askMs).emit('areYouThere', (error: Error | null) => decide(error !== null));
    });

    socket.on('move', (pieceId, to, callback) => {
      if (!accepts(callback)) return;
      const change = rooms.move(socket.id, pieceId, to);
      callback({ success: change !== null });
      if (change) publish(change);
    });

    socket.on('resign', (callback) => {
      if (!accepts(callback)) return;
      const change = rooms.resign(socket.id);
      callback({ success: change !== null });
      if (change) publish(change);
    });

    socket.on('resetGame', (callback) => {
      if (!accepts(callback)) return;
      const offer = rooms.offerRematch(socket.id);
      callback({ success: offer !== null });
      if (!offer) return;
      if (!offer.change.board) io.to(offer.change.roomId).emit('rematchOffered', offer.color);
      publish(offer.change);
    });

    // 部屋にいる人の退室は、頻度の制限に関係なく受け付ける（席を残さないため）
    const leaveRoom = (callback?: (res: ActionResponse) => void, isBeforeStart = false) => {
      const success = leaveCurrentRoom(false, isBeforeStart);
      if ((accepts(callback) || success) && typeof callback === 'function') callback({ success });
    };
    socket.on('leaveRoom', (callback) => {
      if (!asking) return leaveRoom(callback);
      if (!accepts(callback)) return;
      // 席に戻れるかを聞いている間なら、決まってから退室する。先に退室すると、後から戻った席が残る。
      // 戻る先の部屋が、届いたときに対局中でなければ、決まるまでの間に対局が始まっていても、勝敗を付けない
      const isBeforeStart = rooms.turnLeftMs(asking.roomId) === null;
      asking.leaves.push(() => leaveRoom(callback, isBeforeStart));
    });
    socket.on('disconnect', () => void leaveCurrentRoom(true));
  });

  return {
    httpServer,
    close: async () => {
      await io.close();
      timers.forEach(clearTimeout);
      clearTimeout(windowTimer);
    },
  };
}
