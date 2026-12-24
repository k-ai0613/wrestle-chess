import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import App from '../../src/App'
import { useGameStore } from '../../src/store/gameStore'
import { useOnlineStore } from '../../src/store/onlineStore'
import type { GameState } from '../../src/types'
import { createInitialGameState } from '../../src/utils/gameRules'
import { CELLS } from './boards'

// アプリ全体を開いて操作する、画面のテストの補助

export function openApp(url = '/', browserLanguage = 'ja-JP') {
  window.history.replaceState(null, '', url)
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browserLanguage)
  useGameStore.setState(createInitialGameState())
  useOnlineStore.getState().reset()
  return render(<App />)
}

// 時計を止めたテストでも動くように、操作の間の待ちを入れない
export const user = userEvent.setup({ delay: null })
export const button = (name: string | RegExp) => screen.getByRole('button', { name })
// メニューと難易度の画面では、直前と同じ場所をすぐに押すと「続けて押した」とみなされるので、押すたびに場所を変える。
// ほかの画面では、替わった直後に同じ場所を押しても効くはずなので、直前と同じ場所を押す（user は、場所を言わなければ動かない）
let pressX = 0
export const press = (name: string | RegExp) =>
  screen.queryByText(/^(ローカル対戦|Local Play|難易度を選択|Select Difficulty)$/)
    ? user.pointer({ keys: '[MouseLeft]', target: button(name), coords: { clientX: (pressX += 100), clientY: 0 } })
    : user.click(button(name))
export const hasButton = (name: string | RegExp) => screen.queryByRole('button', { name }) !== null

export const cellAt = (q: number, r: number) =>
  document.querySelectorAll('g.hex-cell')[CELLS.findIndex(c => c.q === q && c.r === r)]
export const tap = (q: number, r: number) => user.click(cellAt(q, r))

const FILLS: Record<string, string> = { '#92400e': 'selected', '#065f46': 'movable', '#374151': 'plain' }
const PIECES: Record<string, string> = { '#1f2937': 'black', '#e5e7eb': 'white' }

// マスの見た目。mark は選択中か移動先か、isLast は直前の手で動いたか
export function lookAt(q: number, r: number) {
  const cell = cellAt(q, r)
  const hexagon = cell.querySelector('polygon')!
  return {
    mark: FILLS[hexagon.getAttribute('fill')!],
    piece: PIECES[cell.querySelector('circle')?.getAttribute('fill') ?? ''] ?? null,
    isLast: hexagon.getAttribute('stroke') === '#93c5fd',
  }
}

// 移動先として光っているマス
export const movableCells = () => CELLS.filter(({ q, r }) => lookAt(q, r).mark === 'movable')

// 途中の局面を画面に出す
export const showGame = (state: Partial<GameState>) => act(() => useGameStore.setState(state))
