import * as fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { GameMode, GameState, Piece, PieceColor } from '../../src/types'
import { EMPTY_BOARD, evaluate, generateMoves, getBestMove, hasFive, play, toIndex, type Board, type Side } from '../../src/utils/aiUtils'
import { addCoords } from '../../src/utils/hexUtils'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { boardOf, nextStates, placedState, playedGame } from '../support/boards'

const toBoard = (pieces: Piece[], me: PieceColor): Board => {
  const board = EMPTY_BOARD.slice()
  for (const p of pieces) board[toIndex(p.position)] = p.color === me ? 1 : -1
  return board
}

test('CPU が考える手と、正規のルールで指せる手は、着手後の盤がすべて一致する', async () => {
  const compare = (state: GameState) => {
    if (state.winner) return
    const me = state.currentTurn
    const byRules = new Set(nextStates(state).map(m => toBoard(m.next.pieces, me).join()))
    const start = toBoard(state.pieces, me)
    const byCpu = generateMoves(start, 1).map(m => play(start, m).join())
    expect(new Set(byCpu)).toEqual(byRules)
    expect(byCpu).toHaveLength(byRules.size)
  }
  await fc.assert(fc.property(playedGame(30), states => states.forEach(compare)), { numRuns: 30 })
  await fc.assert(fc.property(fc.oneof(placedState('wrestle', 9, 14), placedState('lineup', 1, 14)), compare), { numRuns: 200 })
})

const WIN = 100000

// 枝刈りも並べ替えもしない、ただの総当たり
function naive(board: Board, side: Side, depth: number, mode: GameMode, quiet: number): number {
  const other = -side as Side
  if (mode === 'lineup') {
    if (hasFive(board, other)) return -WIN - depth
    if (hasFive(board, side)) return WIN + depth
  } else if (board.filter(c => c === side).length <= 8) return -WIN - depth
  if (quiet >= 150) return 0
  if (depth === 0) return evaluate(board, side, mode)
  const scores = generateMoves(board, side)
    .map(m => -naive(play(board, m), other, depth - 1, mode, m.pushesOut ? 0 : quiet + 1))
  return scores.length > 0 ? Math.max(...scores) : 0
}

const quietMoves = fc.oneof(fc.constant(0), fc.integer({ min: 146, max: 149 }))

// でたらめな局面にはほとんど出てこない形
const lineup = (turn: PieceColor, black: number[][], white: number[][]): GameState =>
  ({ ...createInitialGameState('lineup', turn), pieces: boardOf(black, white) })
const RARE: [GameState, number][] = [
  // 白が (-1,2) を上へ動かすと、黒を押して5個並べてしまう
  [lineup('white', [[0, 0], [1, 0], [2, 0], [3, 0], [-1, 1]], [[-1, 2], [-1, 3]]), 0],
  // 黒が (2,1) を (3,1) へ動かすと、白は動けるコマが無くなって引き分けになる
  [lineup('black', [[3, 0], [4, -1], [2, 1]], [[4, 0]]), 0],
]

test.each([['normal', 2, 40], ['hard', 3, 6]] as const)('%s の CPU は、総当たりと同じ値の手を選ぶ', async (difficulty, maxDepth, numRuns) => {
  vi.spyOn(performance, 'now').mockReturnValue(0) // 時間切れにしない
  await fc.assert(fc.property(fc.oneof(placedState('wrestle', 9, 10), placedState('lineup', 3, 6)), quietMoves, (state, quiet) => {
    const me = state.currentTurn
    const start = toBoard(state.pieces, me)
    const chosen = getBestMove(state.pieces, me, difficulty, state.gameMode, quiet)
    const moves = generateMoves(start, 1)
    if (!chosen) return expect(moves).toEqual([])
    const piece = state.pieces.find(p => p.id === chosen.pieceId)!
    const after = applyMove(state, piece.id, addCoords(piece.position, chosen.direction))!
    const chosenBoard = toBoard(after.pieces, me).join()

    // 本番と同じく、勝ちが見つかった深さで読むのをやめる
    for (let depth = 1; depth <= maxDepth; depth++) {
      const scored = moves.map(m => {
        const next = play(start, m)
        return { key: next.join(), score: -naive(next, -1, depth - 1, state.gameMode, m.pushesOut ? 0 : quiet + 1) }
      })
      const best = Math.max(...scored.map(s => s.score))
      if (best < WIN && depth < maxDepth) continue
      expect(scored.find(s => s.key === chosenBoard)!.score).toBe(best)
      return
    }
  }), { numRuns, examples: RARE })
})
