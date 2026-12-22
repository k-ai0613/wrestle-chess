import { createGameServer } from './app';

// ブラウザが送る Origin には末尾の / が付かないので、付いていたら外す
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
const clientIpHeader = process.env.CLIENT_IP_HEADER;
if (process.env.NODE_ENV === 'production') {
  if (allowedOrigins.length === 0) throw new Error('環境変数 ALLOWED_ORIGINS に、画面を公開しているURLを設定してください');
  if (!clientIpHeader) console.warn('CLIENT_IP_HEADER が未設定です。中継サーバーを通す環境では、全員を同じ接続元と数えます');
}

const port = Number(process.env.PORT) || 3001;
createGameServer({ allowedOrigins, clientIpHeader }).httpServer.listen(port, () => {
  console.log(`Wrestle Chess server: port ${port}`);
});
