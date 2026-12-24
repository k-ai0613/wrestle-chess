import { spawnSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import playwright from '../../playwright.config'

// 流し方が壊れると、何も確かめていないのに、成功と表示される

test('流すテストが無ければ、npm test は失敗で終わる', () => {
  expect(spawnSync(process.execPath, ['scripts/test.mjs', 'no-such-test']).status).toBe(1)
})

test('サーバーのテストの指定に、当たるファイルがある', () => {
  const { scripts } = JSON.parse(readFileSync('server/package.json', 'utf8')) as { scripts: Record<string, string> }
  const pattern = /"(.+)"/.exec(scripts.test)![1]
  expect(globSync(pattern, { cwd: 'server' })).not.toEqual([]) // 無くても、Node は成功で終わる
})

test('スマホの大きさで流すファイルがある', () => {
  const narrowed = playwright.projects!.filter(project => project.testMatch)
  expect(narrowed.map(project => project.name)).toEqual(['mobile', 'mobile-landscape'])
  for (const { testMatch } of narrowed) expect(globSync(`tests/e2e/${String(testMatch)}`)).not.toEqual([])
})
