import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'

// jsdom に無ければ、確認の小窓の開閉だけをまねる。Esc とフォーカスの動きは E2E で確かめる
const dialog = HTMLDialogElement.prototype
if (typeof dialog.showModal !== 'function') {
  dialog.showModal = function () { this.setAttribute('open', '') }
  dialog.close = function () { this.removeAttribute('open') }
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})
afterEach(cleanup)
