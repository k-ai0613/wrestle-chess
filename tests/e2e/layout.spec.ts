import type { Page } from '@playwright/test'
import { shortestWin } from '../support/golden'
import { cell, expect, movableCells, playGame, press, startMatch, test } from './fixtures'

// 要件で決めた最小の縦と横、タブレット、PC。スマホの設定で動かすときは、その端末の大きさだけを見る
const SIZES = [[320, 480], [568, 320], [768, 1024], [1280, 720]]

async function atEachSize(page: Page, isMobile: boolean, check: () => Promise<void>) {
  if (isMobile) return check()
  for (const [width, height] of SIZES) {
    await test.step(`${width}×${height}`, async () => {
      await page.setViewportSize({ width, height })
      await check()
    })
  }
}

// 横にはみ出した幅。中で送れる枠（overflow-auto）からはみ出した分は、ページの幅に出ないので、枠ごとにも見る
const overflowX = (page: Page) => page.evaluate(() => Math.max(...[...document.querySelectorAll('*')]
  .filter(el => el === document.documentElement || ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
  .map(el => el.scrollWidth - el.clientWidth)))

// 縦に送れる画面。横にはみ出さず、送ればすべてのボタンを押せる
async function expectScrollable(page: Page) {
  expect(await overflowX(page)).toBeLessThanOrEqual(0)
  for (const button of await page.getByRole('button').all()) await button.click({ trial: true })
}

// 対局の画面は送れない。盤の61マスとすべてのボタンが画面の中（余白があれば、その内側）にあり、何にも隠れていない
async function expectAllReachable(page: Page, targets = '.hex-cell, button', inset = { top: 0, side: 0, bottom: 0 }) {
  expect(await overflowX(page)).toBeLessThanOrEqual(0)
  await expect.poll(() => page.locator(targets).evaluateAll((elements, { top: t, side, bottom: b }) => elements.flatMap((el, i) => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    const isInside = left >= side && top >= t && right <= innerWidth - side && bottom <= innerHeight - b
    const isOnTop = el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
    const isLarge = Math.min(right - left, bottom - top) >= 24 // 指で押し分けられる大きさ
    return isInside && isOnTop && isLarge ? [] : [`${i} ${el.textContent} ${JSON.stringify({ isInside, isOnTop, isLarge })}`]
  }), inset)).toEqual([])
}

const openLocal = async (page: Page) => {
  await page.goto('/')
  await press(page, 'ローカル対戦')
}

test('メニュー・難易度・ロビー・待っている部屋は、横にはみ出さず、すべてのボタンを押せる', async ({ page, isMobile }) => {
  await page.goto('/')
  await atEachSize(page, isMobile, () => expectScrollable(page))
  await press(page, 'CPU対戦')
  await atEachSize(page, isMobile, () => expectScrollable(page))
  await press(page, '戻る')
  await press(page, 'オンライン対戦')
  await atEachSize(page, isMobile, () => expectScrollable(page))
  await press(page, 'ルームを作成')
  await expect(page.getByTestId('room-id')).toBeVisible()
  await atEachSize(page, isMobile, () => expectScrollable(page))
})

for (const locale of ['ja-JP', 'en-US']) {
  test(`案内のページは、横にはみ出さない（${locale}）`, async ({ newPlayer, isMobile }) => {
    const page = await newPlayer({ locale })
    for (const name of ['howtoplay', 'about', 'contact', 'privacy']) {
      await page.goto(`/?page=${name}`)
      await atEachSize(page, isMobile, () => expectScrollable(page))
    }
  })
}

test('対局中も決着した後も、盤とボタンがすべて画面の中にある', async ({ page, isMobile }) => {
  await openLocal(page)
  await atEachSize(page, isMobile, () => expectAllReachable(page))
  await press(page, '整列')
  await playGame(shortestWin('lineup'), page)
  await expect(page.getByText('黒の勝利！')).toBeVisible()
  await atEachSize(page, isMobile, () => expectAllReachable(page))
})

test('CPU の対局も、盤とボタンがすべて画面の中にある', async ({ page, isMobile }) => {
  await page.goto('/')
  await press(page, 'CPU対戦')
  await press(page, 'エキスパート')
  await atEachSize(page, isMobile, () => expectAllReachable(page))
})

test('アプリ版で端末が渡す余白（ノッチと、画面の下の操作バー）の内側に、盤とボタンが収まる', async ({ page, isMobile }) => {
  test.skip(isMobile, '画面の大きさを変えて見る')
  await openLocal(page)
  for (const [width, height, inset] of [[390, 844, { top: 47, side: 0, bottom: 34 }], [844, 390, { top: 0, side: 47, bottom: 21 }]] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate(({ top, side, bottom }) => {
      const values = { top, right: side, bottom, left: side }
      for (const [edge, px] of Object.entries(values)) document.documentElement.style.setProperty(`--safe-area-inset-${edge}`, `${px}px`)
    }, inset)
    await expectAllReachable(page, undefined, inset)
  }
})

test('オンラインの結果と再戦の案内が、文の長い英語でも、画面の中にある', async ({ page, newPlayer, isMobile }) => {
  const guest = await newPlayer()
  await startMatch(page, guest)
  await press(page, '投了')
  await page.getByRole('dialog').getByRole('button', { name: '投了' }).click()
  await expect(guest.getByText('黒が投了しました')).toBeVisible()
  await atEachSize(guest, isMobile, () => expectAllReachable(guest))

  // 言語は対局中には変えられないので、英語の人を観戦で入れる
  const watcher = await newPlayer({ locale: 'en-US' })
  await watcher.goto(`/?room=${await page.locator('.font-mono').first().innerText()}`)
  await press(watcher, 'Join Room')
  await expect(watcher.getByText('Black resigned')).toBeVisible()
  await atEachSize(watcher, isMobile, () => expectAllReachable(watcher))
})

test('確認の小窓が、画面の中に出る', async ({ page, isMobile }) => {
  await openLocal(page)
  await cell(page, 2, -2).click()
  await movableCells(page).first().click()
  await press(page, 'メニュー')
  await expect(page.getByRole('dialog')).toBeVisible()
  await atEachSize(page, isMobile, () => expectAllReachable(page, 'dialog, dialog button'))
})

test('指で触れて、選んで動かせる', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'スマホの設定のときだけ')
  await openLocal(page)
  await cell(page, 2, -2).tap()
  await expect(movableCells(page)).toHaveCount(3)
  await cell(page, 2, -1).tap()
  await cell(page, 0, 2).tap()
  await expect(movableCells(page)).toHaveCount(3)
})
