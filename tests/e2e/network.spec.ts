import type { Page, WebSocketRoute } from '@playwright/test'
import { expect, expectBoard, move, press, readBoard, startMatch, test } from './fixtures'

// 対戦サーバーとの通信を操る。画面は WebSocket が駄目なら HTTP でつなぐので、切るときは両方を止める。
// 切れている間に始めた WebSocket は、電波が無いときと同じように、戻るまで待たせる
async function controlNetwork(page: Page) {
  let isDown = false
  let isSilent = false
  let hidesNextReply = false
  const sent: string[] = []
  let held: (() => void)[] | null = null // 止めてある返事
  let waiting: (() => void)[] = []
  const open = new Set<WebSocketRoute>()
  await page.route(/\/socket\.io\//, route => (isDown ? route.abort() : route.continue()))
  await page.routeWebSocket(/\/socket\.io\//, async ws => {
    if (isDown) await new Promise<void>(resolve => { waiting.push(resolve) })
    const server = ws.connectToServer()
    open.add(ws).add(server)
    ws.onMessage(message => {
      sent.push(String(message))
      server.send(message)
    })
    server.onMessage(message => {
      if (isSilent) return
      const isReply = message.toString().startsWith('43') // 送った操作への返事
      if (isReply && hidesNextReply) hidesNextReply = false
      else if (isReply && held) held.push(() => ws.send(message))
      else ws.send(message)
    })
  })
  return {
    async cut() {
      isDown = true
      await Promise.all([...open].map(ws => ws.close()))
      open.clear()
    },
    restore() {
      isDown = false
      for (const resume of waiting) resume()
      waiting = []
    },
    // 無言で切れる。画面には何も届かなくなり、サーバーは最長20秒気づかない
    silence: () => { isSilent = true },
    hasSent: (event: string) => sent.some(message => message.includes(`"${event}"`)),
    hideNextReply: () => { hidesNextReply = true },
    // 返事を、離すまで画面に届けない
    holdReplies: () => { held = [] },
    heldReplies: () => held?.length,
    releaseReplies() {
      for (const deliver of held ?? []) deliver()
      held = null
    },
  }
}

// WebSocket だけが断られる回線にする。本物のサーバーの、受け付けない場所へつながせて、本当に断らせる
const refuseWebSocket = (page: Page) => page.addInitScript(() => {
  window.WebSocket = new Proxy(WebSocket, {
    construct: (Target, [url, protocols]) => new Target(String(url).replace('/socket.io/', '/refused/'), protocols),
  })
})

const RECOVERY = { timeout: 15_000 } // つなぎ直しは、間隔を空けて何度か試す

test('通信が切れると両方に知らせ、戻れば自動で続きになる。切れている間の相手の手も映る', async ({ page, newPlayer }) => {
  const network = await controlNetwork(page)
  const guest = await newPlayer()
  await startMatch(page, guest)
  await move(page, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()

  await network.cut()
  await expect(page.getByText('再接続しています...')).toBeVisible()
  await expect(guest.getByText('相手の接続が切れています')).toBeVisible()
  await move(guest, [0, 2], [0, 1])
  await expect(guest.getByText('相手の番です')).toBeVisible()

  network.restore()
  await expect(page.getByText('再接続しています...')).toBeHidden(RECOVERY)
  await expectBoard(page, await readBoard(guest))
  await expect(guest.getByText('相手の接続が切れています')).toBeHidden()
  await move(page, [2, -1], [2, 0])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
})

test('手は届いて返事だけが無いときは、知らせてつなぎ直し、指した手が入った盤になる', async ({ page, newPlayer }) => {
  const network = await controlNetwork(page)
  const guest = await newPlayer()
  await startMatch(page, guest)
  network.hideNextReply()
  await move(page, [2, -2], [2, -1])
  await expect(page.getByRole('alert')).toHaveText('指した手を確認できませんでした。最新の盤面で確かめてください', RECOVERY)
  await expect(page.getByText('相手の番です')).toBeVisible(RECOVERY)
  await expectBoard(page, await readBoard(guest))
  await move(guest, [0, 2], [0, 1])
  await expect(page.getByText('あなたの番です')).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden()
})

test('つながるのを待つタブが後からつながっても、先に席に着いたタブの席の記録は残り、再読み込みの後に戻れる', async ({ page, newPlayer }) => {
  const host = await newPlayer()
  await host.goto('/')
  await press(host, 'オンライン対戦')
  await press(host, 'ルームを作成')
  const id = await host.getByTestId('room-id').innerText()
  const waiting = await page.context().newPage()
  const network = await controlNetwork(waiting)
  await network.cut()
  await waiting.goto(`/?room=${id}`)
  await press(waiting, 'ルームに参加')
  await page.goto(`/?room=${id}`)
  await press(page, 'ルームに参加')
  await expect(page.getByText('相手の番です')).toBeVisible()

  network.restore()
  await expect(waiting.getByText('相手の番です')).toBeVisible(RECOVERY)
  await expect(page.getByText('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')).toBeVisible()
  await page.reload()
  await press(page, '対戦に戻る')
  await move(host, [2, -2], [2, -1])
  await expect(page.getByText('あなたの番です')).toBeVisible()
})

test('別のタブで戻った後に両方のタブが切れ、前のタブが先に戻っても、使っていたタブが戻れば、席はそのタブに移る', async ({ page, newPlayer }) => {
  const network = await controlNetwork(page)
  const guest = await newPlayer()
  await startMatch(page, guest)
  await network.cut()
  await expect(page.getByText('再接続しています...')).toBeVisible()
  const using = await page.context().newPage()
  const usingNetwork = await controlNetwork(using)
  await using.goto('/')
  await press(using, '対戦に戻る')
  await expect(using.getByText('あなたの番です')).toBeVisible()
  await usingNetwork.cut()
  await expect(guest.getByText('相手の接続が切れています')).toBeVisible()

  network.restore()
  await expect(page.getByText('再接続しています...')).toBeHidden(RECOVERY)
  await expect(page.getByText('あなたの番です')).toBeVisible()
  usingNetwork.restore()
  await expect(using.getByText('再接続しています...')).toBeHidden(RECOVERY)
  await expect(using.getByText('あなたの番です')).toBeVisible()
  await expect(page.getByText('同じ対戦を別の画面で開いたため、この画面の接続を終わりました')).toBeVisible()
  await move(using, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
})

test('別のタブで続けている間に、前のタブがつなぎ直した直後に抜けても、使っているタブの席は残り、再読み込みの後も戻れる', async ({ page, newPlayer }) => {
  const network = await controlNetwork(page)
  const guest = await newPlayer()
  await startMatch(page, guest)
  await network.cut()
  await expect(page.getByText('再接続しています...')).toBeVisible()
  const using = await page.context().newPage()
  await using.goto('/')
  await press(using, '対戦に戻る')
  await expect(using.getByText('あなたの番です')).toBeVisible()

  await press(page, 'メニュー')
  network.holdReplies()
  network.restore()
  await expect.poll(network.heldReplies, RECOVERY).toBe(1) // 席に戻れたかの返事
  await press(page, '抜ける')
  await expect.poll(network.heldReplies).toBe(2) // 退室の返事
  network.releaseReplies()
  await expect(page.getByRole('button', { name: '対戦に戻る' })).toBeVisible()

  await move(using, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  await using.reload()
  await press(using, '対戦に戻る')
  await expect(using.getByText('相手の番です')).toBeVisible()
  await expect(guest.getByText('相手の接続が切れています')).toBeHidden()
})

test('別のタブが無言で切れた後、つなぎ直した前のタブで抜けてすぐに閉じても、相手にすぐ伝わる', async ({ page, newPlayer }) => {
  const network = await controlNetwork(page)
  const guest = await newPlayer()
  await startMatch(page, guest)
  await network.cut()
  await expect(page.getByText('再接続しています...')).toBeVisible()
  const using = await page.context().newPage()
  const usingNetwork = await controlNetwork(using)
  await using.goto('/')
  await press(using, '対戦に戻る')
  await expect(using.getByText('あなたの番です')).toBeVisible()
  usingNetwork.silence()

  await press(page, 'メニュー')
  network.restore()
  await expect.poll(() => network.hasSent('returnToSeat'), RECOVERY).toBe(true) // サーバーが、別のタブに「まだいるか」を聞いている
  await press(page, '抜ける')
  await expect.poll(() => network.hasSent('leaveRoom')).toBe(true)
  await page.close()
  await expect(guest.getByText('相手は退室しました')).toBeVisible({ timeout: 10_000 }) // 別のタブの返事を、3秒待ってから決まる
})

test('WebSocket が使えない回線でも、HTTP だけで最後まで対戦できる', async ({ page, newPlayer, browserName }) => {
  // 仕様では error と close が続けて出て、error で HTTP に切り替わる
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'Windows 版の WebKit は、断られても error を出さない')
  const guest = await newPlayer()
  for (const player of [page, guest]) await refuseWebSocket(player)
  await startMatch(page, guest)
  await move(page, [2, -2], [2, -1])
  await expect(guest.getByText('あなたの番です')).toBeVisible()
  await move(guest, [0, 2], [0, 1])
  await expect(page.getByText('あなたの番です')).toBeVisible()
  expect(await readBoard(page)).toBe(await readBoard(guest))
  await press(page, '投了')
  await page.getByRole('dialog').getByRole('button', { name: '投了' }).click()
  await expect(guest.getByText('黒が投了しました')).toBeVisible()
})

test('HTTP だけの回線で、参加の返事と始まった盤面が1つの応答で届いても、対局に入れる', async ({ page, newPlayer, browserName }) => {
  test.skip(browserName === 'webkit' && process.platform === 'win32', 'Windows 版の WebKit は、断られても error を出さない')
  const host = await newPlayer()
  await host.goto('/')
  await press(host, 'オンライン対戦')
  await press(host, 'ルームを作成')
  const id = await host.getByTestId('room-id').innerText()
  await host.reload() // 部屋を作った人は、席を外している

  await refuseWebSocket(page)
  let polls = 0
  let release = () => {}
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(/\/socket\.io\/.*sid=/, async route => {
    // 参加の返事を受け取りに行く要求（2回目）を、対局が始まるまで待たせる
    if (route.request().method() === 'GET' && ++polls === 2) await released
    await route.continue()
  })
  await page.goto(`/?room=${id}`)
  const joined = page.waitForResponse(res => Boolean(res.request().postData()?.includes('joinRoom')))
  await press(page, 'ルームに参加')
  await joined
  await press(host, '対戦に戻る')
  await expect(host.getByText('あなたの番です')).toBeVisible()
  release()
  await expect(page.getByText('相手の番です')).toBeVisible()
  await move(host, [2, -2], [2, -1])
  await expect(page.getByText('あなたの番です')).toBeVisible()
})

test('サーバーにつながらなければ、待っていることを伝え、75秒で知らせる。つながれば、もう一度押して作れる', async ({ page }) => {
  await page.clock.install()
  const network = await controlNetwork(page)
  await network.cut()
  await page.goto('/')
  await press(page, 'オンライン対戦')
  await press(page, 'ルームを作成')
  await expect(page.getByText('サーバーの準備に1分ほどかかることがあります')).toBeVisible()
  await expect(page.getByRole('alert')).toBeHidden()
  await page.clock.fastForward(75_000)
  await expect(page.getByRole('alert')).toHaveText('接続できませんでした。時間をおいて試してください')
  network.restore()
  await press(page, 'ルームを作成')
  await expect(page.getByTestId('room-id')).toBeVisible(RECOVERY)
})
