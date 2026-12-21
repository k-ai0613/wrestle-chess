import test from 'node:test';
import assert from 'node:assert/strict';
import { HEX_DIRECTIONS, type GameMode, type GameState } from '../../src/types';
import { applyMove, createInitialGameState } from '../../src/utils/gameRules';
import { checkLineup } from '../../src/utils/lineupUtils';
import { addCoords, coordToKey } from '../../src/utils/hexUtils';
import { getBestMove } from '../../src/utils/aiUtils';
import { isValidGameState } from '../../src/utils/validation';

const openings = (state: GameState) =>
  state.pieces.filter(p => p.color === state.currentTurn).flatMap(p =>
    HEX_DIRECTIONS.map(d => applyMove(state, p.id, addCoords(p.position, d))).filter(s => s !== null)
  );

for (const mode of ['wrestle', 'lineup'] as GameMode[]) {
  test(`${mode}: 初期配置は両者14個で重ならず、画面の検証も通る`, () => {
    const state = createInitialGameState(mode);
    for (const color of ['black', 'white']) assert.equal(state.pieces.filter(p => p.color === color).length, 14);
    assert.equal(new Set(state.pieces.map(p => coordToKey(p.position))).size, 28);
    assert.ok(isValidGameState(state));
  });

  test(`${mode}: 1手目では決着しない`, () => {
    const states = openings(createInitialGameState(mode));
    assert.ok(states.length > 0);
    assert.ok(states.every(s => s.winner === null));
  });

  test(`${mode}: CPUは合法手だけを返し、1手1秒以内に考え終わる`, () => {
    for (const difficulty of ['easy', 'normal', 'hard', 'expert'] as const) {
      let state = createInitialGameState(mode);
      for (let turn = 0; turn < 30 && !state.winner; turn++) {
        const start = performance.now();
        const move = getBestMove(state.pieces, state.currentTurn, difficulty, mode);
        assert.ok(performance.now() - start < 1000);
        assert.ok(move);
        const piece = state.pieces.find(p => p.id === move.pieceId)!;
        const next = applyMove(state, move.pieceId, addCoords(piece.position, move.direction));
        assert.ok(next, 'ルール違反の手');
        state = { ...state, ...next };
      }
    }
  });
}

test('整列モードの初期配置に、5個の並びがない', () => {
  const { pieces } = createInitialGameState('lineup');
  for (const color of ['black', 'white'] as const) assert.equal(checkLineup(pieces, color), false);
});

test('CPUは整列モードで、次の1手で5個並ぶなら必ず並べる', () => {
  const at = (color: 'black' | 'white', cells: number[][]) =>
    cells.map(([q, r], i) => ({ id: `${color}-${i}`, color, position: { q, r } }));
  const state: GameState = {
    ...createInitialGameState('lineup'),
    currentTurn: 'white',
    pieces: [...at('white', [[-2, 0], [-1, 0], [0, 0], [1, 0], [2, 1]]), ...at('black', [[0, -4], [4, -4]])],
  };
  for (const difficulty of ['normal', 'hard', 'expert'] as const) {
    const move = getBestMove(state.pieces, 'white', difficulty, 'lineup')!;
    const piece = state.pieces.find(p => p.id === move.pieceId)!;
    assert.equal(applyMove(state, move.pieceId, addCoords(piece.position, move.direction))?.winner, 'white');
  }
});

test('押し出しモードは6個目を押し出した時点で決着する', () => {
  const state: GameState = {
    ...createInitialGameState('wrestle'),
    whitePiecesOut: 5,
    pieces: [
      { id: 'black-0', color: 'black', position: { q: 2, r: 0 } },
      { id: 'black-1', color: 'black', position: { q: 3, r: 0 } },
      { id: 'white-0', color: 'white', position: { q: 4, r: 0 } },
    ],
  };
  const next = applyMove(state, 'black-0', { q: 3, r: 0 });
  assert.equal(next?.whitePiecesOut, 6);
  assert.equal(next?.winner, 'black');
  assert.equal(applyMove({ ...state, ...next! }, 'white-0', { q: 3, r: 0 }), null);
});
