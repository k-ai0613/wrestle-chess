import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { useGameStore } from '../../src/store/gameStore'
import { holdSeat, saveSeat } from '../../src/utils/seatStorage'
import { button, cellAt, hasButton, lookAt, movableCells, openApp, press, showGame, tap } from '../support/app'
import {
  Player, advance, advanceSlowly, appSocket, cut, eventually, seatRecords, sees, silence, startAsBlack, startAsWaiting, startAsWhite,
  startServer, stopClock,
} from '../support/online'

vi.mock('socket.io-client', async original => (await import('../support/online')).tap(await original()))

const at = (q: number, r: number) => ({ q, r })
const game = () => useGameStore.getState()
const shows = (text: string | RegExp) => screen.queryByText(text) !== null
const vanishes = (text: string) => eventually(() => expect(shows(text)).toBe(false))
const alertText = () => screen.queryByRole('alert')?.textContent ?? null
const timer = () => screen.queryByRole('timer')?.textContent ?? null
const isDisabled = (name: string) => (button(name) as HTMLButtonElement).disabled
const dialog = () => screen.queryByRole('dialog')
const answer = (name: string) => act(async () => { fireEvent.click(within(dialog()!).getByRole('button', { name })) })
const myRole = () => screen.getByText('あなた:').nextElementSibling!.textContent
const BLACK_MOVES = async () => {
  await tap(2, -2)
  await tap(2, -1)
  await sees('相手の番です')
}
// 画面と相手の端末が、同じ盤面になる
const inSync = (player: Player) => eventually(() => {
  const { pieces, currentTurn, winner, endReason, lastMoved } = game()
  expect(player.state).toMatchObject({ pieces, currentTurn, winner, endReason, lastMoved })
})
const reload = () => {
  cleanup()
  openApp()
}

afterEach(() => {
  vi.useRealTimers()
})

describe('指す', () => {
  test('自分の手はサーバーを通って動き、相手の手も映り、両方の盤が一致する', async () => {
    const { rival } = await startAsBlack()
    await inSync(rival)
    expect(myRole()).toBe('黒')
    expect(hasButton('もう一度')).toBe(false) // 再戦は、決着してから
    expect(hasButton('リセット')).toBe(false) // 1人では、やり直せない
    await BLACK_MOVES()
    expect(lookAt(2, -1)).toMatchObject({ piece: 'black', isLast: true })
    await inSync(rival)

    await tap(0, -2) // 相手の番なので、選べない
    expect(movableCells()).toEqual([])
    await rival.move(at(-2, 2), at(-2, 1))
    await sees('あなたの番です')
    expect(lookAt(-2, 1)).toMatchObject({ piece: 'white', isLast: true })
    await inSync(rival)
  })

  test('返事を待つ間は、盤は動かず、ほかのコマも選べない', async () => {
    await startAsBlack()
    await tap(2, -2)
    const before = game().pieces
    fireEvent.click(cellAt(2, -1))
    expect(shows('送信中...')).toBe(true)
    expect(game().pieces).toBe(before)
    fireEvent.click(cellAt(0, -2))
    expect(game().selectedPieceIds).toEqual([])
    await sees('相手の番です')
  })

  test('断られた手は動かさずに知らせ、サーバーの盤面に合わせる。次の盤面が届くと知らせは消える', async () => {
    const { rival } = await startAsBlack()
    await BLACK_MOVES()
    showGame({ currentTurn: 'black' }) // 画面だけが、自分の番だと思っている
    await tap(0, -2)
    await tap(0, -1)
    await sees('指した手を確認できませんでした。最新の盤面で確かめてください')
    await sees('相手の番です')
    await inSync(rival)
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(true)) // つなぎ直しが済んだ
    await rival.move(at(-2, 2), at(-2, 1))
    await sees('あなたの番です')
    expect(alertText()).toBeNull()
  })
})

describe('決着', () => {
  test('投了は確認してから。取り消せば続き、投了すると両方に結果が出る', async () => {
    const { rival } = await startAsBlack()
    await press('投了')
    expect(screen.getByRole('dialog', { name: '投了しますか？ 相手の勝ちになります。' })).toBeTruthy()
    await answer('続ける')
    expect(game().winner).toBeNull()

    await press('投了')
    await answer('投了')
    await sees('白の勝利！')
    expect(shows('黒が投了しました')).toBe(true)
    expect(hasButton('投了')).toBe(false)
    expect(hasButton('リセット')).toBe(false)
    await inSync(rival)
  })

  test('相手が投了すると勝ちになり、開いていた確認は閉じる', async () => {
    const { rival } = await startAsBlack()
    await press('メニュー')
    expect(dialog()).not.toBeNull()
    await rival.act('resign')
    await sees('黒の勝利！')
    expect(shows('白が投了しました')).toBe(true)
    expect(dialog()).toBeNull()
  })

  test('手番の残りが1分になると残り時間が出て、切れると負けになる', async () => {
    stopClock()
    await startAsBlack({ firstTurnMs: 61_000 })
    expect(timer()).toBeNull()
    await advance(1_000)
    expect(timer()).toBe('残り 1:00')
    await advanceSlowly(59)
    expect(timer()).toBe('残り 0:01')
    await advance(1_000)
    await sees('白の勝利！')
    expect(shows('黒が時間切れになりました')).toBe(true)
    expect(timer()).toBeNull()
  })

  test('手番の相手の接続が切れているときは、1分より前でも残り時間を出す。1局目の最初の手は10分、その後は3分', async () => {
    stopClock()
    const { rival } = await startAsWhite()
    expect(myRole()).toBe('白')
    expect(timer()).toBeNull()
    rival.socket.disconnect()
    await sees('相手の接続が切れています')
    expect(timer()).toBe('残り 10:00')

    const back = new Player()
    await back.join(rival.room!.roomId, rival.room!.token)
    await back.move(at(2, -2), at(2, -1))
    await sees('あなたの番です')
    expect(timer()).toBeNull()
    vi.setSystemTime(Date.now() + 400) // 残り時間の表示は0.5秒ごとに変わる。その合間に手番が替わる
    await tap(-2, 2)
    await tap(-2, 1)
    await sees('相手の番です')
    back.socket.disconnect()
    await sees('相手の接続が切れています')
    expect(timer()).toBe('残り 3:00')
  })

  test('切れている間に相手が指していたら、戻ったときの残り時間は、自分の番のものに変わっている', async () => {
    stopClock()
    const { rival } = await startAsWhite({ turnMs: 60_000 })
    cut()
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(false))
    await rival.move(at(2, -2), at(2, -1))
    await advance(2_000) // この間に、つなぎ直す
    await sees('あなたの番です')
    expect(timer()).toMatch(/^残り 0:5\d$/)
  })

  test('別の部屋で対局が続いていても、時間切れは自分の部屋の時計で判定される', async () => {
    stopClock()
    await startAsBlack({ firstTurnMs: 10_000 })
    const black = new Player()
    const { roomId } = await black.create()
    await new Player().join(roomId)
    await eventually(() => expect(black.state).not.toBeNull())
    await black.move(at(2, -2), at(2, -1))
    await advanceSlowly(10)
    await sees('白の勝利！')
    expect(shows('黒が時間切れになりました')).toBe(true)
  })

  test('押し出しの無いまま150手になると引き分けになり、再戦できる', async () => {
    const { rival } = await startAsBlack({ rateWindowMs: 50 }) // 続けて指すので、操作の回数をすぐに戻す
    const idAt = (q: number, r: number) => game().pieces.find(p => p.position.q === q && p.position.r === r)!.id
    const [black, white] = [idAt(2, -2), idAt(-2, 2)]
    for (let turn = 0; turn < 75; turn++) { // 両者が、1つのコマを行き来させる
      const isOut = turn % 2 === 0
      expect(await appSocket().emitWithAck('move', black, at(2, isOut ? -1 : -2))).toEqual({ success: true })
      expect(await rival.socket.emitWithAck('move', white, at(-2, isOut ? 1 : 2))).toEqual({ success: true })
    }
    await sees('引き分け')
    expect(shows('150手のあいだ押し出しがありませんでした')).toBe(true)
    await inSync(rival)
    await press('もう一度')
    await rival.act('resetGame')
    await sees('相手の番です')
  })
})

describe('再戦', () => {
  test('申し込むと返事を待ち、相手が受けると先手が入れ替わる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('再戦では先手が入れ替わります')
    await press('もう一度')
    await eventually(() => expect(isDisabled('相手の返事を待っています')).toBe(true))
    expect(rival.isRematchOffered).toBe(true)
    await rival.act('resetGame')
    await sees('相手の番です') // 2局目は白（相手）が先
    expect(game()).toMatchObject({ winner: null, currentTurn: 'white' })
    await rival.move(at(-2, 2), at(-2, 1))
    await sees('あなたの番です')
    await inSync(rival)
  })

  test('切れている間は申し込めない。その間に来た相手の申し込みは、戻ったときに知らせが出て、受けると始まる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    cut()
    await sees('再接続しています...')
    expect(isDisabled('もう一度')).toBe(true)
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(false))
    await rival.act('resetGame')
    await sees('相手が再戦を希望しています')
    await press('もう一度')
    await sees('相手の番です')
  })

  test('相手から申し込まれると知らせが出て、受けると始まる。次の決着では、前の申し込みは残っていない', async () => {
    const { rival } = await startAsWhite()
    await rival.act('resign')
    await sees('白の勝利！')
    await rival.act('resetGame')
    await sees('相手が再戦を希望しています')
    await press('もう一度')
    await sees('あなたの番です')
    await inSync(rival)
    await rival.act('resign')
    await sees('再戦では先手が入れ替わります')
    expect(hasButton('もう一度')).toBe(true)
  })

  test('申し込んだ相手の接続が切れると、希望の知らせは消える', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await rival.act('resetGame')
    await sees('相手が再戦を希望しています')
    rival.socket.disconnect()
    await sees('相手の接続が切れています')
    expect(shows('再戦では先手が入れ替わります')).toBe(true)
  })

  test('申し込んだ後に相手の接続が切れても、申し込みは残り、戻った相手が受けると始まる', async () => {
    const { id, rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    await press('もう一度')
    await eventually(() => button('相手の返事を待っています'))
    rival.socket.disconnect()
    await sees('相手の接続が切れています')
    expect(hasButton('相手の返事を待っています')).toBe(true)
    const back = new Player()
    await back.join(id, rival.room!.token)
    await back.act('resetGame')
    await sees('相手の番です')
  })
})

describe('相手がいなくなる', () => {
  test('対局中に相手が退室すると勝ちになり、再戦は出ない', async () => {
    const { rival } = await startAsBlack()
    await rival.act('leaveRoom')
    await sees('黒の勝利！')
    expect(shows('白が退室しました')).toBe(true)
    await sees('相手は退室しました')
    expect(hasButton('もう一度')).toBe(false)
  })

  test('相手の接続が切れても対局は続き、戻ると表示も戻る', async () => {
    const { id, rival } = await startAsBlack()
    rival.socket.disconnect()
    await sees('相手の接続が切れています')
    expect(game().winner).toBeNull()
    const back = new Player()
    await back.join(id, rival.room!.token)
    await vanishes('相手の接続が切れています')
    await BLACK_MOVES()
    await inSync(back)
  })
})

describe('自分が離れる', () => {
  test('対局中のメニューは確認してから抜けて、負けになる。「対戦に戻る」は出ない', async () => {
    const { rival } = await startAsBlack()
    await press('メニュー')
    expect(screen.getByRole('dialog', { name: '対局を抜けますか？ 抜けると負けになります。' })).toBeTruthy()
    await answer('続ける')
    expect(game().winner).toBeNull()
    await press('メニュー')
    await answer('抜ける')
    expect(seatRecords()).toEqual([])
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(hasButton('対戦に戻る')).toBe(false)
    await eventually(() => expect(rival.state).toMatchObject({ winner: 'white', endReason: 'left' }))
  })

  test('同じブラウザの別の画面が、席の記録を書き直しただけで閉じていても、抜ければ「対戦に戻る」は残らない', async () => {
    const { id, rival } = await startAsBlack()
    saveSeat(id, seatRecords()[0].token)
    await press('メニュー')
    await answer('抜ける')
    await eventually(() => expect(rival.state).toMatchObject({ winner: 'white', endReason: 'left' }))
    await eventually(() => expect(seatRecords()).toEqual([]))
    expect(hasButton('対戦に戻る')).toBe(false)
  })

  test('決着後のメニューは確認なしで戻り、相手に退室と伝わる', async () => {
    const { rival } = await startAsBlack()
    await rival.act('resign')
    await sees('黒の勝利！')
    await press('メニュー')
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(hasButton('対戦に戻る')).toBe(false)
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: true }))
    await eventually(() => expect(seatRecords()).toEqual([]))
    expect(hasButton('対戦に戻る')).toBe(false)
    await eventually(() => expect(appSocket().connected).toBe(false))
  })

  test('抜けた直後に、届きかけていた相手の手が届いても、対局の画面に戻らない', async () => {
    const { rival } = await startAsWhite()
    const deliver = silence()
    await rival.move(at(2, -2), at(2, -1))
    await eventually(() => expect(rival.state!.currentTurn).toBe('white'))
    await press('メニュー')
    await answer('抜ける')
    await act(async () => {
      deliver()
      await new Promise(done => { setTimeout(done, 50) }) // 届いた内容は、少し遅れて画面に反映される
    })
    expect(hasButton('ローカル対戦')).toBe(true)
    expect(game().currentTurn).toBe('black') // 盤も、最初の状態のまま
  })

  test('抜けた後のローカル対戦に、オンラインの盤面や結果は残らない', async () => {
    const { rival } = await startAsWhite()
    await rival.act('resign')
    await sees('白の勝利！')
    await press('メニュー')
    await press('ローカル対戦')
    expect(shows('コマをタップ')).toBe(true)
    expect(game()).toMatchObject({ winner: null, currentTurn: 'black', lastMoved: [] })
  })

  test('電波が切れている間は送らず、つながると続きから指せる', async () => {
    const { rival } = await startAsBlack()
    cut()
    await sees('再接続しています...')
    expect(isDisabled('投了')).toBe(true)
    await tap(2, -2)
    await tap(2, -1)
    expect(shows('送信中...')).toBe(false)
    expect(alertText()).toBeNull()
    await vanishes('再接続しています...')
    expect(lookAt(2, -1).piece).toBeNull()
    await BLACK_MOVES()
    await inSync(rival)
  })

  test('切れている間に相手が指した手や決着も、戻ったときに映る', async () => {
    const { rival } = await startAsBlack()
    await BLACK_MOVES()
    cut()
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    await rival.move(at(-2, 2), at(-2, 1))
    await rival.act('leaveRoom')
    await sees('黒の勝利！')
    await sees('相手は退室しました')
    expect(lookAt(-2, 1).piece).toBe('white')
  })
})

describe('対戦に戻る', () => {
  test('再読み込みしても、同じ席・同じ盤面に戻れる', async () => {
    const { id, rival } = await startAsBlack()
    await BLACK_MOVES()
    reload()
    await eventually(() => expect(rival.room!.seats.black).toEqual({ connected: false, left: false }))
    await press('対戦に戻る')
    await sees('相手の番です')
    expect(shows(id)).toBe(true)
    await inSync(rival)
    expect(rival.room!.seats.black.connected).toBe(true)
  })

  test('待っている部屋にも戻れる。2つあれば、IDで選べる', async () => {
    const { id: first } = await startAsWhite()
    cleanup()
    const host = new Player()
    const { roomId: second, token } = await host.create()
    host.socket.disconnect()
    openApp(`/?room=${second}`)
    await press('ルームに参加')
    await sees('部屋を作った人が戻るのを待っています...')

    reload()
    expect(hasButton(new RegExp(first))).toBe(true)
    await press(new RegExp(second))
    await sees('部屋を作った人が戻るのを待っています...')
    await new Player().join(second, token)
    await sees('相手の番です')
    expect(shows(second)).toBe(true)
  })

  test('部屋がもう無ければ知らせて、「対戦に戻る」は消える', async () => {
    const { rival } = await startAsBlack()
    await startServer() // サーバーが起動し直して、部屋が無くなった
    rival.socket.disconnect()
    reload()
    await press('対戦に戻る')
    await sees('ルームが見つかりません')
    await press('戻る')
    expect(hasButton('対戦に戻る')).toBe(false)
  })

  test('同じ席を別の画面で開くと、この画面は席を譲って終わる。席の記録は残り、戻れば取り返せる', async () => {
    const { id, rival } = await startAsBlack()
    const [{ token }] = seatRecords()
    const other = new Player()
    await other.join(id, token)
    await sees('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')
    expect(rival.room!.seats.black.connected).toBe(true)
    await press('戻る')
    await press('対戦に戻る')
    await sees('あなたの番です')
    await eventually(() => expect(other.socket.connected).toBe(false))
    expect(rival.state!.winner).toBeNull()

    // 「対戦に戻る」で開いた画面も、また別の画面で開かれたら譲る。自分からは取り返さない
    const another = new Player()
    await another.join(id, token)
    await sees('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')
    expect(hasButton('参加中...')).toBe(false)
    await another.act('resign')
    await eventually(() => expect(rival.state!.winner).toBe('white'))
  })

  test('切れている間に、同じブラウザの別の画面が席に戻っていたら、つなぎ直しても取り返さない', async () => {
    const { id } = await startAsBlack()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    const other = new Player().answering()
    await other.join(id, token)
    saveSeat(id, token) // 別の画面も、席の記録を書き直す
    await sees('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')
    expect(other.socket.connected).toBe(true)
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
    // 譲った画面は、観戦の人数（20人まで）にも入らない
    await eventually(() => expect(appSocket().connected).toBe(true))
    const watchers = await Promise.all(Array.from({ length: 20 }, () => new Player().join(id)))
    expect(watchers.map(res => res.color)).toEqual(Array(20).fill('spectator'))
  })

  test('途中から端末に書き込めなくなっても、切れるたびに同じ席に戻る', async () => {
    const { rival } = await startAsBlack()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    for (let i = 0; i < 2; i++) {
      silence({ both: true }) // サーバーは、切れたことにまだ気づいていない
      cut()
      await sees('再接続しています...')
      await vanishes('再接続しています...')
      expect(alertText()).toBeNull()
    }
    expect(myRole()).toBe('黒')
    await eventually(() => expect(rival.room!.seats.black.connected).toBe(true))
  })

  test.each([
    ['入ろうとした', holdSeat], ['入った', saveSeat],
  ])('切れている間に、同じブラウザの別の画面が、別の合言葉で%s記録を書いていても、自分の席に戻る', async (_how, write) => {
    const { id, rival } = await startAsWhite()
    const [{ token }] = seatRecords()
    cut()
    await sees('再接続しています...')
    write(id, 'b'.repeat(32))
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(false))
    await eventually(() => expect(rival.room!.seats.white.connected).toBe(true))
    await sees('相手の番です')
    expect(myRole()).toBe('白')
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
  })

  // 電波が弱くてつながらないとき、招待リンクをもう一度開いて参加することがある
  describe('参加を押して、つながるのを待つ間に、同じブラウザの別の画面が席に着いた', () => {
    const token = 'b'.repeat(32)
    const joinAfterOther = async () => {
      await startServer()
      const host = new Player()
      const { roomId: id } = await host.create()
      openApp(`/?room=${id}`)
      const socket = appSocket()
      let connect: (() => void) | undefined
      socket.io.once('open', () => { connect = silence({ socket }) }) // 通信路は開いたが、つながったという返事は、まだ届いていない
      await press('ルームに参加')
      await eventually(() => expect(connect).toBeDefined())
      const other = new Player()
      await other.join(id, token)
      saveSeat(id, token)
      return { id, host, other, connect: () => act(async () => { connect!() }) }
    }

    test('同じ席に入り、席の記録は残る', async () => {
      const { id, other, connect } = await joinAfterOther()
      await connect()
      await sees('相手の番です')
      expect(myRole()).toBe('白')
      expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
      await eventually(() => expect(other.socket.connected).toBe(false))
    })

    test('返事を待つ間に「戻る」を押しても、席は残り、負けにならない', async () => {
      const { host, other, connect } = await joinAfterOther()
      appSocket().once('connect', () => { silence() })
      await connect()
      await eventually(() => expect(other.socket.connected).toBe(false))
      await press('戻る')
      await eventually(() => expect(host.room!.seats.white).toEqual({ connected: false, left: false }))
      expect(host.state!.winner).toBeNull()
      expect(seatRecords()).toEqual([expect.objectContaining({ token, isHeld: false })]) // 入れた部屋の記録のまま
      await press('対戦に戻る')
      await sees('相手の番です')
    })
  })
})

describe('観戦', () => {
  const watch = async () => {
    await startServer()
    const black = new Player()
    const { roomId } = await black.create()
    const white = new Player()
    await white.join(roomId)
    openApp(`/?room=${roomId}`)
    await press('ルームに参加')
    await eventually(() => expect(screen.getAllByText('観戦')).toHaveLength(2)) // 自分の立場と、下の案内
    expect(myRole()).toBe('観戦')
    return { black, white }
  }

  test('両者の手と結果が映り、自分は動かせない。席の記録も残さない', async () => {
    const { black, white } = await watch()
    expect(hasButton('投了')).toBe(false)
    expect(hasButton('リセット')).toBe(false)
    await tap(2, -2)
    expect(movableCells()).toEqual([])
    await black.move(at(2, -2), at(2, -1))
    await eventually(() => expect(lookAt(2, -1).piece).toBe('black'))
    await white.act('resign')
    await sees('黒の勝利！')
    expect(shows('白が投了しました')).toBe(true)
    expect(hasButton('もう一度')).toBe(false)
    expect(seatRecords()).toEqual([])
  })

  test('どちらの人が切れたか、退室したかが分かる', async () => {
    const { black, white } = await watch()
    white.socket.disconnect()
    await sees('白の接続が切れています')
    await black.act('leaveRoom')
    await sees('黒が退室しました / 白の接続が切れています')
  })

  test('確認なしでメニューに戻れて、対局には影響しない', async () => {
    const { black, white } = await watch()
    await press('メニュー')
    expect(hasButton('ローカル対戦')).toBe(true)
    await black.move(at(2, -2), at(2, -1))
    await eventually(() => expect(white.state!.currentTurn).toBe('white'))
    expect(black.state!.winner).toBeNull()
  })

  test('電波が切れても、観戦のまま続きを見られる', async () => {
    const { black } = await watch()
    cut()
    await sees('再接続しています...')
    await black.move(at(2, -2), at(2, -1))
    await vanishes('再接続しています...')
    await eventually(() => expect(lookAt(2, -1).piece).toBe('black'))
    expect(screen.getAllByText('観戦')).toHaveLength(2)
  })

  test.each([
    ['電波が切れて戻って', async () => {
      cut()
      await sees('再接続しています...')
      await vanishes('再接続しています...')
      await sees('観戦者として入りました。対局が始まるのを待っています...')
    }],
    ['「戻る」で抜けて', async () => {
      await press('戻る')
      await eventually(() => expect(appSocket().connected).toBe(false))
    }],
  ])('待っている間に、同じブラウザの別の画面が席に着いたら、この画面が%sも、その席の記録は消えない', async (_name, leaveOrReturn) => {
    const { id, guest } = await startAsWaiting()
    guest.socket.disconnect()
    await eventually(() => button('席に着いて対戦する'))
    const token = 'b'.repeat(32)
    await new Player().join(id, token)
    saveSeat(id, token)
    await leaveOrReturn()
    expect(seatRecords()).toEqual([expect.objectContaining({ roomId: id, token })])
  })

  test('切れている間に観戦がいっぱいになると、入れないと知らせる', async () => {
    const { black } = await watch()
    cut()
    await sees('再接続しています...')
    await Promise.all(Array.from({ length: 20 }, () => new Player().join(black.room!.roomId, 'watch')))
    await sees('観戦できる人数の上限に達しています')
  })

  test('両者がいなくなって部屋が閉じると、ロビーに戻って知らせる', async () => {
    const { black, white } = await watch()
    await black.act('leaveRoom')
    await white.act('leaveRoom')
    await sees(/^部屋は閉じられました/)
  })
})
