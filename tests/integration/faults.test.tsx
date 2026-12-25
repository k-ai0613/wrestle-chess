import { createServer, connect, type Socket as TcpSocket } from 'node:net'
import type { AddressInfo } from 'node:net'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import { useGameStore } from '../../src/store/gameStore'
import type { GameState } from '../../src/types'
import { WATCH_ONLY } from '../../src/utils/onlineProtocol'
import { saveSeat } from '../../src/utils/seatStorage'
import { button, hasButton, lookAt, openApp, press, tap, user } from '../support/app'
import {
  Player, advance, advanceSlowly, appSocket, connectTo, createRoom, cut, eventually, replaceNextReply, roomCount, roomId, seatRecords,
  sees, silence, silenceNextConnection, stallNextConnection, startAsBlack, startAsWaiting, startAsWhite, startServer, stopClock,
} from '../support/online'

vi.mock('socket.io-client', async original => (await import('../support/online')).tap(await original()))

const game = () => useGameStore.getState()
const shows = (text: string | RegExp) => screen.queryByText(text) !== null
const alertText = () => screen.queryByRole('alert')?.textContent ?? null
const at = (q: number, r: number) => ({ q, r })
const answer = (name: string) =>
  act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name })) })
const reload = () => {
  cleanup()
  openApp()
}
const reconnected = () => eventually(() => expect(shows('再接続しています...')).toBe(false))
const NOT_CONNECTED = '接続できませんでした。時間をおいて試してください'

beforeEach(stopClock)
afterEach(() => {
  vi.useRealTimers()
})

describe('サーバーにつながらない', () => {
  // 画面とサーバーの間に立つ。refuses は、つなぎに来た相手（何本目か）を通さないとき true を返す
  const startProxy = async (refuses: (client: TcpSocket, count: number) => boolean) => {
    const target = await startServer()
    const opened: TcpSocket[] = []
    const proxy = createServer(client => {
      opened.push(client)
      client.on('error', () => {})
      if (refuses(client, opened.length)) return
      const upstream = connect(target, '127.0.0.1').on('error', () => {})
      client.on('close', () => upstream.destroy())
      client.pipe(upstream).pipe(client)
    })
    await new Promise<void>(done => proxy.listen(0, '127.0.0.1', done))
    onTestFinished(() => { opened.forEach(socket => socket.destroy()); proxy.close() })
    connectTo(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`)
    return opened
  }

  // あきらめる壊れ方のうち、回数でやめるものは少しずつ進めたとき、時間切れでやめるものは一度に進めたときに見える
  test.each([
    ['少しずつ', () => advanceSlowly(30)],
    ['一度に', () => advance(30_000)],
  ])('休止していたサーバーが起きるまで待ち、起きたら部屋ができる（時計を%s進める）', async (_how, passHalfMinute) => {
    let isAsleep = true
    const opened = await startProxy(client => {
      if (isAsleep) client.destroy()
      return isAsleep
    })
    openApp()
    await press('オンライン対戦')
    await press('ルームを作成')
    await passHalfMinute()
    expect(hasButton('作成中...')).toBe(true)
    expect(opened.length).toBeLessThan(20) // 断られるたびに間が延びる（長くて5秒）。1回に WebSocket と HTTP の2本なので、多くて18本
    isAsleep = false
    // 断られてから次につなぎに行くまでの待ちは、長くても5秒。0.5秒ずつ、6秒まで進める
    for (let i = 0; i < 12 && !screen.queryByTestId('room-id'); i++) await advance(500)
    await eventually(roomId)
  })

  test('75秒待ってもだめなら知らせて、もう一度押せる', async () => {
    connectTo('http://127.0.0.1:1')
    openApp()
    await press('オンライン対戦')
    await press('ルームを作成')
    await advance(74_000)
    expect(alertText()).toBeNull()
    await advance(1_500)
    expect(alertText()).toBe(NOT_CONNECTED)
    expect((button('ルームを作成') as HTMLButtonElement).disabled).toBe(false)
  })

  test('ロビーで電波が切れ、自動でつなぎ直している途中に押しても、部屋ができる', async () => {
    await startServer()
    openApp('/?room=ABC234')
    await press('ルームに参加')
    await sees('ルームが見つかりません')
    const socket = appSocket()
    let deliver: (() => void) | undefined
    // 通信路は開いたが、つながったという返事は、まだ届いていない
    socket.io.once('open', () => { deliver = silence({ socket }) })
    cut()
    await advance(2_000)
    await eventually(() => expect(deliver).toBeDefined())
    await act(async () => {
      fireEvent.click(button('ルームを作成'))
      deliver!()
    })
    await eventually(roomId)
    expect(alertText()).toBeNull()
  })

  // 最初の何本かは、つながっても何も返さない（電波の切り替わりで、無言のまま止まった接続）
  const startStuckServer = (stuck: number) => startProxy((client, count) => {
    if (count <= stuck) client.resume()
    return count <= stuck
  })

  test('最初の接続が無言で止まっても、つなぎ直して部屋ができる', async () => {
    const opened = await startStuckServer(1)
    openApp()
    await press('オンライン対戦')
    await press('ルームを作成')
    await eventually(() => expect(opened).toHaveLength(1))
    await advance(20_000)
    await eventually(() => expect(opened[0].destroyed).toBe(true)) // 止まった接続は手放す
    await advance(2_000)
    await eventually(roomId)
  })

  test('止まった接続を待っている間に「戻る」を押すと、接続を手放し、つなぎ直しもしない', async () => {
    const opened = await startStuckServer(Infinity)
    openApp()
    await press('オンライン対戦')
    await press('ルームを作成')
    await eventually(() => expect(opened).toHaveLength(1))
    await press('戻る')
    await eventually(() => expect(opened[0].destroyed).toBe(true))
    await advanceSlowly(90)
    expect(opened).toHaveLength(1)
    expect(hasButton('ローカル対戦')).toBe(true)
  })

  test('席に戻る途中で止まった接続も、「戻る」を押すと手放す。席の記録は残る', async () => {
    const opened = await startStuckServer(Infinity)
    localStorage.setItem('wrestle-chess:seats', JSON.stringify([{ roomId: 'ABC234', token: 'a'.repeat(32), savedAt: Date.now() }]))
    openApp()
    await press('対戦に戻る')
    await eventually(() => expect(opened).toHaveLength(1))
    await press('戻る')
    await eventually(() => expect(opened[0].destroyed).toBe(true))
    expect(hasButton('対戦に戻る')).toBe(true)
  })

  test('参加が75秒で時間切れになってつなぎ直すときも、止まった接続を残さない', async () => {
    const opened = await startStuckServer(Infinity)
    openApp('/?room=ABC234')
    await press('ルームに参加')
    for (const [seconds, count] of [[0, 1], [22, 2], [23, 3], [25, 4]]) { // 20秒ごとに見切って、少し待ってからつなぎ直す
      await advance(seconds * 1_000)
      await eventually(() => expect(opened).toHaveLength(count))
    }
    await advance(5_500)
    expect(alertText()).toBe(NOT_CONNECTED)
    await eventually(() => expect(opened).toHaveLength(5))
    await eventually(() => expect(opened.map(socket => socket.destroyed)).toEqual([true, true, true, true, false]))
  })
})

describe('部屋に入る返事が来ない・読めない', () => {
  const openInvite = async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    return { id, host }
  }
  // サーバーでは席に着いて、対局も始まっている。つなぎ直して席だけを残すので、負けにならない
  const isSeatKept = (host: Player) => eventually(() => {
    expect(host.state?.winner).toBeNull()
    expect(host.room!.seats.white).toEqual({ connected: false, left: false })
  })

  test('返事が無ければ10秒で知らせる。もう一度参加すると、同じ席で対局に入れる。入れるまでは、入れた部屋に数えない', async () => {
    const { id, host } = await openInvite()
    silenceNextConnection()
    for (let attempt = 0; attempt < 2; attempt++) {
      await press('ルームに参加')
      await eventually(() => expect(host.room!.seats.white.connected).toBe(true))
      await advance(10_000)
      expect(alertText()).toBe(NOT_CONNECTED)
      expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: true })])
      await isSeatKept(host)
      await eventually(() => expect(appSocket().connected).toBe(true))
      if (attempt === 0) silence()
    }
    await press('ルームに参加')
    await sees('相手の番です')
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: false })])
  })

  test('返事の形が違っても同じ。メニューの「対戦に戻る」からも入れる', async () => {
    const { host } = await openInvite()
    replaceNextReply({ success: true, roomId: 'ABC234' })
    await press('ルームに参加')
    await sees(NOT_CONNECTED)
    await isSeatKept(host)
    await press('戻る')
    await isSeatKept(host)
    await press('対戦に戻る')
    await sees('相手の番です')
  })

  test('部屋を作る返事が読めなければ知らせて、もう一度作れる', async () => {
    await startServer()
    openApp()
    await press('オンライン対戦')
    replaceNextReply({ ok: 1 })
    await press('ルームを作成')
    await sees(NOT_CONNECTED)
    await press('ルームを作成')
    await eventually(roomId)
    expect(alertText()).toBeNull()
    expect(await roomCount()).toBe(1)
  })

  // 観戦で待っていて、空いた席に着こうとしたが、返事が無い（か、読めない）
  const takeSeat = async (breakReply: () => void, limits = {}) => {
    const { id, token, guest } = await startAsWaiting(limits)
    guest.socket.disconnect()
    await eventually(() => button('席に着いて対戦する'))
    breakReply()
    await press('席に着いて対戦する')
    return { id, token }
  }

  test('席に着けたか分からないまま「戻る」を押しても、席は残り、メニューから戻れる', async () => {
    await takeSeat(silence)
    silenceNextConnection()
    await advance(10_000)
    expect(alertText()).toBe(NOT_CONNECTED)
    await press('戻る')
    await advance(25_000)
    await press('対戦に戻る')
    await sees('部屋を作った人が戻るのを待っています...')
  })

  test('席に着けたか分からないまま「戻る」を押しても、始まっていた対局は負けにならず、メニューから戻れる', async () => {
    const { id, token } = await takeSeat(silence)
    expect((button('席に着いて対戦する') as HTMLButtonElement).disabled).toBe(true)
    silenceNextConnection()
    await advance(10_000)
    expect(alertText()).toBe(NOT_CONNECTED)
    await eventually(() => expect(appSocket().connected).toBe(true))
    const host = new Player()
    await host.join(id, token)
    await eventually(() => expect(host.state).not.toBeNull()) // つなぎ直して席に着いていたので、始まった
    await press('戻る')
    await isSeatKept(host)
    await press('対戦に戻る')
    await sees('相手の番です')
  })

  test.each([
    ['無くても', silence],
    ['読めなくても', () => replaceNextReply({ success: true })],
  ])('観戦から席に着く返事が%s、つなぎ直すと席に着いていて、知らせは消える', async (_how, breakReply) => {
    const { id, token } = await takeSeat(breakReply)
    await advance(10_000)
    await sees('部屋を作った人が戻るのを待っています...')
    expect(alertText()).toBeNull()
    await new Player().join(id, token)
    await sees('相手の番です')
  })

  test('席に着けたか分からないうちに部屋が閉じたら、つながらないという知らせの代わりに、それを知らせる', async () => {
    await takeSeat(silence, { seatGraceMs: 12_000 }) // 部屋を作った人は、もう離れている
    silenceNextConnection()
    await advance(10_000)
    expect(alertText()).toBe(NOT_CONNECTED)
    await eventually(() => expect(appSocket().connected).toBe(true))
    await advance(2_500)
    expect(await roomCount()).toBe(0)
    await advance(10_000)
    await sees(/^部屋は閉じられました/)
  })
})

describe('対局中の返事が来ない', () => {
  test('手は届いていて返事だけが無いときは、5秒で知らせ、つなぎ直した盤面に手が反映されている', async () => {
    const { rival } = await startAsBlack()
    silence()
    await tap(2, -2)
    await tap(2, -1)
    await eventually(() => expect(rival.state!.currentTurn).toBe('white'))
    await advance(4_500)
    expect(shows('送信中...')).toBe(true)
    await advance(500)
    expect(alertText()).toBe('指した手を確認できませんでした。最新の盤面で確かめてください')
    await sees('相手の番です')
    expect(lookAt(2, -1).piece).toBe('black')
    expect(rival.state!.winner).toBeNull()
  })

  test('手が届いていなければ、元の盤面のままで、もう一度指せる', async () => {
    const { rival } = await startAsBlack()
    silence({ both: true })
    await tap(2, -2)
    await tap(2, -1)
    await advance(5_000)
    await reconnected()
    expect(alertText()).toBe('指した手を確認できませんでした。最新の盤面で確かめてください')
    expect(lookAt(2, -1).piece).toBeNull()
    expect(rival.state!.currentTurn).toBe('black')
    await tap(2, -2)
    await tap(2, -1)
    await sees('相手の番です')
    expect(alertText()).toBeNull()
  })

  test.each([
    ['指した手', async (rival: Player) => {
      silence({ both: true })
      await tap(2, -2)
      await tap(2, -1)
      await press('メニュー')
      await answer('抜ける')
      expect(rival.state!.winner).toBeNull() // 退室も届いていない。相手には、切断か時間切れとして伝わる
    }],
    ['再戦の申し込み', async (rival: Player) => {
      await rival.act('resign')
      await sees('黒の勝利！')
      silence({ both: true })
      await press('もう一度')
      await press('メニュー')
    }],
    ['入室', async (rival: Player) => {
      await rival.act('resign')
      await sees('黒の勝利！')
      await press('メニュー')
      const { roomId: id } = await new Player().create()
      await press('オンライン対戦')
      await user.type(screen.getByPlaceholderText('ルームIDを入力'), id)
      silenceNextConnection()
      await press('ルームに参加')
      await eventually(() => expect(appSocket().connected).toBe(true))
      await press('戻る')
    }],
  ])('%sの返事を待つ間に抜けると、後から失敗の知らせは出ず、次に作った部屋の接続も切れない', async (_name, leaveWaiting) => {
    const { rival } = await startAsBlack()
    await leaveWaiting(rival)
    await press('オンライン対戦')
    await press('ルームを作成')
    await eventually(roomId)
    const onDisconnect = vi.fn()
    appSocket().on('disconnect', onDisconnect)
    await advanceSlowly(30)
    expect(onDisconnect).not.toHaveBeenCalled()
    expect(alertText()).toBeNull()
  })

  test('投了の返事だけが無いときは、つなぎ直すと結果が出て、知らせは消える', async () => {
    const { rival } = await startAsBlack()
    silence()
    await press('投了')
    await answer('投了')
    await eventually(() => expect(rival.state!.winner).toBe('white'))
    await advance(5_000)
    await sees('白の勝利！')
    expect(alertText()).toBeNull()
  })

  test('投了が届いていなければ、知らせて、もう一度押せる', async () => {
    const { rival } = await startAsBlack()
    silence({ both: true })
    await press('投了')
    await answer('投了')
    await advance(5_000)
    await reconnected()
    expect(alertText()).toBe('返事を確認できませんでした。もう一度押してください')
    expect(rival.state!.winner).toBeNull()
    await press('投了')
    await answer('投了')
    await sees('白の勝利！')
    expect(alertText()).toBeNull()
  })

  test('確認を開いている間に電波が切れたら、押しても投了にならず、知らせる', async () => {
    const { rival } = await startAsBlack()
    await press('投了')
    cut()
    await sees('再接続しています...')
    await answer('投了')
    expect(alertText()).toBe('返事を確認できませんでした。もう一度押してください')
    await advance(2_000)
    await reconnected()
    expect(game().winner).toBeNull()
    expect(rival.state!.winner).toBeNull()
  })

  // 切れた後のつなぎ直しでは、席に戻る前に投了が届き、サーバーに断られる
  test('端末が眠って起きた直後に押して、投了にならなかったら、知らせて、もう一度押せる', async () => {
    const { rival } = await startAsBlack()
    vi.setSystemTime(Date.now() + 60_000) // 時計だけが進み、切断にはまだ気づいていない
    await press('投了')
    await answer('投了')
    await advanceSlowly(5)
    await sees('返事を確認できませんでした。もう一度押してください')
    await reconnected()
    expect(rival.state!.winner).toBeNull()
    await press('投了')
    await answer('投了')
    await sees('白の勝利！')
    expect(alertText()).toBeNull()
  })

  test.each([
    ['相手が先に投了していて、指した手が', async (rival: Player) => {
      await tap(2, -2)
      const deliver = silence()
      await rival.act('resign')
      await tap(2, -1)
      return deliver
    }, '黒の勝利！'],
    ['相手が先に投了していて、自分の投了が', async (rival: Player) => {
      const deliver = silence()
      await rival.act('resign')
      await press('投了')
      await answer('投了')
      return deliver
    }, '黒の勝利！'],
    ['相手が先に退室していて、再戦の申し込みが', async (rival: Player) => {
      await rival.act('resign')
      await sees('黒の勝利！')
      const deliver = silence()
      await rival.act('leaveRoom')
      await press('もう一度')
      return deliver
    }, '相手は退室しました'],
  ])('%s断られたときは、押し直すようには知らせない', async (_name, cross, result) => {
    const { rival } = await startAsBlack()
    const deliver = await cross(rival)
    await advance(0) // 断られた返事も、画面の手前まで届くのを待つ
    await act(async () => { deliver() })
    await sees(result)
    await advanceSlowly(3)
    expect(alertText()).toBeNull()
  })

  test('再戦の申し込みの返事が無く、つなぎ直しで申し込みが取り消されたら、もう一度押せる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    silence()
    await press('もう一度')
    await advance(5_000)
    await reconnected()
    expect(alertText()).toBe('返事を確認できませんでした。もう一度押してください')
    await press('もう一度')
    await eventually(() => button('相手の返事を待っています'))
    expect(alertText()).toBeNull()
    await rival.act('resetGame')
    await sees('相手の番です')
  })

  test.each([
    ['黒', startAsBlack], ['白', startAsWhite],
  ])('%sで遊んでいて、再戦の申し込みの返事が無い間に、相手が退室していたら、押し直すようには知らせない', async (color, start) => {
    const { rival } = await start()
    await rival.act('resign')
    await sees(`${color}の勝利！`)
    silence()
    await rival.act('leaveRoom')
    await press('もう一度')
    await advance(5_000)
    await reconnected()
    await sees('相手は退室しました')
    expect(hasButton('もう一度')).toBe(false)
    expect(alertText()).toBeNull()
  })

  test('端末が眠っている間に相手が退室していたら、起きた直後に「もう一度」を押しても、押し直すようには知らせない', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    silence({ both: true })
    await rival.act('leaveRoom')
    vi.setSystemTime(Date.now() + 60_000) // 時計だけが進み、切断にはまだ気づいていない
    await press('もう一度')
    await advanceSlowly(5)
    await sees('相手は退室しました')
    expect(alertText()).toBeNull()
  })

  test('相手が先に申し込んでいて、受ける返事が無く、届いてもいなければ、知らせて、もう一度押せる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await rival.act('resetGame')
    await sees('相手が再戦を希望しています')
    silence({ both: true })
    await press('もう一度')
    await advance(5_000)
    await reconnected()
    expect(alertText()).toBe('返事を確認できませんでした。もう一度押してください')
    await press('もう一度')
    await sees('相手の番です')
  })

  test('再戦の申し込みの後に無言で切れても、申し込みが残っていれば、待っている表示になる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    silence()
    await press('もう一度')
    await eventually(() => expect(rival.isRematchOffered).toBe(true))
    silence({ both: true })
    await advance(5_000)
    await eventually(() => button('相手の返事を待っています'))
    expect(alertText()).toBeNull()
    await rival.act('resetGame')
    await sees('相手の番です')
  })

  test('再戦の申し込みが届く前に、席を別の画面に譲ったら、次に入る部屋に、返事が無かったという知らせを持ち越さない', async () => {
    const { id, rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    const [{ token }] = seatRecords()
    Object.assign(appSocket().io.engine.transport, { doWrite: () => {} })
    await press('もう一度')
    await new Player().join(id, token)
    await sees('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')
    const { roomId: next } = await new Player().create()
    await user.type(screen.getByPlaceholderText('ルームIDを入力'), next)
    await press('ルームに参加')
    await sees('相手の番です')
    expect(alertText()).toBeNull()
  })

  test('返事の形が違う手は、通ったか分からないものとして知らせる', async () => {
    await startAsBlack()
    await tap(2, -2)
    replaceNextReply('ok')
    await tap(2, -1)
    await sees('指した手を確認できませんでした。最新の盤面で確かめてください')
    await sees('相手の番です')
  })

  test('返事の形が違う再戦の申し込みも、知らせてつなぎ直す', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    replaceNextReply('ok')
    await press('もう一度')
    await sees('返事を確認できませんでした。もう一度押してください')
  })
})

describe('席に戻る返事が来ない・読めない', () => {
  test('つなぎ直した先でも返事が無ければ、もう一度つなぎ直す', async () => {
    const { rival } = await startAsBlack()
    silenceNextConnection()
    cut()
    await sees('再接続しています...')
    await advance(2_000)
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(true)) // サーバーでは戻っている
    expect(shows('再接続しています...')).toBe(true)
    await advance(10_000)
    await eventually(() => expect(shows('再接続しています...')).toBe(false))
    await tap(2, -2)
    await tap(2, -1)
    await sees('相手の番です')
  })

  test.each([
    ['つながった直後', cut],
    ['席に戻る返事を待つ間', () => { setImmediate(cut) }],
  ])('つなぎ直しても、%sにまた切れたら、もう一度自動で戻る', async (_when, cutAgain) => {
    const { rival } = await startAsBlack()
    appSocket().once('connect', cutAgain)
    cut()
    await sees('再接続しています...')
    await advance(8_000)
    await reconnected()
    await tap(2, -2)
    await tap(2, -1)
    await sees('相手の番です')
    expect(rival.state!.winner).toBeNull()
  })

  test('つながってもすぐ切れる回線では、間を空けてつなぎ直し、サーバーに続けざまにつながない', async () => {
    await startAsBlack()
    let cutAt = Date.now()
    const waits: number[] = []
    appSocket().io.on('reconnect_attempt', () => { waits.push(Date.now() - cutAt) })
    const onConnect = vi.fn(() => {
      cutAt = Date.now()
      cut()
    })
    appSocket().on('connect', onConnect)
    cut()
    await advanceSlowly(10)
    expect(onConnect.mock.calls.length).toBeGreaterThan(3)
    expect(onConnect.mock.calls.length).toBeLessThan(15) // 間は1秒の前後（0.5〜1.5秒）
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(500)
  })

  test('返事の形が違えばロビーに戻って知らせる。席は残っていて、メニューから戻れる', async () => {
    const { rival } = await startAsBlack()
    replaceNextReply({ success: true })
    cut()
    await sees('再接続しています...')
    await advance(2_000)
    await sees(NOT_CONNECTED)
    await press('戻る')
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    expect(rival.state!.winner).toBeNull()
    await press('対戦に戻る')
    await sees('あなたの番です')
  })

  test('戻る返事を待つ間に「戻る」を押しても、席は残り、負けにならない', async () => {
    const { rival } = await startAsBlack()
    reload()
    await press('対戦に戻る')
    await press('戻る')
    await advance(25_000)
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    expect(rival.state!.winner).toBeNull()
    await press('対戦に戻る')
    await sees('あなたの番です')
  })

  test('サーバーでは席に戻った後、返事が届く前に「戻る」を押しても、席は残り、負けにならない', async () => {
    const { rival } = await startAsBlack()
    reload()
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(false))
    await press('対戦に戻る')
    const socket = appSocket()
    socket.once('connect', () => { silence({ socket }) })
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(true))
    await press('戻る')
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    expect(rival.state!.winner).toBeNull()
    expect(hasButton('対戦に戻る')).toBe(true)
  })

  test('サーバーにつながらなければ知らせる。席は残る', async () => {
    await startAsBlack()
    connectTo('http://127.0.0.1:1')
    reload()
    await press('対戦に戻る')
    expect(hasButton('参加中...')).toBe(true)
    await advance(75_500)
    expect(alertText()).toBe(NOT_CONNECTED)
    await press('戻る')
    expect(hasButton('対戦に戻る')).toBe(true)
  })

  test('切れている間に部屋が無くなっていたら、ロビーに戻って知らせ、席の記録も消す。次の部屋には何も持ち越さない', async () => {
    await startServer({ seatGraceMs: 300 })
    const watcher = new Player()
    await watcher.join(await createRoom(), WATCH_ONLY)
    await press('招待リンクをコピー')
    await sees('コピーしました')
    cut()
    await sees('再接続しています...')
    await eventually(() => expect(watcher.room!.seats.black.connected).toBe(false)) // サーバーが切断に気づいてから、時計を進める
    await advance(2_000)
    await sees(/^部屋は閉じられました/)
    expect(seatRecords()).toEqual([])
    await press('ルームを作成')
    await eventually(roomId)
    expect(alertText()).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('このIDを友達に共有してください')
  })

  test('戻る返事を待つ間に抜けると、遅れて届いた返事で対局画面に戻らない', async () => {
    await startAsBlack()
    const deliver = silenceNextConnection()
    cut()
    await sees('再接続しています...')
    await advance(2_000)
    await eventually(() => expect(appSocket().connected).toBe(true))
    await press('メニュー')
    await answer('抜ける')
    act(() => { deliver() })
    await advance(1_000)
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(hasButton('対戦に戻る')).toBe(false)
  })

  test('前の入室をやめて別の席に戻る途中なら、前の入室が時間切れになった後でも、「戻る」で席を失わない', async () => {
    const { id, rival } = await startAsBlack()
    reload()
    const host = new Player()
    const { roomId: other } = await host.create()
    await press('オンライン対戦')
    await user.type(screen.getByPlaceholderText('ルームIDを入力'), other)
    silenceNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(host.state).not.toBeNull())
    await press('戻る')
    await advance(6_000)
    await press(new RegExp(id))
    const socket = appSocket()
    socket.once('connect', () => { silence({ socket }) })
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(true))
    await advance(5_000) // 前の入室だけが時間切れになる（10秒）
    await press('戻る')
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    expect(rival.state!.winner).toBeNull()
  })
})

// WebSocket が使えず HTTP でつないでいると、続けて送られた内容が、1つの応答にまとまって届く
describe('席に着く返事と、その後の相手の手が、まとめて届く', () => {
  const moveAndDeliver = async (rival: Player, deliver: () => void) => {
    await rival.move(at(2, -2), at(2, -1))
    await advance(0) // 画面の手前まで届くのを待つ
    await act(async () => { deliver() })
    await sees('あなたの番です')
    expect(lookAt(2, -1).piece).toBe('black')
    expect(screen.getByText('あなた:').nextElementSibling!.textContent).toBe('白')
    await tap(-2, 2)
    await tap(-2, 1)
    await sees('相手の番です')
    await eventually(() => expect(rival.state!.currentTurn).toBe('black'))
  }

  test('つなぎ直したとき、盤は新しいほうになり、続きを指せる', async () => {
    const { rival } = await startAsWhite()
    const deliver = silenceNextConnection()
    cut()
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(false))
    await advance(2_000)
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(true))
    await moveAndDeliver(rival, deliver)
  })

  test('招待で初めて入ったとき、対局に入れる', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    const deliver = silenceNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(host.state).not.toBeNull())
    await moveAndDeliver(host, deliver)
  })

  test('返事が読めなければ、続けて届いた盤面で対局の画面に移らず、知らせる', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    const deliver = silenceNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(host.state).not.toBeNull())
    await host.move(at(2, -2), at(2, -1))
    await advance(0)
    replaceNextReply({ success: true })
    await act(async () => { deliver() })
    await eventually(() => expect(host.room!.seats.white.connected).toBe(false)) // 席だけを残して、つなぎ直した
    await advance(2_000)
    expect(alertText()).toBe(NOT_CONNECTED)
    expect(hasButton('ルームに参加')).toBe(true)
  })

  test('「対戦に戻る」で戻ったとき、対局に入れる', async () => {
    const { rival } = await startAsWhite()
    reload()
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(false))
    act(() => { fireEvent.click(button('対戦に戻る')) })
    const deliver = silenceNextConnection()
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(true))
    await moveAndDeliver(rival, deliver)
  })
})

describe('退室が届いたか分からない', () => {
  const finish = async () => {
    const started = await startAsBlack()
    await started.rival.act('resign')
    await sees('黒の勝利！')
    return started
  }

  test('参加を押した直後、つながる前に「戻る」を押すと、部屋には入らない', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await press('戻る')
    await advanceSlowly(30)
    expect(host.state).toBeNull()
    expect(seatRecords()).toEqual([])
  })

  test('初めて入る部屋の返事を待つ間に「戻る」を押すと、退室になり、相手が待たされない', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    const deliver = silenceNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(host.state).not.toBeNull())
    await press('戻る')
    await eventually(() => expect(host.state).toMatchObject({ winner: 'black', endReason: 'left' }))
    await act(async () => { deliver() })
    await eventually(() => expect(seatRecords()).toEqual([]))
    await advance(3_000)
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(hasButton('対戦に戻る')).toBe(false)
  })

  test('参加と退室が途中で止まっている間に入り直すと、それが後から届いても、対局は続き、席の記録も残る', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id}`)
    const deliver = stallNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(appSocket().connected).toBe(true))
    await press('戻る')
    await advanceSlowly(3)
    await press('対戦に戻る')
    await sees('相手の番です')
    deliver()
    await advanceSlowly(1)
    expect(host.state).toMatchObject({ winner: null })
    expect(shows('相手の番です')).toBe(true)
    expect(seatRecords()).toHaveLength(1)
  })

  test('決着後に抜けて返事が無いと、2秒後に「対戦に戻る」を出す。退室が届いていなければ、同じ席に戻れる', async () => {
    await finish()
    silence({ both: true })
    await press('メニュー')
    expect(hasButton('対戦に戻る')).toBe(false)
    await advance(1_900)
    expect(hasButton('対戦に戻る')).toBe(false)
    await advance(200)
    expect(hasButton('対戦に戻る')).toBe(true)
    await advance(30_000)
    await press('対戦に戻る')
    await sees('黒の勝利！')
    expect(hasButton('もう一度')).toBe(true)
  })

  test('退室の返事を待つ間も、ほかの部屋には、メニューから戻れる', async () => {
    const { id } = await startAsWhite()
    cleanup()
    await advance(1_000) // 席の記録は、残した時刻で見分ける
    const host = new Player()
    const { roomId: finished } = await host.create()
    openApp(`/?room=${finished}`)
    await press('ルームに参加')
    await sees('相手の番です')
    await host.act('resign')
    await sees('白の勝利！')
    silence({ both: true })
    await press('メニュー')
    await press('対戦に戻る') // 抜けた部屋は出ていないので、1つだけ
    await sees('相手の番です')
    expect(shows(id)).toBe(true)
  })

  test('2秒を過ぎても、20秒までに退室の返事が届けば、「対戦に戻る」は消える', async () => {
    await finish()
    const deliver = silence()
    await press('メニュー')
    await advance(19_000)
    expect(hasButton('対戦に戻る')).toBe(true)
    await eventually(() => expect(appSocket().connected).toBe(true))
    await act(async () => { deliver() })
    await eventually(() => expect(hasButton('対戦に戻る')).toBe(false))
    expect(seatRecords()).toEqual([])
  })

  test.each([
    ['再戦の申し込みの返事', async () => {
      silence({ both: true })
      await press('もう一度')
    }],
    ['席に戻る返事', async () => {
      const socket = appSocket()
      socket.once('connect', () => { silence({ both: true, socket }) })
      cut()
      await sees('再接続しています...')
      await advance(2_000)
      await eventually(() => expect(socket.connected).toBe(true))
    }],
  ])('%sを待つ間に抜けて同じ部屋に戻ると、前の返事が時間切れになっても、今の接続は切れず、知らせも出ない', async (_name, wait) => {
    await finish()
    await wait()
    await press('メニュー')
    await advance(2_100)
    await press('対戦に戻る')
    await sees('黒の勝利！')
    const onDisconnect = vi.fn()
    appSocket().on('disconnect', onDisconnect)
    await press('もう一度')
    await eventually(() => button('相手の返事を待っています'))
    await advanceSlowly(10)
    expect(onDisconnect).not.toHaveBeenCalled()
    expect(alertText()).toBeNull()
  })

  test('手の返事を待つ間に抜けて、同じ部屋を観戦で開いても、前の返事の時間切れで、今の接続は切れず、知らせも出ない', async () => {
    const { id } = await startAsBlack()
    silence({ both: true })
    await tap(2, -2)
    await tap(2, -1)
    await press('メニュー')
    await answer('抜ける')
    await press('オンライン対戦')
    await user.type(screen.getByPlaceholderText('ルームIDを入力'), id)
    await press('ルームに参加')
    await eventually(() => expect(screen.getAllByText('観戦')).toHaveLength(2))
    const onDisconnect = vi.fn()
    appSocket().on('disconnect', onDisconnect)
    await advanceSlowly(6)
    expect(onDisconnect).not.toHaveBeenCalled()
    expect(alertText()).toBeNull()
  })

  test.each([
    ['黒', startAsBlack, 'black', 'あなたの番です'], ['白', startAsWhite, 'white', '相手の番です'],
  ] as const)('%sの画面が切れている間に席に戻った別の画面が、もう閉じていれば、つなぎ直すと自分の席に戻る', async (_name, start, color, turn) => {
    const { id, rival } = await start()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player()
    await other.join(id, token)
    await eventually(() => expect(rival.room!.seats[color].connected).toBe(true))
    vi.setSystemTime(Date.now() + 1_000) // 席の記録は、残した時刻で見分ける
    const savedAt = saveSeat(id, token)
    other.socket.disconnect()
    await eventually(() => expect(rival.room!.seats[color].connected).toBe(false))
    await advanceSlowly(3)
    await reconnected()
    await sees(turn)
    await eventually(() => expect(rival.room!.seats[color].connected).toBe(true))
    // 閉じたのでなく切れていただけなら、戻ったときに席を取り返せるよう、記録は別の画面のまま
    expect(seatRecords()).toEqual([expect.objectContaining({ token, savedAt })])

    // 次に切れたときは、サーバーが気づいていなくても、自分の席に戻る
    silence({ both: true })
    cut()
    await sees('再接続しています...')
    await advanceSlowly(3)
    await reconnected()
    await sees(turn)
  })

  test('切れている間に、前に開いていた画面が自動で席に戻っていても、つなぎ直せば、最後に席に入ったこの画面に戻る', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player()
    await other.join(id, token) // 自動で戻った画面は、席の記録を書き直さない
    await advanceSlowly(3)
    await reconnected()
    await sees('あなたの番です')
    await eventually(() => expect(other.socket.connected).toBe(false))
    expect(rival.room!.seats.black.connected).toBe(true)
  })

  test('切れている間に席に戻った別の画面が、電波の無い所で閉じて、サーバーがまだ気づいていなくても、席に戻る', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player()
    await other.join(id, token)
    vi.setSystemTime(Date.now() + 1_000)
    saveSeat(id, token)
    silence({ both: true, socket: other.socket })
    other.socket.disconnect()
    await advanceSlowly(6)
    await sees('あなたの番です')
    expect(rival.room!.seats.black.connected).toBe(true)
  })

  test('席にいる間は、別の画面が自動で戻ろうとしても、席を取られない', async () => {
    const { id } = await startAsBlack()
    const [{ token }] = seatRecords()
    const reply = new Player().socket.timeout(5_000).emitWithAck('returnToSeat', id, token)
    await advanceSlowly(4)
    expect(await reply).toEqual({ success: false, error: 'SEAT_TAKEN' })
    expect(appSocket().connected).toBe(true)
  })

  test('観戦がいっぱいでも、切れている間に席に戻った別の画面がもう閉じていれば、席に戻る', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player()
    await other.join(id, token)
    vi.setSystemTime(Date.now() + 1_000)
    saveSeat(id, token)
    other.socket.disconnect()
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(false))
    await Promise.all(Array.from({ length: 20 }, () => new Player().join(id)))
    await advanceSlowly(3)
    await sees('あなたの番です')
  })

  // 前の画面が自動で戻っても、記録は、最後に「対戦に戻る」を押した別の画面のまま。前の画面のものとして扱わない
  describe('別の画面が離れている間に席に戻った画面が、また切れて、その間に別の画面が席に戻ったら', () => {
    const returnInTurn = async () => {
      const { id, rival } = await startAsBlack()
      const [{ token }] = seatRecords()
      cut()
      await sees('再接続しています...')
      const before = new Player()
      await before.join(id, token)
      vi.setSystemTime(Date.now() + 1_000)
      saveSeat(id, token)
      before.socket.disconnect()
      await eventually(() => expect(rival.room!.seats.black.connected).toBe(false))
      await advanceSlowly(3)
      await reconnected()
      await sees('あなたの番です')
      cut()
      await sees('再接続しています...')
      const other = new Player().answering()
      await other.join(id, token)
      return { id, token, other }
    }

    test('つなぎ直しても、取り返さずに譲る', async () => {
      const { other } = await returnInTurn()
      await advanceSlowly(3)
      await sees('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')
      expect(other.socket.connected).toBe(true)
    })

    test('切れたまま抜けても、席の記録は消えない', async () => {
      const { id, token } = await returnInTurn()
      await press('メニュー')
      await answer('抜ける')
      await advanceSlowly(25)
      expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
    })
  })

  describe.each([
    ['対局中', startAsBlack, async () => { await press('メニュー'); await answer('抜ける') }, 'spectator'],
    ['決着後', finish, () => press('メニュー'), 'spectator'],
    ['ロビー', async () => { await startServer(); await createRoom() }, () => press('戻る'), 'ROOM_NOT_FOUND'],
  ] as const)('切れている間に別の画面が席に戻り、つなぎ直した直後の、返事が届く前に抜ける（%s）', (_stage, start, leave, afterLeaving) => {
    const leaveOnReturn = async (how: 'いる' | '閉じた' | '電波の無い所で閉じた', closesPage = false) => {
      await start()
      const [{ roomId: id, token }] = seatRecords()
      cut()
      await sees('再接続しています...')
      const other = new Player().answering()
      await other.join(id, token)
      vi.setSystemTime(Date.now() + 1_000)
      saveSeat(id, token)
      if (how === '電波の無い所で閉じた') silence({ both: true, socket: other.socket }) // サーバーはまだ気づいていない
      if (how !== 'いる') other.socket.disconnect()
      const deliver = silenceNextConnection()
      await advanceSlowly(3)
      await eventually(() => expect(appSocket().connected).toBe(true))
      await leave()
      await advance(100)
      if (closesPage) cut()
      else await act(async () => { deliver() })
      await advance(100)
      return { id, token, other }
    }

    test('別の画面が席にいれば、席も記録も残る', async () => {
      const { id, token, other } = await leaveOnReturn('いる')
      expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
      expect(hasButton('対戦に戻る')).toBe(true)
      expect(other.socket.connected).toBe(true)
    })

    test.each(['閉じた', '電波の無い所で閉じた'] as const)('もういなければ（%s）、席が空き、記録も消える', async how => {
      const { id, token } = await leaveOnReturn(how)
      await advanceSlowly(4)
      expect(seatRecords()).toEqual([])
      expect(await new Player().join(id, token).then(res => res.color, (error: Error) => error.message)).toBe(afterLeaving)
    })

    test('もういなければ、抜けてすぐに画面を閉じても、席が空く', async () => {
      const { id, token } = await leaveOnReturn('電波の無い所で閉じた', true)
      await advanceSlowly(4)
      expect(await new Player().join(id, token).then(res => res.color, (error: Error) => error.message)).toBe(afterLeaving)
    })
  })

  test('席に戻る返事を待つ間にまた切れ、つなぎ直してから抜けても、別の画面がもういなければ、相手に退室が伝わり、席の記録も消える', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player()
    await other.join(id, token)
    vi.setSystemTime(Date.now() + 1_000)
    saveSeat(id, token)
    silence({ both: true, socket: other.socket })
    const reconnects = async () => {
      let isBack = false
      appSocket().once('connect', () => { isBack = true })
      while (!isBack) await advance(200)
    }
    await reconnects()
    silence({ both: true }) // サーバーからは、この画面の接続が2つとも、席に戻る返事を待っているように見える
    cut()
    await reconnects()
    await press('メニュー')
    await answer('抜ける')
    await advanceSlowly(4)
    await eventually(() => expect(rival.state).toMatchObject({ winner: 'white', endReason: 'left' }))
    expect(seatRecords()).toEqual([])
  })

  test('切れている間に部屋が無くなり、つなぎ直した直後の、返事が届く前に抜けても、もう使えない席の記録は残らない', async () => {
    await startServer({ seatGraceMs: 300 })
    await createRoom()
    cut()
    await sees('再接続しています...')
    const deliver = silenceNextConnection()
    await advance(2_000)
    await eventually(() => expect(appSocket().connected).toBe(true))
    await press('戻る')
    await advance(100)
    await act(async () => { deliver() })
    await advance(100)
    expect(await roomCount()).toBe(0)
    expect(seatRecords()).toEqual([])
  })

  test('切れている間に、同じブラウザの別の画面が席に戻っていたら、対局を抜けても、その席の記録は消えない', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    await new Player().join(id, token)
    vi.setSystemTime(Date.now() + 1_000) // 席の記録は、残した時刻で見分ける
    saveSeat(id, token)
    await press('メニュー')
    await answer('抜ける')
    await advanceSlowly(25)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
    expect(rival.state!.winner).toBeNull()
  })

  test('端末が眠っていて接続がもう切れているときは、退室が届いたことにしない', async () => {
    const { id } = await finish()
    vi.setSystemTime(Date.now() + 60_000) // 時計だけが進み、切断にはまだ気づいていない
    await press('メニュー')
    await advanceSlowly(25)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id })])
    await press('対戦に戻る')
    await sees('黒の勝利！')
  })

  test('抜けた部屋に入り直す返事を待つ間に、前の退室の返事が届いても、席の記録は消えない', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    host.socket.disconnect()
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')
    const deliver = silence()
    await press('戻る')
    vi.setSystemTime(Date.now() + 1_000)
    await press('オンライン対戦')
    await user.type(screen.getByPlaceholderText('ルームIDを入力'), id)
    silenceNextConnection()
    await press('ルームに参加')
    await eventually(() => expect(appSocket().connected).toBe(true))
    await act(async () => { deliver() })
    await advance(100)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: false })])
  })

  test('抜けた部屋にすぐ入り直すと、前の退室の返事が後から届いても、新しい席の記録は消えない', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id, token } = await host.create()
    host.socket.disconnect()
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')
    const deliver = silence()
    await press('戻る')
    vi.setSystemTime(Date.now() + 1_000)
    await press('オンライン対戦')
    await user.type(screen.getByPlaceholderText('ルームIDを入力'), id)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')
    await act(async () => { deliver() })
    await advance(100)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id })])
    await new Player().join(id, token)
    await sees('相手の番です')
  })
})

test('相手の電波が無言で切れても、20秒以内に分かる', async () => {
  const { rival } = await startAsBlack()
  silence({ both: true, socket: rival.socket })
  await advanceSlowly(20)
  await sees('相手の接続が切れています')
})

test('サーバーが受け付ける操作の回数は、10秒ごとに何度でも戻る', async () => {
  await startServer()
  const player = new Player()
  await player.create()
  let answers = 0
  for (const total of [59, 119, 179]) { // 1回目は、部屋の作成と合わせて60回まで
    for (let i = 0; i < 70; i++) player.socket.emit('resign', () => { answers++ })
    await eventually(() => expect(answers).toBe(total))
    await advance(10_000)
    expect(answers).toBe(total)
  }
})

test('部屋にいないときにサーバーから切られても、別の画面で開いたとは知らせず、次の操作でつなぎ直す', async () => {
  await startServer({ seatGraceMs: 300 })
  const host = new Player()
  const { roomId: id } = await host.create()
  host.socket.disconnect()
  openApp(`/?room=${id}`)
  await press('ルームに参加')
  await sees('部屋を作った人が戻るのを待っています...')
  await advance(400)
  await sees(/^部屋は閉じられました/)
  for (let i = 0; i < 601; i++) appSocket().emit('leaveRoom') // 1つの回線の上限を超えると切られる
  await eventually(() => expect(appSocket().connected).toBe(false))
  expect(alertText()).toMatch(/^部屋は閉じられました/)
  await press('ルームを作成')
  expect(alertText()).toBeNull()
  await eventually(roomId)
})

describe('届いた内容が壊れている', () => {
  const receive = (event: 'gameState' | 'playerStatus' | 'rematchOffered', ...args: unknown[]) => act(() => {
    appSocket().listeners(event).forEach(listener => (listener as (...values: unknown[]) => void)(...args))
  })

  test('壊れた盤面は映さず、記録に残し、対局は続けられる', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    await startAsBlack()
    const before = game().pieces
    const broken = { ...game(), pieces: [{ id: 'x' }] } as unknown as GameState
    receive('gameState', broken, 1_000)
    expect(game().pieces).toBe(before)
    expect(report).toHaveBeenCalledOnce()
    await tap(2, -2)
    await tap(2, -1)
    await sees('相手の番です')
  })

  test('相手を待っている間に壊れた盤面が届いても、対局の画面に移らない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await startServer()
    await createRoom()
    receive('gameState', { pieces: [] }, 1_000)
    expect(shows('対戦相手を待っています...')).toBe(true)
  })

  test('知らない色の知らせは無視する', async () => {
    await startAsBlack()
    receive('playerStatus', { color: 'red', connected: false, left: true })
    receive('rematchOffered', 'red')
    expect(shows('あなたの番です')).toBe(true)
    expect(shows('相手は退室しました')).toBe(false)
  })

  test('相手の知らせが同じ内容で重なっても、再戦の申し込みは1つと数える', async () => {
    const { rival } = await startAsWhite()
    await rival.act('resign')
    await sees('白の勝利！')
    await rival.act('resetGame')
    await sees('相手が再戦を希望しています')
    receive('rematchOffered', 'black')
    receive('playerStatus', { color: 'black', connected: false, left: false })
    expect(shows('再戦では先手が入れ替わります')).toBe(true)
  })
})
