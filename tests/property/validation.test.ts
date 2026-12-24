import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import type { GameState } from '../../src/types'
import { findRoomId } from '../../src/utils/entryLink'
import { createInitialGameState } from '../../src/utils/gameRules'
import { getTranslations } from '../../src/utils/i18n'
import {
  isValidGameState, isValidHexCoord, isValidPiece, isValidRoomId, isValidRoomResponse, sanitizeRoomId,
} from '../../src/utils/validation'
import { crowdedState, nextStates, placedState, playedGame } from '../support/boards'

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
  const placed = fc.oneof(placedState('wrestle', 0, 14), placedState('lineup', 0, 14), crowdedState)
  const nearlyValid = fc.oneof(placed.chain(broken), fc.tuple(placed, numbers).map(([position, change]) => ({ ...position, ...change })))
  let accepted = 0
  await fc.assert(fc.property(nearlyValid, value => {
    if (!isValidGameState(value)) return
    accepted++
    expect(isValidGameState(JSON.parse(JSON.stringify(value)))).toBe(true)
    expect([value.blackPiecesOut, value.whitePiecesOut, value.movesSincePushOut].every(Number.isInteger)).toBe(true)
    expect(() => nextStates(value)).not.toThrow()
  }), { numRuns: 1000 })
  expect(accepted).toBeGreaterThan(0)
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
    const found = findRoomId(input)
    expect(found === '' || isValidRoomId(found)).toBe(true)
    expect(findRoomId(found)).toBe(found)
  }), { numRuns: 1000 })
})

test('アプリが渡す招待は、どの部屋でも、文だけ・リンクだけ・両方のどれを貼っても、そのIDになる', async () => {
  const invite = fc.record({
    id: fc.string({ unit: fc.constantFrom(...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'), minLength: 6, maxLength: 6 }),
    language: fc.constantFrom('ja', 'en'),
    parts: fc.constantFrom(['text'], ['url'], ['text', 'url'], ['url', 'text']),
    gap: fc.constantFrom(' ', '\n', '\r\n'),
  })
  await fc.assert(fc.property(invite, ({ id, language, parts, gap }) => {
    const pieces = { text: `${getTranslations(language).inviteText} ${id}`, url: `https://example.com/?room=${id}` }
    expect(findRoomId(parts.map(part => pieces[part as 'text' | 'url']).join(gap))).toBe(id)
  }))
})

test('正しい形の部屋のIDは、整えても変わらない', async () => {
  const roomId = fc.string({ unit: fc.constantFrom(...'ABCXYZ0189'), minLength: 1, maxLength: 6 })
  await fc.assert(fc.property(roomId, id => {
    expect(isValidRoomId(id)).toBe(true)
    expect(sanitizeRoomId(id)).toBe(id)
    expect(sanitizeRoomId(id.toLowerCase())).toBe(id)
  }))
})
