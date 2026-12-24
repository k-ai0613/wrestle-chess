import * as fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { forgetSeat, holdSeat, loadSeat, loadSeats, saveSeat } from '../../src/utils/seatStorage'

const HOUR = 60 * 60 * 1000
const ROOMS = ['AAAAAA', 'BBBBBB', 'CCCCCC', 'DDDDDD', 'EEEEEE']

type Step =
  | { kind: 'save' | 'hold'; roomId: string; token: string }
  | { kind: 'forget'; roomId: string }
  | { kind: 'forgetAt'; roomId: string; isLatest: boolean }
  | { kind: 'wait'; ms: number }
  | { kind: 'break'; text: string }

const roomId = fc.constantFrom(...ROOMS)
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constantFrom('save', 'hold'), roomId, token: fc.string({ maxLength: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('forget'), roomId }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('forgetAt'), roomId, isLatest: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('wait'), ms: fc.constantFrom(1, HOUR, 5 * HOUR, 12 * HOUR - 1, 12 * HOUR) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('break'), text: fc.constantFrom('{', 'null', '{}', '[1, null, {"roomId":"x"}]', '""') }) },
)

interface Seat { token: string; savedAt: number; isHeld: boolean; order: number }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

test('どんな順に使っても、席の記録は決まりどおりに残る', async () => {
  const seen = { dropped: 0, expired: 0, keptByTime: 0 }

  await fc.assert(fc.property(fc.array(step, { minLength: 5, maxLength: 40, size: 'max' }), steps => {
    localStorage.clear()
    vi.setSystemTime(1_800_000_000_000)
    // 決まり: 部屋ごとに1件、12時間まで。入れた部屋と、返事をもらっていない部屋を、別々に新しい順で3件まで
    const model = new Map<string, Seat>()
    const past: Record<string, number[]> = {}
    let order = 0

    for (const s of steps) {
      if (s.kind === 'wait') {
        vi.setSystemTime(Date.now() + s.ms)
        for (const [id, seat] of model) if (Date.now() - seat.savedAt >= 12 * HOUR && model.delete(id)) seen.expired++
      } else if (s.kind === 'break') {
        localStorage.setItem('wrestle-chess:seats', s.text)
        model.clear()
      } else if (s.kind === 'forget') {
        forgetSeat(s.roomId)
        model.delete(s.roomId)
      } else if (s.kind === 'forgetAt') {
        // 今の記録の時刻か、前に保存した時刻を渡す。時刻が違えば消えない
        const times = past[s.roomId] ?? [0]
        const time = times[s.isLatest ? times.length - 1 : 0]
        forgetSeat(s.roomId, time)
        if (model.get(s.roomId)?.savedAt === time) model.delete(s.roomId)
        else if (model.has(s.roomId)) seen.keptByTime++
      } else {
        const isHeld = s.kind === 'hold'
        ;(isHeld ? holdSeat : saveSeat)(s.roomId, s.token)
        model.set(s.roomId, { token: s.token, savedAt: Date.now(), isHeld, order: order++ })
        ;(past[s.roomId] ??= []).push(Date.now())
        const same = [...model].filter(([, seat]) => seat.isHeld === isHeld).sort(([, a], [, b]) => a.order - b.order)
        if (same.length > 3 && model.delete(same[0][0])) seen.dropped++
      }

      const expected = [...model].sort(([, a], [, b]) => b.order - a.order)
        .map(([id, { token, savedAt, isHeld }]) => ({ roomId: id, token, savedAt, isHeld }))
      expect(loadSeats()).toEqual(expected)
      for (const id of ROOMS) expect(loadSeat(id)?.token).toBe(model.get(id)?.token)
    }
  }), { numRuns: 300 })

  // 上限・期限・時刻の違いが、実際に起きている
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(20)
})

test('保存できないブラウザでも、例外を出さない', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
  expect(() => saveSeat('AAAAAA', 'token')).not.toThrow()
  expect(loadSeats()).toEqual([])
  expect(loadSeat('AAAAAA')).toBeNull()
})

test('壊れた記録だけを捨て、隣の正しい記録は使う', () => {
  const good = { roomId: 'AAAAAA', token: 'token', savedAt: Date.now(), isHeld: false }
  const broken = [null, 1, 'x', [], {}, { ...good, roomId: 'a b' }, { ...good, roomId: 1 }, { ...good, token: 1 }, { ...good, savedAt: String(good.savedAt) }, { ...good, savedAt: null }]
  for (const seat of broken) {
    localStorage.setItem('wrestle-chess:seats', JSON.stringify([seat, { ...good, roomId: 'BBBBBB' }]))
    expect(loadSeats()).toEqual([{ ...good, roomId: 'BBBBBB' }])
  }
})

test('端末の時計を戻しても、席の記録は12時間を超えて残らない', () => {
  saveSeat('AAAAAA', 'token')
  vi.setSystemTime(Date.now() - 12 * HOUR + 1)
  expect(loadSeats()).toHaveLength(1)
  vi.setSystemTime(Date.now() - 1)
  expect(loadSeats()).toEqual([])
})

test('最後の1件を消すと、保存場所ごと消える', () => {
  saveSeat('AAAAAA', 'token')
  forgetSeat('AAAAAA')
  expect(localStorage).toHaveLength(0)
})
