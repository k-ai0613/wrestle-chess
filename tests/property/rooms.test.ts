import * as fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RoomManager, type Change } from '../../server/src/rooms'
import type { GameMode, PieceColor } from '../../src/types'
import { applyMove } from '../../src/utils/gameRules'
import { WATCH_ONLY } from '../../src/utils/onlineProtocol'
import { isValidGameState } from '../../src/utils/validation'
import { nextStates } from '../support/boards'

// 部屋の操作をでたらめな順に行い、どの時点でも守られるべきことを確かめる。
// RoomManager は通信を持たないので、server/src/app.ts と同じ約束で呼ぶ:
// 部屋を作る前と別の部屋に入る前に今の部屋を出る／nextDeadline の時刻になったら expire を呼ぶ

const LIMITS = { seatGraceMs: 1000, turnMs: 500, firstTurnMs: 800, roomsPerClient: 2, roomsForUnknown: 1 }
const CLIENTS = ['a', 'a', 'b', 'c', 'unknown'] // 5人の接続元。最初の2人は、同じブラウザの2つのタブ
const COLORS: PieceColor[] = ['black', 'white']
const other = (color: PieceColor): PieceColor => (color === 'black' ? 'white' : 'black')

interface Person {
  client: string
  tokens: Map<string, string> // ブラウザに残っている、部屋ごとの席の合言葉
  socketId: string | null
  roomId: string | null
  role: PieceColor | 'spectator' | null
}

// テスト側で覚えておく部屋の様子
interface Room {
  seats: Record<PieceColor, { token: string; client: string; awayAt: number } | null> // awayAt は、席を残す時間を数え始めた時刻
  turnEndsAt: number
  firstTurn: PieceColor
  rematch: Set<PieceColor> // 再戦を申し込んだ人
  quiet: number // 対局を始めるときに、押し出しの無いまま進んだことにする手数
}

// who は操作する人。aim が true なら、その操作に意味がある人の中から選ぶ
interface By { who: number; aim: boolean }
type Key = 'saved' | 'back' | 'none' | 'made' | 'wrong' | 'watch' // 入るときに渡す合言葉。back は、自動のつなぎ直し（ほかの画面がいる席は取らない）
type Action =
  | By & { kind: 'create'; mode: GameMode; quiet: number }
  | By & { kind: 'join'; room: number; key: Key }
  | By & { kind: 'move'; pick: number; isLegal: boolean }
  | By & { kind: 'resign' | 'rematch' | 'disconnect' | 'leave' }
  | { kind: 'wait'; ms: number }

const by = { who: fc.nat(CLIENTS.length - 1), aim: fc.constantFrom(true, true, true, false) }
const plain = (kind: 'resign' | 'rematch' | 'disconnect' | 'leave') => fc.record({ kind: fc.constant(kind), ...by })
const action: fc.Arbitrary<Action> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant('create'), ...by, mode: fc.constantFrom<GameMode>('wrestle', 'lineup'), quiet: fc.constantFrom(0, 149) }) },
  { weight: 12, arbitrary: fc.record({ kind: fc.constant('join'), ...by, room: fc.nat(), key: fc.constantFrom<Key>('saved', 'saved', 'back', 'back', 'none', 'made', 'made', 'wrong', 'watch') }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('move'), ...by, pick: fc.nat(), isLegal: fc.boolean() }) },
  { weight: 5, arbitrary: plain('resign') },
  { weight: 7, arbitrary: plain('rematch') },
  { weight: 6, arbitrary: plain('disconnect') },
  { weight: 2, arbitrary: plain('leave') },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('wait'), ms: fc.integer({ min: 1, max: 1200 }) }) },
)

// 起きたことの回数。空回りしていないことを最後に確かめる
const happened = {
  started: 0, moved: 0, refused: 0, resigned: 0, left: 0, timedOut: 0, rematched: 0, returned: 0, replaced: 0,
  watched: 0, evicted: 0, tooMany: 0, busy: 0, inherited: 0, freed: 0, drawn: 0, yielded: 0,
}

class World {
  readonly manager: RoomManager
  readonly maxRooms: number
  readonly people: Person[]
  readonly rooms = new Map<string, Room>()
  readonly sockets: string[] = []
  readonly issued = new Set<string>()
  private madeTokens = 0

  constructor(maxRooms: number) {
    this.maxRooms = maxRooms
    this.manager = new RoomManager({ ...LIMITS, maxRooms })
    this.people = CLIENTS.map(client => ({ client, tokens: new Map(), socketId: null, roomId: null, role: null }))
    this.people[1].tokens = this.people[0].tokens
  }

  socketOf(person: Person): string {
    if (!person.socketId) {
      person.socketId = `socket-${this.sockets.length}`
      this.sockets.push(person.socketId)
    }
    return person.socketId
  }

  inRoom(roomId: string): Person[] {
    return this.people.filter(p => p.roomId === roomId)
  }

  isSeated(roomId: string, color: PieceColor): boolean {
    return this.inRoom(roomId).some(p => p.role === color)
  }

  isPlaying(roomId: string | null): boolean {
    return roomId !== null && this.manager.getState(roomId)?.winner === null
  }

  // 引き分け（150手）にも届くように、対局の途中まで進んだことにする
  skipAhead(roomId: string) {
    this.manager.getState(roomId)!.movesSincePushOut = this.rooms.get(roomId)!.quiet
  }

  // 対局が決着した。切断している人の席は、ここから数え直して残す
  settle(roomId: string) {
    for (const color of COLORS) {
      const seat = this.rooms.get(roomId)!.seats[color]
      if (seat && !this.isSeated(roomId, color)) seat.awayAt = Date.now()
    }
  }

  // 次に片付ける時刻: 対局中は手番の終わり。それ以外は、先に切れた人の席を空ける時刻
  deadlineOf(roomId: string): number | null {
    const { seats, turnEndsAt } = this.rooms.get(roomId)!
    if (this.isPlaying(roomId)) return turnEndsAt
    const away = COLORS.filter(c => seats[c] && !this.isSeated(roomId, c)).map(c => seats[c]!.awayAt)
    return away.length > 0 ? Math.min(...away) + LIMITS.seatGraceMs : null
  }

  // 部屋が閉じるのは、待機中なら作った人の席が、始まった後なら両方の席が空いたとき
  isAbandoned(roomId: string, isStarted: boolean): boolean {
    const { seats } = this.rooms.get(roomId)!
    return !seats.black && !(isStarted && seats.white)
  }

  // 席を残す時間を最後に数え始めた時刻（切れた時刻か、切れたまま決着した時刻）。上限に達したら、これが古い部屋から閉じる
  emptySince(roomId: string): number {
    const { seats } = this.rooms.get(roomId)!
    return Math.max(...COLORS.map(c => seats[c]?.awayAt ?? 0))
  }

  forgetRoom(roomId: string) {
    this.rooms.delete(roomId)
    for (const person of this.inRoom(roomId)) Object.assign(person, { roomId: null, role: null })
  }

  // 部屋の様子が変わったら、必ず Change に入る（入らないと、部屋の人に届かない）。ほかの部屋は変わらない
  watch<T>(run: () => T, changesOf: (result: T) => (Change | null | undefined)[]): T {
    const look = (id: string) => ({ state: this.manager.getState(id), seats: COLORS.map(c => this.manager.seatStatus(id, c)) })
    const before = [...this.rooms.keys()].map(id => ({ id, ...look(id) }))
    const result = run()
    const changes = changesOf(result)
    for (const { id, state, seats } of before) {
      const now = look(id)
      const change = changes.find(c => c?.roomId === id)
      if (change?.closed) continue
      expect(now.state !== state).toBe(change?.board ?? false)
      const changed = COLORS.filter((_, i) => JSON.stringify(now.seats[i]) !== JSON.stringify(seats[i]))
      expect(change?.seats ?? []).toEqual(expect.arrayContaining(changed))
    }
    return result
  }

  leave(person: Person, keepSeat: boolean) {
    const { socketId, roomId, role } = person
    if (!socketId) return
    const before = roomId && this.manager.getState(roomId)
    const wasPlaying = this.isPlaying(roomId)
    const change = this.watch(() => this.manager.leave(socketId, keepSeat), c => [c])
    expect(change === null).toBe(roomId === null)
    if (keepSeat) person.socketId = null
    if (!roomId || !change) return

    Object.assign(person, { roomId: null, role: null })
    // 勝敗がつくのは、対局中の人が自分から退室したときだけ（切断や、観戦者の退室ではつかない）
    const isLoss = wasPlaying && role !== 'spectator' && !keepSeat
    expect(change.board).toBe(isLoss)
    this.rooms.get(roomId)!.rematch.delete(role as PieceColor) // いなくなった人の申し込みは消える
    if (role !== 'spectator' && role !== null) this.rooms.get(roomId)!.seats[role]!.awayAt = Date.now()
    if (role === 'spectator' || role === null || keepSeat) {
      expect(change.closed).toBe(false)
      return
    }
    if (isLoss) {
      expect(this.manager.getState(roomId)).toMatchObject({ winner: other(role), endReason: 'left' })
      this.settle(roomId)
      happened.left++
    }
    this.rooms.get(roomId)!.seats[role] = null
    expect(change.closed).toBe(this.isAbandoned(roomId, before !== null))
    if (change.closed) this.forgetRoom(roomId)
    else if (role === 'black') happened.inherited++
  }

  create(person: Person, mode: GameMode, quiet: number) {
    this.leave(person, false)
    const ownedBy = (client: string) => [...this.rooms.values()].filter(r => (r.seats.black ?? r.seats.white)!.client === client).length
    const closable = [...this.rooms.keys()].filter(id => this.manager.getState(id)?.winner && this.inRoom(id).length === 0)
    const limit = person.client === 'unknown' ? LIMITS.roomsForUnknown : LIMITS.roomsPerClient
    const isOwnedFull = ownedBy(person.client) >= limit
    const isFull = isOwnedFull || this.rooms.size === this.maxRooms
    const excess = isOwnedFull ? ownedBy(person.client) + 1 - limit : this.rooms.size + 1 - this.maxRooms
    const isCounted = (id: string) => !isOwnedFull || (this.rooms.get(id)!.seats.black ?? this.rooms.get(id)!.seats.white)!.client === person.client
    const oldestFirst = closable.filter(isCounted).map(id => this.emptySince(id)).sort((a, b) => a - b)

    const { res, evicted } = this.watch(() => this.manager.create(this.socketOf(person), mode, person.client), r => r.evicted)
    if (!res.success) {
      expect(isFull).toBe(true) // 上限に達していなければ断らない
      expect(res.error).toBe(isOwnedFull ? 'TOO_MANY_ROOMS' : 'SERVER_BUSY')
      expect(evicted).toEqual([]) // 作れないのに、ほかの部屋を閉じない
      expect(oldestFirst.length).toBeLessThan(excess) // 閉じてよい部屋が足りていれば、断らない
      happened[isOwnedFull ? 'tooMany' : 'busy']++
      return
    }
    expect(evicted).toHaveLength(Math.max(0, excess)) // 閉じるのは、上限に収まる分だけ
    expect(evicted.map(c => this.emptySince(c.roomId))).toEqual(oldestFirst.slice(0, evicted.length))
    for (const change of evicted) {
      expect(change.closed).toBe(true)
      expect(closable).toContain(change.roomId) // 待機中と対局中、人がいる部屋は閉じない
      this.forgetRoom(change.roomId)
      happened.evicted++
    }
    expect(res).toMatchObject({ color: 'black', gameState: null, turnLeftMs: null, rematch: [] })
    expect(this.rooms.has(res.roomId)).toBe(false)
    this.rooms.set(res.roomId, {
      seats: { black: { token: this.newToken(res.token), client: person.client, awayAt: 0 }, white: null },
      turnEndsAt: 0, firstTurn: 'black', rematch: new Set(), quiet,
    })
    this.enter(person, res.roomId, 'black', res.token)
    expect(ownedBy(person.client)).toBeLessThanOrEqual(limit)
    expect(this.rooms.size).toBeLessThanOrEqual(this.maxRooms)
  }

  // サーバーが作った合言葉は、前に渡したものと重ならない
  newToken(token: string | null): string {
    expect(token).toEqual(expect.any(String))
    expect(this.issued.has(token!)).toBe(false)
    this.issued.add(token!)
    return token!
  }

  enter(person: Person, roomId: string, role: PieceColor | 'spectator', token: string | null) {
    Object.assign(person, { roomId, role })
    if (token) person.tokens.set(roomId, token)
  }

  join(person: Person, pick: number, key: Key) {
    const saved = [...this.rooms.keys()].filter(id => person.tokens.has(id))
    const ids = (key === 'saved' || key === 'back') && saved.length > 0 ? saved : [...this.rooms.keys(), 'NOROOM']
    const roomId = ids[pick % ids.length]
    if (person.roomId !== roomId) this.leave(person, false)

    const own = person.tokens.get(roomId) ?? null
    const token = {
      saved: own, back: own, none: null, wrong: 'x'.repeat(32), watch: WATCH_ONLY,
      made: (this.madeTokens++).toString(16).padStart(32, '0'),
    }[key]
    const wasIn = person.roomId === roomId ? person.role : null
    const wasStarted = this.manager.getState(roomId) !== null
    const isGuestSeatOpen = !wasStarted && !this.isSeated(roomId, 'white')
    const { res, change, replaced } = this.watch(
      () => this.manager.join(this.socketOf(person), roomId, token, person.client, key === 'back' ? () => false : undefined), r => [r.change])

    const room = this.rooms.get(roomId)
    if (!room) {
      expect(res).toEqual({ success: false, error: 'ROOM_NOT_FOUND' })
      return
    }
    const isSeatedHere = wasIn === 'black' || wasIn === 'white'
    const owned = COLORS.find(c => token !== null && room.seats[c]?.token === token)
    if (key === 'back' && owned && !isSeatedHere && this.isSeated(roomId, owned)) {
      expect({ res, change, replaced }).toEqual({ res: { success: false, error: 'SEAT_TAKEN' }, change: null, replaced: null })
      happened.yielded++
      return
    }
    if (!res.success) throw new Error(`入れなかった: ${res.error}`)

    if (isSeatedHere) {
      expect(res).toMatchObject({ color: wasIn, token: room.seats[wasIn]!.token }) // もう座っている
    } else if (owned) {
      expect(res).toMatchObject({ color: owned, token }) // 合言葉の席に戻る
      happened.returned++
    } else if (isGuestSeatOpen && key !== 'watch') {
      // 始まる前で、誰もつながっていなければ、友達の席に座れる
      expect(res.color).toBe('white')
      const isMade = token !== null && /^[0-9a-f]{32}$/.test(token)
      if (isMade) expect(res.token).toBe(token)
      room.seats.white = { token: isMade ? token : this.newToken(res.token), client: person.client, awayAt: 0 }
    } else {
      expect(res).toMatchObject({ color: 'spectator', token: null }) // 観戦者には合言葉を渡さない
      happened.watched++
    }

    const pushedAway = this.people.filter(p => p !== person && p.roomId === roomId && p.role === res.color && p.role !== 'spectator')
    expect(replaced).toBe(pushedAway[0]?.socketId ?? null)
    for (const old of pushedAway) {
      expect(this.manager.leave(old.socketId!, true)).toBeNull() // 後から古い接続が切れても、席は空かない
      Object.assign(old, { socketId: null, roomId: null, role: null })
      happened.replaced++
    }
    this.enter(person, roomId, res.color, res.token)
    expect(res.seats).toEqual({ black: this.manager.seatStatus(roomId, 'black'), white: this.manager.seatStatus(roomId, 'white') })

    const isStart = !wasStarted && COLORS.every(color => this.isSeated(roomId, color))
    expect(change?.board ?? false).toBe(isStart)
    expect(res.gameState).toEqual(this.manager.getState(roomId))
    expect(new Set(res.rematch)).toEqual(room.rematch)
    if (!isStart) return
    expect(res.gameState).toMatchObject({ currentTurn: 'black', winner: null, movesSincePushOut: 0 })
    expect(res.turnLeftMs).toBe(LIMITS.firstTurnMs)
    room.turnEndsAt = Date.now() + LIMITS.firstTurnMs
    this.skipAhead(roomId)
    happened.started++
  }

  move(person: Person, pick: number, isLegal: boolean) {
    const { socketId, roomId, role } = person
    const state = roomId ? this.manager.getState(roomId) : null
    const moves = state ? nextStates(state) : []
    const { pieceId, to } = isLegal && moves.length > 0
      ? moves[pick % moves.length]
      : { pieceId: `black-${pick % 14}`, to: { q: (pick % 9) - 4, r: 0 } }
    const change = this.watch(() => this.manager.move(socketId ?? 'nobody', pieceId, to), c => [c])
    const expected = state && role === state.currentTurn ? applyMove(state, pieceId, to) : null
    if (!expected) {
      expect(change).toBeNull()
      happened.refused++
      return
    }
    expect(change).toEqual({ roomId, board: true, seats: [], closed: false })
    expect(this.manager.getState(roomId!)).toMatchObject(expected)
    expect(this.manager.turnLeftMs(roomId!)).toBe(expected.winner ? null : LIMITS.turnMs)
    this.rooms.get(roomId!)!.turnEndsAt = Date.now() + LIMITS.turnMs
    if (expected.winner) this.settle(roomId!)
    if (expected.winner === 'draw') happened.drawn++
    happened.moved++
  }

  resign(person: Person) {
    const { socketId, roomId, role } = person
    const isAllowed = this.canResign(person)
    const change = this.watch(() => this.manager.resign(socketId ?? 'nobody'), c => [c])
    expect(change !== null).toBe(isAllowed)
    if (!isAllowed) return
    expect(this.manager.getState(roomId!)).toMatchObject({ winner: other(role as PieceColor), endReason: 'resign' })
    this.settle(roomId!)
    happened.resigned++
  }

  rematch(person: Person) {
    const { socketId, roomId, role } = person
    const isAllowed = this.canRematch(person)
    const offer = this.watch(() => this.manager.offerRematch(socketId ?? 'nobody'), o => [o?.change])
    expect(offer?.color ?? null).toBe(isAllowed ? role : null)
    if (!isAllowed) return

    const room = this.rooms.get(roomId!)!
    room.rematch.add(role as PieceColor)
    expect(offer!.change.board).toBe(room.rematch.size === 2) // 両者がそろったときだけ始まる
    if (room.rematch.size < 2) return
    room.rematch.clear()
    room.firstTurn = other(room.firstTurn) // 先手が入れ替わる
    expect(COLORS.every(color => this.isSeated(roomId!, color))).toBe(true) // 切断中の人とは始めない
    expect(this.manager.getState(roomId!)).toMatchObject({ currentTurn: room.firstTurn, winner: null, blackPiecesOut: 0, whitePiecesOut: 0 })
    expect(this.manager.turnLeftMs(roomId!)).toBe(LIMITS.turnMs)
    room.turnEndsAt = Date.now() + LIMITS.turnMs
    this.skipAhead(roomId!)
    happened.rematched++
  }

  // 時計を進め、時刻の来た部屋から順に片付ける
  wait(ms: number) {
    const end = Date.now() + ms
    for (;;) {
      const [next] = [...this.rooms.keys()]
        .map(id => ({ id, at: this.manager.nextDeadline(id) ?? Infinity }))
        .sort((a, b) => a.at - b.at)
      if (!next || next.at > end) break
      if (next.at > Date.now()) {
        vi.setSystemTime(next.at - 1)
        expect(this.manager.expire(next.id)).toBeNull() // 早すぎる呼び出しでは何も起きない
        vi.setSystemTime(next.at)
      }
      this.expire(next.id)
    }
    vi.setSystemTime(end)
  }

  expire(roomId: string) {
    const before = this.manager.getState(roomId)
    const wasPlaying = this.isPlaying(roomId)
    const change = this.watch(() => this.manager.expire(roomId), c => [c])
    if (!change) throw new Error('時刻が来たのに、何も起きなかった')
    expect(change.board).toBe(wasPlaying)
    if (wasPlaying) {
      expect(this.manager.getState(roomId)).toMatchObject({ winner: other(before!.currentTurn), endReason: 'timeout' })
      this.settle(roomId)
      happened.timedOut++
      return
    }
    const { seats } = this.rooms.get(roomId)!
    const isOver = (c: PieceColor) => seats[c] !== null && !this.isSeated(roomId, c) && Date.now() - seats[c].awayAt >= LIMITS.seatGraceMs
    const freed = COLORS.filter(isOver) // 切れてから時間が過ぎた席だけが空く
    for (const color of freed) {
      seats[color] = null
      happened.freed++
    }
    expect(change.closed).toBe(this.isAbandoned(roomId, before !== null))
    if (!change.closed) expect(change.seats).toEqual(freed)
    if (change.closed) this.forgetRoom(roomId)
  }

  check() {
    expect(this.manager.size).toBe(this.rooms.size)
    for (const [id, room] of this.rooms) {
      const state = this.manager.getState(id)
      const isPlaying = this.isPlaying(id)
      if (state) expect(isValidGameState(state)).toBe(true)
      expect(this.manager.turnLeftMs(id) !== null).toBe(isPlaying)
      for (const color of COLORS) {
        const seat = room.seats[color]
        expect(this.inRoom(id).filter(p => p.role === color).length).toBeLessThanOrEqual(1)
        expect(this.manager.seatStatus(id, color)).toEqual({ connected: this.isSeated(id, color), left: state !== null && !seat })
        expect(this.manager.holdsSeat(id, seat?.token ?? 'nobody')).toBe(seat !== null)
        if (isPlaying) expect(seat).not.toBeNull() // 対局中は、切断しても席が残る
      }
      expect(this.manager.nextDeadline(id)).toBe(this.deadlineOf(id))
    }
  }

  isPlayer(p: Person): boolean {
    return p.role === 'black' || p.role === 'white'
  }

  canResign(p: Person): boolean {
    return this.isPlayer(p) && this.isPlaying(p.roomId)
  }

  canRematch(p: Person): boolean {
    return this.isPlayer(p) && Boolean(this.manager.getState(p.roomId!)?.winner)
      && this.rooms.get(p.roomId!)!.seats[other(p.role as PieceColor)] !== null
  }

  choose({ who, aim }: By, suits: (p: Person) => boolean): Person {
    const suited = aim ? this.people.filter(suits) : []
    return suited.length > 0 ? suited[who % suited.length] : this.people[who]
  }

  run(a: Action) {
    if (a.kind === 'wait') this.wait(a.ms)
    else if (a.kind === 'create') this.create(this.choose(a, p => p.roomId === null), a.mode, a.quiet)
    else if (a.kind === 'join') this.join(this.choose(a, p => p.roomId === null), a.room, a.key)
    else if (a.kind === 'move') this.move(this.choose(a, p => this.canResign(p) && this.manager.getState(p.roomId!)!.currentTurn === p.role), a.pick, a.isLegal)
    else if (a.kind === 'resign') this.resign(this.choose(a, p => this.canResign(p)))
    else if (a.kind === 'rematch') this.rematch(this.choose(a, p => this.canRematch(p) && !this.rooms.get(p.roomId!)!.rematch.has(p.role as PieceColor)))
    else this.leave(this.choose(a, p => p.roomId !== null), a.kind === 'disconnect')
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

test('部屋の操作をどんな順に行っても、席・勝敗・上限の決まりが守られる', async () => {
  const actionList = fc.array(action, { minLength: 20, maxLength: 80, size: 'max' })
  await fc.assert(fc.property(fc.integer({ min: 2, max: 4 }), actionList, (maxRooms, actions) => {
    vi.setSystemTime(1_800_000_000_000)
    const world = new World(maxRooms)
    for (const a of actions) {
      world.run(a)
      world.check()
    }

    // 全員の接続が切れて時間が過ぎれば、部屋も、接続と部屋の対応も残らない
    for (const person of world.people) world.leave(person, true)
    world.wait(10 * LIMITS.seatGraceMs)
    expect(world.manager.size).toBe(0)
    expect((world.manager as unknown as { roomOfSocket: Map<string, string> }).roomOfSocket.size).toBe(0)
  }), { numRuns: 300 })

  const rare = Object.entries(happened).filter(([, count]) => count < 10)
  expect(rare, `十分に起きなかったことがある。全体: ${JSON.stringify(happened)}`).toEqual([])
})
