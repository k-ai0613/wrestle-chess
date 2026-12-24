import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useGameStore } from '../../src/store/gameStore'
import { createInitialPieces } from '../../src/utils/gameRules'
import { button, hasButton, lookAt, movableCells, openApp, press, showGame, tap } from '../support/app'
import { boardOf } from '../support/boards'

vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(), exitApp: vi.fn() } }))

const row = (r: number, ...qs: number[]) => qs.map(q => [q, r])
const game = () => useGameStore.getState()
const dialog = () => screen.queryByRole('dialog')
const answer = (name: string) => press(name)

describe('メニュー', () => {
  test('言語を切り替えると、対局の画面まで同じ言語で表示され、読み上げにも伝わる', async () => {
    openApp()
    expect(button('ローカル対戦')).toBeTruthy()
    expect(document.documentElement.lang).toBe('ja')
    await press('EN')
    expect(hasButton('ローカル対戦')).toBe(false)
    expect(document.documentElement.lang).toBe('en')
    await press('Local Play')
    expect(screen.getByText('Tap a piece')).toBeTruthy()
    await press('Menu')
    await press('JP')
    expect(button('ローカル対戦')).toBeTruthy()
    expect(document.documentElement.lang).toBe('ja')
  })

  test('ブラウザが日本語でなければ、英語で始まる', () => {
    openApp('/', 'fr-FR')
    expect(button('Local Play')).toBeTruthy()
    expect(document.documentElement.lang).toBe('en')
  })

  test('画面が替わると先頭から見せる。開いた直後は、再読み込みの前の位置に戻るのを妨げない', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockReturnValue()
    openApp('/?page=about')
    expect(scrollTo).not.toHaveBeenCalled()
    await press('戻る')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0)
  })

  test('英語でも、進める先の数に合った言い方をする', async () => {
    openApp('/', 'en-US')
    await press('Local Play')
    await tap(0, -3)
    expect(movableCells()).toHaveLength(1)
    expect(screen.getByText('1 move')).toBeTruthy()
    await tap(2, -2)
    expect(screen.getByText('3 moves')).toBeTruthy()
  })

  test('戻れる対戦は、残っている記録の数（6件まで）だけ、IDつきで出る', () => {
    const ids = ['AAAAAA', 'BBBBBB', 'CCCCCC', 'DDDDDD', 'EEEEEE', 'FFFFFF']
    localStorage.setItem('wrestle-chess:seats', JSON.stringify(
      ids.map((roomId, i) => ({ roomId, token: 'a'.repeat(32), savedAt: Date.now(), isHeld: i >= 3 }))
    ))
    openApp()
    expect(screen.getAllByRole('button', { name: /^対戦に戻る/ }).map(b => b.textContent)).toEqual(ids.map(id => `対戦に戻る${id}`))
  })

  test.each([
    ['遊び方', '遊び方', 'How to Play'],
    ['このゲームについて', 'Wrestle Chessについて', 'About Wrestle Chess'],
    ['お問い合わせ', 'お問い合わせ', 'Contact'],
    ['プライバシーポリシー', 'プライバシーポリシー', 'Privacy Policy'],
  ])('%s を開いて戻れる', async (link, title, englishTitle) => {
    openApp()
    await press(link)
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
    await press('戻る')
    await press('EN')
    await press(englishTitle.replace(' Wrestle Chess', ''))
    expect(screen.getByRole('heading', { level: 1, name: englishTitle })).toBeTruthy()
    await press('Back')
    expect(button('Local Play')).toBeTruthy()
  })

  test.each([['howtoplay', '遊び方'], ['about', 'Wrestle Chessについて'], ['contact', 'お問い合わせ'], ['privacy', 'プライバシーポリシー']])(
    'アドレスに ?page=%s があれば、その案内を最初に開き、戻ると指定が消える', async (page, title) => {
      openApp(`/?page=${page}`)
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
      await press('戻る')
      expect(button('ローカル対戦')).toBeTruthy()
      expect(window.location.search).toBe('')
    })
})

describe('ローカル対戦', () => {
  beforeEach(async () => {
    openApp()
    await press('ローカル対戦')
  })

  test('コマを選ぶと移動先が光り、もう一度押すか、関係ないマスを押すと選択が消える', async () => {
    expect(screen.getByText('コマをタップ')).toBeTruthy()
    expect(screen.queryByRole('timer')).toBeNull() // 持ち時間は、オンラインだけ
    await tap(2, -2)
    expect(lookAt(2, -2)).toMatchObject({ mark: 'selected', piece: 'black' })
    const moves = movableCells()
    expect(moves).toContainEqual({ q: 2, r: -1 })
    expect(moves.every(({ q, r }) => lookAt(q, r).piece === null)).toBe(true)
    expect(screen.getByText(`${moves.length} 手`)).toBeTruthy()

    await tap(2, -2)
    expect(movableCells()).toEqual([])
    await tap(2, -2)
    await tap(-4, 0) // 空きマス
    expect(lookAt(2, -2).mark).toBe('plain')
    await tap(2, -2)
    await tap(-2, 2) // 相手のコマ
    expect(lookAt(2, -2).mark).toBe('plain')
    expect(game().currentTurn).toBe('black')
  })

  test('別の自分のコマを押すと、選び直しになる', async () => {
    await tap(2, -2)
    await tap(0, -2)
    expect(lookAt(2, -2).mark).toBe('plain')
    expect(lookAt(0, -2).mark).toBe('selected')
  })

  test('列の後ろのコマには、先頭のコマを選ぶよう案内が出る', async () => {
    await tap(2, -4)
    expect(movableCells()).toEqual([])
    expect(screen.getByText('進める先がありません。列の先頭のコマを選んでください')).toBeTruthy()
  })

  test('光っているマスを押すとコマが動き、動いたマスに印が付いて、相手の番になる', async () => {
    // 手番の側の、残りのコマの枠だけが目立つ
    const frames = () => ['黒', '白'].map(name => screen.getByText(name).parentElement!.className)
    const [active, idle] = frames()
    expect(active).toContain('bg-yellow-600')
    expect(idle).not.toContain('bg-yellow-600')
    await tap(2, -2)
    await tap(2, -1)
    expect(frames()).toEqual([idle, active])
    expect(lookAt(2, -1)).toEqual({ mark: 'plain', piece: 'black', isLast: true })
    expect(lookAt(0, 0).isLast).toBe(false)
    expect(screen.getByText('コマをタップ')).toBeTruthy()

    await tap(0, -2) // 黒は続けて動かせない
    expect(movableCells()).toEqual([])
    await tap(-2, 2)
    expect(lookAt(-2, 2).mark).toBe('selected')
    await tap(-2, 1)
    expect(lookAt(-2, 1)).toMatchObject({ piece: 'white', isLast: true })
    expect(lookAt(2, -1).isLast).toBe(false)
  })

  test('残りのコマの数が出る', async () => {
    const counts = () => ['黒', '白'].map(name => screen.getByText(name).nextElementSibling!.textContent)
    expect(counts()).toEqual(['14', '14'])
    showGame({ pieces: boardOf(row(0, 2, 3), [[4, 0], [-4, 4]]) })
    await tap(3, 0)
    await tap(4, 0)
    expect(counts()).toEqual(['2', '1'])
  })

  test('1手も指していなければ、確認なしでリセット・モード変更・メニューができる', async () => {
    const looks = () => ['押し出し', '整列'].map(name => button(name).className)
    const [chosen, other] = looks()
    expect(chosen).toContain('bg-blue-600') // 選んでいるほうが目立つ
    expect(other).not.toContain('bg-blue-600')
    await press('リセット')
    await press('整列')
    expect(game().pieces).toEqual(createInitialPieces('lineup'))
    expect(looks()).toEqual([other, chosen])
    await press('押し出し')
    expect(game().pieces).toEqual(createInitialPieces('wrestle'))
    expect(looks()).toEqual([chosen, other])
    await press('押し出し') // 今と同じモード
    await press('メニュー')
    expect(button('ローカル対戦')).toBeTruthy()
  })

  describe('1手指した後', () => {
    beforeEach(async () => {
      await tap(2, -2)
      await tap(2, -1)
    })
    const isKept = () => lookAt(2, -1).piece === 'black'

    test.each([
      ['リセット', '最初からやり直しますか？ この対局は消えます。', 'リセット'],
      ['整列', 'モードを切り替えますか？ この対局は消えます。', '切り替える'],
      ['メニュー', 'メニューに戻りますか？ この対局は消えます。', 'メニュー'],
    ])('%s は確認してから行い、「続ける」なら対局が残る', async (name, message, confirm) => {
      await press(name)
      expect(screen.getByRole('dialog', { name: message })).toBeTruthy()
      expect(isKept()).toBe(true)
      await answer('続ける')
      expect(dialog()).toBeNull()
      expect(isKept()).toBe(true)

      await press(name)
      await act(async () => fireEvent.click(within(dialog()!).getByRole('button', { name: confirm })))
      expect(dialog()).toBeNull()
      expect(game().lastMoved).toEqual([])
      expect(game().pieces).toEqual(createInitialPieces(name === '整列' ? 'lineup' : 'wrestle'))
      expect(hasButton('ローカル対戦')).toBe(name === 'メニュー')
    })

    test('Esc でも確認を閉じられ、対局は残る', async () => {
      await press('リセット')
      const cancel = new Event('cancel', { cancelable: true })
      fireEvent(dialog()!, cancel)
      expect(cancel.defaultPrevented).toBe(true)
      expect(dialog()).toBeNull()
      expect(isKept()).toBe(true)
    })

    test('今と同じモードを押しても、何も起きない', async () => {
      await press('押し出し')
      expect(dialog()).toBeNull()
      expect(isKept()).toBe(true)
    })
  })

  test('決着すると結果が出て、それ以上は動かせず、確認なしで次を始められる', async () => {
    showGame({ pieces: boardOf(row(0, 2, 3), [[4, 0], [-4, 4]]), whitePiecesOut: 5 })
    await tap(3, 0)
    await tap(4, 0)
    expect(screen.getByText('黒の勝利！')).toBeTruthy()
    await tap(-4, 4)
    expect(game().selectedPieceIds).toEqual([])
    expect(screen.getByText('黒').parentElement!.className).toBe(screen.getByText('白').parentElement!.className) // もう誰の番でもない
    await press('リセット')
    expect(dialog()).toBeNull()
    expect(screen.queryByText('黒の勝利！')).toBeNull()
  })

  test.each([
    [{ winner: 'white', endReason: null }, '白の勝利！', null],
    [{ winner: 'draw', endReason: 'noProgress' }, '引き分け', '150手のあいだ押し出しがありませんでした'],
    [{ winner: 'draw', endReason: 'noMoves' }, '引き分け', '次の人に動かせるコマがありません'],
  ] as const)('結果と理由が出る: %o', (state, result, reason) => {
    showGame(state)
    expect(screen.getByText(result)).toBeTruthy()
    if (reason) expect(screen.getByText(reason)).toBeTruthy()
  })

  test('引き分けの予告は、残り20手から出て、決着したら消える', () => {
    showGame({ movesSincePushOut: 129 })
    expect(screen.queryByText(/引き分けまで/)).toBeNull()
    showGame({ movesSincePushOut: 130 })
    expect(screen.getByText('引き分けまで あと 20')).toBeTruthy()
    showGame({ movesSincePushOut: 149 })
    expect(screen.getByText('引き分けまで あと 1')).toBeTruthy()
    showGame({ winner: 'black' })
    expect(screen.queryByText(/引き分けまで/)).toBeNull()
  })
})

describe('画面を替えるボタンを続けて押したとき', () => {
  const clickAt = (name: string | RegExp, clientX: number, clientY = 200, detail = 1) =>
    fireEvent.click(button(name), { detail, clientX, clientY })
  const isStarted = () => screen.queryByText('vs CPU (ふつう)') !== null
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    openApp()
    clickAt('CPU対戦', 300)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('同じ場所を続けて押している間は、何回押しても始まらず、間を空ければ始まる', () => {
    for (const pause of [0, 250, 450, 450]) {
      vi.advanceTimersByTime(pause)
      clickAt('ふつう', 310) // 指では、押した場所が少しずれる
      expect(isStarted()).toBe(false)
    }
    vi.advanceTimersByTime(500)
    clickAt('ふつう', 310)
    expect(isStarted()).toBe(true)
  })

  test.each([
    ['横に離れた場所を押せば', 340, 200, 1],
    ['縦に離れた場所を押せば', 300, 240, 1],
    ['場所の無いクリック（キーボードなど）なら', 300, 200, 0],
  ])('%s、すぐに始まる', (_how, x, y, detail) => {
    clickAt('ふつう', x, y, detail)
    expect(isStarted()).toBe(true)
  })

  test.each(['オンライン対戦', 'ローカル対戦'])('「%s」で替わった画面では、同じ場所をすぐに押しても効く', name => {
    vi.advanceTimersByTime(500)
    clickAt('戻る', 300)
    vi.advanceTimersByTime(500)
    clickAt(name, 300)
    clickAt(/^(戻る|メニュー)$/, 300)
    expect(hasButton('CPU対戦')).toBe(true)
  })

  test('難易度の「戻る」を続けて押しても、メニューの同じ場所のボタンは開かない', () => {
    vi.advanceTimersByTime(500)
    clickAt('戻る', 300)
    clickAt('このゲームについて', 310)
    expect(hasButton('ローカル対戦')).toBe(true)
  })

  test('画面が替わらないボタンは、続けて押した分だけ働く', () => {
    vi.advanceTimersByTime(500)
    clickAt('戻る', 300)
    vi.advanceTimersByTime(500)
    clickAt('EN', 300)
    clickAt('JP', 300)
    expect(hasButton('EN')).toBe(true)
  })
})

describe('CPU 対戦', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const start = async (level: string) => {
    openApp()
    await press('CPU対戦')
    await press(level)
  }
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

  test('難しさを選ぶ画面から、メニューに戻れる', async () => {
    openApp()
    await press('CPU対戦')
    expect(screen.getByRole('heading', { name: '難易度を選択' })).toBeTruthy()
    await press('戻る')
    expect(button('ローカル対戦')).toBeTruthy()
  })

  test.each([['かんたん', 'easy'], ['ふつう', 'normal'], ['むずかしい', 'hard'], ['エキスパート', 'expert']])('%s を選ぶと、その強さの CPU と始まる', async (level, difficulty) => {
    await start(level)
    expect(screen.getByText(`vs CPU (${level})`)).toBeTruthy()
    expect(game()).toMatchObject({ playMode: 'cpu', difficulty, currentTurn: 'black' })
  })

  test('残りのコマの数は、黒が「あなた」、白が「CPU」として出る', async () => {
    await start('かんたん')
    showGame({ pieces: boardOf(row(0, 2, 3), [[4, 0]]) })
    expect(['あなた', 'CPU'].map(name => screen.getByText(name).nextElementSibling!.textContent)).toEqual(['2', '1'])
  })

  test('黒を指すと、CPU が 0.5 秒後に1手返す。考えている間は触れない', async () => {
    await start('かんたん')
    await tap(2, -2)
    await tap(2, -1)
    expect(screen.getByText('CPU思考中...')).toBeTruthy()
    await tap(-2, 2)
    expect(movableCells()).toEqual([])
    wait(499)
    expect(game().currentTurn).toBe('white')
    wait(1)
    expect(game()).toMatchObject({ currentTurn: 'black', movesSincePushOut: 2 })
    expect(screen.getByText('コマをタップ')).toBeTruthy()
  })

  test('CPU が考えている間にメニューへ戻ると、その手は指されない', async () => {
    await start('かんたん')
    await tap(2, -2)
    await tap(2, -1)
    await press('メニュー')
    await act(async () => fireEvent.click(within(dialog()!).getByRole('button', { name: 'メニュー' })))
    await press('ローカル対戦')
    expect(game()).toMatchObject({ playMode: 'local', currentTurn: 'black', pieces: createInitialPieces() })
    await tap(2, -2)
    await tap(2, -1)
    wait(1000)
    expect(game().currentTurn).toBe('white') // 2人対戦に CPU は入ってこない
    await tap(-2, 2)
    expect(lookAt(-2, 2).mark).toBe('selected') // 白のコマも選べる
  })

  test('確認を開いている間に CPU が勝ったら、確認は閉じる', async () => {
    await start('ふつう')
    showGame({
      gameMode: 'lineup', currentTurn: 'white', lastMoved: [{ q: 0, r: 0 }],
      pieces: boardOf([[4, -4]], [...row(0, -2, -1, 0, 1), [2, 1]]),
    })
    await press('リセット')
    expect(dialog()).not.toBeNull()
    wait(500)
    expect(screen.getByText('CPUの勝利！')).toBeTruthy()
    expect(dialog()).toBeNull()
    expect(game().winner).toBe('white')
  })

  test('勝つと「あなたの勝利！」と出て、CPU はもう指さない', async () => {
    await start('ふつう')
    showGame({ pieces: boardOf(row(0, 2, 3), [[4, 0], [-4, 4]]), whitePiecesOut: 5 })
    await tap(3, 0)
    await tap(4, 0)
    expect(screen.getByText('あなたの勝利！')).toBeTruthy()
    const { pieces } = game()
    wait(1000)
    expect(game().pieces).toBe(pieces)
  })
})

test.each([
  ['ローカル対戦', ['ローカル対戦'], false],
  ['CPU 対戦', ['CPU対戦', 'ふつう'], true],
])('%sの画面には、モードの切り替え・リセット・メニューだけがあり、オンライン用のものは出ない。決着しても同じ', async (_name, buttons, isCpu) => {
  openApp()
  for (const name of buttons) await press(name)
  for (const winner of [null, 'black'] as const) {
    showGame({ winner })
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['押し出し', '整列', 'リセット', 'メニュー'])
    expect(screen.queryByText(/ルーム/)).toBeNull()
    expect(screen.queryByText(/^vs /) !== null).toBe(isCpu)
  }
})

describe('Android の戻るボタン', () => {
  const remove = vi.fn(async () => {})
  let pressBack: () => void
  beforeEach(() => {
    remove.mockClear()
    vi.mocked(CapacitorApp.exitApp).mockReset()
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    vi.mocked(CapacitorApp.addListener).mockReset().mockImplementation(async (event: string, listener: unknown) => {
      expect(event).toBe('backButton')
      pressBack = () => act(() => (listener as () => void)())
      return { remove }
    })
  })

  test('メニューならアプリを終える', () => {
    openApp()
    pressBack()
    expect(CapacitorApp.exitApp).toHaveBeenCalledOnce()
  })

  test('メニュー以外ならメニューに戻り、アプリは終わらない', async () => {
    openApp()
    await press('CPU対戦')
    pressBack()
    expect(button('ローカル対戦')).toBeTruthy()
    await press('遊び方')
    pressBack()
    expect(button('ローカル対戦')).toBeTruthy()
    expect(CapacitorApp.exitApp).not.toHaveBeenCalled()
  })

  test('対局中なら確認を出し、もう一度押すと確認だけを閉じる', async () => {
    openApp()
    await press('ローカル対戦')
    await tap(2, -2)
    await tap(2, -1)
    pressBack()
    expect(screen.getByRole('dialog', { name: 'メニューに戻りますか？ この対局は消えます。' })).toBeTruthy()
    pressBack()
    expect(dialog()).toBeNull()
    expect(lookAt(2, -1).piece).toBe('black')
    expect(CapacitorApp.exitApp).not.toHaveBeenCalled()
  })

  test('対局の途中で部屋が無くなってロビーに戻った後は、確認なしでメニューに戻る', async () => {
    openApp()
    await press('オンライン対戦')
    showGame({ lastMoved: [{ q: 0, r: 0 }] }) // 終わった対局の盤が、まだ残っている
    pressBack()
    expect(button('ローカル対戦')).toBeTruthy()
  })

  test('受け手は1回だけ登録し、画面を閉じるときに外す', async () => {
    const { unmount } = openApp()
    await press('ローカル対戦')
    expect(CapacitorApp.addListener).toHaveBeenCalledOnce()
    unmount()
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce())
  })

  test('ブラウザでは登録しない', () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false)
    openApp()
    expect(CapacitorApp.addListener).not.toHaveBeenCalled()
  })
})
