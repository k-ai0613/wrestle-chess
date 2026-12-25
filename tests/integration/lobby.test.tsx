import { Capacitor } from '@capacitor/core'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { useGameStore } from '../../src/store/gameStore'
import { createInitialPieces } from '../../src/utils/gameRules'
import { button, hasButton, openApp, press, user } from '../support/app'
import {
  Player, advance, advanceSlowly, appSocket, createRoom, cut, eventually, roomCount, roomId, seatRecords, sees, startAsWaiting, startServer,
  stopClock,
} from '../support/online'

vi.mock('socket.io-client', async original => (await import('../support/online')).tap(await original()))

afterEach(() => {
  vi.useRealTimers()
})

const openLobby = async () => {
  openApp()
  await press('オンライン対戦')
}
const idInput = () => screen.getByPlaceholderText<HTMLInputElement>('ルームIDを入力')
const alertText = () => screen.queryByRole('alert')?.textContent ?? null
const isDisabled = (name: string) => (button(name) as HTMLButtonElement).disabled

test('ロビーを開いただけでは、サーバーにつながない', async () => {
  await openLobby()
  expect(appSocket().active).toBe(false)
})

describe('部屋を作る', () => {
  test('返事を待つ間は押せず、できるとIDと案内が出て、席の合言葉を端末に残す', async () => {
    await startServer()
    await openLobby()
    await press('ルームを作成')
    expect(isDisabled('作成中...')).toBe(true)
    expect(isDisabled('ルームに参加')).toBe(true)
    expect(screen.getByText('サーバーの準備に1分ほどかかることがあります')).toBeTruthy()

    const id = await eventually(roomId)
    expect(id).toMatch(/^[A-Z2-9]{6}$/)
    expect(screen.getByText('対戦相手を待っています...')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('このIDを友達に共有してください')
    expect(screen.getByText(/10分間は部屋が残ります/)).toBeTruthy()
    expect(hasButton('席に着いて対戦する')).toBe(false)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: false })])
  })

  test.each([['押し出し', 'wrestle'], ['整列', 'lineup']] as const)('選んだモード（%s）で対局が始まる', async (name, mode) => {
    await startServer()
    const id = await createRoom(name)
    const rival = new Player()
    const { gameState } = await rival.join(id)
    expect(gameState).toMatchObject({ gameMode: mode, pieces: createInitialPieces(mode) })
    await sees('あなたの番です')
    expect(useGameStore.getState().pieces).toEqual(gameState!.pieces)
  })

  test('モードの選択が、押された状態として伝わる', async () => {
    await openLobby()
    const pressed = () => ['押し出し', '整列'].map(name => button(name).getAttribute('aria-pressed'))
    const looks = () => ['押し出し', '整列'].map(name => button(name).className)
    expect(pressed()).toEqual(['true', 'false'])
    const [chosen, other] = looks()
    expect(chosen).toContain('bg-blue-600') // 選んでいるほうが目立つ
    expect(other).not.toContain('bg-blue-600')
    await press('整列')
    expect(pressed()).toEqual(['false', 'true'])
    expect(looks()).toEqual([other, chosen])
  })

  test('同じ接続元の部屋が多すぎると、理由を出し、部屋は増えない', async () => {
    await startServer({ roomsPerClient: 1 })
    await new Player().create()
    await openLobby()
    await press('ルームを作成')
    await sees(/同じ回線から作れる部屋の数の上限/)
    expect(await roomCount()).toBe(1)
    expect(isDisabled('ルームを作成')).toBe(false)
  })

  test('サーバー全体がいっぱいなら、混み合っていると出す', async () => {
    await startServer({ maxRooms: 1 })
    await new Player().create()
    await openLobby()
    await press('ルームを作成')
    await sees('混み合っていて部屋を作れません。時間をおいて試してください')
  })

  test('待っている間に「戻る」を押すと、部屋が閉じ、メニューに「対戦に戻る」は残らない', async () => {
    await startServer()
    const id = await createRoom()
    await press('戻る')
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(hasButton('対戦に戻る')).toBe(false)
    await eventually(async () => expect(await roomCount()).toBe(0))
    await expect(new Player().join(id)).rejects.toThrow('ROOM_NOT_FOUND')
    await eventually(() => expect(seatRecords()).toEqual([]))
    expect(hasButton('対戦に戻る')).toBe(false)
  })

  test('作る返事が届く前に「戻る」を押しても、部屋は残らず、メニューのまま', async () => {
    stopClock()
    await startServer()
    await openLobby()
    await press('ルームを作成')
    await press('戻る')
    await advanceSlowly(30)
    expect(await roomCount()).toBe(0)
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(seatRecords()).toEqual([])
  })

  test('待っている部屋は、作った人の接続が切れても10分残り、過ぎると閉じる', async () => {
    stopClock()
    await startServer()
    const host = new Player()
    await host.create()
    host.socket.disconnect()
    await advance(9 * 60_000 + 50_000)
    expect(await roomCount()).toBe(1)
    await advance(20_000)
    expect(await roomCount()).toBe(0)
  })

  test('待っている間に電波が切れても、同じ部屋に戻り、相手が入れる', async () => {
    await startServer()
    const id = await createRoom()
    cut()
    await sees('再接続しています...')
    await sees('対戦相手を待っています...')
    expect(roomId()).toBe(id)
    await new Player().join(id)
    await sees('あなたの番です')
  })
})

describe('招待する', () => {
  afterEach(() => {
    delete (navigator as { share?: unknown }).share
  })
  const allowShare = (share: (data: ShareData) => Promise<void>) =>
    Object.defineProperty(navigator, 'share', { value: vi.fn(share), configurable: true })
  const link = (id: string) => `${window.location.origin}/?room=${id}`

  test('招待リンクをコピーでき、できたことを知らせる', async () => {
    await startServer()
    const id = await createRoom()
    expect(hasButton('共有')).toBe(false) // 共有の機能が無いブラウザ
    await press('招待リンクをコピー')
    await sees('コピーしました')
    expect(await navigator.clipboard.readText()).toBe(link(id))
  })

  test('コピーできなければ、IDを伝えるよう案内する', async () => {
    await startServer()
    await createRoom()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    await press('招待リンクをコピー')
    await sees('コピーできませんでした。IDを伝えてください')
  })

  test('共有の画面に、文とリンクを渡す。閉じられても、エラーは出さない', async () => {
    allowShare(() => Promise.reject(new Error('AbortError')))
    await startServer()
    const id = await createRoom()
    await press('共有')
    expect(navigator.share).toHaveBeenCalledWith({ text: `Wrestle Chess で対戦しよう。ルームID: ${id}`, url: link(id) })
    expect(alertText()).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('このIDを友達に共有してください')
  })

  test('アプリ版では、開けないリンクの代わりにIDだけを渡す', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    allowShare(() => Promise.resolve())
    await startServer()
    const id = await createRoom()
    await press('共有')
    expect(navigator.share).toHaveBeenCalledWith({ text: `Wrestle Chess で対戦しよう。ルームID: ${id}` })
    await press('IDをコピー')
    expect(await navigator.clipboard.readText()).toBe(id)
  })
})

describe('部屋に入る', () => {
  test('入力は、使える文字だけを大文字にして6文字まで受け取る', async () => {
    await openLobby()
    await user.type(idInput(), 'a-b あc1!23xyz')
    expect(idInput().value).toBe('ABC123')
  })

  test.each([
    ['アプリが共有する文', 'Wrestle Chess で対戦しよう。ルームID: ABC234'],
    ['英語の共有の文', 'Play Wrestle Chess with me. Room ID: ABC234'],
    ['文とリンク', 'Wrestle Chess で対戦しよう。ルームID: ABC234 https://example.com/?room=ABC234'],
    ['招待リンク', 'https://example.com/game/?room=ABC234'],
    ['前後に空白', '  ABC234 '],
    ['間に記号', 'ABC-234'],
    ['全角', 'ＡＢＣ２３４'],
  ])('届いた招待をそのまま貼っても、IDだけが入る: %s', async (_name, text) => {
    await openLobby()
    await user.click(idInput())
    await user.paste(text)
    expect(idInput().value).toBe('ABC234')
  })

  test('日本語入力の変換中は書き換えず（文字が重なって入るので）、確定した文字からIDを取り出す', async () => {
    await openLobby()
    fireEvent.input(idInput(), { target: { value: 'ＡＢＣ２３４' }, isComposing: true })
    expect(idInput().value).toBe('ＡＢＣ２３４')
    fireEvent.compositionEnd(idInput())
    expect(idInput().value).toBe('ABC234')
  })

  // スマホの「実行」。変換が確定する前に、送信だけが起きることがある（Chromium で確かめた）
  test.each(['abc234', 'ＡＢＣ２３４'])('変換を確定しないまま送信しても（%s）、その部屋に参加しようとする', async (typed) => {
    await startServer()
    await openLobby()
    fireEvent.input(idInput(), { target: { value: typed }, isComposing: true })
    fireEvent.submit(idInput())
    await sees('ルームが見つかりません')
  })

  test('IDを打って Enter を押すと、参加する', async () => {
    await startServer()
    await openLobby()
    await user.type(idInput(), 'ABC234{Enter}')
    await sees('ルームが見つかりません')
  })

  test('IDが空なら、サーバーに聞かずに知らせる', async () => {
    await openLobby()
    await press('ルームに参加')
    expect(alertText()).toBe('無効なルームID（A-Z, 0-9のみ、最大6文字）')
    expect(hasButton('参加中...')).toBe(false)
  })

  test('無い部屋なら知らせて、合言葉は残さない。続けて部屋を作れば、知らせは消える', async () => {
    await startServer()
    await openLobby()
    await user.type(idInput(), 'ABC234')
    await press('ルームに参加')
    await sees('ルームが見つかりません')
    expect(seatRecords()).toEqual([])
    await press('ルームを作成')
    await eventually(roomId)
    expect(alertText()).toBeNull()
  })

  test('招待リンクで開くとIDが入っていて、参加するとすぐ対局が始まり、アドレスの指定は消える', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    openApp(`/?room=${id.toLowerCase()}`)
    expect(idInput().value).toBe(id)
    await press('ルームに参加')
    expect(isDisabled('参加中...')).toBe(true)
    expect(isDisabled('ルームを作成')).toBe(true)
    await sees('相手の番です')
    expect(window.location.search).toBe('')
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: false })])
    expect(screen.getByText(id)).toBeTruthy()
    await eventually(() => expect(host.state?.currentTurn).toBe('black'))
  })

  test('招待リンクで開いた後に参加せず戻ると、アドレスの指定も消える', async () => {
    openApp('/?room=ABC234')
    await press('戻る')
    expect(window.location.search).toBe('')
    await press('オンライン対戦')
    expect(idInput().value).toBe('')
  })

  test('部屋を作った人が離れていれば待ち、戻ると始まる。招待のボタンは出ない', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id, token } = await host.create()
    host.socket.disconnect()
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')
    expect(hasButton('招待リンクをコピー')).toBe(false)
    await new Player().join(id, token)
    await sees('相手の番です')
  })

  test('待っている部屋の作り主が時間内に戻らないと、部屋が閉じられたと出てロビーに戻る', async () => {
    stopClock()
    await startServer({ seatGraceMs: 10_000 })
    const host = new Player()
    const { roomId: id } = await host.create()
    host.socket.disconnect()
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')
    await advance(10_000)
    await sees(/^部屋は閉じられました/)
    expect(hasButton('ルームを作成')).toBe(true)
    expect(seatRecords()).toEqual([])
    await press('戻る')
    await press('オンライン対戦')
    expect(alertText()).toBeNull() // 前の理由は持ち越さない
  })

  test('部屋を作った人が抜けた直後に入って対局が始まっても、勝敗は付かず、部屋が閉じられたと出てロビーに戻る', async () => {
    stopClock()
    await startServer()
    // 部屋を作った人は、もう1つの画面で抜けた。席に残った画面は無言で切れていて、サーバーはまだ気づいていない
    const { roomId: id, token } = await new Player().create()
    const back = new Player()
    back.socket.emit('returnToSeat', id, token!, () => {})
    back.socket.emit('leaveRoom', () => {})
    await back.act('resign') // この返事が来れば、先に送った退室は届いている
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('相手の番です')
    await advanceSlowly(4)
    await sees(/^部屋は閉じられました/)
    expect(hasButton('ルームを作成')).toBe(true)
    expect(seatRecords()).toEqual([])
  })

  test('席が埋まっていれば観戦で待ち、席が空くと「席に着いて対戦する」で座れる', async () => {
    const { id, token, guest } = await startAsWaiting()
    expect(hasButton('席に着いて対戦する')).toBe(false)
    expect(seatRecords()).toEqual([])

    guest.socket.disconnect()
    await eventually(() => button('席に着いて対戦する'))
    cut()
    await sees('再接続しています...')
    expect(hasButton('席に着いて対戦する')).toBe(false)
    await eventually(() => press('席に着いて対戦する'))
    await sees('部屋を作った人が戻るのを待っています...')
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, isHeld: false })])
    await new Player().join(id, token)
    await sees('相手の番です')
  })

  test('観戦で待っている間に対局が始まると、盤に替わる', async () => {
    const { id, token } = await startAsWaiting()
    await new Player().join(id, token)
    await eventually(() => expect(screen.getAllByText('観戦')).toHaveLength(2)) // 自分の立場と、下の案内
    expect(hasButton('メニュー')).toBe(true)
  })

  test('観戦の人数がいっぱいなら、入れないと知らせる', async () => {
    await startServer()
    const host = new Player()
    const { roomId: id } = await host.create()
    await new Player().join(id)
    await Promise.all(Array.from({ length: 20 }, () => new Player().join(id)))
    openApp(`/?room=${id}`)
    await press('ルームに参加')
    await sees('観戦できる人数の上限に達しています')
    expect(seatRecords()).toEqual([])
  })
})
