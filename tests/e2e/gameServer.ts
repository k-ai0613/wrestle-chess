import { createGameServer } from '../../server/src/app'

// 全部のブラウザが同じ接続元になるので、部屋の数の上限を広げる
const port = Number(process.env.GAME_PORT)
createGameServer({ allowedOrigins: [], roomsPerClient: 1000 }).httpServer.listen(port, '127.0.0.1')
