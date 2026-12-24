import * as fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import type { Difficulty, GameMode, GameState, Piece, PieceColor } from '../../src/types'
import { EMPTY_BOARD, evaluate, generateMoves, getBestMove, hasFive, play, toIndex, type Board, type Side } from '../../src/utils/aiUtils'
import { addCoords, coordToKey, hexDistance } from '../../src/utils/hexUtils'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { boardOf, CELLS, color, crowdedState, nextStates, placedState, playedGame } from '../support/boards'
import { DIRECTIONS, FIVES } from './referenceRules'

const toBoard = (pieces: Piece[], me: PieceColor): Board => {
  const board = EMPTY_BOARD.slice()
  for (const p of pieces) board[toIndex(p.position)] = p.color === me ? 1 : -1
  return board
}

test('CPU が考える自分の手と相手の手は、正規のルールで指せる手と、着手後の盤がすべて一致する', async () => {
  const compare = (state: GameState) => {
    if (state.winner) return
    const moves = nextStates(state)
    const [mover, rival]: PieceColor[] = state.currentTurn === 'black' ? ['black', 'white'] : ['white', 'black']
    for (const [side, me] of [[1, mover], [-1, rival]] as const) { // 盤の 1 は自分のコマ、-1 は相手のコマ
      const start = toBoard(state.pieces, me)
      const byRules = new Set(moves.map(m => toBoard(m.next.pieces, me).join()))
      const byCpu = generateMoves(start, side).map(m => play(start, m).join())
      expect(new Set(byCpu)).toEqual(byRules)
      expect(byCpu).toHaveLength(byRules.size)
    }
  }
  const placed = fc.oneof(placedState('wrestle', 9, 14), placedState('lineup', 1, 14), crowdedState, crowdedState)
  await fc.assert(fc.property(playedGame(30), states => states.forEach(compare)), { numRuns: 30 })
  await fc.assert(fc.property(placed, compare), { numRuns: 400 })
})

test('5個の並びは、盤の75通りのどれでも、どちらの側から見ても分かる', () => {
  expect(FIVES).toHaveLength(75)
  for (const line of FIVES) {
    const cells = line.map(key => key.split(',').map(Number))
    for (const [me, expected] of [['black', [true, false]], ['white', [false, true]]] as const) {
      const board = toBoard(boardOf(cells, []), me)
      expect([hasFive(board, 1), hasFive(board, -1)], line.join(' ')).toEqual(expected)
    }
    expect(hasFive(toBoard(boardOf(cells.slice(1), []), 'black'), 1)).toBe(false)
  }
})

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

// 局面の点数の参照実装。コマは1個100点で、中央に近いほど5点ずつ増え、盤の端では10点減る。
// 整列ではその5分の1に、片方の色だけがいる5マスの並びの点（個数に応じて 1・6・30・140）を足す。5個は勝ちなので別に扱う
const LINE_POINTS = [0, 1, 6, 30, 140, 0]
function points(pieces: Piece[], me: PieceColor, mode: GameMode): number {
  const colors = new Map(pieces.map(p => [coordToKey(p.position), p.color]))
  const total = sum(pieces.map(({ position, color }) => {
    const ring = hexDistance(position, { q: 0, r: 0 })
    return (color === me ? 1 : -1) * (ring === 4 ? 90 : 120 - ring * 5)
  }))
  if (mode === 'wrestle') return total
  return total / 5 + sum(FIVES.map(line => {
    const here = line.flatMap(key => colors.get(key) ?? [])
    const mine = here.filter(c => c === me).length
    if (mine === here.length) return LINE_POINTS[mine]
    return mine === 0 ? -LINE_POINTS[here.length] : 0
  }))
}

test('局面の点数は、別に書いた採点と、どちらの側から見ても一致する', async () => {
  await fc.assert(fc.property(fc.oneof(placedState('wrestle', 0, 14), placedState('lineup', 0, 14)), ({ pieces, gameMode }) => {
    const board = toBoard(pieces, 'black')
    expect(evaluate(board, 1, gameMode)).toBeCloseTo(points(pieces, 'black', gameMode))
    expect(evaluate(board, -1, gameMode)).toBeCloseTo(points(pieces, 'white', gameMode))
  }), { numRuns: 200 })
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

// 自分の番の盤で、それぞれの手を depth 手先まで総当たりで読んだ点。0 から引いて、-0 を作らない（toBe は 0 と区別する）
const scoreMoves = (start: Board, depth: number, mode: GameMode, quiet: number) =>
  generateMoves(start, 1).map(m => {
    const next = play(start, m)
    return { key: next.join(), score: 0 - naive(next, -1, depth - 1, mode, m.pushesOut ? 0 : quiet + 1) }
  })

// CPU が選んだ手を指した後の盤
function choose(state: GameState, difficulty: Difficulty, quiet: number): string | null {
  const me = state.currentTurn
  const chosen = getBestMove(state.pieces, me, difficulty, state.gameMode, quiet)
  if (!chosen) return null
  const piece = state.pieces.find(p => p.id === chosen.pieceId)!
  return toBoard(applyMove(state, piece.id, addCoords(piece.position, chosen.direction))!.pieces, me).join()
}

type Cell = [number, number]
const isOnBoard = ([q, r]: Cell) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 4
const step = ([q, r]: Cell, [dq, dr]: number[], n: number): Cell => [q + dq * n, r + dr * n]
const shuffled = fc.shuffledSubarray(CELLS.map(({ q, r }): Cell => [q, r]), { minLength: CELLS.length })
const without = (cells: Cell[], used: Cell[]) => cells.filter(c => !used.some(u => u.join() === c.join()))

// 片方があと1手で5個並ぶ局面: 4個並んでいて、空いた1マスの隣に5個目がいる
const almostFive = fc.tuple(fc.constantFrom(...FIVES), fc.nat(4), fc.nat(), shuffled, fc.integer({ min: 1, max: 4 }), color, color)
  .map(([keys, hole, pick, cells, count, owner, turn]): GameState => {
    const line = keys.map(key => key.split(',').map(Number) as Cell)
    const beside = without(DIRECTIONS.map(d => step(line[hole], d, 1)).filter(isOnBoard), line)
    const mine = [...line.filter((_, i) => i !== hole), beside[pick % beside.length]]
    const theirs = without(cells, [...line, ...mine]).slice(0, count)
    return { ...createInitialGameState('lineup', turn), pieces: owner === 'black' ? boardOf(mine, theirs) : boardOf(theirs, mine) }
  })

// 両方が、次に押し出されそうなコマを持つ局面。残りが9個の側は、押し出されると負ける
const threats = CELLS.flatMap(({ q, r }) => DIRECTIONS.filter(d => !isOnBoard(step([q, r], d, 1)))
  .map(d => [0, -1, -2].map(n => step([q, r], d, n))))
const bothThreatened = fc.tuple(fc.constantFrom(...threats), fc.constantFrom(...threats), shuffled, fc.integer({ min: 9, max: 10 }), fc.integer({ min: 9, max: 10 }), color)
  .filter(([a, b]) => without(a, b).length === 3)
  .map(([[blackEdge, ...whites], [whiteEdge, ...blacks], cells, black, white, turn]): GameState => {
    const rest = without(cells, [blackEdge, ...whites, whiteEdge, ...blacks])
    return {
      ...createInitialGameState('wrestle', turn),
      pieces: boardOf([blackEdge, ...blacks, ...rest.slice(0, black - 3)], [whiteEdge, ...whites, ...rest.slice(black - 3, black + white - 6)]),
      blackPiecesOut: 14 - black,
      whitePiecesOut: 14 - white,
    }
  })

const quietMoves = fc.oneof(fc.constant(0), fc.integer({ min: 146, max: 149 }))

// でたらめな局面にはほとんど出てこない形
const lineup = (turn: PieceColor, black: number[][], white: number[][]): GameState =>
  ({ ...createInitialGameState('lineup', turn), pieces: boardOf(black, white) })
const RARE: [GameState, number][] = [
  // 次の手で150手になる。2手先までなら、押し出す手はちょうど0点、ほかの手は引き分けの -0 点で、どれを選んでも正しい
  [{
    ...createInitialGameState('wrestle', 'black'), blackPiecesOut: 4, whitePiecesOut: 4,
    pieces: boardOf(
      [[-4, 0], [4, -3], [4, -2], [0, 0], [1, 3], [0, 1], [-1, 0], [-4, 4], [0, 2], [4, 0]],
      [[4, -4], [-4, 1], [-4, 2], [1, 2], [-3, 3], [0, -2], [-1, 4], [-2, 1], [3, -2], [0, 3]],
    ),
  }, 149],
  // 白が (-1,2) を上へ動かすと、黒を押して5個並べてしまう
  [lineup('white', [[0, 0], [1, 0], [2, 0], [3, 0], [-1, 1]], [[-1, 2], [-1, 3]]), 0],
  // 黒が (2,1) を (3,1) へ動かすと、白は動けるコマが無くなって引き分けになる
  [lineup('black', [[3, 0], [4, -1], [2, 1]], [[4, 0]]), 0],
]

const small = fc.oneof(placedState('lineup', 2, 3), almostFive)
const any = fc.oneof(placedState('wrestle', 9, 10), placedState('lineup', 3, 6), almostFive, bothThreatened)

test.each([
  ['normal', 2, 300, any], ['hard', 3, 60, any], ['expert', 4, 12, small], // 4手先の総当たりは、コマが多いと終わらない
] as const)('%s の CPU は、%i手先までの総当たりと同じ値の手を選ぶ', async (difficulty, maxDepth, numRuns, positions) => {
  vi.spyOn(performance, 'now').mockReturnValue(0) // 時間切れにしない
  await fc.assert(fc.property(positions, quietMoves, (state, quiet) => {
    const start = toBoard(state.pieces, state.currentTurn)
    const chosen = choose(state, difficulty, quiet)
    if (!chosen) return expect(generateMoves(start, 1)).toEqual([])

    // 本番と同じく、勝ちが見つかった深さで読むのをやめる
    for (let depth = 1; depth <= maxDepth; depth++) {
      const scored = scoreMoves(start, depth, state.gameMode, quiet)
      const best = Math.max(...scored.map(s => s.score))
      if (best < WIN && depth < maxDepth) continue
      expect(scored.find(s => s.key === chosen)!.score).toBe(best)
      return
    }
  }), { numRuns, examples: RARE })
})

test('押し出しでも、expert の CPU は4手先まで読む', () => {
  vi.spyOn(performance, 'now').mockReturnValue(0) // 時間切れにしない
  // 3手先までと4手先までで、いちばんよい手が違う局面
  const state: GameState = {
    ...createInitialGameState('wrestle', 'white'), blackPiecesOut: 5, whitePiecesOut: 5,
    pieces: boardOf(
      [[1, -1], [1, -2], [1, 1], [-1, -1], [-1, 4], [0, -3], [3, -1], [-2, -1], [2, -1]],
      [[-1, -3], [-4, 1], [-2, 3], [0, 4], [0, -2], [-2, 0], [-4, 0], [4, -2], [0, -1]],
    ),
  }
  const bestAt = (depth: number) => {
    const scored = scoreMoves(toBoard(state.pieces, 'white'), depth, 'wrestle', 0)
    const best = Math.max(...scored.map(s => s.score))
    return scored.filter(s => s.score === best).map(s => s.key)
  }
  const chosen = choose(state, 'expert', 0)
  expect(bestAt(4)).toContain(chosen)
  expect(bestAt(3)).not.toContain(chosen)
})

test('枝刈りが効いていて、読む局面は総当たりの半分より少ない', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0) // 手を広げる局面ごとに1回呼ばれる
  const { pieces } = createInitialGameState('wrestle')
  getBestMove(pieces, 'black', 'hard')
  const start = toBoard(pieces, 'black')
  const moves = generateMoves(start, 1)
  const replies = sum(moves.map(m => generateMoves(play(start, m), -1).length))
  expect(now.mock.calls.length).toBeLessThan((moves.length + replies) / 2)
})
