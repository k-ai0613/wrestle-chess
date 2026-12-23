import * as fc from 'fast-check'
import { HEX_DIRECTIONS, type GameMode, type GameState, type HexCoord, type Piece, type PieceColor } from '../../src/types'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { addCoords, generateBoardCells, hexDistance } from '../../src/utils/hexUtils'

export const CELLS = generateBoardCells()

export const pieceAt = (color: PieceColor, i: number, q: number, r: number): Piece =>
  ({ id: `${color}-${i}`, color, position: { q, r } })

export const boardOf = (black: number[][], white: number[][]): Piece[] => [
  ...black.map(([q, r], i) => pieceAt('black', i, q, r)),
  ...white.map(([q, r], i) => pieceAt('white', i, q, r)),
]

// ルール上できる手をすべて試した結果
export const nextStates = (state: GameState): { pieceId: string; to: HexCoord; next: GameState }[] =>
  state.pieces.filter(p => p.color === state.currentTurn).flatMap(p => HEX_DIRECTIONS.flatMap(d => {
    const to = addCoords(p.position, d)
    const next = applyMove(state, p.id, to)
    return next ? [{ pieceId: p.id, to, next: { ...state, ...next } }] : []
  }))

export const gameMode = fc.constantFrom<GameMode>('wrestle', 'lineup')
export const color = fc.constantFrom<PieceColor>('black', 'white')

// 初期配置から合法手だけで進めた対局。決着したらそこで終わる（size が無いと、10手までしか進まない）
export const playedGame = (maxMoves = 60) =>
  fc.tuple(gameMode, color, fc.array(fc.nat(), { maxLength: maxMoves, size: 'max' })).map(([mode, first, picks]) => {
    const states = [createInitialGameState(mode, first)]
    for (const pick of picks) {
      const moves = nextStates(states[states.length - 1])
      if (states[states.length - 1].winner || moves.length === 0) break
      states.push(moves[pick % moves.length].next)
    }
    return states
  })

// でたらめに置いた局面。押し出された数は、残りのコマ数に合わせる
export const placedState = (mode: GameMode, min: number, max: number) =>
  fc.tuple(fc.shuffledSubarray(CELLS, { minLength: CELLS.length }), fc.integer({ min, max }), fc.integer({ min, max }), color)
    .map(([cells, black, white, currentTurn]): GameState => ({
      ...createInitialGameState(mode, currentTurn),
      pieces: [
        ...cells.slice(0, black).map((c, i) => pieceAt('black', i, c.q, c.r)),
        ...cells.slice(black, black + white).map((c, i) => pieceAt('white', i, c.q, c.r)),
      ],
      blackPiecesOut: 14 - black,
      whitePiecesOut: 14 - white,
    }))

// 1か所に固まった局面。押し合い・5個の並び・動けない形が、でたらめに置くより多くできる
export const crowdedState = fc.record({
  mode: gameMode, turn: color, center: fc.constantFrom(...CELLS),
  noise: fc.array(fc.double({ min: 0, max: 1.5, noNaN: true }), { minLength: CELLS.length, maxLength: CELLS.length }),
  black: fc.integer({ min: 1, max: 14 }), white: fc.integer({ min: 1, max: 14 }), isMixed: fc.boolean(),
}).map(({ mode, turn, center, noise, black, white, isMixed }): GameState => {
  const near = CELLS.map((cell, i) => ({ cell, at: hexDistance(cell, center) + noise[i], mix: noise[i] }))
    .sort((a, b) => a.at - b.at).slice(0, black + white)
  if (isMixed) near.sort((a, b) => a.mix - b.mix) // 色を混ぜる
  return {
    ...createInitialGameState(mode, turn),
    pieces: near.map(({ cell: { q, r } }, i) => (i < black ? pieceAt('black', i, q, r) : pieceAt('white', i - black, q, r))),
    blackPiecesOut: Math.min(5, 14 - black),
    whitePiecesOut: Math.min(5, 14 - white),
  }
})
