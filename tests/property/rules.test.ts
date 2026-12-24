import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import type { GameState, HexCoord } from '../../src/types'
import { coordToKey } from '../../src/utils/hexUtils'
import { isValidGameState } from '../../src/utils/validation'
import { applyMove } from '../../src/utils/gameRules'
import { CELLS, crowdedState, nextStates, placedState, playedGame } from '../support/boards'

const inside = new Set(CELLS.map(coordToKey))

test('対局のどの局面でも、コマは28個で、盤の中にあり、重ならない', async () => {
  await fc.assert(fc.property(playedGame(), states => {
    for (const s of states) {
      expect(s.pieces.length + s.blackPiecesOut + s.whitePiecesOut).toBe(28)
      const keys = s.pieces.map(p => coordToKey(p.position))
      expect(new Set(keys).size).toBe(keys.length)
      expect(keys.every(k => inside.has(k))).toBe(true)
      expect(isValidGameState(s)).toBe(true)
    }
  }))
})

test('1手で落ちるのは相手のコマ1個までで、手番が替わり、元の盤は変わらない', async () => {
  await fc.assert(fc.property(placedState('wrestle', 9, 14), state => {
    const before = structuredClone(state)
    const [mine, theirs] = state.currentTurn === 'black'
      ? (['blackPiecesOut', 'whitePiecesOut'] as const) : (['whitePiecesOut', 'blackPiecesOut'] as const)
    for (const { next } of nextStates(state)) {
      expect(next[mine]).toBe(state[mine])
      expect([0, 1]).toContain(next[theirs] - state[theirs])
      expect(next.currentTurn).not.toBe(state.currentTurn)
      expect(next.movesSincePushOut).toBe(next[theirs] > state[theirs] ? 0 : state.movesSincePushOut + 1)
    }
    expect(state).toEqual(before)
  }), { numRuns: 50 })
})

test('決着した後は、どの手も受け付けない', async () => {
  await fc.assert(fc.property(placedState('lineup', 5, 14), fc.constantFrom('black', 'white', 'draw'), (state, winner) => {
    expect(nextStates({ ...state, winner } as GameState)).toEqual([])
  }), { numRuns: 50 })
})

const placed = fc.oneof(placedState('wrestle', 9, 14), placedState('lineup', 5, 14), crowdedState, crowdedState)
const rotate = ({ q, r }: HexCoord): HexCoord => ({ q: -r, r: q + r })
const mirror = ({ q, r }: HexCoord): HexCoord => ({ q: r, r: q })

test.each([['60度回しても', rotate], ['裏返しても', mirror]])('盤を%s、指した結果は同じ', async (_, turn) => {
  const turned = (s: GameState): GameState =>
    ({ ...s, pieces: s.pieces.map(p => ({ ...p, position: turn(p.position) })), lastMoved: s.lastMoved.map(turn) })
  const board = (s: Pick<GameState, 'pieces'>) => s.pieces.map(p => `${p.id}@${coordToKey(p.position)}`).sort()
  const seen = { black: 0, white: 0, draw: 0 }
  await fc.assert(fc.property(placed, fc.constantFrom(0, 149), (position, movesSincePushOut) => {
    const state = { ...position, movesSincePushOut }
    const moves = nextStates(state)
    expect(nextStates(turned(state))).toHaveLength(moves.length)
    for (const { pieceId, to, next } of moves) {
      const other = applyMove(turned(state), pieceId, turn(to))!
      expect(board(other)).toEqual(board(turned(next)))
      expect([other.winner, other.endReason]).toEqual([next.winner, next.endReason])
      if (next.winner) seen[next.winner]++
    }
  }), { numRuns: 200 })
  expect(Object.values(seen), JSON.stringify(seen)).not.toContain(0) // 決着する手でも比べている
})

test('黒と白を入れ替えて指すと、結果も黒と白が入れ替わるだけになる', async () => {
  const other = { black: 'white', white: 'black', draw: 'draw' } as const
  const swap = (s: GameState): GameState => ({
    ...s,
    pieces: s.pieces.map(p => ({ ...p, color: other[p.color] })),
    currentTurn: other[s.currentTurn],
    winner: s.winner && other[s.winner],
    blackPiecesOut: s.whitePiecesOut,
    whitePiecesOut: s.blackPiecesOut,
  })
  await fc.assert(fc.property(placed, fc.constantFrom(0, 149), (position, movesSincePushOut) => {
    const state = { ...position, movesSincePushOut }
    expect(nextStates(swap(state)).map(m => m.next)).toEqual(nextStates(state).map(m => swap(m.next)))
  }), { numRuns: 200 })
})
