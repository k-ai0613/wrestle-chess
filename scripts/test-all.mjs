// すべての検査をまとめて流す。時間の上限を超えたら、子プロセスごと止める
import { spawn, spawnSync } from 'node:child_process'

const LIMIT_MS = 9 * 60_000
const running = new Set()

function killAll() {
  for (const child of running) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)])
    else try { process.kill(-child.pid, 'SIGKILL') } catch { /* 終わっている */ }
  }
}

const run = command => new Promise(resolve => {
  const startedAt = Date.now()
  const child = spawn(command, { shell: true, detached: process.platform !== 'win32', env: { ...process.env, FORCE_COLOR: '0' } })
  running.add(child)
  const output = []
  child.stdout.on('data', data => output.push(data))
  child.stderr.on('data', data => output.push(data))
  child.on('close', code => {
    running.delete(child)
    console.log(`${code === 0 ? 'OK  ' : 'FAIL'} ${command} (${Math.round((Date.now() - startedAt) / 1000)}秒)`)
    if (code !== 0) console.log(Buffer.concat(output).toString())
    resolve(code === 0)
  })
})

let isStopped = false
const timer = setTimeout(() => {
  isStopped = true
  console.log(`${LIMIT_MS / 60_000}分を超えたので止めます`)
  killAll() // 止まった検査は、途中までの出力を表示して FAIL になる
  setTimeout(() => process.exit(1), 5_000)
}, LIMIT_MS)
process.on('SIGINT', () => { killAll(); process.exit(130) })

// 同じ組のものは同時に流す。server と E2E は時間に敏感なので、ほかと並べない
const groups = [
  ['npm run lint', 'npm run typecheck:test', 'npm run check --prefix server', 'npm run build'],
  ['npm run test:coverage'],
  ['npm test --prefix server'],
  ['npm run test:e2e'],
]
let isOk = true
for (const group of groups) {
  if (isStopped) break
  const results = await Promise.all(group.map(run))
  isOk = results.every(Boolean) && isOk
}
clearTimeout(timer)
process.exit(isOk ? 0 : 1)
