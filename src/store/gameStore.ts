import { create } from 'zustand';
import type { GameState, Piece, HexCoord, GameMode, PlayMode, Difficulty } from '../types';
import { coordEquals, addCoords } from '../utils/hexUtils';
import { getSelectableMoves } from '../utils/pushUtils';
import { applyMove, createInitialGameState, createInitialPieces } from '../utils/gameRules';
import { getBestMove } from '../utils/aiUtils';

interface GameStore extends GameState {
  selectPiece: (pieceId: string) => void;
  clearSelection: () => void;
  movePieces: (to: HexCoord) => void;
  resetGame: () => void;
  setGameMode: (mode: GameMode) => void;
  setPlayMode: (mode: PlayMode) => void;
  setDifficulty: (diff: Difficulty) => void;
  startCpuGame: (difficulty: Difficulty) => void;
  makeCpuMove: () => void;
  getPieceAt: (coord: HexCoord) => Piece | undefined;
  getSelectedPieces: () => Piece[];
  getValidMoves: () => HexCoord[];
}

const initialState: GameState = createInitialGameState('wrestle');

export const useGameStore = create<GameStore>((set, get) => ({
  ...initialState,

  selectPiece: (pieceId: string) => {
    const { pieces, currentTurn, playMode, winner } = get();

    // ゲーム終了時は選択不可
    if (winner) return;

    // pieceId形式検証
    if (typeof pieceId !== 'string' || !/^(black|white)-\d+$/.test(pieceId)) return;

    const piece = pieces.find(p => p.id === pieceId);

    // CPUモードで白のターンなら選択不可
    if (playMode === 'cpu' && currentTurn === 'white') return;

    if (!piece || piece.color !== currentTurn) return;
    set({ selectedPieceIds: [pieceId] });
  },

  clearSelection: () => {
    set({ selectedPieceIds: [] });
  },

  movePieces: (to: HexCoord) => {
    const state = get();
    if (state.selectedPieceIds.length === 0) return;

    const next = applyMove(state, state.selectedPieceIds[0], to);
    if (next) set({ ...next, selectedPieceIds: [] });
  },

  makeCpuMove: () => {
    const state = get();
    if (state.winner || state.currentTurn !== 'white') return;

    const move = getBestMove(state.pieces, 'white', state.difficulty, state.gameMode, state.movesSincePushOut);
    const piece = move && state.pieces.find(p => p.id === move.pieceId);
    if (!move || !piece) return;

    const next = applyMove(state, move.pieceId, addCoords(piece.position, move.direction));
    if (next) set({ ...next, selectedPieceIds: [] });
  },

  resetGame: () => {
    const { gameMode, playMode, difficulty } = get();
    set({
      ...initialState,
      pieces: createInitialPieces(gameMode),
      gameMode,
      playMode,
      difficulty,
    });
  },

  setGameMode: (mode: GameMode) => {
    const { playMode, difficulty } = get();
    set({
      ...initialState,
      pieces: createInitialPieces(mode),
      gameMode: mode,
      playMode,
      difficulty,
    });
  },

  setPlayMode: (mode: PlayMode) => {
    set({ playMode: mode });
  },

  setDifficulty: (diff: Difficulty) => {
    set({ difficulty: diff });
  },

  startCpuGame: (difficulty: Difficulty) => {
    const { gameMode } = get();
    set({
      ...initialState,
      pieces: createInitialPieces(gameMode),
      gameMode,
      playMode: 'cpu',
      difficulty,
    });
  },

  getPieceAt: (coord: HexCoord) => {
    const { pieces } = get();
    return pieces.find(p => coordEquals(p.position, coord));
  },

  getSelectedPieces: () => {
    const { pieces, selectedPieceIds } = get();
    return pieces.filter(p => selectedPieceIds.includes(p.id));
  },

  getValidMoves: () => {
    const { pieces, selectedPieceIds } = get();
    if (selectedPieceIds.length === 0) return [];

    const selectedPiece = pieces.find(p => p.id === selectedPieceIds[0]);
    if (!selectedPiece) return [];

    return getSelectableMoves(selectedPiece, pieces);
  },
}));
