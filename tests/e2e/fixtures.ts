import {
  test as base, expect,
  type Browser, type BrowserContext, type BrowserContextOptions, type Page,
} from '@playwright/test'
import type { GameState, HexCoord, PieceColor } from '../../src/types'
import { applyMove, createInitialGameState } from '../../src/utils/gameRules'
import { addCoords, coordEquals, generateBoardCells } from '../../src/utils/hexUtils'
import { boardText, type GoldenGame } from '../support/golden'

const CELLS = generateBoardCells()
const LOCAL = '127.0.0.1'

// 画面の外で起きた困りごとを集める。外への通信は、広告も含めてすべて止める
async function watch(context: BrowserContext): Promise<string[]> {
  const problems: string[] = []
  context.on('weberror', e => problems.push(`例外: ${e.error().message}`))
  // WebSocket は、下の route では止まらない。routeWebSocket を使うと、本物でない WebSocket で対戦することになる
  await context.addInitScript(local => {
    window.WebSocket = new Proxy(WebSocket, {
      construct: (Target, [url, protocols]) => {
        if (new URL(url).hostname !== local) {
          const error = new Error(`外への接続: ${url}`)
          reportError(error) // 作る側が例外を受け止めても、weberror に残す
          throw error
        }
        return new Target(url, protocols)
      },
    })
  }, LOCAL)
  await context.route(url => url.hostname !== LOCAL, route => {
    const { hostname } = new URL(route.request().url())
    if (hostname !== 'pagead2.googlesyndication.com') problems.push(`外への通信: ${hostname}`)
    return route.abort()
  })
  return problems
}

export const test = base.extend<{ newPlayer: (options?: BrowserContextOptions) => Promise<Page> }>({
  context: async ({ context }, provide) => {
    const problems = await watch(context)
    await provide(context)
    expect(problems).toEqual([])
  },
  // 別の端末の人。席の合言葉はブラウザごとに残るので、環境を分ける
  newPlayer: async ({ browser }, provide) => {
    const opened: { context: BrowserContext; problems: string[] }[] = []
    await provide(async options => {
      const context = await (browser as Browser).newContext(options)
      opened.push({ context, problems: await watch(context) })
      return context.newPage()
    })
    for (const { context } of opened) await context.close()
    expect(opened.flatMap(o => o.problems)).toEqual([])
  },
})
export { expect }

export const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

type Cell = [q: number, r: number]
export const cell = (page: Page, ...[q, r]: Cell) =>
  page.locator('.hex-cell').nth(CELLS.findIndex(c => c.q === q && c.r === r))
export const selectedCells = (page: Page) => page.locator('.hex-cell > polygon[fill="#92400e"]')
export const movableCells = (page: Page) => page.locator('.hex-cell > polygon[fill="#065f46"]')

export async function move(page: Page, from: Cell, to: Cell) {
  await cell(page, ...from).click()
  await cell(page, ...to).click()
}

// 画面に出ている盤。コマの色は、本体の円の塗りで見分ける
export async function readBoard(page: Page): Promise<string> {
  const fills = await page.locator('.hex-cell').evaluateAll(
    cells => cells.map(c => c.querySelector('circle')?.getAttribute('fill'))
  )
  const COLORS: Record<string, PieceColor> = { '#1f2937': 'black', '#e5e7eb': 'white' }
  return boardText(fills.flatMap((fill, i) => (fill ? [{ position: CELLS[i], color: COLORS[fill] }] : [])))
}
export const expectBoard = (page: Page, board: string) => expect.poll(() => readBoard(page)).toBe(board)

// ルールの上の1手を、画面で指す。ルールでは列の後ろのコマで押す手も同じ手だが、画面では先頭のコマを選ぶ
export async function playMove(page: Page, state: GameState, pieceId: string, to: HexCoord): Promise<GameState> {
  let from = state.pieces.find(p => p.id === pieceId)!.position
  let target = to
  const step = { q: to.q - from.q, r: to.r - from.r }
  while (state.pieces.some(p => p.color === state.currentTurn && coordEquals(p.position, target))) {
    from = target
    target = addCoords(target, step)
  }
  await move(page, [from.q, from.r], [target.q, target.r])
  return { ...state, ...applyMove(state, pieceId, to)! }
}

// 棋譜のとおりに最後まで指す。1手ごとに、見ている全員の盤を棋譜と比べる
export async function playGame(game: GoldenGame, black: Page, white = black, watching = [...new Set([black, white])]) {
  let state = createInitialGameState(game.mode)
  for (const { id, to, board } of game.moves) {
    state = await playMove(state.currentTurn === 'black' ? black : white, state, id, to)
    for (const page of watching) await expectBoard(page, board)
  }
}

// 部屋を作り、招待リンクで入って、対局を始める。戻り値は部屋のID
export async function startMatch(host: Page, guest: Page, mode = '押し出し'): Promise<string> {
  await host.goto('/')
  await press(host, 'オンライン対戦')
  await press(host, mode)
  await press(host, 'ルームを作成')
  const id = await host.getByTestId('room-id').innerText()
  await guest.goto(`/?room=${id}`)
  await press(guest, 'ルームに参加')
  await expect(host.getByText('あなたの番です')).toBeVisible()
  await expect(guest.getByText('相手の番です')).toBeVisible()
  return id
}
