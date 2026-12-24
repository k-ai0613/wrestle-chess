import { readFileSync } from 'node:fs'
import { StrictMode, type ComponentProps } from 'react'
import { Capacitor } from '@capacitor/core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import App from '../../src/App'
import { About } from '../../src/components/About'
import { AdBanner } from '../../src/components/AdBanner'
import { ConfirmDialog } from '../../src/components/ConfirmDialog'
import { Contact } from '../../src/components/Contact'
import { HexBoard } from '../../src/components/HexBoard'
import { HowToPlay } from '../../src/components/HowToPlay'
import { PrivacyPolicy } from '../../src/components/PrivacyPolicy'
import { TurnTimer } from '../../src/components/TurnTimer'
import { NO_PUSH_OUT_LIMIT, PUSH_OUT_TO_WIN } from '../../src/utils/gameRules'
import { button, hasButton, openApp } from '../support/app'
import { CELLS, boardOf } from '../support/boards'

let isOnlineAvailable = true
vi.mock('../../src/services/socket', async original => ({
  ...await original<typeof import('../../src/services/socket')>(),
  get isOnlineAvailable() { return isOnlineAvailable },
}))

describe('TurnTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const open = (leftMs: number, always = false) =>
    render(<TurnTimer endsAt={1_000_000 + leftMs} label="残り" always={always} />)
  const shown = () => screen.queryByRole('timer')?.textContent ?? null
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

  test('残り1分になるまで出さず、そこから1秒ずつ減り、0で止まる', () => {
    open(62_000)
    expect(shown()).toBeNull()
    wait(1_000)
    expect(shown()).toBeNull()
    wait(1_000)
    expect(shown()).toBe('残り 1:00')
    wait(1_000)
    expect(shown()).toBe('残り 0:59')
    wait(50_000)
    expect(shown()).toBe('残り 0:09')
    wait(60_000)
    expect(shown()).toBe('残り 0:00')
  })

  test('出たときに1分を切っていれば、すぐに出す。1秒に満たない分は切り上げ、0:00 は切れてから出す', () => {
    open(30_400)
    expect(shown()).toBe('残り 0:31')
    wait(30_000)
    expect(shown()).toBe('残り 0:01')
    wait(500)
    expect(shown()).toBe('残り 0:00')
  })

  test('always なら、1分より前から分と秒で出す', () => {
    open(600_000, true)
    expect(shown()).toBe('残り 10:00')
    wait(1_000)
    expect(shown()).toBe('残り 9:59')
  })

  test('画面から消えたら、時計も止まる', () => {
    const { unmount } = open(60_000)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('AdBanner', () => {
  beforeEach(() => {
    delete window.adsbygoogle
  })

  test('広告の枠を出し、開発時の二重の実行でも、広告の要求は1回だけ', () => {
    render(<StrictMode><AdBanner slot="123" /></StrictMode>)
    const frame = document.querySelector<HTMLElement>('ins.adsbygoogle')!
    expect(frame.dataset).toMatchObject({ adSlot: '123', adFormat: 'auto', fullWidthResponsive: 'true' })
    // 広告の運営者の番号は、枠・読み込み・ads.txt の3か所で同じでないと、広告が出ない
    const publisher = frame.dataset.adClient!.replace(/^ca-/, '')
    expect(publisher).toMatch(/^pub-\d{16}$/)
    expect(readFileSync('index.html', 'utf8')).toContain(`adsbygoogle.js?client=ca-${publisher}"`)
    expect(readFileSync('public/ads.txt', 'utf8')).toContain(`google.com, ${publisher}, DIRECT`)
    expect(frame.style.display).toBe('block')
    expect(window.adsbygoogle).toEqual([{}])
  })

  test('広告の部品が失敗しても、画面は出る', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.adsbygoogle = { push: () => { throw new Error('blocked') } } as unknown as unknown[]
    render(<AdBanner slot="123" responsive={false} />)
    expect(document.querySelector<HTMLElement>('ins.adsbygoogle')!.dataset.fullWidthResponsive).toBe('false')
    expect(report).toHaveBeenCalledOnce()
  })

  test('アプリ版では何も出さず、広告も要求しない', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    const { container } = render(<AdBanner slot="123" />)
    expect(container.childElementCount).toBe(0)
    expect(window.adsbygoogle).toBeUndefined()
  })
})

test('ConfirmDialog: 開いた状態で出て、それぞれのボタンが1回ずつ伝わり、画面から消えるときに閉じる', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  const { unmount } = render(<ConfirmDialog message="本当に？" confirmLabel="はい" cancelLabel="いいえ" onConfirm={onConfirm} onCancel={onCancel} />)
  const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: '本当に？' })
  expect(dialog.open).toBe(true)
  fireEvent.click(button('いいえ'))
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1])
  fireEvent.click(button('はい'))
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 1])
  unmount()
  expect(dialog.open).toBe(false)
})

describe('HexBoard', () => {
  const open = (props: Partial<ComponentProps<typeof HexBoard>> = {}) => {
    render(<HexBoard
      pieces={boardOf([[0, 0]], [[4, -4]])} selectedPieceIds={[]} highlightedCells={[]} lastMoved={[]}
      onCellClick={() => {}} {...props}
    />)
    return [...document.querySelectorAll('g.hex-cell')]
  }
  const numbers = (element: Element, ...names: string[]) => names.map(name => Number(element.getAttribute(name)))

  test('61マスを、重ならず、盤の枠の中に並べる', () => {
    const centers = open().map(cell => cell.getAttribute('transform')!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number))
    expect(centers).toHaveLength(61)
    const viewBox = document.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
    const [left, top, width, height] = viewBox
    expect(numbers(document.querySelector('rect')!, 'x', 'y', 'width', 'height')).toEqual(viewBox) // 背景が枠の全体を覆う
    const radius = 35 // マスの中心から角まで
    for (const [x, y] of centers) {
      expect(x - radius).toBeGreaterThanOrEqual(left)
      expect(x + radius).toBeLessThanOrEqual(left + width)
      expect(y - radius).toBeGreaterThanOrEqual(top)
      expect(y + radius).toBeLessThanOrEqual(top + height)
    }
    const distances = centers.flatMap(([x, y], i) => centers.slice(i + 1).map(([x2, y2]) => Math.hypot(x - x2, y - y2)))
    expect(Math.min(...distances)).toBeCloseTo(radius * Math.sqrt(3), 5)
  })

  test('押したマスの座標を渡す', () => {
    const onCellClick = vi.fn()
    open({ onCellClick }).forEach(cell => fireEvent.click(cell))
    expect(onCellClick.mock.calls.map(([coord]) => coord)).toEqual(CELLS)
  })

  test('コマは、置かれているマスにだけ出る', () => {
    const occupied = open().flatMap((cell, i) => cell.querySelector('circle') ? [CELLS[i]] : [])
    expect(occupied).toHaveLength(2)
    expect(occupied).toEqual(expect.arrayContaining([{ q: 0, r: 0 }, { q: 4, r: -4 }]))
  })

  test('選んだコマ、動かせるマス、直前に動いたマスにだけ、それぞれの印が付く', () => {
    const cells = open({
      pieces: boardOf([[0, 0], [1, 0]], []), selectedPieceIds: ['black-0'],
      highlightedCells: [{ q: 0, r: 1 }], lastMoved: [{ q: -1, r: 0 }],
    })
    const lookAt = (q: number, r: number) => {
      const cell = cells[CELLS.findIndex(c => c.q === q && c.r === r)]
      const [shape, ...pulse] = cell.querySelectorAll('polygon')
      return { fill: shape.getAttribute('fill'), stroke: shape.getAttribute('stroke'), pulses: pulse.length, circles: cell.querySelectorAll('circle').length }
    }
    const plain = lookAt(3, 0)
    expect(plain).toMatchObject({ pulses: 0, circles: 0 })
    expect(lookAt(1, 0)).toEqual({ ...plain, circles: 2 }) // 選んでいないコマ
    expect(lookAt(0, 1)).toMatchObject({ pulses: 1, circles: 0 })
    expect(lookAt(-1, 0)).toMatchObject({ fill: plain.fill, pulses: 0, circles: 0 })
    expect(lookAt(0, 0)).toMatchObject({ pulses: 0, circles: 3 }) // 選んだコマは輪が増える
    expect(new Set([plain, lookAt(0, 1), lookAt(0, 0)].map(l => l.fill)).size).toBe(3)
    expect(new Set([plain, lookAt(0, 1), lookAt(0, 0), lookAt(-1, 0)].map(l => l.stroke)).size).toBe(4)
  })

  test('コマと印は、マスからはみ出さない', () => {
    const cells = open({ selectedPieceIds: ['black-0'], highlightedCells: [{ q: 0, r: 0 }] })
    const reach = [...cells[CELLS.findIndex(c => c.q === 0 && c.r === 0)].querySelectorAll('polygon, circle, ellipse')].map(shape => {
      if (shape.tagName === 'polygon') return Math.max(...shape.getAttribute('points')!.split(' ').map(p => Math.hypot(...p.split(',').map(Number) as [number, number])))
      const [cx, cy, r, rx, ry] = numbers(shape, 'cx', 'cy', 'r', 'rx', 'ry')
      return Math.max(Math.abs(cx) + (r || rx), Math.abs(cy) + (r || ry))
    })
    expect(reach).toHaveLength(6)
    expect(Math.min(...reach)).toBeGreaterThan(0)
    expect(Math.max(...reach)).toBeLessThan(35) // マスの中心から角まで
  })
})

describe('案内のページ', () => {
  afterEach(() => {
    isOnlineAvailable = true
  })
  const PAGES = { HowToPlay, About, Contact, PrivacyPolicy }

  test.each(Object.entries(PAGES))('%s: 日本語と英語があり、戻るボタンが働く', (_name, Page) => {
    const onBack = vi.fn()
    const { container, rerender } = render(<Page language="ja" onBack={onBack} />)
    const sections = container.querySelectorAll('section').length
    expect(container.textContent).toMatch(/[ぁ-ん]/)
    fireEvent.click(button('戻る'))
    rerender(<Page language="en" onBack={onBack} />)
    expect(container.textContent).not.toMatch(/[ぁ-んァ-ン一-龥]/)
    expect(container.querySelectorAll('section')).toHaveLength(sections) // 片方の言語だけ節が抜けていない
    fireEvent.click(button('Back'))
    expect(onBack).toHaveBeenCalledTimes(2)
  })

  test('遊び方に書いた数は、実際の規則と同じ', () => {
    const { container, rerender } = render(<HowToPlay language="ja" onBack={() => {}} />)
    for (const text of [
      `相手の駒を${PUSH_OUT_TO_WIN}個以上盤外に`, '一直線に5個', `${NO_PUSH_OUT_LIMIT}手のあいだ押し出しが無い`,
      '1手の制限時間は3分です。1局目の最初の1手だけは10分', // サーバーの持ち時間は match.test.tsx が見る
    ]) expect(container.textContent).toContain(text)
    rerender(<HowToPlay language="en" onBack={() => {}} />)
    for (const text of [
      `Push ${PUSH_OUT_TO_WIN} or more`, 'Align 5 of your pieces', `after ${NO_PUSH_OUT_LIMIT} moves`,
      '3 minutes per move, and 10 minutes for the very first move',
    ]) expect(container.textContent).toContain(text)
  })

  test('お問い合わせのメールのリンクは、書いてあるアドレス宛てで、日本語と英語で同じ', () => {
    const { rerender } = render(<Contact language="ja" onBack={() => {}} />)
    const link = () => screen.getByRole('link')
    const address = link().textContent
    expect(address).toMatch(/^\S+@\S+$/)
    expect(link().getAttribute('href')).toBe(`mailto:${address}`)
    rerender(<Contact language="en" onBack={() => {}} />)
    expect(link().textContent).toBe(address)
    expect(link().getAttribute('href')).toBe(`mailto:${address}`)
  })

  test('広告の枠が、遊び方とこのゲームについてに1つずつある', () => {
    for (const Page of [HowToPlay, About]) {
      const { container, unmount } = render(<Page language="ja" onBack={() => {}} />)
      expect(container.querySelectorAll('ins.adsbygoogle')).toHaveLength(1)
      unmount()
    }
  })

  test.each([
    [HowToPlay, 'ja', 'オンライン対戦'], [HowToPlay, 'en', 'Online Play'],
    [About, 'ja', 'オンライン対戦'], [About, 'en', 'Online Play'],
  ] as const)('対戦サーバーがあるときだけ、オンライン対戦を案内する（%#）', (Page, language, title) => {
    const { container, rerender } = render(<Page language={language} onBack={() => {}} />)
    expect(container.textContent).toContain(title)
    isOnlineAvailable = false
    rerender(<Page key="offline" language={language} onBack={() => {}} />)
    expect(container.textContent).not.toContain(title)
  })
})

describe('対戦サーバーが無いとき', () => {
  beforeEach(() => {
    isOnlineAvailable = false
  })
  afterEach(() => {
    isOnlineAvailable = true
  })

  test('メニューにオンライン対戦も「対戦に戻る」も出ない', () => {
    localStorage.setItem('wrestle-chess:seats', JSON.stringify([
      { roomId: 'ABC123', token: 'a'.repeat(32), savedAt: Date.now() },
    ]))
    openApp()
    expect(button('ローカル対戦')).toBeTruthy()
    expect(hasButton('オンライン対戦')).toBe(false)
    expect(hasButton(/対戦に戻る/)).toBe(false)
  })

  test('招待リンクで開いても、ロビーではなくメニューが出る', () => {
    openApp('/?room=ABC123')
    expect(button('ローカル対戦')).toBeTruthy()
  })
})

test('StrictMode でも App が警告なしで出る', () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<StrictMode><App /></StrictMode>)
  expect(report).not.toHaveBeenCalled()
})
