import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// ネイティブアプリ（Capacitor）用ビルド（--mode native）だけに適用する index.html の書き換え。
// - AdSense はアプリへの組み込みがポリシーで認められていないため、ローダーを除く
// - ノッチ領域まで WebView を広げるため viewport-fit=cover を付ける（余白は index.css の safe-area で確保）
// Web 版の index.html には一切手を入れない。
function nativeIndexHtml(): Plugin {
  return {
    name: 'native-index-html',
    transformIndexHtml(html) {
      const adsenseLoader = /<!-- Google AdSense -->\s*<script[^>]*pagead2\.googlesyndication\.com[^>]*><\/script>\s*/
      const viewport = 'width=device-width, initial-scale=1.0'
      if (!adsenseLoader.test(html) || !html.includes(viewport)) {
        // index.html を編集して置換対象が無くなったとき、AdSense がアプリに紛れ込むのを防ぐ
        throw new Error('native-index-html: index.html に AdSense タグまたは viewport が見つかりません。vite.config.ts の置換を更新してください')
      }
      return html.replace(adsenseLoader, '').replace(viewport, `${viewport}, viewport-fit=cover`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'native' ? [nativeIndexHtml()] : [])],
}))
