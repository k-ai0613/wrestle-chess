import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import type { GameState, HexCoord } from '../../src/types';
import type { ClientToServerEvents, RoomResponse, ServerToClientEvents } from '../../src/utils/onlineProtocol';
import { createGameServer } from '../src/app';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Entered = Extract<RoomResponse, { success: true }>;

const SEAT_GRACE_MS = 300;
const server = createGameServer({ allowedOrigins: [], seatGraceMs: SEAT_GRACE_MS });
const clients: Client[] = [];

before(() => new Promise<void>(resolve => server.httpServer.listen(0, '127.0.0.1', resolve)));
after(async () => {
  clients.forEach(c => c.disconnect());
  await server.close();
});

async function connect(): Promise<Client> {
  const client: Client = io(`http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`, { forceNew: true });
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.on('connect', resolve);
    client.on('connect_error', reject);
  });
  return client;
}
const nextState = (c: Client) => new Promise<GameState>(resolve => c.once('gameState', resolve));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const create = async (c: Client) => (await c.emitWithAck('createRoom', 'wrestle')) as Entered;
const join = (c: Client, id: string, token: string | null = null) => c.emitWithAck('joinRoom', id, token);

async function startGame() {
  const [black, white] = [await connect(), await connect()];
  const room = await create(black);
  const started = nextState(black);
  const joined = (await join(white, room.roomId)) as Entered;
  return { black, white, room, joined, state: await started };
}

// black-13 を1マス前へ動かす手（初期配置で合法）
const OPENING: [string, HexCoord] = ['black-13', { q: 2, r: -1 }];

test('2人そろうと対局が始まり、黒と白に分かれる', async () => {
  const { room, joined, state } = await startGame();
  assert.equal(room.color, 'black');
  assert.equal(room.gameState, null);
  assert.equal(joined.color, 'white');
  assert.equal(state.pieces.length, 28);
});

test('手番の人の正しい手だけを受け付け、両者に届く', async () => {
  const { black, white } = await startGame();
  assert.deepEqual(await white.emitWithAck('move', 'white-0', { q: 0, r: 3 }), { success: false });
  assert.deepEqual(await black.emitWithAck('move', 'white-0', { q: 0, r: 3 }), { success: false });
  assert.deepEqual(await black.emitWithAck('move', 'black-13', { q: 0, r: 0 }), { success: false });
  const both = Promise.all([nextState(black), nextState(white)]);
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });
  for (const state of await both) assert.equal(state.currentTurn, 'white');
});

test('3人目は観戦になり、操作できない', async () => {
  const { room } = await startGame();
  const guest = await connect();
  const res = (await join(guest, room.roomId)) as Entered;
  assert.equal(res.color, 'spectator');
  assert.equal(res.token, null);
  assert.deepEqual(await guest.emitWithAck('move', ...OPENING), { success: false });
});

test('決着前はやり直せない', async () => {
  const { black } = await startGame();
  assert.deepEqual(await black.emitWithAck('resetGame'), { success: false });
});

test('切断しても、合言葉で同じ席と盤面に戻れる', async () => {
  const { black, white, room } = await startGame();
  await black.emitWithAck('move', ...OPENING);
  const away = new Promise<{ connected: boolean }>(resolve => white.once('playerStatus', resolve));
  black.disconnect();
  assert.equal((await away).connected, false);

  const again = await connect();
  const res = (await join(again, room.roomId, room.token)) as Entered;
  assert.equal(res.color, 'black');
  assert.equal(res.gameState?.currentTurn, 'white');
  await wait(SEAT_GRACE_MS * 2);
  assert.equal(((await join(again, room.roomId, room.token)) as Entered).color, 'black');
});

test('合言葉がなければ、切断中の席は奪えない', async () => {
  const { black, room } = await startGame();
  black.disconnect();
  await wait(50);
  assert.equal(((await join(await connect(), room.roomId, 'wrong')) as Entered).color, 'spectator');
});

test('全員いなくなった部屋は消える', async () => {
  const { black, white, room } = await startGame();
  black.emit('leaveRoom');
  white.disconnect();
  await wait(SEAT_GRACE_MS * 2);
  assert.deepEqual(await join(await connect(), room.roomId), { success: false, error: 'ROOM_NOT_FOUND' });
});

test('壊れた入力を送ってもサーバーは止まらない', async () => {
  const raw = (await connect()) as unknown as { emit: (event: string, ...args: unknown[]) => void };
  const junk = [undefined, null, 0, '', 'x', [], {}, { q: 1e9, r: NaN }, '__proto__'];
  for (const event of ['createRoom', 'joinRoom', 'move', 'resetGame', 'leaveRoom']) {
    for (const a of junk) {
      raw.emit(event, a);
      raw.emit(event, a, a, () => {});
    }
  }
  await wait(200);
  assert.equal((await create(await connect())).success, true);
});

test('短時間に大量の部屋を作れない', async () => {
  const c = await connect();
  let ok = 0;
  for (let i = 0; i < 200; i++) c.emit('createRoom', 'wrestle', () => { ok++; });
  await wait(300);
  assert.ok(ok <= 60);
});
