import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { io, type Socket } from 'socket.io-client';
import type { GameState, HexCoord } from '../../src/types';
import type { ClientToServerEvents, RoomResponse, ServerToClientEvents } from '../../src/utils/onlineProtocol';
import { createGameServer } from '../src/app';

// 回線・接続元・時計・壊れた入力など、普段は起きないが、起きるとほかの人の対局まで止まりうる動き

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Entered = Extract<RoomResponse, { success: true }>;

const cleanups: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

async function serve(options: Partial<Parameters<typeof createGameServer>[0]> = {}, host = '127.0.0.1') {
  const server = createGameServer({ allowedOrigins: [], ...options });
  await new Promise<void>(resolve => server.httpServer.listen(0, host, resolve));
  cleanups.push(() => server.close());
  const url = `http://${host.includes(':') ? `[${host}]` : host}:${(server.httpServer.address() as AddressInfo).port}`;

  const connect = async (extraHeaders: Record<string, string> = {}) => {
    const client: Client = io(url, { forceNew: true, reconnection: false, transports: ['websocket'], ackTimeout: 1500, extraHeaders });
    cleanups.push(() => void client.disconnect());
    await new Promise<void>((resolve, reject) => {
      client.on('connect', resolve);
      client.on('connect_error', reject);
    });
    return client;
  };
  const startGame = async () => {
    const [black, white] = [await connect(), await connect()];
    const room = await create(black);
    const started = nextState(black);
    await join(white, room.roomId);
    await started;
    return { black, white };
  };
  return { url, connect, startGame };
}

// サーバーとの間を1往復する。先に送られたものは、この間に届き終わる
const roundTrip = (c: Client) => c.emitWithAck('resetGame');
const create = async (c: Client) => (await c.emitWithAck('createRoom', 'wrestle')) as Entered;
const join = async (c: Client, id: string) => (await c.emitWithAck('joinRoom', id, null)) as Entered;
const within = <T>(promise: Promise<T>, ms = 1500) =>
  Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('時間内に起きない')), ms))]);
const nextState = (c: Client) => within(new Promise<GameState>(resolve => c.once('gameState', s => resolve(s))));

const OPENING: [string, HexCoord] = ['black-13', { q: 2, r: -1 }];

test('稼働確認には、部屋の数を返す。ほかのアドレスには何も返さない', async () => {
  const { url, connect } = await serve();
  await create(await connect());
  for (const path of ['/', '/health']) {
    const res = await fetch(url + path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.deepEqual(await res.json(), { status: 'ok', rooms: 1 });
  }
  assert.equal((await fetch(`${url}/rooms`)).status, 404);
});

test('WebSocket が使えないときの HTTP の通信も、許可したサイトの画面だけが読める', async () => {
  const ask = async (url: string, origin: string) => {
    const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, { headers: { origin } });
    return [res.status, res.headers.get('access-control-allow-origin')];
  };
  const { url } = await serve({ allowedOrigins: ['https://game.example'] });
  assert.deepEqual(await ask(url, 'https://game.example'), [200, 'https://game.example']);
  assert.deepEqual(await ask(url, 'https://other.example'), [403, null]);
  assert.deepEqual(await ask((await serve()).url, 'http://localhost:5173'), [200, 'http://localhost:5173']); // 制限しない設定（開発用）
});

test('1つの接続元がつなぎすぎても、ほかの接続元の人はつなげる', async () => {
  const { connect } = await serve({ clientIpHeader: 'X-Test-Ip' });
  const from = (ip: string) => connect({ 'x-test-ip': ip });
  await Promise.all(Array.from({ length: 200 }, () => from('203.0.113.1')));
  await assert.rejects(from('203.0.113.1'));
  assert.ok((await from('203.0.113.2')).connected);
});

const hasIpv6 = Object.values(networkInterfaces()).flat().some(i => i?.address === '::1');
test('IPv6 で直接つないだ人も、接続元ごとに数える', { skip: !hasIpv6 && 'この環境では IPv6 を使えない' }, async () => {
  const { connect } = await serve({ roomsPerClient: 1 }, '::1');
  assert.equal((await create(await connect())).success, true);
  assert.deepEqual(await create(await connect()), { success: false, error: 'TOO_MANY_ROOMS' });
});

test('操作を送り続けると、回線ごと切れる', async () => {
  const { url } = await serve();
  // 切られても自分からは閉じない相手をまねるため、専用の部品を使わずに直接つなぐ
  const raw = new WebSocket(`${url.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
  const closed = new Promise<void>(resolve => raw.addEventListener('close', () => resolve()));
  await within(new Promise<void>(resolve => {
    raw.addEventListener('message', ({ data }) => {
      if (String(data).startsWith('0')) raw.send('40');
      else if (String(data).startsWith('40')) resolve();
    });
  }));
  // 切断の知らせ（41）の後に、同じ回線で入り直そうとしても（40）、もう返事は来ない
  const got: string[] = [];
  raw.addEventListener('message', ({ data }) => {
    got.push(String(data));
    if (data === '41') raw.send('40');
  });
  for (let i = 0; i < 601; i++) raw.send('42["leaveRoom"]');
  await within(closed, 10_000);
  assert.deepEqual(got, ['41']);
});

test('部屋にいるまま別の部屋に入ると、前の部屋からは退室したことになる', async () => {
  const { connect, startGame } = await serve();
  const { black, white } = await startGame();
  const other = await connect();
  const { roomId } = await create(other);
  const result = nextState(white);
  assert.equal((await join(black, roomId)).color, 'white');
  assert.equal((await result).endReason, 'left');

  // 新しい部屋の対局だけが届き、指した手は新しい部屋に入る
  const moved = nextState(black);
  assert.deepEqual(await other.emitWithAck('move', ...OPENING), { success: true });
  assert.equal((await moved).currentTurn, 'white');

  // 前の部屋が閉じたことは、もう届かない
  const got: string[] = [];
  black.onAny(event => got.push(event));
  await white.emitWithAck('leaveRoom');
  await roundTrip(black);
  assert.deepEqual(got, []);
});

test('ほかの部屋で何が起きても、自分の部屋の人には届かない', async () => {
  const { connect, startGame } = await serve();
  const mine = Object.values(await startGame());
  await Promise.all(mine.map(roundTrip));
  const got: string[] = [];
  for (const client of mine) client.onAny(event => got.push(event));

  const { black, white } = await startGame();
  await black.emitWithAck('move', ...OPENING);
  await white.emitWithAck('resign');
  await white.emitWithAck('resetGame');
  await black.emitWithAck('leaveRoom');
  await white.emitWithAck('leaveRoom'); // 部屋が閉じる
  const host = await connect();
  const { roomId } = await create(host);
  await (await connect()).emitWithAck('joinRoom', roomId, 'watch');
  await host.emitWithAck('leaveRoom'); // 観戦の人だけが残って、部屋が閉じる
  await Promise.all(mine.map(roundTrip));
  assert.deepEqual(got, []);
});

test('接続元のヘッダーが届いていなければ、1度だけログに出す', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { connect } = await serve({ clientIpHeader: 'X-Test-Ip' });
  await connect({ 'x-test-ip': '203.0.113.1' });
  assert.equal(warn.mock.callCount(), 0);
  await connect();
  await connect();
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['接続元が分からない接続があります。X-Test-Ip を確かめてください']]);
});

test('サーバーの時計が途中で戻っても、時間切れは判定される', async t => {
  const { startGame } = await serve({ firstTurnMs: 700 });
  const { white } = await startGame();
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() - 200);
  assert.equal((await nextState(white)).endReason, 'timeout');
});

test('どの操作にどんな形のものを送られても、サーバーは止まらず、進んでいる対局も変わらない', async () => {
  const { connect, startGame } = await serve();
  const { black, white } = await startGame();
  let states = 0;
  white.on('gameState', () => { states++; });
  const junk = [undefined, null, 0, '', 'x', [], {}, { q: 1e9, r: NaN }, '__proto__'];
  type Raw = { emit: (event: string, ...args: unknown[]) => void };
  const player = black as unknown as Raw; // 手番の人
  for (const event of ['move', 'resign', 'resetGame']) {
    for (const a of junk) player.emit(event, a);
  }
  const replies: unknown[] = [];
  const reply = (_: unknown, res: unknown) => { replies.push(res); };
  for (const a of junk) {
    player.emit('move', a, OPENING[1], reply);
    player.emit('move', OPENING[0], a, reply);
  }
  for (const event of ['createRoom', 'joinRoom', 'returnToSeat', 'move', 'resign', 'resetGame', 'leaveRoom']) {
    const raw = (await connect()) as unknown as Raw; // 1つの回線の操作は60回までなので、分ける
    raw.emit(event);
    for (const a of junk) {
      raw.emit(event, a);
      raw.emit(event, a, a, () => {});
      raw.emit(event, () => {}, a);
    }
  }
  assert.equal((await create(await connect())).success, true);
  assert.equal(states, 0);
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });
  assert.deepEqual(replies, junk.flatMap(() => [{ success: false }, { success: false }]));
});
