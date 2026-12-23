import { readFileSync } from 'node:fs'
import { build, type Plugin, type Rollup } from 'vite'
import { expect, test } from 'vitest'
import capacitor from '../../capacitor.config'
import config from '../../vite.config'

const ADSENSE = 'googlesyndication'

// 実際にビルドして、できあがる index.html を調べる（ファイルには書き出さない）
async function buildHtml(mode: 'native' | 'production'): Promise<string> {
  const result = await build({ mode, logLevel: 'error', build: { write: false } }) as Rollup.RollupOutput
  const html = result.output.find(file => file.fileName === 'index.html') as Rollup.OutputAsset
  return String(html.source)
}

test('アプリ用のビルドだけ、AdSense を除いて画面の端まで広げる', async () => {
  const [native, web] = await Promise.all([buildHtml('native'), buildHtml('production')])

  expect(native).not.toContain(ADSENSE)
  expect(native).not.toContain('Google AdSense -->')
  expect(native).toContain('content="width=device-width, initial-scale=1.0, viewport-fit=cover"')
  expect(native).toContain('<div id="root"></div>')
  expect(native).toMatch(/<script type="module"[^>]*src="\/assets\//)

  expect(web).toContain(ADSENSE)
  expect(web).toContain('content="width=device-width, initial-scale=1.0"')
})

test('アプリ用のビルドは、アプリ用のモードで、Capacitor が読み込む場所に出す', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
  expect(scripts['build:native']).toContain(`vite build --mode native --outDir ${capacitor.webDir}`)
  expect(capacitor.webDir).not.toBe('dist') // Web 版（AdSense 入り）の出力先
})

test('index.html から置き換える場所が無くなったら、ビルドを止める', () => {
  const { plugins } = config({ mode: 'native', command: 'build' }) as { plugins: Plugin[] }
  const plugin = plugins.flat().find(p => p.name === 'native-index-html')!
  const transform = plugin.transformIndexHtml as (html: string) => string
  const html = readFileSync('index.html', 'utf8')

  expect(transform(html)).not.toContain(ADSENSE)
  expect(() => transform(html.replace(/<script async[\s\S]*?<\/script>/, ''))).toThrow('native-index-html')
  expect(() => transform(html.replace('initial-scale=1.0', 'initial-scale=1'))).toThrow('native-index-html')
})
