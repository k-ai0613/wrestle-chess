import type { AddressInfo } from 'node:net'
import timers from 'node:timers'
import { act, screen } from '@testing-library/react'
import { NodeWebSocket } from 'engine.io-client'
import type { ManagerOptions, Socket, SocketOptions } from 'socket.io-client'
import { expect, onTestFinished, vi } from 'vitest'
import { createGameServer } from '../../server/src/app'
import type { GameMode, GameState, HexCoord } from '../../src/types'
import type { ClientToServerEvents, RoomResponse, ServerToClientEvents } from '../../src/utils/onlineProtocol'
import { openApp, press } from './app'

// 画面を、本物の対戦サーバー（同じプロセスの空きポート）につないで確かめる補助。
// 使うテストの先頭に、次の1行を書く
//   vi.mock('socket.io-client', async original => (await import('../support/online')).tap(await original()))

type ClientLibrary = typeof import('socket.io-client')
type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>
type Joined = Extract<RoomResponse, { success: true }>

let library: ClientLibrary
let url = '' // 画面の接続先
let server = '' // 動いている対戦サーバー
const appSockets: ClientSocket[] = []

// 続けて届いた2通は、本物のブラウザと同じく、1通目の後始末（await の続き）まで済ませてから2通目を処理させる。
// Node の既定では2通を続けて処理し、ブラウザで起きる不具合が隠れる
const { createSocket } = NodeWebSocket.prototype
NodeWebSocket.prototype.createSocket = function (uri, protocols, options) {
  return createSocket.call(this, uri, protocols, { ...options, allowSynchronousEvents: false })
}

// 画面の接続先を、テストのサーバーに向ける。画面が作った接続は appSocket() で取り出せる
export const tap = (real: ClientLibrary) => {
  library = real
  const io = (_url: string, options: Partial<ManagerOptions & SocketOptions>) => {
    const socket: ClientSocket = real.io(url, options)
    appSockets.push(socket)
    return socket
  }
  return { ...real, io }
}
export const appSocket = () => appSockets.at(-1)!

export const connectTo = (address: string) => { url = address }

// サーバーは、テストごとに立てて、終わったら閉じる。戻り値はポート。
// つなぎ先は localhost と書かない。IPv6 と IPv4 のどちらでつながるかが PC の混み具合で変わり、別の接続元に数えられたり、断られたりする
export async function startServer(limits: Omit<Parameters<typeof createGameServer>[0], 'allowedOrigins'> = {}) {
  const { httpServer, close } = createGameServer({ allowedOrigins: [], ...limits })
  await new Promise<void>(done => httpServer.listen(0, '127.0.0.1', done))
  const opened = (httpServer.address() as AddressInfo).port
  server = `http://127.0.0.1:${opened}`
  connectTo(server)
  onTestFinished(() => {
    server = ''
    return close()
  })
  return opened
}

// サーバーの生存確認（ping）だけは、グローバルでなく node:timers の時計で動く。止めた時計で一緒に進むよう、同じものに向ける
Object.assign(timers, {
  setTimeout: (callback: () => void, ms: number) => globalThis.setTimeout(callback, ms),
  clearTimeout: (timer: number) => globalThis.clearTimeout(timer),
})

// 時計を止める。画面とサーバーの両方が、この時計で動く（画面を開く前に呼ぶ。終わったら vi.useRealTimers）
export const stopClock = () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
}

export const roomCount = async (): Promise<number> => {
  const res = await fetch(`${server}/health`)
  return ((await res.json()) as { rooms: number }).rooms
}

// 時計を進める。前後に、送ったものが届くのを待つ（サーバーと3往復する間に、先に送ったものは届いている）。
// 待たないと、切れたことに相手が気づくのが時計を進めた後になるなど、PCの速さで結果が変わる。
// 45秒以上を一度に進めると、生存確認（ping）が間に合わずに接続が切れる。長く進めるときは advanceSlowly を使う
export async function advance(ms: number) {
  const settle = async () => { for (let i = 0; server && i < 3; i++) await roomCount() }
  await settle()
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await settle()
}

// 時計を1秒ずつ進める。通信の往復を挟んで続くこと（つなぎ直しなど）と、起きないことを確かめるときに使う
// （一度に進めると、起きるはずのことも、通信が済む前に時間切れになって起きない）
export async function advanceSlowly(seconds: number) {
  for (let i = 0; i < seconds; i++) await advance(1_000)
}

// 本物の時計で5秒まで待つ。止めた時計は進めない（vi.waitFor は、確かめるたびに進めるので、遅いPCほど多く進む）
const { setTimeout: realSetTimeout } = globalThis
export async function eventually<T>(check: () => T | Promise<T>): Promise<T> {
  const deadline = performance.now() + 5_000
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (performance.now() > deadline) throw error
    }
    await new Promise(done => { realSetTimeout(done, 10) })
  }
}
export const sees = (text: string | RegExp) => eventually(() => screen.getByText(text))
export const roomId = () => screen.getByTestId('room-id').textContent
export const seatRecords = () =>
  JSON.parse(localStorage.getItem('wrestle-chess:seats') ?? '[]') as { roomId: string; token: string; isHeld?: boolean }[]

// 画面の相手をする、もう1つの端末
export class Player {
  readonly socket: ClientSocket
  state: GameState | null = null
  room: Joined | null = null
  isRematchOffered = false

  constructor() {
    this.socket = library.io(url, { forceNew: true, transports: ['websocket'] })
    onTestFinished(() => { this.socket.disconnect() })
    this.socket.on('gameState', state => { this.state = state })
    this.socket.on('rematchOffered', () => { this.isRematchOffered = true })
    this.socket.on('playerStatus', ({ color, connected, left }) => {
      if (this.room) this.room.seats[color] = { connected, left }
    })
  }

  // 「まだいるか」と聞かれたら、本物の画面と同じく返事をする。ふだんは返事をしないので、聞かれないはずの場面で聞かれると、待たされて気づく
  answering() {
    this.socket.on('areYouThere', reply => reply())
    return this
  }

  async create(mode: GameMode = 'wrestle') {
    return this.enter(await this.socket.timeout(5_000).emitWithAck('createRoom', mode))
  }
  async join(id: string, token: string | null = null) {
    return this.enter(await this.socket.timeout(5_000).emitWithAck('joinRoom', id, token))
  }
  private enter(res: RoomResponse): Joined {
    if (!res.success) throw new Error(res.error)
    this.room = res
    this.state = res.gameState
    return res
  }

  async move(from: HexCoord, to: HexCoord) {
    const piece = this.state!.pieces.find(p => p.position.q === from.q && p.position.r === from.r)!
    expect(await this.socket.timeout(5_000).emitWithAck('move', piece.id, to)).toEqual({ success: true })
  }
  act(event: 'resign' | 'resetGame' | 'leaveRoom') {
    return this.socket.timeout(5_000).emitWithAck(event)
  }
}

export async function createRoom(mode = '押し出し'): Promise<string> {
  openApp()
  await press('オンライン対戦')
  await press(mode)
  await press('ルームを作成')
  return (await eventually(roomId))!
}

// 画面が部屋を作った側（1局目は黒）
export async function startAsBlack(limits = {}) {
  await startServer(limits)
  const id = await createRoom()
  const rival = new Player()
  await rival.join(id)
  await sees('あなたの番です')
  return { id, rival }
}

// 画面が招待された側（1局目は白）
export async function startAsWhite(limits = {}) {
  await startServer(limits)
  const rival = new Player()
  const { roomId: id } = await rival.create()
  openApp(`/?room=${id}`)
  await press('ルームに参加')
  await sees('相手の番です')
  return { id, rival }
}

// 画面が、席の埋まった部屋に観戦で入って待っている側。部屋を作った人が離れているので、まだ始まらない
export async function startAsWaiting(limits = {}) {
  await startServer(limits)
  const host = new Player()
  const { roomId: id, token } = await host.create()
  host.socket.disconnect()
  const guest = new Player()
  await guest.join(id)
  openApp(`/?room=${id}`)
  await press('ルームに参加')
  await sees('観戦者として入りました。対局が始まるのを待っています...')
  return { id, token, guest }
}

// 電波が切れた（画面はすぐ気づいて、自動でつなぎ直す）
export const cut = () => { appSocket().io.engine.close() }

// 無言で切れた。サーバーからの内容が届かなくなる（つなぎ直すと元に戻る）。戻り値を呼ぶと、届いていなかった分がまとめて届き、元に戻る。
// both なら、画面からの内容も、切ったことも、サーバーに届かない
export function silence({ both = false, socket = appSocket() } = {}): () => void {
  const { transport } = socket.io.engine
  if (both) Object.assign(transport, { doWrite: () => {}, doClose: () => {} })
  const deliver = transport.listeners('packet')
  const held: unknown[] = []
  transport.off('packet')
  transport.on('packet', packet => { held.push(packet) })
  return () => {
    transport.off('packet')
    deliver.forEach(listener => { transport.on('packet', listener) })
    held.forEach(packet => deliver.forEach(listener => (listener as (p: unknown) => void)(packet)))
  }
}

// 次につながった直後から、サーバーからの内容が届かない。戻り値を呼ぶと、まとめて届く
export const silenceNextConnection = (): (() => void) => {
  const socket = appSocket()
  let deliver = () => {}
  socket.once('connect', () => { deliver = silence({ socket }) })
  return () => deliver()
}

// 次につながった直後から、画面から送ったものが途中で止まる。戻り値を呼ぶと、まとめて届く
export const stallNextConnection = (): (() => void) => {
  const socket = appSocket()
  const sender = socket as unknown as { packet: (packet: unknown) => void }
  const send = sender.packet.bind(socket)
  const held: unknown[] = []
  socket.once('connect', () => { sender.packet = packet => { held.push(packet) } })
  return () => {
    sender.packet = send
    held.forEach(packet => send(packet))
  }
}

// 次の返事の中身を差し替える（画面とサーバーの版がずれているとき）
export function replaceNextReply(reply: unknown, socket = appSocket()): void {
  const receiver = socket as unknown as { onack: (packet: { data: unknown[] }) => void }
  const original = receiver.onack.bind(socket)
  receiver.onack = packet => {
    receiver.onack = original
    original({ ...packet, data: [reply] })
  }
}
