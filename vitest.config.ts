import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// 部品と通信のテストは、ブラウザに似せた環境で動かす。それ以外のテストは、置き場所によらず Node で動かす
const domTests = ['tests/**/*.{test,spec}.tsx', 'tests/**/*.dom.{test,spec}.ts', 'tests/integration/**/*.{test,spec}.ts']

export default defineConfig({
  plugins: [react()],
  test: {
    // server/tests は Node の標準ランナー、tests/e2e は Playwright で動かす
    projects: [
      {
        extends: true,
        test: {
          name: 'logic', environment: 'node',
          testTimeout: 60_000, // 計算の多いプロパティと差分のテストは、4コアの GitHub では手元の数倍かかる
          include: ['tests/**/*.{test,spec}.ts'], exclude: [...domTests, 'tests/e2e/**'],
        },
      },
      {
        extends: true,
        test: { name: 'dom', environment: 'jsdom', include: domTests, setupFiles: ['tests/support/domSetup.ts'] },
      },
    ],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    testTimeout: 20_000,
    allowOnly: false, // 消し忘れた .only で、残りを飛ばしたまま通さない（1件だけ流すのは -t）
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'server/src/{rooms,clientAddress}.ts'],
      exclude: ['src/main.tsx', 'src/types/**'],
      reporter: ['text', 'json-summary', 'html'],
      // ここに挙げたコードをテストなしで足すと、npm run test:coverage が落ちる（サーバーの残りは server/tests が見る）。
      // 負の数は、通っていなくてよい文と分岐の数。型の都合で書いた、通ることのない2か所のため
      thresholds: { lines: 100, functions: 100, statements: -2, branches: -2 },
    },
  },
})
