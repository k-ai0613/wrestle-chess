import type { OnlineErrorCode, RoomResponse } from './onlineProtocol';
import type { EndReason, GameState, Piece, HexCoord, PieceColor, GameMode, PlayMode, Difficulty } from '../types';
import { hexDistance } from './hexUtils';

const END_REASONS: readonly EndReason[] = ['noProgress', 'noMoves', 'resign', 'left', 'timeout'];

// Room ID検証（英数字のみ、最大6文字）
export function isValidRoomId(roomId: string): boolean {
  if (typeof roomId !== 'string') return false;
  if (roomId.length === 0 || roomId.length > 6) return false;
  return /^[A-Z0-9]+$/.test(roomId);
}

// Room IDをサニタイズ
export function sanitizeRoomId(input: string): string {
  if (typeof input !== 'string') return '';
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

// HexCoord検証
export function isValidHexCoord(coord: unknown): coord is HexCoord {
  if (!coord || typeof coord !== 'object') return false;
  const c = coord as Record<string, unknown>;
  if (typeof c.q !== 'number' || typeof c.r !== 'number') return false;
  if (!Number.isInteger(c.q) || !Number.isInteger(c.r)) return false;
  // ボード範囲内か（中心から距離4以内）
  return hexDistance({ q: c.q, r: c.r }, { q: 0, r: 0 }) <= 4;
}

// Piece検証
export function isValidPiece(piece: unknown): piece is Piece {
  if (!piece || typeof piece !== 'object') return false;
  const p = piece as Record<string, unknown>;
  if (typeof p.id !== 'string' || p.id.length === 0 || p.id.length > 20) return false;
  if (p.color !== 'black' && p.color !== 'white') return false;
  if (!isValidHexCoord(p.position)) return false;
  // ID形式チェック（black-X or white-X）
  if (!/^(black|white)-\d+$/.test(p.id)) return false;
  return true;
}

// PieceColor検証
export function isValidPieceColor(color: unknown): color is PieceColor {
  return color === 'black' || color === 'white';
}

// GameMode検証
export function isValidGameMode(mode: unknown): mode is GameMode {
  return mode === 'wrestle' || mode === 'lineup';
}

// PlayMode検証
export function isValidPlayMode(mode: unknown): mode is PlayMode {
  return mode === 'local' || mode === 'cpu';
}

// Difficulty検証
export function isValidDifficulty(diff: unknown): diff is Difficulty {
  return diff === 'easy' || diff === 'normal' || diff === 'hard' || diff === 'expert';
}

// 盤の外に落ちたコマの数（1色14個まで）
const isPiecesOut = (count: unknown): boolean => Number.isInteger(count) && (count as number) >= 0 && (count as number) <= 14;

// GameState検証
export function isValidGameState(state: unknown): state is GameState {
  if (!state || typeof state !== 'object') return false;
  const s = state as Record<string, unknown>;

  // pieces配列検証
  if (!Array.isArray(s.pieces)) return false;
  if (s.pieces.length > 28) return false; // 最大駒数
  for (const piece of s.pieces) {
    if (!isValidPiece(piece)) return false;
  }

  // 重複座標チェック
  const positions = new Set<string>();
  for (const piece of s.pieces as Piece[]) {
    const key = `${piece.position.q},${piece.position.r}`;
    if (positions.has(key)) return false;
    positions.add(key);
  }

  // currentTurn検証
  if (!isValidPieceColor(s.currentTurn)) return false;

  // 数値フィールド検証
  if (!isPiecesOut(s.blackPiecesOut)) return false;
  if (!isPiecesOut(s.whitePiecesOut)) return false;

  // gameMode検証
  if (!isValidGameMode(s.gameMode)) return false;

  // playMode検証
  if (!isValidPlayMode(s.playMode)) return false;

  // difficulty検証
  if (!isValidDifficulty(s.difficulty)) return false;

  // winner検証
  if (s.winner !== null && s.winner !== 'draw' && !isValidPieceColor(s.winner)) return false;
  if (s.endReason !== null && !END_REASONS.some(reason => reason === s.endReason)) return false;

  // 直前の手と、押し出しの無い手数の検証
  if (!Number.isInteger(s.movesSincePushOut) || (s.movesSincePushOut as number) < 0) return false;
  if (!Array.isArray(s.lastMoved) || s.lastMoved.length > 28 || !s.lastMoved.every(isValidHexCoord)) return false;

  // selectedPieceIds検証
  if (!Array.isArray(s.selectedPieceIds)) return false;
  for (const id of s.selectedPieceIds) {
    if (typeof id !== 'string') return false;
  }

  return true;
}

// 対戦サーバーの応答の検証。画面とサーバーの版がずれたときに、画面が壊れないようにする
const ERROR_CODES: readonly OnlineErrorCode[] =
  ['ROOM_NOT_FOUND', 'ROOM_FULL', 'SEAT_TAKEN', 'TOO_MANY_ROOMS', 'INVALID_REQUEST', 'SERVER_BUSY'];

function isSeatStatus(status: unknown): boolean {
  if (!status || typeof status !== 'object') return false;
  const { connected, left } = status as Record<string, unknown>;
  return typeof connected === 'boolean' && typeof left === 'boolean';
}

export function isValidRoomResponse(res: unknown): res is RoomResponse {
  if (!res || typeof res !== 'object') return false;
  const r = res as Record<string, unknown>;
  if (r.success !== true) return r.success === false && ERROR_CODES.some(code => code === r.error);

  if (!isValidRoomId(r.roomId as string)) return false;
  if (r.color !== 'spectator' && !isValidPieceColor(r.color)) return false;
  if (r.token !== null && typeof r.token !== 'string') return false;
  if (r.gameState !== null && !isValidGameState(r.gameState)) return false;
  if (r.turnLeftMs !== null && !Number.isFinite(r.turnLeftMs)) return false;
  if (!r.seats || typeof r.seats !== 'object') return false;
  const seats = r.seats as Record<string, unknown>;
  if (!isSeatStatus(seats.black) || !isSeatStatus(seats.white)) return false;
  return Array.isArray(r.rematch) && r.rematch.every(isValidPieceColor);
}

// XSS対策：HTML特殊文字をエスケープ
export function escapeHtml(str: string): string {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
