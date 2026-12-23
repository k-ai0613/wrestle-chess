import { expect, press, test } from './fixtures'

const PAGES = [
  { page: 'howtoplay', ja: '遊び方', jaTitle: '遊び方', en: 'How to Play', enTitle: 'How to Play' },
  { page: 'about', ja: 'このゲームについて', jaTitle: 'Wrestle Chessについて', en: 'About', enTitle: 'About Wrestle Chess' },
  { page: 'contact', ja: 'お問い合わせ', jaTitle: 'お問い合わせ', en: 'Contact', enTitle: 'Contact' },
  { page: 'privacy', ja: 'プライバシーポリシー', jaTitle: 'プライバシーポリシー', en: 'Privacy Policy', enTitle: 'Privacy Policy' },
]

test('案内の4ページを開いて戻れる。切り替えた言語は、行き来しても続く', async ({ page }) => {
  await page.goto('/')
  for (const { ja, jaTitle } of PAGES) {
    await press(page, ja)
    await expect(page.getByRole('heading', { level: 1, name: jaTitle })).toBeVisible()
    await press(page, '戻る')
  }
  await press(page, 'EN')
  for (const { en, enTitle } of PAGES) {
    await press(page, en)
    await expect(page.getByRole('heading', { level: 1, name: enTitle })).toBeVisible()
    await press(page, 'Back')
  }
  await expect(page.getByRole('button', { name: 'Local Play' })).toBeVisible()
})

test('メニューを下へ送ってから開いても、案内は先頭から見える', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 }) // メニューが収まらない大きさ
  await page.goto('/')
  for (const { ja, jaTitle } of PAGES) {
    await press(page, ja)
    await expect(page.getByRole('heading', { level: 1, name: jaTitle })).toBeInViewport({ ratio: 1 })
    await press(page, '戻る')
  }
})

for (const { page: name, jaTitle } of PAGES) {
  test(`?page=${name} で直接開け、戻った後に再読み込みするとメニューのまま`, async ({ page }) => {
    await page.goto(`/?page=${name}`)
    await expect(page.getByRole('heading', { level: 1, name: jaTitle })).toBeVisible()
    await press(page, '戻る')
    await expect(page).toHaveURL('/')
    await page.reload()
    await expect(page.getByRole('button', { name: 'ローカル対戦' })).toBeVisible()
  })
}

test('知らないページを指定しても、メニューが出る', async ({ page }) => {
  await page.goto('/?page=unknown&room=')
  await expect(page.getByRole('button', { name: 'ローカル対戦' })).toBeVisible()
})

test('日本語でないブラウザでは英語で始まる', async ({ newPlayer }) => {
  const page = await newPlayer({ locale: 'fr-FR' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Local Play' })).toBeVisible()
})
