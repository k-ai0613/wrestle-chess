import { createInitialGameState } from '../../src/utils/gameRules'
import { nextStates } from '../support/boards'
import { boardText } from '../support/golden'
import { cell, expect, move, playMove, press, readBoard, selectedCells, test } from './fixtures'

for (const level of ['かんたん', 'ふつう', 'むずかしい', 'エキスパート']) {
  test(`CPU（${level}）は、こちらの手のたびに、ルールどおりの手を1手だけ返す`, async ({ page }) => {
    await page.goto('/')
    await press(page, 'CPU対戦')
    // 「CPU対戦」とほぼ同じ場所に出るので、すぐに押すと、続けて押したとみなされる。その0.5秒が過ぎてから押す
    if (level === 'ふつう') await page.waitForTimeout(600)
    await press(page, level)
    let state = createInitialGameState('wrestle')
    for (let turn = 0; turn < 3; turn++) {
      const { pieceId, to } = nextStates(state)[turn]
      const afterMine = await playMove(page, state, pieceId, to)
      await expect(page.getByText('コマをタップ')).toBeVisible()
      const board = await readBoard(page)
      const reply = nextStates(afterMine).find(m => boardText(m.next.pieces) === board)
      expect(reply, board).toBeDefined()
      state = reply!.next
    }
  })
}

for (const how of ['マウス', '指']) {
  test(`「CPU対戦」を${how}で2回続けて押しても、難易度を選ぶまで始まらない`, async ({ newPlayer }) => {
    const page = await newPlayer({ hasTouch: how === '指' })
    await page.goto('/')
    const { x, y, width, height } = (await page.getByRole('button', { name: 'CPU対戦' }).boundingBox())!
    const place = [x + width / 2, y + height / 2] as const
    if (how === 'マウス') await page.mouse.dblclick(...place)
    else await Promise.all([page.touchscreen.tap(...place), page.touchscreen.tap(...place)])
    await expect(page.getByRole('heading', { name: '難易度を選択' })).toBeVisible()
    await press(page, 'かんたん')
    await expect(page.getByText('vs CPU (かんたん)')).toBeVisible()
  })
}

test('CPU 対戦の後にローカル対戦を始めると、白も人が動かせる', async ({ page }) => {
  await page.goto('/')
  await press(page, 'CPU対戦')
  await press(page, 'かんたん')
  await press(page, 'メニュー')
  await press(page, 'ローカル対戦')
  await move(page, [2, -2], [2, -1])
  await cell(page, 0, 2).click()
  await expect(selectedCells(page)).toHaveCount(1)
})
