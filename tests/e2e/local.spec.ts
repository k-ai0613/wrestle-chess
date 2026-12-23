import { shortestWin } from '../support/golden'
import { cell, expect, expectBoard, movableCells, move, playGame, press, readBoard, selectedCells, test } from './fixtures'

const START = 'bbbbbbbbbbb..bbb....................' // 黒の側から4段目の途中まで

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await press(page, 'ローカル対戦')
})

test('コマを選ぶと進めるマスが光り、選び直しと取り消しができて、相手のコマは選べない', async ({ page }) => {
  expect(await readBoard(page)).toContain(START)
  await cell(page, 2, -2).click()
  await expect(selectedCells(page)).toHaveCount(1)
  await expect(movableCells(page)).toHaveCount(3)
  await cell(page, 0, -2).click() // 別の自分のコマ
  await expect(selectedCells(page)).toHaveCount(1)
  await expect(movableCells(page)).toHaveCount(3)
  await cell(page, 0, 0).click() // 進めないマス
  await expect(selectedCells(page)).toHaveCount(0)
  await cell(page, 0, 2).click() // 白のコマ
  await expect(selectedCells(page)).toHaveCount(0)
})

for (const [name, mode] of [['押し出し', 'wrestle'], ['整列', 'lineup']] as const) {
  test(`${name}を最後まで指すと、棋譜と同じ盤を通って決着し、そのまま次を始められる`, async ({ page }) => {
    test.slow() // 1手に2回ずつ押す
    await press(page, name)
    const first = await readBoard(page)
    const game = shortestWin(mode)
    await playGame(game, page)
    await expect(page.getByText('黒の勝利！')).toBeVisible()

    await cell(page, 0, 0).click()
    expect(await readBoard(page)).toBe(game.moves.at(-1)!.board)
    await press(page, 'リセット')
    await expect(page.getByText('黒の勝利！')).toBeHidden()
    expect(await readBoard(page)).toBe(first)
  })
}

test('対局中のリセットは確認が出る。開いている間は盤に触れず、Esc で閉じ、選べばやり直しになる', async ({ page }) => {
  const first = await readBoard(page)
  await move(page, [2, -2], [2, -1])
  const board = await readBoard(page)
  expect(board).not.toBe(first)
  const reset = page.getByRole('button', { name: 'リセット' })
  const dialog = page.getByRole('dialog', { name: '最初からやり直しますか？ この対局は消えます。' })

  // キーボードだけで開いて閉じる。間違えて Enter を押しても消えないよう、最初は「続ける」にいる
  await reset.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('button', { name: '続ける' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(reset).toBeFocused()

  await reset.click()
  await expect(dialog).toBeVisible()
  const white = (await cell(page, 0, 3).boundingBox())!
  await page.mouse.click(white.x + white.width / 2, white.y + white.height / 2)
  await expect(selectedCells(page)).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expectBoard(page, board)
  await dialog.getByRole('button', { name: 'リセット' }).click()
  await expectBoard(page, first)
})
