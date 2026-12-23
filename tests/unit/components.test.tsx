import { StrictMode } from 'react'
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
import { NO_PUSH_OUT_LIMIT } from '../../src/utils/gameRules'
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

test('ConfirmDialog: 開いた状態で出て、それぞれのボタンが1回ずつ伝わる', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  render(<ConfirmDialog message="本当に？" confirmLabel="はい" cancelLabel="いいえ" onConfirm={onConfirm} onCancel={onCancel} />)
  expect(screen.getByRole<HTMLDialogElement>('dialog', { name: '本当に？' }).open).toBe(true)
  fireEvent.click(button('いいえ'))
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1])
  fireEvent.click(button('はい'))
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 1])
})

describe('HexBoard', () => {
  const open = (onCellClick = vi.fn()) => {
    render(<HexBoard
      pieces={boardOf([[0, 0]], [[4, -4]])} selectedPieceIds={[]} highlightedCells={[]} lastMoved={[]}
      onCellClick={onCellClick}
    />)
    return [...document.querySelectorAll('g.hex-cell')]
  }

  test('61マスを、重ならず、盤の枠の中に並べる', () => {
    const centers = open().map(cell => cell.getAttribute('transform')!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number))
    expect(centers).toHaveLength(61)
    const [left, top, width, height] = document.querySelector('svg')!.getAttribute('viewBox')!.split(' ').map(Number)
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
    open(onCellClick).forEach(cell => fireEvent.click(cell))
    expect(onCellClick.mock.calls.map(([coord]) => coord)).toEqual(CELLS)
  })

  test('コマは、置かれているマスにだけ出る', () => {
    const occupied = open().flatMap((cell, i) => cell.querySelector('circle') ? [CELLS[i]] : [])
    expect(occupied).toHaveLength(2)
    expect(occupied).toEqual(expect.arrayContaining([{ q: 0, r: 0 }, { q: 4, r: -4 }]))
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

  test('遊び方の手数は、実際の引き分けの規則と同じ', () => {
    const { container, rerender } = render(<HowToPlay language="ja" onBack={() => {}} />)
    expect(container.textContent).toContain(`${NO_PUSH_OUT_LIMIT}手のあいだ押し出しが無い`)
    rerender(<HowToPlay language="en" onBack={() => {}} />)
    expect(container.textContent).toContain(`after ${NO_PUSH_OUT_LIMIT} moves`)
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
