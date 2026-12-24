import { randomInt } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RoomManager } from '../../server/src/rooms'
import { WATCH_ONLY } from '../../src/utils/onlineProtocol'
import { boardOf } from '../support/boards'

vi.mock('node:crypto', async original => {
  const real = await original<typeof import('node:crypto')>()
  return { ...real, randomInt: vi.fn(real.randomInt) }
})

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
    [null, { q: 2, r: -1 }], [1, { q: 2, r: -1 }], ['black-0', null], ['black-0', undefined], ['black-0', 'here'], ['black-0', {}],
    ['black-0', { q: 1.5, r: 0 }], ['black-0', { q: '2', r: '-1' }], ['black-0', { q: NaN, r: 0 }], ['nobody', { q: 2, r: -1 }],
  ])('着手: %o %o', (pieceId, to) => {
    rooms.join('guest', id, null, 'net-2')
    const before = structuredClone(rooms.getState(id))
    expect(rooms.move('host', pieceId, to)).toBeNull()
    expect(rooms.getState(id)).toEqual(before)
  })
})

describe('部屋のID', () => {
  test('読み間違えやすい文字（0・O・1・I）を使わない6文字になる', () => {
    const many = new RoomManager({ ...LIMITS, maxRooms: 300, roomsPerClient: 300 })
    for (let i = 0; i < 300; i++) {
      expect(many.create(`host-${i}`, 'wrestle', 'net-1').res).toMatchObject({ roomId: expect.stringMatching(/^[A-HJ-NP-Z2-9]{6}$/) })
    }
  })

  test('今ある部屋と同じIDが出たら、作り直す', () => {
    const digits = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
    for (const digit of digits) vi.mocked(randomInt as (max: number) => number).mockReturnValueOnce(digit)
    expect(rooms.create('first', 'wrestle', 'net-1').res).toMatchObject({ roomId: 'AAAAAA' })
    expect(rooms.create('second', 'wrestle', 'net-1').res).toMatchObject({ roomId: 'BBBBBB' })
    expect(rooms.size).toBe(3)
  })
})

test('サーバーが作る席の合言葉は、部屋のIDから分からない形で、席ごとに違う', () => {
  const made = [rooms.create('other', 'wrestle', 'net-2').res, rooms.join('guest', id, null, 'net-3').res]
  const tokens = made.map(res => (res.success ? res.token : null))
  for (const token of tokens) expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(tokens[0]).not.toBe(tokens[1])
})

test.each([undefined, 1, ['0'.repeat(32)], 'x'.repeat(32), '0'.repeat(31), `x${'0'.repeat(32)}`, `${'0'.repeat(32)}x`])(
  '決まった形でない合言葉では、サーバーが作った合言葉を渡す: %o', token => {
    const { res } = rooms.join('guest', id, token, 'net-2')
    expect(res).toMatchObject({ color: 'white', token: expect.stringMatching(/^[0-9a-f-]{36}$/) })
  })

describe('観戦の人数（20人まで）', () => {
  const watch = (from: number, to: number) => {
    for (let i = from; i <= to; i++) expect(rooms.join(`watcher-${i}`, id, null, 'net-3').res).toMatchObject({ color: 'spectator' })
  }
  const FULL = { success: false, error: 'ROOM_FULL' }

  test('いっぱいでも、もう観戦している人は、もう一度入っても断られない', () => {
    rooms.join('guest', id, null, 'net-2')
    watch(1, 20)
    expect(rooms.join('late', id, null, 'net-3').res).toEqual(FULL)
    watch(1, 20)
  })

  test.each([['空いた席に座る', false], ['自分の席に戻る', true]])('観戦していた人が席に着いたら、人数に入らない: %s', (_, isOwner) => {
    rooms.leave('host', true) // 部屋を作った人が離れている間は、対局が始まらない
    const { res } = rooms.join('guest', id, null, 'net-2')
    rooms.join('again', id, WATCH_ONLY, 'net-2')
    rooms.leave('guest', true)
    const token = isOwner && res.success ? res.token : null
    expect(rooms.join('again', id, token, 'net-2').res).toMatchObject({ color: 'white' })
    watch(1, 20)
    expect(rooms.join('late', id, null, 'net-3').res).toEqual(FULL)
  })
})

test('席にいる接続から取ってはいけないときは断り、席も部屋も変わらない', () => {
  const { res } = rooms.join('guest', id, null, 'net-2')
  const token = res.success ? res.token : null
  const mayReplace = vi.fn(() => false)
  expect(rooms.join('late', id, token, 'net-2', mayReplace)).toEqual({ res: { success: false, error: 'SEAT_TAKEN' }, change: null, replaced: null })
  expect(mayReplace).toHaveBeenCalledExactlyOnceWith('guest')
  expect(rooms.leave('late', false)).toBeNull() // 部屋には入っていない
  expect(rooms.resign('guest')).toMatchObject({ board: true })

  rooms.leave('guest', true)
  expect(rooms.join('late', id, token, 'net-2', mayReplace).res).toMatchObject({ color: 'white', token })
  expect(mayReplace).toHaveBeenCalledOnce() // 席にだれもいなければ、聞かない
})

test('無い部屋と、待つものが無い部屋は、片付ける時刻が無く、片付けても何も起きない', () => {
  for (const roomId of ['NOROOM', id]) {
    expect(rooms.nextDeadline(roomId)).toBeNull()
    expect(rooms.expire(roomId)).toBeNull()
  }
  expect(rooms.size).toBe(1)
})

test('決着した後、別々の時刻に切れた2人の席は、切れた順に空き、両方が空くと部屋が閉じる', () => {
  rooms.join('guest', id, null, 'net-2')
  rooms.resign('host')
  rooms.leave('guest', true)
  pass(400)
  rooms.leave('host', true)
  pass(600)
  expect(rooms.expire(id)).toEqual({ roomId: id, board: false, seats: ['white'], closed: false })
  expect(rooms.seatStatus(id, 'black')).toEqual({ connected: false, left: false })
  pass(399)
  expect(rooms.expire(id)).toBeNull()
  pass(1)
  expect(rooms.expire(id)).toMatchObject({ closed: true })
  expect(rooms.size).toBe(0)
})

test('部屋の数が上限に達したら、決着した部屋のうち、最後の人がいなくなったのが古いほうを閉じる', () => {
  const few = new RoomManager({ ...LIMITS, maxRooms: 2 })
  const [, second] = ['a', 'b'].map(name => {
    const { res } = few.create(`${name}-host`, 'wrestle', 'net-1')
    const roomId = res.success ? res.roomId : ''
    few.join(`${name}-guest`, roomId, null, 'net-2')
    few.resign(`${name}-host`)
    return roomId
  })
  // 先に人が離れ始めるのは部屋 a（1人目は退室して、席も空く）。先に誰もいなくなるのは部屋 b
  for (const [socket, keepsSeat] of [['a-host', false], ['b-host', true], ['b-guest', true], ['a-guest', true]] as const) {
    few.leave(socket, keepsSeat)
    pass(100)
  }
  expect(few.create('next', 'wrestle', 'net-1').evicted).toEqual([{ roomId: second, board: false, seats: [], closed: true }])
})

test('部屋の数が上限に達したら、決着した部屋を、席に残る人が最後に離れたのが古い順に閉じる', () => {
  const few = new RoomManager({ ...LIMITS, maxRooms: 3 })
  const [a, b, c] = ['a', 'b', 'c'].map(name => {
    const { res } = few.create(`${name}-host`, 'wrestle', name)
    const roomId = res.success ? res.roomId : ''
    few.join(`${name}-guest`, roomId, null, 'net-2')
    few.resign(`${name}-host`)
    return roomId
  })
  // 部屋 b を作った人だけは退室するので、席に残る人に数えない
  for (const socket of ['a-host', 'c-guest', 'b-host', 'b-guest', 'c-host', 'a-guest']) {
    few.leave(socket, socket !== 'b-host')
    pass(100)
  }
  const evicted = ['x', 'y', 'z'].flatMap(name => few.create(name, 'wrestle', name).evicted)
  expect(evicted).toEqual([b, c, a].map(roomId => ({ roomId, board: false, seats: [], closed: true })))
})

test('引き分けで終わった部屋は、時間が過ぎても結果が変わらず、再戦でき、両者が離れれば片付く', () => {
  rooms.join('guest', id, null, 'net-2')
  const DRAW = { winner: 'draw', endReason: 'noProgress' }
  Object.assign(rooms.getState(id)!, { movesSincePushOut: 149 })
  rooms.move('host', 'black-13', { q: 2, r: -1 })
  expect(rooms.getState(id)).toMatchObject(DRAW)
  expect(rooms.turnLeftMs(id)).toBeNull()
  expect(rooms.resign('guest')).toBeNull()
  pass(60_000)
  expect(rooms.expire(id)).toBeNull()
  expect(rooms.getState(id)).toMatchObject(DRAW)

  rooms.offerRematch('guest')
  rooms.offerRematch('host')
  expect(rooms.getState(id)).toMatchObject({ winner: null, currentTurn: 'white', movesSincePushOut: 0 })
  Object.assign(rooms.getState(id)!, { ...DRAW })
  rooms.leave('guest', true)
  rooms.leave('host', true)
  pass(1_000)
  expect(rooms.expire(id)).toMatchObject({ closed: true })
})

test.each([
  ['勝ちの手', 'black', { pieces: boardOf([[2, 0], [3, 0]], [[4, 0], [-4, 4]]), whitePiecesOut: 5 }, 'black-1', { q: 4, r: 0 }],
  ['引き分けの手', 'draw', { movesSincePushOut: 149 }, 'black-13', { q: 2, r: -1 }],
])('相手が切断している間に%sで決着すると、相手の席は、決着した時から数えて残る', (_, winner, state, pieceId, to) => {
  rooms.join('guest', id, null, 'net-2')
  Object.assign(rooms.getState(id)!, state)
  rooms.leave('guest', true)
  pass(4_000) // 席を残す時間（1秒）は過ぎているが、対局中なので席は空かない
  expect(rooms.expire(id)).toBeNull()
  expect(rooms.move('host', pieceId, to)).toMatchObject({ board: true })
  expect(rooms.getState(id)!.winner).toBe(winner)
  pass(999)
  expect(rooms.expire(id)).toBeNull()
  expect(rooms.seatStatus(id, 'white')).toEqual({ connected: false, left: false })
  pass(1)
  expect(rooms.expire(id)).toMatchObject({ seats: ['white'] })
  expect(rooms.seatStatus(id, 'white')).toEqual({ connected: false, left: true })
})
