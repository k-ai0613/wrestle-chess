import { isValidRoomId } from './validation';

// オンライン対戦の席の合言葉を端末に残し、再読み込みやアプリの終了の後でも同じ席に戻れるようにする。
// 別のタブで別の対戦をしていることもあるので、部屋ごとに残す

const KEY = 'wrestle-chess:seats';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_SEATS = 3; // 入れた部屋と、入れたか分からない部屋を、別々に数える

export interface SavedSeat {
  roomId: string;
  token: string;
  savedAt: number;
  isHeld?: boolean; // 入室の返事をまだもらっていない
}

function isUsable(seat: unknown): seat is SavedSeat {
  if (typeof seat !== 'object' || seat === null) return false;
  const { roomId, token, savedAt } = seat as Record<string, unknown>;
  return isValidRoomId(roomId as string) && typeof token === 'string'
    && typeof savedAt === 'number' && Math.abs(Date.now() - savedAt) < MAX_AGE_MS;
}

function load(): SavedSeat[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(isUsable) : [];
  } catch {
    return [];
  }
}

// 新しい順
export function loadSeats(): SavedSeat[] {
  return load();
}

export function loadSeat(roomId: string): SavedSeat | null {
  return load().find(seat => seat.roomId === roomId) ?? null;
}

function store(seats: SavedSeat[]): void {
  try {
    if (seats.length > 0) localStorage.setItem(KEY, JSON.stringify(seats));
    else localStorage.removeItem(KEY);
  } catch {
    // 保存できない設定のブラウザでは、再読み込みで席に戻れないだけで、対戦はできる
  }
}

// 戻り値は、保存した時刻。どの画面が残した記録かを見分けるのに使う
function put(roomId: string, token: string, isHeld: boolean): number {
  const savedAt = Date.now();
  const seats: SavedSeat[] = [{ roomId, token, savedAt, isHeld }, ...load().filter(seat => seat.roomId !== roomId)];
  const kept = [true, false].flatMap(held => seats.filter(seat => Boolean(seat.isHeld) === held).slice(0, MAX_SEATS));
  store(seats.filter(seat => kept.includes(seat)));
  return savedAt;
}

export function saveSeat(roomId: string, token: string): number {
  return put(roomId, token, false);
}

// 入れるかどうか分からない部屋の合言葉。入れなかったときに古い席を失わないよう、入れた部屋とは別に残す
export function holdSeat(roomId: string, token: string): number {
  return put(roomId, token, true);
}

// 退室したか、部屋が無くなったとき。savedAt を渡すと、その時に保存した記録だけを消す
export function forgetSeat(roomId: string, savedAt?: number): void {
  store(load().filter(seat => seat.roomId !== roomId || (savedAt !== undefined && seat.savedAt !== savedAt)));
}
