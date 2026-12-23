import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// jsdom に無いので、確認の小窓の開閉だけをまねる。Esc とフォーカスの動きは E2E で確かめる
const dialog = HTMLDialogElement.prototype
dialog.showModal ??= function () { this.setAttribute('open', '') }
dialog.close ??= function () { this.removeAttribute('open') }

// これも jsdom に無い。表示の位置は E2E で確かめる
window.scrollTo = () => {}

// Testing Library は、止めた時計を jest の名前で進める。無いと、時計を止めたテストの操作が終わらない
Object.assign(globalThis, { jest: { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) } })

// 見つからないときは、画面の全部の要素の代わりに、出ている文だけを見せる
configure({ getElementError: message => new Error(`${message?.split('\n')[0]}\n画面の文: ${document.body.textContent}`) })

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})
afterEach(cleanup)
