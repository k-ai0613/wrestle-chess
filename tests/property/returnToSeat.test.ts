import { EventEmitter } from 'node:events'
import * as fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createGameServer } from '../../server/src/app'
import type { GameState } from '../../src/types'
import type { RoomResponse } from '../../src/utils/onlineProtocol'

// 1つの席を2つの画面で開き、席に戻る・退室・切断を、でたらめな順に行う。
// 結果は、操作がサーバーに届く順番と、切れたことにサーバーが気づく順番で決まる。その順番を作れるように、
// 通信だけをにせ物（server/src/app.ts が使う機能だけを持つ）にして、本物のサーバーの処理を動かす

const network = vi.hoisted(() => ({
  server: null as unknown as EventEmitter & { engine: EventEmitter },
  lines: new Map<string, unknown>(),
}))

vi.mock('../../server/node_modules/socket.io', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Server: class extends EventEmitter {
      engine = new EventEmitter()
      sockets = { sockets: network.lines }
      constructor() {
        super()
        network.server = this
        network.lines.clear()
      }
      to(room: string) { return linesIn(room) }
      in(room: string) { return linesIn(room) }
    },
  }
})

// サーバーから見た1つの接続。socket.io と同じ約束で動く:
// 切れると、その場で disconnect を知らせる。切れた後に届いた操作と返事は捨てる
class Line extends EventEmitter {
  connected = true
  held: (() => void)[] | null = null // 画面から送ったものが途中で止まっている間は、ここに溜まる
  data = {}
  rooms: Set<string>
  conn = Object.assign(new EventEmitter(), { request: { headers: {}, socket: { remoteAddress: '192.0.2.1' } } })
  handshake: { auth: { tab: string } }

  constructor(readonly id: string, tab: string, private readonly toScreen: (event: string, args: unknown[]) => void) {
    super()
    this.rooms = new Set([id])
    this.handshake = { auth: { tab } }
    network.lines.set(id, this)
    network.server.engine.emit('connection', this.conn)
    network.server.emit('connection', this)
  }

  // 画面からサーバーへ
  receive(event: string, ...args: unknown[]) {
    if (this.held) this.held.push(() => this.receive(event, ...args))
    else if (this.connected) super.emit(event, ...args)
  }
  arrive() {
    const held = this.held ?? []
    this.held = null
    held.forEach(send => send())
  }
  // サーバーから画面へ
  override emit(event: string, ...args: unknown[]) { if (this.connected) this.toScreen(event, args); return true }
  timeout(ms: number) {
    return {
      emit: (event: string, callback: (error: Error | null) => void) => {
        let isOver = false // 時間切れの後の返事は捨てる
        const timer = setTimeout(() => { isOver = true; callback(new Error('timeout')) }, ms)
        this.emit(event, () => { if (this.connected && !isOver) { clearTimeout(timer); callback(null) } })
      },
    }
  }

  join(room: string) { this.rooms.add(room) }
  leave(room: string) { this.rooms.delete(room) }
  to(room: string) { return linesIn(room, this) }
  disconnect() { this.emit('disconnect'); this.cut() }
  cut() {
    if (!this.connected) return
    this.rooms.clear()
    network.lines.delete(this.id)
    this.connected = false
    super.emit('disconnect')
    this.conn.emit('close')
  }
}

const linesIn = (room: string, except?: Line) => {
  const each = (run: (line: Line) => void) => ([...network.lines.values()] as Line[]).filter(line => line.rooms.has(room) && line !== except).forEach(run)
  return {
    emit: (event: string, ...args: unknown[]) => each(line => line.emit(event, ...args)),
    disconnectSockets: () => each(line => line.disconnect()),
    socketsLeave: () => each(line => line.leave(room)),
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Tab = 'a' | 'b'
type Move = 'return' | 'join' | 'drop' | 'leave' | 'leaveAndClose'
type Action = { kind: Move; tab: Tab } | { kind: 'notice'; pick: number } | { kind: 'arrive'; pick: number } | { kind: 'wait' } | { kind: 'friend' }

class World {
  using: Record<Tab, Line | null> = { a: null, b: null } // それぞれの画面が、今使っている接続
  answers = new Map<Line, string>() // 席に戻れたか（席の色か、断られた理由）
  friendSees = 'まだ入っていない'
  private dropped: Line[] = [] // 電波が無言で切れた接続。サーバーは、切れたことにまだ気づいていない
  private stalled: Line[] = [] // 手放したが、送った操作がまだ届いていない接続
  private questions: [Line, () => void][] = [] // 「まだいるか」と聞かれて、まだ返事をしていない
  private seat = { roomId: '', token: '' }
  private count = 0

  constructor(isPlaying: boolean) {
    createGameServer({ allowedOrigins: [] })
    const host = this.open('a')
    host.receive('createRoom', 'wrestle', (res: World['seat']) => { this.seat = res })
    this.answers.set(host, 'black')
    if (isPlaying) this.invite()
  }

  private open(tab: Tab): Line {
    const line: Line = new Line(`${tab}-${++this.count}`, tab, (event, [reply]) => {
      if (this.using[tab] !== line) return
      if (event === 'areYouThere') this.questions.push([line, reply as () => void])
      if (event === 'disconnect') this.using[tab] = null
    })
    this.using[tab] = line
    return line
  }

  // 友達が入る。部屋を作った人の席に接続が残っていれば、対局が始まる
  private invite() {
    const show = (state: GameState | null) => { this.friendSees = !state ? '待っている' : state.winner ? `${state.winner} ${state.endReason}` : '対局中' }
    new Line('friend', 'friend', (event, [state]) => {
      if (event === 'gameState') show(state as GameState)
      if (event === 'roomClosed') this.friendSees = '部屋が閉じた'
    }).receive('joinRoom', this.seat.roomId, null, (res: RoomResponse) => {
      if (res.success) show(res.gameState)
      else this.friendSees = '部屋が無い'
    })
  }

  private close(line: Line) {
    for (const tab of ['a', 'b'] as const) if (this.using[tab] === line) this.using[tab] = null
    queueMicrotask(() => line.cut())
  }

  // return は、自動のつなぎ直し（ほかの画面がいる席は取らない）。join は、「対戦に戻る」（いつも席を取る）
  async enter(kind: 'return' | 'join', tab: Tab, held: Line['held'] = null): Promise<Line> {
    const line = this.open(tab)
    line.held = held
    line.receive(kind === 'return' ? 'returnToSeat' : 'joinRoom', this.seat.roomId, this.seat.token, (res: RoomResponse) => {
      this.answers.set(line, res.success ? res.color : res.error)
      if (!res.success) this.close(line)
    })
    await settle()
    return line
  }

  // 席に戻る操作と退室が、途中で止まったまま、接続を手放した
  async giveUp(kind: 'return' | 'join', tab: Tab, isLeaving: boolean) {
    const line = await this.enter(kind, tab, [])
    if (isLeaving) line.receive('leaveRoom', () => {})
    this.using[tab] = null
    this.stalled.push(line)
  }

  async run(actions: Action[]) {
    for (const action of actions) {
      if (action.kind === 'wait') {
        for (const [line, reply] of this.questions.splice(0)) if (Object.values(this.using).includes(line)) reply()
        vi.advanceTimersByTime(1000)
      } else if (action.kind === 'notice') this.dropped.splice(action.pick, 1)[0]?.cut()
      else if (action.kind === 'arrive') this.stalled.splice(action.pick, 1)[0]?.arrive()
      else if (action.kind === 'friend') {
        if (this.friendSees === 'まだ入っていない') this.invite()
      } else {
        const line = this.using[action.tab]
        if (action.kind === 'return' || action.kind === 'join') {
          if (!line) await this.enter(action.kind, action.tab)
        } else if (line) {
          this.using[action.tab] = null
          if (action.kind === 'drop') this.dropped.push(line)
          else line.receive('leaveRoom', () => {})
          if (action.kind === 'leaveAndClose') this.close(line)
        }
      }
      await settle()
    }
  }

  // 止まっていた操作が届き、答えが出て、切れた接続のすべてにサーバーが気づくまで待ってから、合言葉で席に着けるかを見る
  async isSeatKept(): Promise<boolean> {
    await this.run(this.stalled.map(() => ({ kind: 'arrive', pick: 0 })))
    await this.run([...Array(5).fill({ kind: 'wait' }), ...this.dropped.map(() => ({ kind: 'notice' as const, pick: 0 }))])
    return this.answers.get(await this.enter('join', 'a')) === 'black'
  }
}
const settle = async () => { for (let i = 0; i < 8; i++) await null }

const tab = fc.constantFrom<Tab>('a', 'b')
const time = fc.oneof(fc.record({ kind: fc.constant('notice' as const), pick: fc.nat(2) }), fc.constant({ kind: 'wait' as const }))
const times = fc.array(time, { maxLength: 5 })
const moves = (...kinds: Move[]) => fc.array(fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom(...kinds), tab }) }, { weight: 1, arbitrary: time },
), { maxLength: 8 })
const enters = fc.constantFrom<'return' | 'join'>('return', 'join')
const RUNS = { numRuns: 3000 }

test('ほかに使っている画面が無ければ、今の接続が席に戻り、退室を押せば席が空く', async () => {
  const last = fc.constantFrom<Move | null>(null, 'leave', 'leaveAndClose')
  await fc.assert(fc.asyncProperty(fc.boolean(), moves('return', 'join', 'drop'), tab, last, times, async (isPlaying, before, me, leave, after) => {
    const world = new World(isPlaying)
    await world.run([...before, { kind: 'drop', tab: me === 'a' ? 'b' : 'a' }])
    const line = world.using[me] ?? await world.enter('return', me)
    if (leave) await world.run([{ kind: leave, tab: me }])
    await world.run(after)
    expect(await world.isSeatKept()).toBe(!leave)
    if (!leave) expect(world.answers.get(line)).toBe('black')
  }), RUNS)
})

test('同じ画面の前の接続への操作が、今の接続が席にいる間に遅れて届いても、席は残り、対局は続く', async () => {
  const late = fc.array(fc.tuple(enters, fc.boolean()), { minLength: 1, maxLength: 2 })
  const arrivals = fc.array(fc.oneof(time, fc.record({ kind: fc.constant('arrive' as const), pick: fc.nat(1) })), { maxLength: 5 })
  await fc.assert(fc.asyncProperty(moves('return', 'join', 'drop'), late, enters, arrivals, arrivals, async (before, olds, how, during, after) => {
    const world = new World(true)
    await world.run([...before, { kind: 'drop', tab: 'a' }, { kind: 'drop', tab: 'b' }])
    for (const [kind, isLeaving] of olds) await world.giveUp(kind, 'a', isLeaving)
    const line = await world.enter(how, 'a')
    await world.run([...during, ...Array(4).fill({ kind: 'wait' })])
    expect(world.answers.get(line)).toBe('black')
    world.using.a = null // 電波が無言で切れた。サーバーは気づかず、まだいるかと聞かれても返事をしない
    await world.run(after)
    expect(await world.isSeatKept()).toBe(true)
    expect(world.friendSees).toBe('対局中')
  }), RUNS)
})

test('対局が始まる前に届いた退室では、答えを待つ間に始まっていても勝敗は付かない。始まった後に届けば負けになる', async () => {
  let cancelled = 0
  const friend = fc.constant({ kind: 'friend' as const })
  const visits = fc.array(fc.oneof(time, friend), { maxLength: 5 })
  await fc.assert(fc.asyncProperty(moves('return', 'join', 'drop'), tab, fc.boolean(), fc.constantFrom<Move>('leave', 'leaveAndClose'), visits, async (before, me, isEarly, leave, after) => {
    const world = new World(false)
    await world.run([...before, { kind: 'drop', tab: me === 'a' ? 'b' : 'a' }, ...(isEarly ? [{ kind: 'friend' as const }] : [])])
    if (!world.using[me]) await world.enter('return', me)
    const hasStarted = world.friendSees === '対局中'
    expect(hasStarted).toBe(isEarly)
    await world.run([{ kind: leave, tab: me }, ...after])
    expect(await world.isSeatKept()).toBe(false)
    if (hasStarted) expect(world.friendSees).toBe('white left')
    else expect(['まだ入っていない', '部屋が無い', '部屋が閉じた']).toContain(world.friendSees)
    if (world.friendSees === '部屋が閉じた') cancelled++
  }), RUNS)
  expect(cancelled).toBeGreaterThan(RUNS.numRuns / 20)
})

test('席に戻った画面には、その前に押された退室は効かない。その画面が切れても、席は残る', async () => {
  let returned = 0
  await fc.assert(fc.asyncProperty(fc.boolean(), moves('return', 'join', 'drop', 'leave', 'leaveAndClose'), tab, enters, times, times, async (isPlaying, before, me, how, during, after) => {
    const world = new World(isPlaying)
    await world.run([...before, { kind: 'drop', tab: me }])
    const line = await world.enter(how, me)
    await world.run(during)
    if (world.answers.get(line) !== 'black') return
    if (how === 'return') returned++
    line.cut()
    await world.run(after)
    expect(await world.isSeatKept()).toBe(true)
  }), RUNS)
  expect(returned).toBeGreaterThan(RUNS.numRuns / 10)
})

test('席にいる画面が返事をする限り、ほかの画面が自動で戻ろうとしても、退室しても、席は変わらない', async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), moves('return', 'join', 'drop'), moves('return', 'drop', 'leave', 'leaveAndClose'), async (isPlaying, before, others) => {
    const world = new World(isPlaying)
    await world.run([...before, { kind: 'drop', tab: 'a' }])
    const line = await world.enter('join', 'a')
    await world.run(others.map(action => ('tab' in action ? { ...action, tab: 'b' } : action)))
    await world.run(Array(4).fill({ kind: 'wait' }))
    expect(line.connected).toBe(true)
    await world.run([{ kind: 'drop', tab: 'a' }])
    expect(await world.isSeatKept()).toBe(true)
  }), RUNS)
})
