import type { Piece, PieceColor, HexCoord, Difficulty, GameMode } from '../types';
import { HEX_DIRECTIONS } from '../types';
import { generateBoardCells, hexDistance } from './hexUtils';
import { NO_PUSH_OUT_LIMIT, PUSH_OUT_TO_WIN } from './gameRules';

// CPU の思考（アルファベータ探索）。
// スマホでも固まらないよう、盤面を1次元配列で持ち、制限時間内で読めた深さまでの最善手を返す。
// 着手のルールは pushUtils の checkLinePush と同じ（server/tests/rules.test.ts で確認している）。

export type Side = 1 | -1;
export type Board = Int8Array; // 0: 空き / 1: 自分 / -1: 相手 / OFF: 盤外

const WIDTH = 11; // 半径4の盤 + 外周1マス
const OFF = 9;
const PIECES_PER_SIDE = 14;
const WIN = 100000;
const DRAW = 0;
const TIME_LIMIT_MS = 700;

export const toIndex = (c: HexCoord) => (c.r + 5) * WIDTH + c.q + 5;
const CELLS = generateBoardCells();
const CELL_INDEXES = CELLS.map(toIndex);
const DIRECTION_STEPS = HEX_DIRECTIONS.map(d => d.r * WIDTH + d.q);

const CENTER_VALUE = new Int8Array(WIDTH * WIDTH);
CELLS.forEach(c => {
  CENTER_VALUE[toIndex(c)] = 4 - hexDistance(c, { q: 0, r: 0 });
});

export const EMPTY_BOARD: Board = new Int8Array(WIDTH * WIDTH).fill(OFF);
CELL_INDEXES.forEach(i => { EMPTY_BOARD[i] = 0; });

// 5マスが一直線に並ぶ組み合わせ（整列モードの評価用）
const FIVE_LINES: number[][] = CELL_INDEXES.flatMap(start =>
  [DIRECTION_STEPS[0], DIRECTION_STEPS[1], DIRECTION_STEPS[5]]
    .map(step => [0, 1, 2, 3, 4].map(n => start + step * n))
    .filter(line => line.every(i => EMPTY_BOARD[i] === 0))
);
const LINE_VALUE = [0, 1, 6, 30, 140, 0];

export interface Move {
  rear: number; // 列の最後尾のマス
  step: number;
  length: number; // 動くコマ数（自分 + 相手。押し出されるコマも含む）
  pushesOut: boolean;
}

// 合法手を列挙する。同じ列のどのコマを選んでも結果は同じなので、最後尾のコマだけを調べる
export function generateMoves(board: Board, side: Side): Move[] {
  const pushOuts: Move[] = [];
  const pushes: Move[] = [];
  const steps: Move[] = [];
  for (const rear of CELL_INDEXES) {
    if (board[rear] !== side) continue;
    for (const step of DIRECTION_STEPS) {
      if (board[rear - step] === side) continue;
      let mine = 1;
      while (board[rear + step * mine] === side) mine++;
      let theirs = 0;
      while (board[rear + step * (mine + theirs)] === -side) theirs++;
      const beyond = board[rear + step * (mine + theirs)];
      const length = mine + theirs;
      if (theirs === 0) {
        if (beyond === 0) steps.push({ rear, step, length, pushesOut: false });
      } else if (mine > theirs) {
        if (beyond === OFF) pushOuts.push({ rear, step, length, pushesOut: true });
        else if (beyond === 0) pushes.push({ rear, step, length, pushesOut: false });
      }
    }
  }
  return pushOuts.concat(pushes, steps); // 有力な手から読むと枝刈りが効く
}

export function play(board: Board, move: Move): Board {
  const next = board.slice();
  for (let n = move.pushesOut ? move.length - 1 : move.length; n > 0; n--) {
    next[move.rear + move.step * n] = next[move.rear + move.step * (n - 1)];
  }
  next[move.rear] = 0;
  return next;
}

export function hasFive(board: Board, side: Side): boolean {
  return FIVE_LINES.some(line => line.every(i => board[i] === side));
}

// side から見た評価値
export function evaluate(board: Board, side: Side, gameMode: GameMode): number {
  let score = 0;
  for (const i of CELL_INDEXES) {
    const cell = board[i];
    // コマ数の差（最重要）と、中央に近いほど有利・端にいると押し出されやすいことを評価する
    if (cell !== 0) score += cell * side * (100 + CENTER_VALUE[i] * 5 - (CENTER_VALUE[i] === 0 ? 10 : 0));
  }
  if (gameMode === 'wrestle') return score;

  let lines = 0;
  for (const line of FIVE_LINES) {
    let mine = 0;
    let theirs = 0;
    for (const i of line) {
      if (board[i] === side) mine++;
      else if (board[i] === -side) theirs++;
    }
    if (theirs === 0) lines += LINE_VALUE[mine];
    else if (mine === 0) lines -= LINE_VALUE[theirs];
  }
  return lines + score / 5;
}

class TimeUp extends Error {}

function search(
  board: Board, side: Side, depth: number, alpha: number, beta: number,
  gameMode: GameMode, deadline: number,
  quiet: number // 押し出しが無いまま続いた手数
): number {
  const other = -side as Side;
  // 直前に動かしたのは相手（other）
  if (gameMode === 'lineup') {
    if (hasFive(board, other)) return -WIN - depth;
    if (hasFive(board, side)) return WIN + depth;
  } else {
    let mine = 0;
    for (const i of CELL_INDEXES) if (board[i] === side) mine++;
    if (mine <= PIECES_PER_SIDE - PUSH_OUT_TO_WIN) return -WIN - depth;
  }
  if (quiet >= NO_PUSH_OUT_LIMIT) return DRAW;
  if (depth === 0) return evaluate(board, side, gameMode);
  if (performance.now() > deadline) throw new TimeUp();

  let best = -Infinity;
  for (const move of generateMoves(board, side)) {
    const score = -search(
      play(board, move), other, depth - 1, -beta, -alpha, gameMode, deadline, move.pushesOut ? 0 : quiet + 1
    );
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best === -Infinity ? DRAW : best; // 動かせるコマが無ければ引き分け
}

const DEPTH: Record<Difficulty, number> = { easy: 1, normal: 2, hard: 3, expert: 4 };

function toResult(move: Move, pieces: Piece[]): { pieceId: string; direction: HexCoord } | null {
  const piece = pieces.find(p => toIndex(p.position) === move.rear);
  if (!piece) return null;
  return { pieceId: piece.id, direction: HEX_DIRECTIONS[DIRECTION_STEPS.indexOf(move.step)] };
}

const pickRandom = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

// 最善手を取得
export function getBestMove(
  pieces: Piece[],
  color: PieceColor,
  difficulty: Difficulty,
  gameMode: GameMode = 'wrestle',
  movesSincePushOut = 0
): { pieceId: string; direction: HexCoord } | null {
  const board = EMPTY_BOARD.slice();
  for (const p of pieces) board[toIndex(p.position)] = p.color === color ? 1 : -1;

  const moves = generateMoves(board, 1);
  if (moves.length === 0) return null;

  // かんたん: ランダム（勝てる手・押し出せる手は半分の確率で選ぶ）
  if (difficulty === 'easy') {
    const good = moves.filter(m => m.pushesOut || (gameMode === 'lineup' && hasFive(play(board, m), 1)));
    return toResult(pickRandom(good.length > 0 && Math.random() > 0.5 ? good : moves), pieces);
  }

  // 1手ずつ深く読む。制限時間を超えたら、読み終えた深さの結果を使う
  const deadline = performance.now() + TIME_LIMIT_MS;
  let ordered = moves;
  let bestMoves = [moves[0]];
  for (let depth = 1; depth <= DEPTH[difficulty]; depth++) {
    try {
      const scored: { move: Move; score: number }[] = [];
      let best = -Infinity;
      for (const move of ordered) {
        // 同点の手も正しく数えるため、窓を1だけ広げて読む
        const quiet = move.pushesOut ? 0 : movesSincePushOut + 1;
        const score = -search(play(board, move), -1, depth - 1, -Infinity, -(best - 1), gameMode, deadline, quiet);
        scored.push({ move, score });
        if (score > best) best = score;
      }
      bestMoves = scored.filter(s => s.score === best).map(s => s.move);
      ordered = scored.sort((a, b) => b.score - a.score).map(s => s.move);
      if (best >= WIN) break;
    } catch (e) {
      if (e instanceof TimeUp) break;
      throw e;
    }
  }
  return toResult(pickRandom(bestMoves), pieces);
}
