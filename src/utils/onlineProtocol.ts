import type { GameMode, GameState, HexCoord, PieceColor } from '../types';

// オンライン対戦で、画面とサーバー（server/）がやり取りする内容

export type OnlineColor = PieceColor | 'spectator';

export type RoomResponse =
  | {
      success: true;
      roomId: string;
      color: OnlineColor;
      token: string | null; // 同じ席に戻るための合言葉。観戦者には渡さない
      gameState: GameState | null; // 相手を待っている間は null
      opponentConnected: boolean;
    }
  | { success: false; error: OnlineErrorCode };

export type ActionResponse = { success: boolean };

export type OnlineErrorCode = 'ROOM_NOT_FOUND' | 'INVALID_REQUEST' | 'SERVER_BUSY';

export interface ClientToServerEvents {
  createRoom: (gameMode: GameMode, callback: (res: RoomResponse) => void) => void;
  joinRoom: (roomId: string, token: string | null, callback: (res: RoomResponse) => void) => void;
  leaveRoom: () => void;
  move: (pieceId: string, to: HexCoord, callback: (res: ActionResponse) => void) => void;
  resetGame: (callback: (res: ActionResponse) => void) => void;
}

export interface ServerToClientEvents {
  gameState: (state: GameState) => void;
  playerStatus: (status: { color: PieceColor; connected: boolean }) => void;
}
