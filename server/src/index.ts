import { createGameServer } from './app';

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
if (allowedOrigins.length === 0 && process.env.NODE_ENV === 'production') {
  console.warn('ALLOWED_ORIGINS が未設定です。すべてのサイトからの接続を許可します');
}

const port = Number(process.env.PORT) || 3001;
createGameServer({ allowedOrigins }).httpServer.listen(port, () => {
  console.log(`Wrestle Chess server: port ${port}`);
});
