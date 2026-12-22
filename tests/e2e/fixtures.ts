import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { generateBoardCells } from '../../src/utils/hexUtils'

const CELLS = generateBoardCells()

// 広告など、外への通信を止める
export const blockExternal = (context: BrowserContext) =>
  context.route(url => url.hostname !== 'localhost', route => route.abort())

export const test = base.extend<{ newPlayer: () => Promise<Page> }>({
  context: async ({ context }, provide) => {
    await blockExternal(context)
    await provide(context)
  },
  // 別の端末の人。席の合言葉はブラウザごとに残るので、環境を分ける
  newPlayer: async ({ browser, contextOptions }, provide) => {
    const opened: BrowserContext[] = []
    await provide(async () => {
      const context = await (browser as Browser).newContext(contextOptions)
      opened.push(context)
      await blockExternal(context)
      return context.newPage()
    })
    for (const context of opened) await context.close()
  },
})
export { expect }

export const cell = (page: Page, q: number, r: number) =>
  page.locator('.hex-cell').nth(CELLS.findIndex(c => c.q === q && c.r === r))

export async function move(page: Page, from: [number, number], to: [number, number]) {
  await cell(page, ...from).click()
  await cell(page, ...to).click()
}

// 画面の盤を「q,r:色」で読む。コマの色は本体の円の塗りで見分ける
export const readBoard = (page: Page): Promise<string[]> =>
  page.locator('.hex-cell').evaluateAll(cells => cells.map(c => {
    const fill = c.querySelector('circle')?.getAttribute('fill')
    return !fill ? '.' : fill === '#1f2937' ? 'b' : 'w'
  }))
