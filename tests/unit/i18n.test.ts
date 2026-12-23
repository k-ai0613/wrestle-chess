import { expect, test, vi } from 'vitest'
import { detectLanguage, getTranslations } from '../../src/utils/i18n'

const ja = getTranslations('ja')
const en = getTranslations('en')

test('日本語と英語で同じ項目がそろい、空の文が無い', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort())
  for (const text of [...Object.values(ja), ...Object.values(en)]) expect(text.trim()).not.toBe('')
})

test('英語の文に日本語が混ざらず、日本語の文は（名前と CPU を除いて）日本語で書かれている', () => {
  const japanese = /[\u3040-\u30ff\u4e00-\u9fff]/
  expect(Object.entries(en).filter(([, text]) => japanese.test(text))).toEqual([])
  expect(Object.entries(ja).filter(([, text]) => !japanese.test(text)).map(([key]) => key)).toEqual(['title', 'cpu'])
})

test('英語の難易度・手番・結果・確認の文が、別の意味に入れ替わっていない', () => {
  expect(en).toMatchObject({
    easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert',
    you: 'You', cpu: 'CPU', black: 'Black', white: 'White', yourTurn: 'Your turn', opponentTurn: "Opponent's turn",
    blackWins: 'Black Wins!', whiteWins: 'White Wins!', youWin: 'You Win!', cpuWins: 'CPU Wins!', draw: 'Draw',
    resigned: ' resigned', leftMatch: ' left the match', timedOut: ' ran out of time',
    confirmLeaveMatch: 'Leave the match? You will lose.', leaveMatch: 'Leave', keepPlaying: 'Keep playing',
    confirmResign: 'Resign? Your opponent will win.', resign: 'Resign',
  })
})

test('引き分けの説明に、ルールと同じ手数が出る', () => {
  expect(ja.noProgress).toContain('150手')
  expect(en.noProgress).toContain('150 moves')
})

test.each([['ja', 'ja'], ['ja-JP', 'ja'], ['JA-JP', 'ja'], ['en-US', 'en'], ['fr', 'en'], ['', 'en']])(
  'ブラウザの言語が %s なら %s で始める', (browser, language) => {
    vi.stubGlobal('navigator', { language: browser })
    expect(detectLanguage()).toBe(language)
  })
