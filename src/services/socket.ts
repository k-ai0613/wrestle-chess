import { io, type Socket } from 'socket.io-client';
import type { GameMode, HexCoord } from '../types';
import type {
  ActionResponse,
  ClientToServerEvents,
  RoomResponse,
  ServerToClientEvents,
} from '../utils/onlineProtocol';
import { isValidRoomResponse } from '../utils/validation';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

// 対戦サーバーのURL。開発時はローカル、本番は環境変数で指定する
const SERVER_URL: string | undefined =
  import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? 'http://localhost:3001' : undefined);

// サーバーが用意されていないときは、オンライン対戦のボタンを出さない
export const isOnlineAvailable = Boolean(SERVER_URL);

// 無料プランのサーバーは休止から起きるのに1分ほどかかる
const CONNECT_TIMEOUT_MS = 75_000;
const RESPONSE_TIMEOUT_MS = 10_000;
// 対局中の操作は、返事が無いことに早く気づけるようにする
const PLAY_TIMEOUT_MS = 5_000;
// 遅い回線でも、退室が届いたことを確かめる
const LEAVE_TIMEOUT_MS = 20_000;

// どの画面（タブ）からの接続かを、サーバーが見分けるための目印
const TAB_ID = crypto.getRandomValues(new Uint32Array(4)).join('-');

let socket: GameSocket | null = null;
export const currentSocket = (): GameSocket | null => socket;

export function getSocket(): GameSocket {
  if (socket) return socket;
  const created: GameSocket = io(SERVER_URL, {
    autoConnect: false,
    forceNew: true,
    auth: { tab: TAB_ID },
    // 既定の順（HTTP が先）だと、電波が切れた後のつなぎ直しで、ブラウザが切れた接続を使い回して待たされる
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
  });
  created.io.on('error', () => abortOpening(created));
  socket = created;
  return socket;
}

// 接続の途中で切っても、ライブラリは通信路を閉じない。閉じないと、無言で止まった接続を待ち続けて、つなぎ直せない
function abortOpening(s: GameSocket): void {
  const { engine } = s.io;
  if (engine?.readyState === 'opening') engine.transport.close();
}

export async function connectedSocket(): Promise<GameSocket> {
  const s = getSocket();
  if (s.connected) return s;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      s.off('connect', onConnect);
      reject(new Error('timeout'));
    }, CONNECT_TIMEOUT_MS);
    const onConnect = () => {
      clearTimeout(timer);
      resolve();
    };
    s.once('connect', onConnect);
    // 自動でつなぎ直している途中なら、そのまま待つ。重ねて呼ぶと、二重の接続としてサーバーに切られることがある
    if (!s.active) s.connect();
  });
  return s;
}

// 形の合わない応答は、失敗として扱う
const checked = (res: RoomResponse): RoomResponse =>
  isValidRoomResponse(res) ? res : { success: false, error: 'INVALID_REQUEST' };

// 部屋の作成と入室の返事は、届いたその場で onReply に渡す。HTTP でつないでいると、返事と次の盤面が1つの応答で届く。
// 返事を await で受けると、次の盤面より後に処理して、古い盤面で上書きしてしまう
export type OnReply = (res: RoomResponse) => void;
const waitReply = (send: (callback: (error: Error | null, res: RoomResponse) => void) => void, onReply: OnReply) =>
  new Promise<void>((resolve, reject) => {
    send((error, res) => {
      if (error) return reject(error);
      onReply(checked(res));
      resolve();
    });
  });

export async function createRoom(gameMode: GameMode, onReply: OnReply): Promise<void> {
  const s = (await connectedSocket()).timeout(RESPONSE_TIMEOUT_MS);
  await waitReply(callback => s.emit('createRoom', gameMode, callback), onReply);
}

export async function joinRoom(roomId: string, token: string, onReply: OnReply): Promise<void> {
  const s = (await connectedSocket()).timeout(RESPONSE_TIMEOUT_MS);
  await waitReply(callback => s.emit('joinRoom', roomId, token, callback), onReply);
}

// 席に戻る。同じ席にほかの画面がいれば、取らずに SEAT_TAKEN が返る
export async function returnToSeat(roomId: string, token: string, onReply: OnReply): Promise<void> {
  const s = (await connectedSocket()).timeout(RESPONSE_TIMEOUT_MS);
  await waitReply(callback => s.emit('returnToSeat', roomId, token, callback), onReply);
}

// 手・投了・再戦の返事の形が合わなければ、返事が無かったのと同じに扱う
const checkedAction = (res: ActionResponse): ActionResponse => {
  if (typeof res?.success !== 'boolean') throw new Error('invalid response');
  return res;
};

// 対局中の操作。切断中に送ると再接続の後で届いてしまうので、つながっているときだけ送る
function playingSocket() {
  if (!socket?.connected) throw new Error('disconnected');
  return socket.timeout(PLAY_TIMEOUT_MS);
}

export async function sendMove(pieceId: string, to: HexCoord): Promise<ActionResponse> {
  return checkedAction(await playingSocket().emitWithAck('move', pieceId, to));
}

export async function resign(): Promise<ActionResponse> {
  return checkedAction(await playingSocket().emitWithAck('resign'));
}

export async function offerRematch(): Promise<ActionResponse> {
  return checkedAction(await playingSocket().emitWithAck('resetGame'));
}

// つなぎ直して、サーバーの最新の盤面を受け取る（useOnlineGame が同じ席に戻す）
export function reconnect(): void {
  if (!socket) return;
  abortOpening(socket);
  socket.disconnect().connect();
}

// 退室する。サーバーに届いたのを確かめてから切断する（すぐ切ると、退室でなく切断として扱われることがある）。
// 待っている間に次の部屋へ入っても混ざらないよう、接続は先に手放す。戻り値は、席が空いたと確かめられたかどうか
export async function leaveRoom(): Promise<boolean> {
  const leaving = socket;
  socket = null;
  if (!leaving) return false;
  // 自動でつなぎ直した接続は部屋にいないので、そこから退室を送っても、席は空かない
  leaving.io.reconnection(false);
  const hasLeft = leaving.connected
    && await leaving.timeout(LEAVE_TIMEOUT_MS).emitWithAck('leaveRoom').then(checkedAction).then(res => res.success, () => false);
  abortOpening(leaving);
  leaving.disconnect();
  return hasLeft;
}

// 接続だけを切る。席はサーバーに残る
export function dropConnection(s: GameSocket): void {
  if (socket !== s) return; // leaveRoom が後始末をしている
  socket = null;
  abortOpening(s);
  s.disconnect();
}
