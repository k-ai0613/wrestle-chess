import type { EndReason, GameMode, GameState, HexCoord, Piece, PieceColor } from '../types';
import { coordToKey, hexDistance } from './hexUtils';
import { checkLinePush, executePush, getValidPushDirections } from './pushUtils';
import { checkLineup } from './lineupUtils';

// 画面（ローカル・CPU対戦）とオンライン対戦サーバーで共有するルール。
// 盤面の変更は必ずここを通し、クライアントとサーバーで判定がずれないようにする。

// 押し出しモードで、勝ちに必要な押し出し数
export const PUSH_OUT_TO_WIN = 6;

// 押し出しが無いまま両者あわせてこの手数が続いたら引き分け。
// CPU どうしの対戦で、決着した対局のうちこの手数を超える空白があったのは「ふつう」の押し出しで7.6%、
// エキスパートで4.5%（22局だけの測定）、整列で0%。決着しなかった対局は割合に入れていない。
// 人どうしの対局では測っていない
export const NO_PUSH_OUT_LIMIT = 150;

const CENTER: HexCoord = { q: 0, r: 0 };

// 押し出しモードの黒の初期配置（白は点対称）
function wrestleBlackStart(): HexCoord[] {
  const cells: HexCoord[] = [];
  for (let q = 0; q <= 4; q++) cells.push({ q, r: -4 });
  for (let q = -1; q <= 4; q++) cells.push({ q, r: -3 });
  for (let q = 0; q <= 2; q++) cells.push({ q, r: -2 });
  return cells;
}

// 整列モードの黒の初期配置（白は点対称）。
// 押し出しモードの配置は最初から5個並んでいて1手目で決着してしまうため、専用の配置を使う。
// CPU どうしの対戦では先手が有利（黒の勝率は「ふつう」どうし760戦で66%、「むずかしい」どうし67戦で66%）。
// オンラインの再戦で先手を入れ替えて補う。
const LINEUP_BLACK_START: [number, number][] = [
  [1, -4], [3, -4],
  [-1, -3], [1, -3], [2, -3], [4, -3],
  [-3, -1], [4, -1],
  [-4, 2], [2, 2],
  [-3, 3], [0, 3],
  [-4, 4], [0, 4],
];

export function createInitialPieces(gameMode: GameMode = 'wrestle'): Piece[] {
  const black = gameMode === 'lineup'
    ? LINEUP_BLACK_START.map(([q, r]) => ({ q, r }))
    : wrestleBlackStart();
  return [
    ...black.map((position, i): Piece => ({ id: `black-${i}`, color: 'black', position })),
    ...black.map((c, i): Piece => ({ id: `white-${i}`, color: 'white', position: { q: 0 - c.q, r: 0 - c.r } })),
  ];
}

export function createInitialGameState(gameMode: GameMode = 'wrestle', firstTurn: PieceColor = 'black'): GameState {
  return {
    pieces: createInitialPieces(gameMode),
    currentTurn: firstTurn,
    blackPiecesOut: 0,
    whitePiecesOut: 0,
    gameMode,
    playMode: 'local',
    difficulty: 'normal',
    winner: null,
    endReason: null,
    movesSincePushOut: 0,
    lastMoved: [],
    selectedPieceIds: [],
  };
}

export function isValidBoardPosition(coord: HexCoord): boolean {
  return hexDistance(coord, CENTER) <= 4;
}

function isValidDirection(direction: HexCoord): boolean {
  return hexDistance(direction, CENTER) === 1;
}

type Playable = Pick<
  GameState,
  'pieces' | 'currentTurn' | 'blackPiecesOut' | 'whitePiecesOut' | 'gameMode' | 'winner'
  | 'endReason' | 'movesSincePushOut' | 'lastMoved'
>;

// 手番の色のコマ pieceId を、隣の to へ動かす。ルール上動かせなければ null
export function applyMove(state: Playable, pieceId: string, to: HexCoord): Playable | null {
  if (state.winner || !isValidBoardPosition(to)) return null;

  const piece = state.pieces.find(p => p.id === pieceId);
  if (!piece || piece.color !== state.currentTurn) return null;

  const direction = { q: to.q - piece.position.q, r: to.r - piece.position.r };
  if (!isValidDirection(direction)) return null;

  const push = checkLinePush(piece, direction, state.pieces);
  if (!push.canPush) return null;

  const pieces = executePush(push, state.pieces).pieces;
  const out = (color: PieceColor) => push.pushedOutPieces.filter(p => p.color === color).length;
  const blackPiecesOut = state.blackPiecesOut + out('black');
  const whitePiecesOut = state.whitePiecesOut + out('white');
  const mover = state.currentTurn;
  const opponent: PieceColor = mover === 'black' ? 'white' : 'black';

  const movesSincePushOut = push.pushedOutPieces.length > 0 ? 0 : state.movesSincePushOut + 1;

  let winner: Playable['winner'] = null;
  let endReason: EndReason | null = null;
  if (state.gameMode === 'wrestle') {
    if (whitePiecesOut >= PUSH_OUT_TO_WIN) winner = 'black';
    else if (blackPiecesOut >= PUSH_OUT_TO_WIN) winner = 'white';
  } else if (checkLineup(pieces, mover)) {
    // 同時に両者が5個並んだときは、動かした側の勝ち
    winner = mover;
  } else if (checkLineup(pieces, opponent)) {
    winner = opponent;
  }

  if (!winner && !pieces.some(p => p.color === opponent && getValidPushDirections(p, pieces).length > 0)) {
    winner = 'draw';
    endReason = 'noMoves';
  } else if (!winner && movesSincePushOut >= NO_PUSH_OUT_LIMIT) {
    winner = 'draw';
    endReason = 'noProgress';
  }

  const moved = state.pieces.filter(p => push.newPositions.has(p.id)).map(p => p.position);
  const lastMoved = [...new Map([...moved, ...push.newPositions.values()].map(c => [coordToKey(c), c])).values()];

  return {
    pieces, currentTurn: opponent, blackPiecesOut, whitePiecesOut, gameMode: state.gameMode,
    winner, endReason, movesSincePushOut, lastMoved,
  };
}
