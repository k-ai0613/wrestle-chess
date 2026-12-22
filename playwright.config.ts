import { defineConfig, devices } from '@playwright/test'

// ほかで動いている開発用サーバー（5173・3001）と重ならないよう、専用のポートを使う。
// 同じPCで2つ同時に流すときは、E2E_PORT を変える
const WEB_PORT = Number(process.env.E2E_PORT ?? 4317)
const GAME_PORT = WEB_PORT + 1
const OUT_DIR = `dist-e2e/${WEB_PORT}`

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.ts',
  outputDir: `test-results/${WEB_PORT}`,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0, // 再試行で通すと、たまに起きる不具合を見逃す
  workers: process.env.CI ? 2 : 6,
  timeout: 45_000,
  globalTimeout: 9 * 60_000,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, locale: 'ja-JP', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
    { name: 'mobile', testMatch: 'layout.spec.ts', use: devices['Pixel 7'] },
    { name: 'mobile-landscape', testMatch: 'layout.spec.ts', use: devices['Pixel 7 landscape'] },
  ],
  webServer: [
    {
      command: `npx vite build --outDir ${OUT_DIR} && npx vite preview --outDir ${OUT_DIR} --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { VITE_SERVER_URL: `http://localhost:${GAME_PORT}` },
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: 'npx --prefix server tsx tests/e2e/gameServer.ts',
      url: `http://localhost:${GAME_PORT}/health`,
      env: { GAME_PORT: String(GAME_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
})
