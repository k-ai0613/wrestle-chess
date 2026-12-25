import type { GameMode, GameState, HexCoord, PieceColor } from '../types';

// オンライン対戦で、画面とサーバー（server/）がやり取りする内容

export type OnlineColor = PieceColor | 'spectator';

// joinRoom の token に渡すと、席が空いていても観戦のまま入る（観戦者のつなぎ直し）
export const WATCH_ONLY = 'watch';

// 席の様子。left は退室したか、戻らないまま席が空いたことを表す（もう戻らない）
export interface SeatStatus {
  connected: boolean;
  left: boolean;
}

export type RoomResponse =
  | {
      success: true;
      roomId: string;
      color: OnlineColor;
      token: string | null; // 同じ席に戻るための合言葉。観戦者には渡さない
      gameState: GameState | null; // 対局が始まるまでは null
      turnLeftMs: number | null; // 手番の残り時間。対局中でなければ null
      seats: Record<PieceColor, SeatStatus>;
      rematch: PieceColor[]; // 再戦を申し込んでいる人
    }
  | { success: false; error: OnlineErrorCode };

export type ActionResponse = { success: boolean };

export type OnlineErrorCode =
  | 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'SEAT_TAKEN' | 'TOO_MANY_ROOMS' | 'INVALID_REQUEST' | 'SERVER_BUSY';

export interface ClientToServerEvents {
  createRoom: (gameMode: GameMode, callback: (res: RoomResponse) => void) => void;
  // token: 席の合言葉。初めて入るときは、端末が作った合言葉（16進32桁）を渡すと、その合言葉の席になる。
  // null ならサーバーが作る。
  // 席にいる接続からは取る。ただし、同じ画面が後からつないだ接続からは取らずに SEAT_TAKEN を返す（この操作は、届くのが遅れた前の接続のもの）
  joinRoom: (roomId: string, token: string | null, callback: (res: RoomResponse) => void) => void;
  // 自動のつなぎ直しで席に戻る。joinRoom と違い、同じ席にほかの画面がいれば（areYouThere に返事をすれば）、取らずに SEAT_TAKEN を返す。
  // 前の接続が残っているだけなら戻れるよう、どの画面かは、つなぐときの auth.tab で見分ける。
  // 返事を待つ間にもう一度送ると、席にほかの画面がいるうちは SEAT_TAKEN になる
  returnToSeat: (roomId: string, token: string, callback: (res: RoomResponse) => void) => void;
  // 対局中なら負けになる。部屋にいなければ、何もせずに失敗を返す。
  // returnToSeat の返事を待つ間に届くと、席に戻れるかが決まってから退室する。戻る先の部屋が、届いたときに対局中でなく、
  // 決まるまでの間に対局が始まっていたら、勝敗を付けずに部屋を閉じる
  leaveRoom: (callback?: (res: ActionResponse) => void) => void;
  move: (pieceId: string, to: HexCoord, callback: (res: ActionResponse) => void) => void;
  resign: (callback: (res: ActionResponse) => void) => void;
  resetGame: (callback: (res: ActionResponse) => void) => void; // 再戦の申し込み。両者がそろうと始まる
}

export interface ServerToClientEvents {
  gameState: (state: GameState, turnLeftMs: number | null) => void;
  playerStatus: (status: SeatStatus & { color: PieceColor }) => void;
  rematchOffered: (color: PieceColor) => void;
  roomClosed: () => void;
  // 同じ席に、ほかの画面が自動で戻ろうとしている。返事が無ければ、もういないとみて、その画面に席を渡す
  areYouThere: (reply: () => void) => void;
}
