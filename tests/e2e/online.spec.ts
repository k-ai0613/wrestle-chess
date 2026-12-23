import { createInitialGameState } from '../../src/utils/gameRules'
import { nextStates } from '../support/boards'
import { shortestWin } from '../support/golden'
import {
  cell, expect, expectBoard, move, playGame, playMove, press, readBoard, selectedCells, startMatch, test,
} from './fixtures'

test('招待リンクで始まり、最後まで両方の盤が一致する。再戦では先手が入れ替わる', async ({ page, newPlayer }) => {
  test.slow()
  const guest = await newPlayer()
  await startMatch(page, guest, '整列')
  await playGame(shortestWin('lineup'), page, guest)
  for (const player of [page, guest]) await expect(player.getByText('黒の勝利！')).toBeVisible()

  await press(page, 'もう一度')
  await expect(page.getByRole('button', { name: '相手の返事を待っています' })).toBeDisabled()
  await expect(guest.getByText('相手が再戦を希望しています')).toBeVisible()
  await press(guest, 'もう一度')
  await expect(page.getByText('相手の番です')).toBeVisible()
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  const state = createInitialGameState('lineup', 'white')
  const [{ pieceId, to }] = nextStates(state)
  await playMove(guest, state, pieceId, to)
  await expect(page.getByText('あなたの番です')).toBeVisible()
  expect(await readBoard(page)).toBe(await readBoard(guest))
})

test('相手の番には動かせない。投了と退室は、確認の後に両方へ伝わる', async ({ page, newPlayer }) => {
  const guest = await newPlayer()
  await startMatch(page, guest)
  await cell(guest, 0, 2).click()
  await expect(selectedCells(guest)).toHaveCount(0)

  await press(guest, '投了')
  await guest.getByRole('dialog').getByRole('button', { name: '投了' }).click()
  for (const player of [page, guest]) await expect(player.getByText('白が投了しました')).toBeVisible()
  await press(guest, 'もう一度')
  await press(page, 'もう一度')
  await expect(guest.getByText('あなたの番です')).toBeVisible()

  await press(page, 'メニュー')
  await page.getByRole('dialog').getByRole('button', { name: '抜ける' }).click()
  await expect(guest.getByText('黒が退室しました')).toBeVisible()
  await expect(guest.getByText('白の勝利！')).toBeVisible()
  await expect(guest.getByRole('button', { name: 'もう一度' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'オンライン対戦' })).toBeVisible()
  await expect(page.getByRole('button', { name: '対戦に戻る' })).toBeHidden()
})

test('再読み込みしても、「対戦に戻る」で同じ席と盤に戻り、続きを指せる', async ({ page, newPlayer }) => {
  const guest = await newPlayer()
  await startMatch(page, guest)
  await move(page, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  await page.reload()
  await expect(guest.getByText('相手の接続が切れています')).toBeVisible()
  await move(guest, [0, 2], [0, 1])
  await expect(guest.getByText('相手の番です')).toBeVisible()
  const board = await readBoard(guest)

  await press(page, '対戦に戻る')
  await expectBoard(page, board)
  await expect(guest.getByText('相手の接続が切れています')).toBeHidden()
  await move(page, [2, -1], [2, 0])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  expect(await readBoard(guest)).toBe(await readBoard(page))
})

test('対局中の部屋に来た人は観戦になる。盤と結果は映るが、動かせず、投了も再戦もできない', async ({ page, newPlayer }) => {
  const guest = await newPlayer()
  const id = await startMatch(page, guest)
  const watcher = await newPlayer()
  await watcher.goto(`/?room=${id}`)
  await press(watcher, 'ルームに参加')
  await move(page, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  await expectBoard(watcher, await readBoard(page))
  await cell(watcher, 0, 2).click()
  await expect(selectedCells(watcher)).toHaveCount(0)
  await expect(watcher.getByRole('button', { name: '投了' })).toBeHidden()

  await press(guest, '投了')
  await guest.getByRole('dialog').getByRole('button', { name: '投了' }).click()
  await expect(watcher.getByText('白が投了しました')).toBeVisible()
  await expect(watcher.getByRole('button', { name: 'もう一度' })).toBeHidden()
})

test('同じブラウザの別のタブで戻ると、前のタブは席を譲り、新しいタブで続きを指せる', async ({ page, newPlayer }) => {
  const guest = await newPlayer()
  await startMatch(page, guest)
  const second = await page.context().newPage()
  await second.goto('/')
  await press(second, '対戦に戻る')
  await expect(second.getByText('あなたの番です')).toBeVisible()
  await expect(page.getByText('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')).toBeVisible()
  await move(second, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
})

test('無い部屋のリンクで来た人に、理由を出す。そのまま自分で部屋を作れる', async ({ page }) => {
  await page.goto('/?room=ZZZZZZ')
  await press(page, 'ルームに参加')
  await expect(page.getByRole('alert')).toHaveText('ルームが見つかりません')
  await press(page, 'ルームを作成')
  await expect(page.getByTestId('room-id')).toHaveText(/^[A-Z0-9]{6}$/)
  await expect(page.getByRole('alert')).toBeHidden()
})

test('招待リンクをコピーすると、開けるリンクが入っている', async ({ page, context, newPlayer, browserName }) => {
  test.skip(browserName !== 'chromium', 'ほかのブラウザでは、このPCのクリップボードを書き換えてしまう')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await press(page, 'オンライン対戦')
  await press(page, 'ルームを作成')
  await press(page, '招待リンクをコピー')
  await expect(page.getByText('コピーしました')).toBeVisible()
  const guest = await newPlayer()
  await guest.goto(await page.evaluate(() => navigator.clipboard.readText()))
  await press(guest, 'ルームに参加')
  await expect(page.getByText('あなたの番です')).toBeVisible()
})
