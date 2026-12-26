# テスト

変更ごとに何のテストを足すかは [CLAUDE.md](../CLAUDE.md) の「テストの決まり」にあります。

## 種類と置き場所

| 種類 | 確かめること | 場所 | 流し方 |
|---|---|---|---|
| 単体 | 関数・画面の部品・状態管理を1つずつ | `tests/unit/` | `npm test` |
| 結合 | 画面を、本物の対戦サーバーにつないだ動き | `tests/integration/` | `npm test` |
| プロパティ | でたらめな入力や操作の順でも、決まりが守られるか | `tests/property/` | `npm test` |
| 差分 | 別の考え方で書いた実装や、前の版の棋譜と同じ結果か | `tests/differential/` | `npm test` |
| サーバー | 対戦サーバーを、通信する側から見た動き | `server/tests/` | `npm test --prefix server` |
| E2E | 本番と同じビルドを、本物のブラウザで | `tests/e2e/` | `npm run test:e2e` |

ファイル名は `*.test.ts` か `*.test.tsx`（E2E は `*.spec.ts`）にします。ブラウザに似せた環境で動くのは、結合と `*.test.tsx` と `*.dom.test.ts` です。スマホの大きさで流れる E2E は `layout.spec.ts` だけです。

`npm run test:all` は、このすべてと、型・lint・ビルドを流します。`.github/workflows/test.yml` は、同じものを GitHub で並列に流す設定です。

一部だけを流す例:

```bash
npm test -- tests/unit/gameRules.test.ts         # ファイルで選ぶ
node scripts/test.mjs -t 引き分け                 # 名前で選ぶ（PowerShell の npm は、-t や -u を渡さない）
npx playwright test online --project=chromium    # ファイルとブラウザで選ぶ
```

`npm test` と `npm run test:coverage` は5分で自分から止まります。ルールのコードを直していて無限ループになると、`npx vitest` は止まらず、どのテストかも出ません。

何も流していないのに成功と表示されることが無いかは、`tests/unit/testRunner.test.ts` が見ます。

E2E は 4317 と 4318 のポートを使います。同じPCで2つ同時に流すときは、片方の `E2E_PORT` を変えます。

## 書くときの注意

- `fc.assert` には必ず `await` を付ける。忘れると、失敗しても成功と表示される（lint でも見つかる）。
- プロパティテストが落ちたら、表示された反例を、単体テストか `examples` に固定してから直す。次に流したときは、別の入力になる。
- `referenceRules.ts` は、本番のコードを写さず、決まりの文章から書く。写すと、同じ間違いに気づけない。
- `golden.txt` は、ルールか初期配置を意図して変えたときだけ作り直す（`node scripts/test.mjs golden -u`）。記録した手を指せなくなった対局は、CPU どうしで決着まで指し継いで埋まる。コマの動かし方を変えたときは、先に CPU の `generateMoves` も同じ決まりに直す。差分を見てからコミットする。
- 画面は、役割と文言（`getByRole`）で探す。盤のマスは `tests/support/app.tsx` と `tests/e2e/fixtures.ts` の補助で指定する。
- 結合テストは `tests/support/online.ts` を使う。サーバーを立てる・相手を動かす・電波を切る・返事を落とす・止めておいた通信を1度にまとめて届ける、がそろっている。続けて届いた通信は、本物のブラウザと同じく1通ずつ画面に渡る（Node の既定のままだと、ブラウザでだけ起きる不具合が隠れる）。時計を止める `stopClock` は、画面を開く前に呼ぶ。
- 期限と残り時間は、時計を止めて確かめる。本物の時計で短い期限（数百ミリ秒）と競争させると、遅いPCや GitHub で落ちる。待つときは `eventually` と `sees` を使う（`vi.waitFor` は、待つ間に止めた時計を進めてしまう）。
- 「後から何も起きない」ことは、`advanceSlowly` で1秒ずつ進めて確かめる。一度に進めると、起きるはずのことも通信が間に合わずに起きず、壊れていても通る。
- 足したテストは、確かめたいコードを1か所壊して流し、落ちることを見てから元に戻す。
- テストの場面や流し方を書き換えるときは、元の形でだけ見つかる壊れ方が無いかを、壊して確かめる。あれば、元の形も残す。
- テストを飛ばしたまま残さない（`test.skip('名前', …)` や `{ skip: true }` は lint で落ちる）。環境によって飛ばすときは、条件と理由を書く。
- E2E の失敗を再試行で通さない。`test-results/` に残る記録を `npx playwright show-trace` で開くと、途中の画面と通信が見られる。

## 何をどのテストが確かめているか

単＝`tests/unit`、結＝`tests/integration`、プ＝`tests/property`、差＝`tests/differential`、サ＝`server/tests`、E＝`tests/e2e`。

| 機能 | 正常 | 異常 | 境界 | 権限 | 表示 | 回帰 |
|---|---|---|---|---|---|---|
| 着手と押し出し | 単 pushUtils・gameRules・hexUtils | 単 gameRules（指せない手） | 単 pushUtils（盤の端・数の差）、差 rules（すべての場所と向き） | 単 gameRules（相手のコマ） | 単 App、E local | 差 golden、サ rules |
| 勝敗と引き分け | 単 gameRules・lineupUtils | プ rules（決着した後の手） | 単 gameRules（5個目と6個目・149手と150手・同時に5個）、差 rules（囲まれて動けない・相手の5個を並べる） | ―（誰が指しても同じ） | 単 App（結果・引き分けの予告）、E local | 差 golden（決着）、サ rules（引き分け） |
| CPU | 単 aiUtils、差 cpu | 単 aiUtils（動かせるコマが無い・時間切れ） | 差 cpu（めったに出ない局面・5個の並びの全部・4手先まで読む） | 単 App・gameStore（考えている間は触れない） | E cpu（4段階） | サ rules |
| ローカルと CPU の対局画面 | 単 App・gameStore、E local・cpu | 単 App・gameStore（関係ないマス・無いコマ） | 単 App（残り20手・1手も指していないとき） | 単 gameStore（相手のコマ） | 単 components（HexBoard）・App（オンライン用のものは出ない）、E layout | E local（フォーカス） |
| 部屋を作る・招待する・入る | 結 lobby、E online、サ server | 結 lobby（無い部屋・コピーできない・招待の文を貼る）、単 rooms、サ network（部屋にいるまま別の部屋へ） | サ online（部屋の数・観戦の人数）、プ validation（どのIDの招待でも） | サ online（空いた席・許可したサイト） | 結 lobby、E layout | プ rooms、サ online |
| オンラインの対局・決着・再戦 | 結 match、E online | 結 faults（返事が来ない・読めない）、E network | 結 match（残り1分・最初の手は10分・150手で引き分け）、単 rooms（引き分けの後）、サ online、サ network（時計が戻る） | サ server（手番・観戦の人）、サ network（ほかの部屋の人には届かない）、E online | 単 components（TurnTimer）、E layout | プ rooms、サ online |
| 切断・復帰・席の記録 | 結 match、E online（再読み込み） | 結 faults（無言で切れる）、単 rooms、サ online・プ returnToSeat（前の退室は、後から席に戻った画面に効かない）、結 match・faults、E network（同じブラウザの2つの画面・抜けてすぐに閉じる）、結 match（端末に書き込めない） | サ client（3件まで）、プ seatStorage（12時間）、単 App（6件まで出る） | サ server・online（合言葉が無ければ座れない） | 結 match・faults | プ rooms、サ client |
| 観戦 | 結 match、E online | 結 match（いっぱい・部屋が閉じる） | サ online（人数の上限） | サ server、E online（操作できない） | 結 match | サ online |
| サーバーの起動・上限・接続元 | サ client（起動の設定）、サ network（稼働確認）、単・プ clientAddress | サ server・network（壊れた入力）、サ client（公開先に無い部品を読む）、単 rooms | サ online・network（接続の数・操作の回数・部屋の数・IPv6 の人）、結 faults（回数の区切り） | サ client・online・network（許可したサイトだけ） | 結 lobby（断った理由） | サ online |
| 届いたデータの検証 | 単・プ validation | 単・プ validation、結 faults | 単 validation | ―（人を区別しない） | 結 faults（壊れた盤面を映さない） | 単 validation |
| メニュー・案内・言語・リンク | 単 App・components・socket（対戦サーバーの有無）、E pages | 単 entryLink、E pages（知らないページ）、単 App、E cpu（続けて押す） | 単 i18n（言語の決め方） | ―（誰でも見られる） | 単 i18n・App（英語）・components（お問い合わせの宛先）、E layout・pages（先頭から見える） | E pages（戻った後の再読み込み） |
| 広告とアプリ版 | 単 components（AdBanner）・viteConfig・App（戻るボタン） | 単 components（広告の失敗）・viteConfig（置き換えられない） | ―（数や長さの決まりが無い） | ―（人を区別しない） | E layout（端末の余白）、実機で見る（`MOBILE.md`） | 単 viteConfig |

## ここでは確かめていないこと

- Safari とスマホの実機。E2E の WebKit は Safari の土台と同じだが、Safari そのものではない。
- 公開先（Render・Vercel）での動き。
- 見た目の画像の比較。`layout.spec.ts` が見るのは、はみ出し・重なり・押せる大きさだけ。
- `android/` と `ios/` の中身。
- Windows の WebKit での、HTTP だけの対戦（理由は `network.spec.ts`）。Linux の WebKit では流れる。
- Firefox と WebKit での、招待リンクのコピー（貼り付けて確かめられるのは Chromium だけ）。
