import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createInitialGameState } from '../../src/utils/gameRules';
import { forgetSeat, holdSeat, loadSeat, loadSeats, saveSeat } from '../../src/utils/seatStorage';
import { isValidRoomResponse } from '../../src/utils/validation';

// 画面側のうち、ブラウザが無くても確かめられる部分と、サーバーの起動時の設定

const saved = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  },
});
beforeEach(() => saved.clear());

const TOKEN = '0123456789abcdef0123456789abcdef';
const ids = () => loadSeats().map(seat => seat.roomId);

test('席の合言葉は部屋ごとに、新しい順に3件まで残る', () => {
  for (const id of ['AAAAAA', 'BBBBBB', 'CCCCCC', 'DDDDDD']) saveSeat(id, TOKEN);
  assert.deepEqual(ids(), ['DDDDDD', 'CCCCCC', 'BBBBBB']);
  saveSeat('BBBBBB', TOKEN);
  assert.deepEqual(ids(), ['BBBBBB', 'DDDDDD', 'CCCCCC']);
  assert.equal(loadSeat('AAAAAA'), null);
  assert.equal(loadSeat('CCCCCC')?.token, TOKEN);
});

test('入れなかった部屋の合言葉を消すと、いちばん古い席も残っている', () => {
  for (const id of ['AAAAAA', 'BBBBBB', 'CCCCCC']) saveSeat(id, TOKEN);
  holdSeat('ZZZZZZ', TOKEN);
  assert.equal(loadSeat('ZZZZZZ')?.token, TOKEN);
  assert.equal(loadSeat('AAAAAA')?.token, TOKEN);
  assert.equal(ids().length, 4);
  forgetSeat('ZZZZZZ');
  assert.deepEqual(ids(), ['CCCCCC', 'BBBBBB', 'AAAAAA']);
});

test('入れたか分からない部屋の合言葉が残っていても、別の席に戻って古い席は消えない', () => {
  for (const id of ['AAAAAA', 'BBBBBB', 'CCCCCC']) saveSeat(id, TOKEN);
  holdSeat('YYYYYY', TOKEN);
  holdSeat('ZZZZZZ', TOKEN);
  saveSeat('CCCCCC', TOKEN);
  for (const id of ['AAAAAA', 'BBBBBB', 'CCCCCC', 'YYYYYY', 'ZZZZZZ']) assert.equal(loadSeat(id)?.token, TOKEN, id);
  // 入れたか分からない部屋も、新しい順に3件まで
  holdSeat('WWWWWW', TOKEN);
  holdSeat('XXXXXX', TOKEN);
  assert.equal(loadSeat('YYYYYY'), null);
  // 入れたと分かった部屋は、入れた部屋の3件に数える
  saveSeat('ZZZZZZ', TOKEN);
  assert.equal(loadSeat('AAAAAA'), null);
  assert.deepEqual(ids(), ['ZZZZZZ', 'XXXXXX', 'WWWWWW', 'CCCCCC', 'BBBBBB']);
});

test('抜けた時点の記録だけを消し、その後で座り直した席の記録は消さない', async () => {
  holdSeat('AAAAAA', TOKEN);
  const left = loadSeat('AAAAAA')!;
  await new Promise(resolve => setTimeout(resolve, 5));
  saveSeat('AAAAAA', TOKEN);
  forgetSeat('AAAAAA', left.savedAt);
  assert.equal(loadSeat('AAAAAA')?.token, TOKEN);
  forgetSeat('AAAAAA', loadSeat('AAAAAA')!.savedAt);
  assert.equal(loadSeat('AAAAAA'), null);
});

test('壊れた保存内容や、12時間を過ぎた席は使わない', () => {
  const old = { roomId: 'AAAAAA', token: TOKEN, savedAt: Date.now() - 13 * 60 * 60 * 1000 };
  for (const value of ['x', '{}', 'null', JSON.stringify([null, 1, { roomId: '<b>', token: TOKEN, savedAt: Date.now() }, old])]) {
    saved.set('wrestle-chess:seats', value);
    assert.deepEqual(loadSeats(), []);
  }
});

test('入室の返事は、形が合うものだけを受け付ける', () => {
  const seat = { connected: true, left: false };
  const good = {
    success: true, roomId: 'ABCDEF', color: 'white', token: TOKEN, turnLeftMs: 1000,
    gameState: createInitialGameState('wrestle', 'black'), seats: { black: seat, white: seat }, rematch: ['black'],
  };
  assert.equal(isValidRoomResponse(good), true);
  assert.equal(isValidRoomResponse({ ...good, color: 'spectator', token: null, gameState: null, turnLeftMs: null }), true);
  assert.equal(isValidRoomResponse({ success: false, error: 'ROOM_FULL' }), true);
  for (const bad of [
    null, 'x', {}, { success: 'x' }, { success: false }, { success: false, error: 'OTHER' },
    { ...good, roomId: '' }, { ...good, color: 'red' }, { ...good, token: 1 }, { ...good, turnLeftMs: '1' },
    { ...good, gameState: { ...good.gameState, pieces: 'x' } }, { ...good, seats: null },
    { ...good, seats: { black: seat } }, { ...good, rematch: ['red'] }, { ...good, rematch: null },
  ]) assert.equal(isValidRoomResponse(bad), false, JSON.stringify(bad)?.slice(0, 80));
});

// サーバーを実際に起動し、起動できたか、終わったかと、出力を返す
async function boot(env: Record<string, string>) {
  const probe = createServer().listen(0);
  await new Promise(resolve => probe.once('listening', resolve));
  const port = String((probe.address() as AddressInfo).port);
  await new Promise(resolve => probe.close(resolve));

  const base = { ...process.env };
  for (const key of ['NODE_ENV', 'ALLOWED_ORIGINS', 'CLIENT_IP_HEADER']) delete base[key];
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...base, PORT: port, ...env },
  });
  let output = '';
  const started = new Promise<boolean>(resolve => {
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
      output += chunk;
      if (output.includes(`port ${port}`)) resolve(true);
    });
    child.once('exit', () => resolve(false));
  });
  const isStarted = await started;
  const status = async (origin: string) =>
    (await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`, { headers: { origin } })).status;
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  };
  return { isStarted, output: () => output, status, stop };
}

test('本番では、許可するサイトの設定が無ければ起動しない', async () => {
  const server = await boot({ NODE_ENV: 'production', ALLOWED_ORIGINS: ' , ' });
  assert.equal(server.isStarted, false);
  assert.match(server.output(), /ALLOWED_ORIGINS/);
});

test('CLIENT_IP_HEADER に書いたヘッダーで、接続元を見分ける', async () => {
  const server = await boot({ CLIENT_IP_HEADER: 'X-Test-Ip' });
  try {
    assert.equal(await server.status('https://example.com'), 200); // ヘッダーが無いので、分からないとログに出る
    for (let ms = 0; ms < 5000 && !server.output().includes('X-Test-Ip'); ms += 10) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(server.output(), /接続元が分からない接続があります。X-Test-Ip /);
  } finally {
    await server.stop();
  }
});

// 公開先には server/ の dependencies しか入らない（render.yaml の buildCommand）。
// 画面と共用のファイルが、直下にしか無い部品を読むと、手元では動いても、公開先では起動しない
test('サーバーが読むファイルは、公開先に入る部品だけを使う', () => {
  const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: object };
  const files = new Set<string>();
  const outside: string[] = [];
  const visit = (url: URL) => {
    if (files.has(url.href)) return;
    files.add(url.href);
    for (const { fileName } of ts.preProcessFile(readFileSync(url, 'utf8')).importedFiles) {
      if (fileName.startsWith('.')) visit([`${fileName}.ts`, `${fileName}/index.ts`].map(path => new URL(path, url)).find(existsSync)!);
      else if (!fileName.startsWith('node:') && !(fileName in dependencies)) outside.push(`${url.pathname}: ${fileName}`);
    }
  };
  visit(new URL('../src/index.ts', import.meta.url));
  assert.ok([...files].some(file => file.endsWith('/src/utils/gameRules.ts')));
  assert.deepEqual(outside, []);
});

test('許可するサイトの末尾に / が付いていても、そのサイトの画面はつながる', async () => {
  const server = await boot({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://example.com/, capacitor://localhost' });
  try {
    assert.equal(server.isStarted, true);
    assert.match(server.output(), /CLIENT_IP_HEADER/);
    assert.equal(await server.status('https://example.com'), 200);
    assert.equal(await server.status('capacitor://localhost'), 200);
    assert.notEqual(await server.status('https://other.example'), 200);
  } finally {
    await server.stop();
  }
});
