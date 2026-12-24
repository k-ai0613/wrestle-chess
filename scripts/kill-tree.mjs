import { spawnSync } from 'node:child_process'

// 子プロセスを、その子孫ごと止める（Windows 以外では、detached で起動しておく）
export function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)])
  else try { process.kill(-child.pid, 'SIGKILL') } catch { /* 終わっている */ }
}
