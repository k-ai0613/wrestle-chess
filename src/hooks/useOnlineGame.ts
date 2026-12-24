import { useEffect } from 'react';
import type { GameState, HexCoord } from '../types';
import { WATCH_ONLY, type ActionResponse, type RoomResponse } from '../utils/onlineProtocol';
import {
  connectedSocket, currentSocket, dropConnection, getSocket, joinRoom, leaveRoom, reconnect, sendMove, type OnReply,
} from '../services/socket';
import { isSeatUnsure, useOnlineStore } from '../store/onlineStore';
import { useGameStore } from '../store/gameStore';
import { clearEntryLink } from '../utils/entryLink';
import { forgetSeat, holdSeat, loadSeat, loadSeats, saveSeat, type SavedSeat } from '../utils/seatStorage';
import { isValidGameState, isValidPieceColor } from '../utils/validation';

// closed: 部屋が無くなった／takenOver: 同じ席を別の画面で開いた／full: 観戦に戻れなかった／
// unreadable: 返事の形が合わない（画面とサーバーの版のずれ。席は残っていることがある）
export type RoomLostReason = 'closed' | 'takenOver' | 'full' | 'unreadable';

// 返事を待っている入室。待っている間に画面を離れるときに、席を残すかどうかを決める
let joining: { roomId: string; returning: boolean } | null = null;

// この画面が残したか、自動で席に戻ったときに引き継いだ記録（保存した時刻で見分ける）。同じブラウザの別の画面が残した記録には触らない
let ownSavedAt = 0;

// 退室の返事を待っている席の記録（保存した時刻で見分ける）
const leaving = new Set<number>();

// 退室の返事がこの時間を過ぎても来なければ、回線が切れているとみて、メニューに席を出す
const LEAVING_HIDDEN_MS = 2_000;

// メニューから戻れる席。退室の返事を待っている席は、しばらく出さない
export const resumableSeats = (): SavedSeat[] => loadSeats().filter(seat => !leaving.has(seat.savedAt));

const newToken = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

function showGameState(state: GameState, turnLeftMs: number | null): boolean {
  if (!isValidGameState(state)) {
    console.error('サーバーから不正な盤面を受け取りました');
    return false;
  }
  // サーバーの盤面で上書きする。playMode・difficulty は画面側の値なので 'local' に固定する
  useGameStore.setState({ ...state, playMode: 'local', selectedPieceIds: [] });
  useOnlineStore.getState().update({ turnEndsAt: typeof turnLeftMs === 'number' ? Date.now() + turnLeftMs : null });
  return true;
}

export function enterRoom(res: Extract<RoomResponse, { success: true }>, onGameStart: () => void): void {
  useOnlineStore.getState().update({
    roomId: res.roomId,
    token: res.token,
    playerColor: res.color,
    connected: true,
    seats: res.seats,
    rematch: res.rematch,
  });
  if (res.token) {
    // 自動で戻っただけなら、記録を書き直さずに引き継ぐ。別の画面が書いた記録なら、その画面は、戻ったときに席を取り返せる
    const saved = loadSeat(res.roomId);
    ownSavedAt = saved?.token === res.token && !saved.isHeld ? saved.savedAt : saveSeat(res.roomId, res.token);
  } else forgetSeat(res.roomId, ownSavedAt);
  clearEntryLink();
  if (res.gameState) {
    showGameState(res.gameState, res.turnLeftMs);
    onGameStart();
  }
}

// 部屋に入る。この端末に席の合言葉が残っていれば、その席に戻る
export async function joinWithSavedSeat(roomId: string, onReply: OnReply): Promise<void> {
  let saved = loadSeat(roomId);
  let token = saved?.token ?? newToken();
  const request = { roomId, returning: saved !== null };
  joining = request;
  // 返事が無いか読めなくても、サーバーでは席に着いていることがある。次の操作がその席の退室（負け）に
  // ならないよう、つなぎ直して席だけを残す
  const keepSeatOnly = () => {
    if (joining !== request) return;
    // 観戦者が席に着くところだったなら、つなぎ直した後はその席に戻る
    const { roomId: current, update } = useOnlineStore.getState();
    if (current === roomId) update({ token });
    reconnect();
  };
  try {
    await connectedSocket();
    // つながるのを待つ間に、同じブラウザの別の画面が席に着いていたら、その合言葉を使う。
    // 別の合言葉で書き換えると、どの画面も、その席に戻れなくなる
    const latest = loadSeat(roomId);
    if (latest) {
      saved = latest;
      token = latest.token;
      request.returning = true;
    }
    // 入室の返事だけが届かずに切れても、もう一度入れば同じ席に戻れるよう、送る前に残しておく。
    // 前からある記録も書き直し、先に抜けたときの退室の返事が後から届いても消えないようにする
    ownSavedAt = saved && !saved.isHeld ? saveSeat(roomId, token) : holdSeat(roomId, token);
    await joinRoom(roomId, token, res => {
      if (!res.success) {
        if (res.error === 'INVALID_REQUEST') keepSeatOnly();
        else forgetSeat(roomId);
      }
      onReply(res);
    });
  } catch (error) {
    keepSeatOnly();
    throw error;
  } finally {
    if (joining === request) joining = null;
  }
}

// 自分から部屋を出る（対局中なら負けになる）。isInProgress: 進んでいる対局から、確認を経て出る
export function leaveOnlineRoom(isInProgress: boolean): void {
  const online = useOnlineStore.getState();
  const request = joining;
  joining = null;
  // 席に戻る途中か、席に着けたか分からないままやめただけなら、負けにしない。接続は画面の後片付けで切り、席は残す
  if (request?.returning || isSeatUnsure(online)) return;
  const roomId = online.roomId ?? request?.roomId;
  const saved = roomId ? loadSeat(roomId) : null;
  // 同じブラウザの別の画面が書き直した記録でも、合言葉が同じなら、退室が届いた後はもう使えない
  const isOwn = saved?.savedAt === ownSavedAt;
  const seat = isOwn || saved?.token === online.token ? saved : null;
  if (!seat || (isInProgress && isOwn)) {
    if (seat) forgetSeat(seat.roomId);
    void leaveRoom();
    return;
  }
  // ロビーと決着後の画面では、回線が切れたことにも、（次の）対局が始まったことにも気づいていないことがある。
  // 別の画面が記録を書き直していれば、席もその画面に移っていることがある。
  // 退室が届かなければ席に着いたままなので、届いたと確かめられたときだけ合言葉を消す
  leaving.add(seat.savedAt);
  const showSeat = () => {
    leaving.delete(seat.savedAt);
    online.update({}); // メニューを描き直す
  };
  const timer = setTimeout(showSeat, LEAVING_HIDDEN_MS);
  void leaveRoom().then(isDelivered => {
    clearTimeout(timer);
    if (isDelivered) forgetSeat(seat.roomId, seat.savedAt);
    showSeat();
  });
}

// 返事を待つ間に、部屋を出ていないか。同じ部屋に入り直していても、前の返事で今の接続を切らないよう、接続も比べる
function watchStay(): () => boolean {
  const { roomId } = useOnlineStore.getState();
  const socket = currentSocket();
  return () => useOnlineStore.getState().roomId === roomId && currentSocket() === socket;
}

// 送った後に決着したか（相手の投了・時間切れなど）、だれかが退室していれば、その結果が画面に出ている。
// 返事が無かったか断られたことは、もう知らせない
function isSettledSince(winner: GameState['winner']): boolean {
  const { seats } = useOnlineStore.getState();
  return useGameStore.getState().winner !== winner || seats.black.left || seats.white.left;
}

// 盤面はサーバーの判定を待って更新する。返事が無いか断られたら、つなぎ直して最新の盤面に合わせる
export async function submitMove(pieceId: string, to: HexCoord): Promise<void> {
  const { update } = useOnlineStore.getState();
  const isHere = watchStay();
  update({ sending: true, failed: null });
  const ok = await sendMove(pieceId, to).then(res => res.success, () => false);
  if (!isHere()) return;
  update({ sending: false });
  if (ok || isSettledSince(null)) return;
  update({ failed: 'move' });
  reconnect();
}

// 投了と、再戦の申し込み。返事が無いか断られたら、つなぎ直して最新の状態に合わせる
export async function submitAction(send: () => Promise<ActionResponse>): Promise<void> {
  const { update } = useOnlineStore.getState();
  const { winner } = useGameStore.getState();
  const isHere = watchStay();
  update({ failed: null });
  const ok = await send().then(res => res.success, () => false);
  if (ok || !isHere() || isSettledSince(winner)) return;
  update({ failed: 'action' });
  reconnect();
}

// ロビーと対局の両方の間、接続とイベントの受信を保つ
export function useOnlineGame(
  active: boolean,
  onGameStart: () => void,
  onRoomLost: (reason: RoomLostReason) => void
): void {
  useEffect(() => {
    if (!active) return;
    const socket = getSocket();
    const { update, reset } = useOnlineStore.getState();

    const loseRoom = (reason: RoomLostReason) => {
      const { roomId } = useOnlineStore.getState();
      if (!roomId) return;
      if (reason === 'closed') forgetSeat(roomId);
      reset();
      onRoomLost(reason);
    };

    const handleConnect = () => {
      // 電波の切り替わりなどで再接続したときは、合言葉で同じ席に戻る
      const { roomId, token, playerColor } = useOnlineStore.getState();
      if (!roomId) return;
      const isHere = watchStay();
      const join = (as: string, onEntered: (res: Extract<RoomResponse, { success: true }>) => void) => {
        joinRoom(roomId, as, res => {
          if (!isHere()) return;
          if (res.success) onEntered(res);
          else if (res.error === 'INVALID_REQUEST') {
            loseRoom('unreadable');
            reconnect(); // 今の接続のままだと、ロビーでの次の操作が席の退室（負け）になる
          } else loseRoom(res.error === 'ROOM_FULL' ? 'full' : 'closed');
        }).catch(() => {
          // 返事が無い。切れているなら、自動の再接続に任せる
          if (isHere() && socket.connected) reconnect();
        });
      };
      const comeBack = () => join(token ?? WATCH_ONLY, res => {
        const { winner } = useGameStore.getState();
        enterRoom(res, onGameStart);
        // 再戦の申し込みが届いていたと分かったときも、返事が無かったことはもう知らせない
        const isOffered = res.rematch.some(color => color === res.color);
        if (isOffered || isSettledSince(winner)) update({ failed: null });
      });
      const saved = loadSeat(roomId);
      if (saved?.token !== token || saved.savedAt === ownSavedAt) return comeBack();
      // 切れている間に、同じブラウザの別の画面がこの席に戻っていた。観戦で入って、席にいるかを見る。
      // いれば取り返さずに譲り、いなければ（閉じたか、その画面も切れていれば）席に戻る
      join(WATCH_ONLY, res => {
        if (!res.seats[playerColor === 'black' ? 'black' : 'white'].connected) return comeBack();
        loseRoom('takenOver');
        reconnect(); // 観戦に入ったままにしない
      });
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', (reason) => {
      update({ connected: false });
      // 普通に遊んでいてサーバーから切られるのは、同じ席を別の画面で開いたときだけ。席を取り合わないよう、つなぎ直さない
      if (reason === 'io server disconnect') loseRoom('takenOver');
    });
    socket.on('gameState', (state, turnLeftMs) => {
      // 部屋に入っていないときに届くのは、入れなかった返事と一緒に届いた残り
      if (!useOnlineStore.getState().roomId || !showGameState(state, turnLeftMs)) return;
      update({ failed: null, ...(state.winner ? {} : { rematch: [] }) });
      onGameStart();
    });
    socket.on('playerStatus', ({ color, connected, left }) => {
      if (!isValidPieceColor(color)) return;
      const { seats, rematch } = useOnlineStore.getState();
      update({
        seats: { ...seats, [color]: { connected, left } },
        rematch: connected ? rematch : rematch.filter(c => c !== color),
      });
    });
    socket.on('rematchOffered', (color) => {
      if (!isValidPieceColor(color)) return;
      const { rematch } = useOnlineStore.getState();
      update({ rematch: [...rematch.filter(c => c !== color), color] });
    });
    socket.on('roomClosed', () => loseRoom('closed'));

    return () => {
      socket.removeAllListeners();
      dropConnection(socket);
      reset();
    };
  }, [active, onGameStart, onRoomLost]);
}
