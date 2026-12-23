import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// 部品と通信のテスト（*.test.tsx と *.dom.test.ts）だけ、ブラウザに似せた環境で動かす
const domTests = ['tests/**/*.test.tsx', 'tests/**/*.dom.test.ts']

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
          include: ['tests/{unit,property,differential}/**/*.test.ts'], exclude: domTests,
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
      // 新しいコードをテストなしで足すと、npm run test:coverage が落ちる。
      // 文と分岐が100でないのは、型の都合で書いた、通ることのない3か所のため
      thresholds: { lines: 100, functions: 100, statements: 99, branches: 99 },
    },
  },
})
