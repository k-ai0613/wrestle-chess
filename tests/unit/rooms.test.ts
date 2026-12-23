import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RoomManager } from '../../server/src/rooms'
import { boardOf } from '../support/boards'

const LIMITS = { seatGraceMs: 1_000, turnMs: 5_000, firstTurnMs: 10_000, maxRooms: 10, roomsPerClient: 10, roomsForUnknown: 10 }

let rooms: RoomManager
let id: string
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  rooms = new RoomManager(LIMITS)
  const { res } = rooms.create('host', 'wrestle', 'net-1')
  id = res.success ? res.roomId : ''
})
afterEach(() => {
  vi.useRealTimers()
})
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)

describe('形の違う入力は断り、部屋は変わらない', () => {
  test.each([undefined, null, 1, 'chess', ['wrestle']])('部屋の作成: %o', mode => {
    expect(rooms.create('other', mode, 'net-1')).toEqual({ res: { success: false, error: 'INVALID_REQUEST' }, evicted: [] })
    expect(rooms.size).toBe(1)
  })

  test.each([undefined, null, 1, {}])('入室: %o', roomId => {
    expect(rooms.join('guest', roomId, null, 'net-2').res).toEqual({ success: false, error: 'INVALID_REQUEST' })
    expect(rooms.holdsSeat(roomId, 'token')).toBe(false)
  })

  test.each([
    [null, { q: 2, r: -1 }], [1, { q: 2, r: -1 }], ['black-0', null], ['black-0', 'here'], ['black-0', {}],
    ['black-0', { q: 1.5, r: 0 }], ['black-0', { q: '2', r: '-1' }], ['black-0', { q: NaN, r: 0 }], ['nobody', { q: 2, r: -1 }],
  ])('着手: %o %o', (pieceId, to) => {
    rooms.join('guest', id, null, 'net-2')
    const before = structuredClone(rooms.getState(id))
    expect(rooms.move('host', pieceId, to)).toBeNull()
    expect(rooms.getState(id)).toEqual(before)
  })
})

test('相手が切断している間に勝ちの手で決着すると、相手の席は、決着した時から数えて残る', () => {
  rooms.join('guest', id, null, 'net-2')
  Object.assign(rooms.getState(id)!, { pieces: boardOf([[2, 0], [3, 0]], [[4, 0], [-4, 4]]), whitePiecesOut: 5 })
  rooms.leave('guest', true)
  pass(4_000) // 席を残す時間（1秒）は過ぎているが、対局中なので席は空かない
  expect(rooms.expire(id)).toBeNull()
  expect(rooms.move('host', 'black-1', { q: 4, r: 0 })).toMatchObject({ board: true })
  expect(rooms.getState(id)!.winner).toBe('black')
  pass(999)
  expect(rooms.expire(id)).toBeNull()
  expect(rooms.seatStatus(id, 'white')).toEqual({ connected: false, left: false })
  pass(1)
  expect(rooms.expire(id)).toMatchObject({ seats: ['white'] })
  expect(rooms.seatStatus(id, 'white')).toEqual({ connected: false, left: true })
})
