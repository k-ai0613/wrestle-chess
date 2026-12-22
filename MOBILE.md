# Wrestle Chess モバイルアプリ化（Capacitor）

Web アプリをそのまま iOS / Android アプリとして包む構成です（Capacitor 8）。
`android/` と `ios/` は生成済みで、アイコン・署名・権限を後から足すためバージョン管理の対象です。

- アプリID: `com.futaai2021.wrestlechess`（**ストア公開後は変更できません**）
  - 公開前で、ネイティブ側に手を入れていなければ、`capacitor.config.ts` の `appId` を直して `android/` `ios/` を消し、`npx cap add android` / `npx cap add ios` をやり直すのが確実です。
- Web の出力先は `dist/`（Vercel 用）、モバイル用は `dist-native/` と分けています。

## 必要な環境

| 対象 | 必要なもの |
|---|---|
| 共通 | Node 22 以上、`npm install` 済み |
| Android | Android Studio（JDK 21 は同梱の JBR）、Android SDK 36 |
| iOS | **Mac + Xcode 26 以上**（Windows ではビルドできません）。依存管理は Swift Package Manager |

## ビルド手順

```bash
npm run build:native        # モバイル用 Web ビルド → dist-native/（AdSense を除去）
npx cap sync android        # Web アセットを android/ へコピー（iOS は ios）
npx cap open android        # Android Studio が開く → ▶ で実行
```

- まとめて実行: `npm run cap:android`（Mac なら `npm run cap:ios`）。`npm run cap:sync` は Android と iOS の**両方**を更新します。
- **`android/` をコミットするときは `git add --chmod=+x android/gradlew`**。Windows の Git は実行ビットを付けないため、そのままだと Mac/Linux で `./gradlew: Permission denied` になります。
- コマンドラインで APK を作る場合（PowerShell）:
  ```powershell
  $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"   # Android Studio で一度開けば local.properties が作られ、不要になります
  cd android; .\gradlew.bat :app:assembleDebug
  # → android\app\build\outputs\apk\debug\app-debug.apk
  ```
  `:app:` を付けると、ライブラリ側の不要なタスク（AAR・lint 用の大きな依存の取得）を避けられます。
- **初回は Gradle 本体（約 230MB）と依存ライブラリの取得に時間がかかります**（回線が遅いと 1 時間以上）。
  `Read timed out` で失敗したら、`android/gradle/wrapper/gradle-wrapper.properties` の `networkTimeout`（既定 10000 ミリ秒）を大きくして再実行してください。
- Web 側のコードを変えたら `build:native` → `cap sync` をやり直します。
- オンライン対戦のサーバーは、ビルド時に指定します: `VITE_SERVER_URL=https://<サーバー> npm run build:native`

## Web 版との違い（意図的）

- **AdSense を読み込まない・表示しない。** AdSense はアプリへの組み込みがポリシーで認められていません（アプリの広告は AdMob）。
  除去は `vite.config.ts` の `nativeIndexHtml`（`--mode native` のときだけ動作）と、`AdBanner` の `Capacitor.isNativePlatform()` 判定で行います。
  Web 版の `index.html` の AdSense タグは変えていません（AdSense の審査・検証に影響させないため）。
- **Android の戻るボタン**: メニュー以外ではメニューへ戻り（対局中は確認を出します）、メニューではアプリを終了します（`App.tsx`）。
- **ノッチ・ジェスチャーバーを避ける余白**（`index.css` の safe-area）。Web 版では余白 0 なので見た目は変わりません。
  Android の余白の値は Capacitor 8 の SystemBars（コアプラグイン）が `--safe-area-inset-*` として渡します。
- **招待リンクは Web 版だけ。** アプリの中のアドレスはほかの端末から開けないため、アプリではルームIDを共有します。
- **ステータスバーの文字は常に明るい色**（`main.tsx`。アプリが暗い配色のため、端末が明るいテーマでも読めるように）。iOS 側の見え方は未確認です。

## 公開前に必要なこと（未対応）

- [x] 整列モード・オンライン対戦の不具合修正
- [ ] オンライン対戦サーバー（`server/`、`render.yaml`）を **HTTPS / WSS** で公開する（モバイルの WebView は http のサーバーに接続できません）
- [ ] アイコン・スプラッシュ画像の作成（現状は Capacitor の既定画像。`@capacitor/assets` で生成できます）
- [ ] 署名: Android は keystore、iOS は証明書と Provisioning Profile（**keystore はコミットしない**）
- [ ] プライバシーポリシーの更新（運営者名の記載）と、ストアのデータ収集申告
- [x] 依存パッケージの脆弱性対応（`npm audit --omit=dev` で0件）
- [ ] バージョン番号の管理（Android: `android/app/build.gradle` の `versionCode` / `versionName`、iOS: Xcode の Version / Build）
- [ ] iOS は未検証です（Windows でプロジェクト生成までしか行っていません）。Mac で `npm run cap:ios` から確認してください

## 参考

- [Capacitor: Environment Setup](https://capacitorjs.com/docs/getting-started/environment-setup)
- [AdSense プログラム ポリシー](https://support.google.com/adsense/answer/48182)
