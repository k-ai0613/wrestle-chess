import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.futaai2021.wrestlechess',
  appName: 'Wrestle Chess',
  // モバイル用ビルド（npm run build:native）の出力先。Web版（Vercel）の dist とは分けている
  webDir: 'dist-native',
  // 読み込み中に白く光らないよう、アプリの背景色に合わせる
  backgroundColor: '#111827',
};

export default config;
