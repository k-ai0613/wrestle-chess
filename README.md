# Wrestle Chess

六角形の盤で相手のコマを押し出す、2人用の戦略ゲームです。

- **押し出し：** 相手のコマを6個、盤の外に押し出せば勝ち
- **整列：** 自分のコマを一直線に5個並べれば勝ち
- **引き分け：** 押し出しが無いまま両者あわせて150手続くか、次の人に動かせるコマが無いとき
- **対戦：** ローカル（1台で2人）、CPU（4段階）、オンライン（招待リンク・1手3分）

## 開発

```bash
npm ci
npm run dev                                     # 画面 http://localhost:5173
npm ci --prefix server && npm start --prefix server   # オンライン対戦サーバー http://localhost:3001
npx playwright install                          # ブラウザで動かすテストの準備（初回だけ）
npm run test:all                                # すべてのテストと、型・lint・ビルド（約5分）
```

テストの種類と、一部だけを流す方法は [tests/README.md](tests/README.md) にあります。GitHub で push と PR のたびに同じ検査を流す設定は `.github/workflows/test.yml` です。

## 公開

1. **対戦サーバー（Render）：** `render.yaml` から作成する。`ALLOWED_ORIGINS` に画面のURLを `https://例.com` の形で入れ、複数ならカンマで区切る（ここに無いサイトの画面からは接続できない。空だと起動しない）。作成後のログに「接続元が分からない接続があります」と出たら `CLIENT_IP_HEADER` を見直す
2. **画面（Vercel）：** 環境変数 `VITE_SERVER_URL` に対戦サーバーのURL（https）を設定してデプロイする。未設定の間は、オンライン対戦のボタンが表示されない。設定したら、`index.html` の説明文にもオンライン対戦を書き足す

対戦中の部屋はサーバーのメモリにだけあるため、サーバーを再起動すると消えます。サーバーは1台で動かしてください。

スマホアプリ化の手順は [MOBILE.md](MOBILE.md) を参照してください。
