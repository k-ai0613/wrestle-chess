// Vitest を流す。終わらなくなったコード（無限ループ）は Vitest の制限時間では止まらないので、上限を超えたら子プロセスごと止める
import { spawn } from 'node:child_process'
import { killTree } from './kill-tree.mjs'

const LIMIT_MS = 5 * 60_000
const child = spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...process.argv.slice(2)], {
  stdio: 'inherit', detached: process.platform !== 'win32',
})
setTimeout(() => {
  console.log(`${LIMIT_MS / 60_000}分を超えたので止めます`)
  killTree(child)
}, LIMIT_MS)
// Linux と Mac では別の組（detached）で動かしているので、止める合図はこちらから渡す
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => killTree(child))
child.on('close', code => process.exit(code ?? 1))
