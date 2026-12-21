import { io, type Socket } from 'socket.io-client';
import type { GameMode, HexCoord } from '../types';
import type {
  ActionResponse,
  ClientToServerEvents,
  RoomResponse,
  ServerToClientEvents,
} from '../utils/onlineProtocol';

// 対戦サーバーのURL。開発時はローカル、本番は環境変数で指定する
const SERVER_URL: string | undefined =
  import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? 'http://localhost:3001' : undefined);

// サーバーが用意されていないときは、オンライン対戦のボタンを出さない
export const isOnlineAvailable = Boolean(SERVER_URL);

// 無料プランのサーバーは休止から起きるのに1分ほどかかる
const CONNECT_TIMEOUT_MS = 75_000;
const RESPONSE_TIMEOUT_MS = 10_000;

let socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;

export function getSocket(): Socket<ServerToClientEvents, ClientToServerEvents> {
  if (!socket) socket = io(SERVER_URL, { autoConnect: false });
  return socket;
}

function waitForConnection(): Promise<void> {
  const s = getSocket();
  if (s.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.off('connect', onConnect);
      reject(new Error('timeout'));
    }, CONNECT_TIMEOUT_MS);
    const onConnect = () => {
      clearTimeout(timer);
      resolve();
    };
    s.once('connect', onConnect);
    s.connect();
  });
}

export async function createRoom(gameMode: GameMode): Promise<RoomResponse> {
  await waitForConnection();
  return getSocket().timeout(RESPONSE_TIMEOUT_MS).emitWithAck('createRoom', gameMode);
}

export async function joinRoom(roomId: string, token: string | null): Promise<RoomResponse> {
  await waitForConnection();
  return getSocket().timeout(RESPONSE_TIMEOUT_MS).emitWithAck('joinRoom', roomId, token);
}

export function sendMove(pieceId: string, to: HexCoord): Promise<ActionResponse> {
  return getSocket().timeout(RESPONSE_TIMEOUT_MS).emitWithAck('move', pieceId, to);
}

export function resetGame(): Promise<ActionResponse> {
  return getSocket().timeout(RESPONSE_TIMEOUT_MS).emitWithAck('resetGame');
}

export function leaveAndDisconnect(): void {
  if (!socket) return;
  if (socket.connected) socket.emit('leaveRoom');
  socket.disconnect();
}
