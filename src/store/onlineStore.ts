import { create } from 'zustand';
import type { PieceColor } from '../types';
import type { OnlineColor, SeatStatus } from '../utils/onlineProtocol';

interface OnlineState {
  roomId: string | null;
  token: string | null;
  playerColor: OnlineColor | null;
  connected: boolean;
  seats: Record<PieceColor, SeatStatus>;
  rematch: PieceColor[]; // 再戦を申し込んでいる人
  turnEndsAt: number | null; // 手番の時間切れになる時刻（この端末の時計）
  sending: boolean; // 指した手の返事を待っている
  failed: 'move' | 'action' | null; // 直前の手か、投了・再戦の申し込みが通ったか分からない
}

interface OnlineStore extends OnlineState {
  update: (state: Partial<OnlineState>) => void;
  reset: () => void;
}

const initialState: OnlineState = {
  roomId: null,
  token: null,
  playerColor: null,
  connected: false,
  seats: { black: { connected: false, left: false }, white: { connected: false, left: false } },
  rematch: [],
  turnEndsAt: null,
  sending: false,
  failed: null,
};

// 観戦者が席に着こうとしたが、返事をもらえていない。着いているかどうかは、つなぎ直すと分かる
export const isSeatUnsure = ({ playerColor, token }: Pick<OnlineState, 'playerColor' | 'token'>): boolean =>
  playerColor === 'spectator' && token !== null;

export const useOnlineStore = create<OnlineStore>((set) => ({
  ...initialState,
  update: (state) => set(state),
  reset: () => set(initialState),
}));
