import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import type { GameState, HexCoord } from '../../src/types'
import { coordToKey } from '../../src/utils/hexUtils'
import { isValidGameState } from '../../src/utils/validation'
import { applyMove } from '../../src/utils/gameRules'
import { CELLS, nextStates, placedState, playedGame } from '../support/boards'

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

const rotate = ({ q, r }: HexCoord): HexCoord => ({ q: -r, r: q + r })
const mirror = ({ q, r }: HexCoord): HexCoord => ({ q: r, r: q })

test.each([['60度回しても', rotate], ['裏返しても', mirror]])('盤を%s、指した結果は同じ', async (_, turn) => {
  const turned = (s: GameState): GameState =>
    ({ ...s, pieces: s.pieces.map(p => ({ ...p, position: turn(p.position) })), lastMoved: s.lastMoved.map(turn) })
  const board = (s: Pick<GameState, 'pieces'>) => s.pieces.map(p => `${p.id}@${coordToKey(p.position)}`).sort()
  await fc.assert(fc.property(fc.oneof(placedState('wrestle', 9, 14), placedState('lineup', 5, 14)), state => {
    const moves = nextStates(state)
    expect(nextStates(turned(state))).toHaveLength(moves.length)
    for (const { pieceId, to, next } of moves) {
      const other = applyMove(turned(state), pieceId, turn(to))!
      expect(board(other)).toEqual(board(turned(next)))
      expect([other.winner, other.endReason]).toEqual([next.winner, next.endReason])
    }
  }), { numRuns: 30 })
})
