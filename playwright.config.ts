import { defineConfig, devices } from '@playwright/test'

// ほかで動いている開発用サーバー（5173・3001）と重ならないよう、専用のポートを使う。
// 同じPCで2つ同時に流すときは、E2E_PORT を変える
const WEB_PORT = Number(process.env.E2E_PORT ?? 4317)
const GAME_PORT = WEB_PORT + 1
const OUT_DIR = `dist-e2e/${WEB_PORT}`
// localhost だと、待ち受けが IPv6 だけになり、IPv4 を試したブラウザ（Firefox）がたまに断られる
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`
const GAME_URL = `http://127.0.0.1:${GAME_PORT}`

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: `test-results/${WEB_PORT}`,
  fullyParallel: true,
  forbidOnly: true, // 1件だけ流すのは -g
  retries: 0, // 再試行で通すと、たまに起きる不具合を見逃す
  workers: process.env.CI ? 2 : 6,
  timeout: 90_000, // 終わらないことに気づくための上限。このPCの約4倍かかる機械でも超えない
  globalTimeout: 9 * 60_000,
  reporter: [['list']],
  use: { baseURL: WEB_URL, locale: 'ja-JP', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
    { name: 'mobile', testMatch: 'layout.spec.ts', use: devices['Pixel 7'] },
    { name: 'mobile-landscape', testMatch: 'layout.spec.ts', use: devices['Pixel 7 landscape'] },
  ],
  webServer: [
    {
      command: `npx vite build --outDir ${OUT_DIR} && npx vite preview --outDir ${OUT_DIR} --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      env: { VITE_SERVER_URL: GAME_URL },
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: 'npx --no --prefix server tsx tests/e2e/gameServer.ts',
      url: `${GAME_URL}/health`,
      env: { GAME_PORT: String(GAME_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
})
