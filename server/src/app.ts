import { createServer, type Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../src/utils/onlineProtocol';
import { RoomManager } from './rooms';

interface Options {
  allowedOrigins: string[]; // 空なら制限しない（開発用）
  seatGraceMs?: number;
}

// 1接続あたり、10秒間に受け付ける操作の数
const RATE_WINDOW_MS = 10_000;
const RATE_LIMIT = 60;

export function createGameServer({ allowedOrigins, seatGraceMs = 60_000 }: Options): {
  httpServer: HttpServer;
  close: () => Promise<void>;
} {
  const rooms = new RoomManager();
  const httpServer = createServer((req, res) => {
    // 稼働確認用
    const ok = req.url === '/' || req.url === '/health';
    res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ok ? { status: 'ok', rooms: rooms.size } : { status: 'not found' }));
  });

  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: allowedOrigins.length > 0 ? allowedOrigins : true },
    maxHttpBufferSize: 10_000,
  });

  const cleanUpTimers = new Set<ReturnType<typeof setTimeout>>();

  io.on('connection', (socket) => {
    let windowStart = Date.now();
    let count = 0;
    // 想定外の頻度・形の呼び出しは無視する（不正な入力でサーバーを止めない）
    const accepts = (callback: unknown): boolean => {
      const now = Date.now();
      if (now - windowStart > RATE_WINDOW_MS) {
        windowStart = now;
        count = 0;
      }
      count++;
      return count <= RATE_LIMIT && typeof callback === 'function';
    };

    const leaveCurrentRoom = (keepSeat: boolean) => {
      const left = rooms.leave(socket.id, keepSeat);
      if (!left) return;
      void socket.leave(left.roomId);
      if (left.color) io.to(left.roomId).emit('playerStatus', { color: left.color, connected: false });
      if (!keepSeat) {
        rooms.cleanUp(left.roomId, seatGraceMs);
        return;
      }
      const timer = setTimeout(() => {
        cleanUpTimers.delete(timer);
        rooms.cleanUp(left.roomId, seatGraceMs);
      }, seatGraceMs + 50);
      cleanUpTimers.add(timer);
    };

    socket.on('createRoom', (gameMode, callback) => {
      if (!accepts(callback)) return;
      leaveCurrentRoom(false);
      const res = rooms.create(socket.id, gameMode);
      if (res.success) void socket.join(res.roomId);
      callback(res);
    });

    socket.on('joinRoom', (roomId, token, callback) => {
      if (!accepts(callback)) return;
      if (!socket.rooms.has(roomId)) leaveCurrentRoom(false);
      const res = rooms.join(socket.id, roomId, token);
      callback(res);
      if (!res.success) return;
      void socket.join(res.roomId);
      if (res.color !== 'spectator') {
        socket.to(res.roomId).emit('playerStatus', { color: res.color, connected: true });
      }
      if (res.gameState) io.to(res.roomId).emit('gameState', res.gameState);
    });

    socket.on('move', (pieceId, to, callback) => {
      if (!accepts(callback)) return;
      const roomId = rooms.move(socket.id, pieceId, to);
      callback({ success: roomId !== null });
      if (roomId) io.to(roomId).emit('gameState', rooms.getState(roomId)!);
    });

    socket.on('resetGame', (callback) => {
      if (!accepts(callback)) return;
      const roomId = rooms.reset(socket.id);
      callback({ success: roomId !== null });
      if (roomId) io.to(roomId).emit('gameState', rooms.getState(roomId)!);
    });

    socket.on('leaveRoom', () => leaveCurrentRoom(false));
    socket.on('disconnect', () => leaveCurrentRoom(true));
  });

  return {
    httpServer,
    close: async () => {
      cleanUpTimers.forEach(clearTimeout);
      await io.close();
    },
  };
}
