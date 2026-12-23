import { createInitialGameState } from '../../src/utils/gameRules'
import { nextStates } from '../support/boards'
import { boardText } from '../support/golden'
import { cell, expect, move, playMove, press, readBoard, selectedCells, test } from './fixtures'

for (const level of ['かんたん', 'ふつう', 'むずかしい', 'エキスパート']) {
  test(`CPU（${level}）は、こちらの手のたびに、ルールどおりの手を1手だけ返す`, async ({ page }) => {
    await page.goto('/')
    await press(page, 'CPU対戦')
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
