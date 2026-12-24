import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import type { GameMode, GameState, Piece, PieceColor } from '../../src/types'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { coordToKey, hexDistance } from '../../src/utils/hexUtils'
import { boardOf as piecesOf, CELLS, crowdedState, pieceAt, placedState, playedGame } from '../support/boards'
import { DIRECTIONS, referenceMove, type RefResult, type RefState } from './referenceRules'

const boardOf = (state: Pick<GameState, 'pieces'>) =>
  Object.fromEntries(state.pieces.map(p => [coordToKey(p.position), p.id]))

const toReference = (state: GameState): RefState => ({
  board: boardOf(state), turn: state.currentTurn, mode: state.gameMode, quiet: state.movesSincePushOut,
  out: { black: state.blackPiecesOut, white: state.whitePiecesOut },
})

// 1手について、できるかどうかと、結果が同じかを比べる。戻り値は参照実装の結果
function compareMove(state: GameState, reference: RefState, piece: Piece, [dq, dr]: number[]) {
  const actual = applyMove(state, piece.id, { q: piece.position.q + dq, r: piece.position.r + dr })
  const expected = referenceMove(reference, coordToKey(piece.position), [dq, dr])
  expect(actual && {
    board: boardOf(actual), turn: actual.currentTurn, mode: actual.gameMode, quiet: actual.movesSincePushOut,
    out: { black: actual.blackPiecesOut, white: actual.whitePiecesOut },
    winner: actual.winner, reason: actual.endReason, touched: actual.lastMoved.map(coordToKey).sort(),
    pushed: expected?.pushed, // 内訳を数えるためのもので、本番の結果には無い
  }).toEqual(expected && { ...expected, touched: expected.touched.sort() })
  return expected
}

const compareAll = (state: GameState) => {
  if (state.winner) return []
  const reference = toReference(state)
  return state.pieces.flatMap(piece => DIRECTIONS.map(direction => compareMove(state, reference, piece, direction)))
}

test('1列に並んだ自分の1〜5個で、続く相手の0〜4個を押す手は、盤のどこでも、どの向きでも、参照実装と一致する', () => {
  let count = 0
  for (const start of CELLS) {
    for (const [dq, dr] of DIRECTIONS) {
      const line = Array.from({ length: 9 }, (_, n) => ({ q: start.q + dq * n, r: start.r + dr * n }))
        .filter(cell => hexDistance(cell, { q: 0, r: 0 }) <= 4)
      for (let mine = 1; mine <= 5; mine++) {
        for (let theirs = 0; theirs <= 4 && mine + theirs <= line.length; theirs++) {
          const pieces = line.slice(0, mine + theirs).map(({ q, r }, i) => pieceAt(i < mine ? 'black' : 'white', i, q, r))
          const state = { ...createInitialGameState('wrestle'), pieces }
          compareMove(state, toReference(state), pieces[0], [dq, dr])
          count++
        }
      }
    }
  }
  expect(count).toBeGreaterThan(3000)
})

// でたらめな局面には、まれにしか出てこない場面
const CORNER = [[3, 0], [4, -1], [2, 1]] // (2,1) を (3,1) へ動かすと、角の (4,0) が囲まれる
const FIVE = [[0, 0], [-3, 1], [-2, 1], [-1, 1], [1, 1]] // (0,0) が (0,1) へ動くと、5個並ぶ
test.each<[string, GameMode, PieceColor, number[][], number[][], Partial<RefResult>]>([
  ['角の1個が囲まれて動けない', 'lineup', 'black', CORNER, [[4, 0]], { winner: 'draw', reason: 'noMoves' }],
  ['黒と白を入れ替えて、反対の角で動けない', 'wrestle', 'white', [[-4, 0]], [[-3, 0], [-4, 1], [-2, -1]], { winner: 'draw', reason: 'noMoves' }],
  ['離れた2個が、どちらも囲まれて動けない', 'lineup', 'black', [...CORNER, [-3, 0], [-4, 1], [-3, -1]], [[4, 0], [-4, 0]], { winner: 'draw', reason: 'noMoves' }],
  ['押して相手の5個を並べる', 'lineup', 'black', [[0, -2], [0, -1]], FIVE, { winner: 'white', reason: null }],
  ['押して両方の5個が並ぶ', 'lineup', 'black', [[0, -2], [0, -1], [1, 0], [2, 0], [3, 0], [4, 0]], FIVE, { winner: 'black', reason: null }],
])('%s手がある局面でも、正規のルールと参照実装の結果が一致する', (_, mode, turn, black, white, expected) => {
  const results = compareAll({ ...createInitialGameState(mode, turn), pieces: piecesOf(black, white) })
  expect(results).toContainEqual(expect.objectContaining(expected))
})

test('でたらめな局面のどの手でも、正規のルールと参照実装の結果が一致する', async () => {
  // 比べた手の内訳。どの場面も出てきたことを最後に確かめる
  const seen = { illegal: 0, push1: 0, push2: 0, fallen: 0, winByMover: 0, winByRival: 0, noMoves: 0, noProgress: 0 }
  const placed = fc.oneof(placedState('wrestle', 9, 14), placedState('lineup', 1, 14), crowdedState, crowdedState)
  await fc.assert(fc.property(placed, fc.constantFrom(0, 0, 0, 148, 149), (state, movesSincePushOut) => {
    for (const result of compareAll({ ...state, movesSincePushOut })) {
      if (!result) seen.illegal++
      if (result?.pushed === 1) seen.push1++
      if (result?.pushed === 2) seen.push2++
      if (result?.quiet === 0) seen.fallen++
      if (result?.reason) seen[result.reason]++
      else if (result?.winner) seen[result.winner === state.currentTurn ? 'winByMover' : 'winByRival']++
    }
  }), { numRuns: 800 }) // いちばん珍しい noMoves でも、1件も出ないのは約4,000万回に1回
  expect(Object.values(seen), JSON.stringify(seen)).not.toContain(0)
})

test('初期配置から進めた対局のどの局面でも、正規のルールと参照実装の結果が一致する', async () => {
  await fc.assert(fc.property(playedGame(40), states => { states.forEach(compareAll) }), { numRuns: 20 })
})
