import { create } from 'zustand';
import type { OnlineColor } from '../utils/onlineProtocol';

interface OnlineState {
  roomId: string | null;
  token: string | null;
  playerColor: OnlineColor | null;
  connected: boolean;
  opponentConnected: boolean;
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
  opponentConnected: false,
};

export const useOnlineStore = create<OnlineStore>((set) => ({
  ...initialState,
  update: (state) => set(state),
  reset: () => set(initialState),
}));
