import { expect, move, readBoard, test } from './fixtures'

test('ローカル対戦を始めて1手指すと、盤が変わって相手の番になる', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'ローカル対戦' }).click()
  const before = await readBoard(page)
  expect(before.filter(c => c === 'b')).toHaveLength(14)
  await move(page, [2, -2], [2, -1])
  await expect.poll(() => readBoard(page)).not.toEqual(before)
})
