import { Capacitor } from '@capacitor/core'
import { expect, test, vi } from 'vitest'
import { clearEntryLink, findRoomId, inviteUrl, readEntryLink } from '../../src/utils/entryLink'
import { getTranslations } from '../../src/utils/i18n'

const open = (url: string) => window.history.replaceState(null, '', url)

test.each([
  ['/', null, null],
  ['/?page=howtoplay', 'howtoplay', null],
  ['/?page=about', 'about', null],
  ['/?page=contact', 'contact', null],
  ['/?page=privacy', 'privacy', null],
  ['/?page=menu', null, null],
  ['/?page=', null, null],
  ['/?room=ABC234', null, 'ABC234'],
  ['/?room=abc-234', null, 'ABC234'],
  ['/?room=', null, null],
  ['/?room=%3Cscript%3E', null, 'SCRIPT'],
  ['/?page=about&room=ABC234', 'about', 'ABC234'],
])('%s を開くと、ページは %s、部屋は %s', (url, page, roomId) => {
  open(url)
  expect(readEntryLink()).toEqual({ page, roomId })
})

test('使い終わったリンクの指定だけを消し、履歴は増やさない', () => {
  open('/game/?room=ABC234')
  const { length } = window.history
  clearEntryLink()
  expect(window.location.pathname + window.location.search).toBe('/game/')
  expect(window.history).toHaveLength(length)
})

test('指定が無ければ、アドレスに触らない', () => {
  open('/game/#top')
  clearEntryLink()
  expect(window.location.hash).toBe('#top')
})

test('招待リンクを開くと、その部屋のIDが読める', () => {
  open('/game/?page=about')
  const url = inviteUrl('ABC234')!
  expect(url).toBe(`${window.location.origin}/game/?room=ABC234`)
  open(url)
  expect(readEntryLink().roomId).toBe('ABC234')
})

test.each([
  ['大文字と小文字が混ざったリンク', 'https://example.com/?room=aBc234'],
  ['ほかの指定が先に付いたリンク', 'https://example.com/?page=about&room=ABC234'],
  ['対局の画面の見出し', `${getTranslations('ja').room}: ABC234`],
  ['英語の対局の画面の見出し', `${getTranslations('en').room}: ABC234`],
])('%sを貼っても、IDを取り出す', (_name, text) => {
  expect(findRoomId(text)).toBe('ABC234')
})

test('アプリの中では、招待リンクを作らない', () => {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
  expect(inviteUrl('ABC234')).toBeNull()
})
