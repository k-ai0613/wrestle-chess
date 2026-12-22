import test from 'node:test';
import assert from 'node:assert/strict';
import { HEX_DIRECTIONS, type GameMode, type GameState, type PieceColor } from '../../src/types';
import { NO_PUSH_OUT_LIMIT, applyMove, createInitialGameState } from '../../src/utils/gameRules';
import { getPushMoveCoords, getSelectableMoves } from '../../src/utils/pushUtils';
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

const pieceAt = (color: 'black' | 'white', i: number, q: number, r: number) =>
  ({ id: `${color}-${i}`, color, position: { q, r } });

test('押し出しが無いまま規定の手数が続くと引き分けになり、押し出すと数え直す', () => {
  const state: GameState = {
    ...createInitialGameState('wrestle'),
    movesSincePushOut: NO_PUSH_OUT_LIMIT - 1,
    pieces: [pieceAt('black', 0, 2, 0), pieceAt('black', 1, 3, 0), pieceAt('white', 0, 4, 0), pieceAt('white', 1, 0, 0)],
  };
  const quiet = applyMove(state, 'black-0', { q: 2, r: 1 })!;
  assert.equal(quiet.winner, 'draw');
  assert.equal(quiet.endReason, 'noProgress');
  assert.ok(isValidGameState({ ...state, ...quiet }));

  const pushed = applyMove(state, 'black-1', { q: 4, r: 0 })!;
  assert.equal(pushed.winner, null);
  assert.equal(pushed.movesSincePushOut, 0);
});

test('次の人に動かせるコマが無ければ引き分けになる', () => {
  const state: GameState = {
    ...createInitialGameState('lineup'),
    pieces: [pieceAt('black', 0, 2, 0), pieceAt('black', 1, 3, 0), pieceAt('white', 0, 4, 0)],
  };
  const next = applyMove(state, 'black-1', { q: 4, r: 0 })!;
  assert.equal(next.winner, 'draw');
  assert.equal(next.endReason, 'noMoves');
});

test('コマが残っていても、どれも動かせなければ引き分けになる', () => {
  const state: GameState = {
    ...createInitialGameState('wrestle'),
    pieces: [
      pieceAt('white', 0, 4, 0),
      pieceAt('black', 0, 3, 0), pieceAt('black', 1, 3, 1), pieceAt('black', 2, 3, -1),
    ],
  };
  const next = applyMove(state, 'black-2', { q: 4, r: -1 })!;
  assert.equal(next.winner, 'draw');
  assert.equal(next.endReason, 'noMoves');
});

test('CPUは、押し出しても次に負ける局面では、引き分けになる手を選ぶ', () => {
  const at = (color: PieceColor, cells: [number, number][]) => cells.map(([q, r], i) => pieceAt(color, i, q, r));
  const state: GameState = {
    ...createInitialGameState('wrestle', 'white'),
    // 白はあと1個で負け。端の3個が狙われていて、全部は守れない。左端の黒は押し出せる
    pieces: [
      ...at('white', [[0, -4], [0, 4], [4, 0], [-2, 0], [-3, 0], [-1, -1], [-1, 2], [1, -1], [1, 1]]),
      ...at('black', [[0, -3], [0, -2], [0, 3], [0, 2], [3, 0], [2, 0], [-4, 0], [4, -4], [4, -3], [3, -4]]),
    ],
    whitePiecesOut: 5,
    blackPiecesOut: 4,
    movesSincePushOut: NO_PUSH_OUT_LIMIT - 1,
  };
  for (let i = 0; i < 200; i++) {
    const move = getBestMove(state.pieces, 'white', 'normal', 'wrestle', state.movesSincePushOut)!;
    const from = state.pieces.find(p => p.id === move.pieceId)!.position;
    const next = applyMove(state, move.pieceId, { q: from.q + move.direction.q, r: from.r + move.direction.r })!;
    assert.equal(next.winner, 'draw');
  }
});

test('CPUは、引き分けが近くても、次に押し出されるコマを逃がす', () => {
  const at = (color: PieceColor, cells: [number, number][]) => cells.map(([q, r], i) => pieceAt(color, i, q, r));
  const state: GameState = {
    ...createInitialGameState('wrestle', 'white'),
    // 右端の白だけが狙われている。押し出されると手数を数え直すので、引き分けにならず不利になる
    pieces: [
      ...at('white', [[4, 0], [-3, 0], [-3, 1], [-2, 0], [-2, 1], [-4, 1], [-4, 2], [-3, 2], [-2, -1], [-1, -1]]),
      ...at('black', [[2, 0], [3, 0], [0, 3], [0, 4], [1, 2], [1, 3], [0, 2], [-1, 4], [-1, 3], [2, 2], [-2, 4], [0, 1]]),
    ],
    whitePiecesOut: 4,
    blackPiecesOut: 2,
    movesSincePushOut: NO_PUSH_OUT_LIMIT - 2,
  };
  for (let i = 0; i < 20; i++) {
    const move = getBestMove(state.pieces, 'white', 'normal', 'wrestle', state.movesSincePushOut)!;
    const from = state.pieces.find(p => p.id === move.pieceId)!.position;
    const next = { ...state, ...applyMove(state, move.pieceId, addCoords(from, move.direction))! };
    assert.ok(openings(next).every(reply => reply.whitePiecesOut === state.whitePiecesOut));
  }
});

test('CPUは、動かせるコマが無ければ手を返さない', () => {
  const pieces = [
    pieceAt('white', 0, 4, 0),
    pieceAt('black', 0, 3, 0), pieceAt('black', 1, 3, 1), pieceAt('black', 2, 4, -1),
  ];
  for (const difficulty of ['easy', 'normal', 'hard', 'expert'] as const) {
    for (const mode of ['wrestle', 'lineup'] as const) assert.equal(getBestMove(pieces, 'white', difficulty, mode), null);
  }
});

test('直前に動いたマス（元の場所と移動先）が分かる', () => {
  const next = applyMove(createInitialGameState('wrestle'), 'black-13', { q: 2, r: -1 })!;
  const moved = new Set(next.lastMoved.map(coordToKey));
  assert.ok(moved.has('2,-1'));
  assert.equal(moved.size, next.lastMoved.length);
  assert.ok(next.lastMoved.some(c => !next.pieces.some(p => coordToKey(p.position) === coordToKey(c))));
});

test('自分のコマのマスは移動先に出さない。それでも打てる手は減らない', () => {
  let state = createInitialGameState('wrestle');
  for (let turn = 0; turn < 60 && !state.winner; turn++) {
    const boards = (own: boolean) => new Set(state.pieces.filter(p => p.color === state.currentTurn).flatMap(p =>
      (own ? getPushMoveCoords(p, state.pieces) : getSelectableMoves(p, state.pieces))
        .map(to => JSON.stringify(applyMove(state, p.id, to)!.pieces))
    ));
    assert.deepEqual(boards(false), boards(true));
    for (const p of state.pieces) for (const to of getSelectableMoves(p, state.pieces)) {
      assert.ok(!state.pieces.some(o => o.color === p.color && coordToKey(o.position) === coordToKey(to)));
    }
    const move = getBestMove(state.pieces, state.currentTurn, 'easy', 'wrestle')!;
    const piece = state.pieces.find(p => p.id === move.pieceId)!;
    state = { ...state, ...applyMove(state, move.pieceId, addCoords(piece.position, move.direction))! };
  }
});
