import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import type { GameState } from '../../src/types'
import { createInitialGameState } from '../../src/utils/gameRules'
import {
  isValidGameState, isValidHexCoord, isValidPiece, isValidRoomId, isValidRoomResponse, sanitizeRoomId,
} from '../../src/utils/validation'
import { nextStates, playedGame } from '../support/boards'

const state = createInitialGameState()
const seat = { connected: true, left: false }
const response = {
  success: true, roomId: 'ABC234', color: 'black', token: 'secret', gameState: state, turnLeftMs: 1000,
  seats: { black: seat, white: seat }, rematch: [],
}
const anything = fc.anything({ withNullPrototype: true, withBigInt: true, withDate: true, withMap: true })

// 正しい値の項目を1つだけ、でたらめな値に替える
const broken = (valid: object) =>
  fc.tuple(fc.constantFrom(...Object.keys(valid)), anything).map(([key, value]) => ({ ...valid, [key]: value }))

test('どんな値を渡しても、検証は例外を出さずに答える', async () => {
  const checks = [isValidGameState, isValidPiece, isValidHexCoord, isValidRoomResponse, isValidRoomId]
  await fc.assert(fc.property(fc.oneof(anything, broken(state), broken(state.pieces[0]), broken(response)), value => {
    for (const check of checks) expect(typeof check(value as never)).toBe('boolean')
  }), { numRuns: 1000 })
})

test('受け付けた盤面は、送り直しても受け付けられ、続きを指せる', async () => {
  const number = fc.oneof(fc.integer({ min: -1, max: 15 }), fc.double({ min: -1, max: 15 }), fc.constantFrom(NaN, Infinity, 150))
  const numbers = fc.record({ blackPiecesOut: number, whitePiecesOut: number, movesSincePushOut: number }, { requiredKeys: [] })
  const nearlyValid = fc.oneof(broken(state), numbers.map(change => ({ ...state, ...change })))
  await fc.assert(fc.property(nearlyValid, value => {
    if (!isValidGameState(value)) return
    expect(isValidGameState(JSON.parse(JSON.stringify(value)))).toBe(true)
    expect([value.blackPiecesOut, value.whitePiecesOut, value.movesSincePushOut].every(Number.isInteger)).toBe(true)
    expect(() => nextStates(value)).not.toThrow()
  }), { numRuns: 1000 })
})

test('コマを1個動かして盤の外か別のコマの上に置いた盤面は、必ず断る', async () => {
  await fc.assert(fc.property(playedGame(20), fc.nat(), fc.nat(), fc.boolean(), (states, i, j, isOutside) => {
    const { pieces, ...rest } = states[states.length - 1]
    const [moved, other] = [i % pieces.length, j % pieces.length]
    fc.pre(isOutside || moved !== other)
    const position = isOutside ? { q: 5, r: -2 } : pieces[other].position
    const wrong: GameState = { ...rest, pieces: pieces.map((p, n) => (n === moved ? { ...p, position } : p)) }
    expect(isValidGameState(wrong)).toBe(false)
  }))
})

// 文字の種類を混ぜて、使える文字も十分に出す
const typed = fc.oneof(fc.string({ unit: 'binary' }), fc.string({ unit: fc.constantFrom(...'aZ09-_ ßıＡあ\n') }))

test('整えた部屋のIDは、空か正しい形になり、もう一度整えても変わらない', async () => {
  await fc.assert(fc.property(typed, input => {
    const id = sanitizeRoomId(input)
    expect(id === '' || isValidRoomId(id)).toBe(true)
    expect(sanitizeRoomId(id)).toBe(id)
  }), { numRuns: 1000 })
})

test('正しい形の部屋のIDは、整えても変わらない', async () => {
  const roomId = fc.string({ unit: fc.constantFrom(...'ABCXYZ0189'), minLength: 1, maxLength: 6 })
  await fc.assert(fc.property(roomId, id => {
    expect(isValidRoomId(id)).toBe(true)
    expect(sanitizeRoomId(id)).toBe(id)
    expect(sanitizeRoomId(id.toLowerCase())).toBe(id)
  }))
})
