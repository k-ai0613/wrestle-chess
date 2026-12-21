# Wrestle Chess

六角形の盤で相手のコマを押し出す、2人用の戦略ゲームです。

- **押し出し：** 相手のコマを6個、盤の外に押し出せば勝ち
- **整列：** 自分のコマを一直線に5個並べれば勝ち
- **対戦：** ローカル（1台で2人）、CPU（4段階）、オンライン

## 開発

```bash
npm ci
npm run dev                                     # 画面 http://localhost:5173
npm ci --prefix server && npm start --prefix server   # オンライン対戦サーバー http://localhost:3001
npm test --prefix server                        # ルール・CPU・サーバーのテスト
```

## 公開

1. **対戦サーバー（Render）：** `render.yaml` から作成する。`ALLOWED_ORIGINS` に画面のURLを入れる
2. **画面（Vercel）：** 環境変数 `VITE_SERVER_URL` に対戦サーバーのURL（https）を設定してデプロイする。未設定の間は、オンライン対戦のボタンが表示されない

対戦中の部屋はサーバーのメモリにだけあるため、サーバーを再起動すると消えます。サーバーは1台で動かしてください。

スマホアプリ化の手順は [MOBILE.md](MOBILE.md) を参照してください。
