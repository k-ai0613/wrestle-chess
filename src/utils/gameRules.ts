import type { GameMode, GameState, HexCoord, Piece, PieceColor } from '../types';
import { hexDistance } from './hexUtils';
import { checkLinePush, executePush } from './pushUtils';
import { checkLineup } from './lineupUtils';

// 画面（ローカル・CPU対戦）とオンライン対戦サーバーで共有するルール。
// 盤面の変更は必ずここを通し、クライアントとサーバーで判定がずれないようにする。

// 押し出しモードで、勝ちに必要な押し出し数
export const PUSH_OUT_TO_WIN = 6;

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
// CPU どうしの対戦で先手・後手の勝率がほぼ同じになった配置（24戦で黒13勝・白11勝、平均約33手）。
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

export function createInitialGameState(gameMode: GameMode = 'wrestle'): GameState {
  return {
    pieces: createInitialPieces(gameMode),
    currentTurn: 'black',
    blackPiecesOut: 0,
    whitePiecesOut: 0,
    gameMode,
    playMode: 'local',
    difficulty: 'normal',
    winner: null,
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

  let winner: PieceColor | null = null;
  if (state.gameMode === 'wrestle') {
    if (whitePiecesOut >= PUSH_OUT_TO_WIN) winner = 'black';
    else if (blackPiecesOut >= PUSH_OUT_TO_WIN) winner = 'white';
  } else if (checkLineup(pieces, mover)) {
    // 同時に両者が5個並んだときは、動かした側の勝ち
    winner = mover;
  } else if (checkLineup(pieces, opponent)) {
    winner = opponent;
  }

  return { pieces, currentTurn: opponent, blackPiecesOut, whitePiecesOut, gameMode: state.gameMode, winner };
}
