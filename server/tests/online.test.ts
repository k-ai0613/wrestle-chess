import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo, Socket as NetSocket } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import type { GameState, HexCoord } from '../../src/types';
import { WATCH_ONLY, type ClientToServerEvents, type RoomResponse, type ServerToClientEvents } from '../../src/utils/onlineProtocol';
import { createGameServer } from '../src/app';

// 部屋の寿命・勝敗のつき方・再戦など、時間と人の出入りに関わる動き。
// テストごとに、待ち時間を短くしたサーバーを立てる

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Entered = Extract<RoomResponse, { success: true }>;
type Options = Parameters<typeof createGameServer>[0];

const cleanups: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

async function serve(options: Partial<Options> = {}) {
  const server = createGameServer({ allowedOrigins: [], ...options });
  await new Promise<void>(resolve => server.httpServer.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => server.close());
  const url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;

  const open = (extraHeaders: Record<string, string> = {}, auth: Record<string, unknown> = {}): Client => {
    const client: Client = io(url, { forceNew: true, reconnection: false, transports: ['websocket'], ackTimeout: 1500, extraHeaders, auth });
    cleanups.push(() => void client.disconnect());
    return client;
  };
  const connect = async (extraHeaders?: Record<string, string>, auth?: Record<string, unknown>) => {
    const client = open(extraHeaders, auth);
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
    const joined = await join(white, room.roomId);
    await started;
    return { black, white, room, joined };
  };
  return { open, connect, startGame };
}

const create = async (c: Client) => (await c.emitWithAck('createRoom', 'wrestle')) as Entered;
const join = async (c: Client, id: string, token: string | null = null) =>
  (await c.emitWithAck('joinRoom', id, token)) as Entered;
// 「まだいるか」と聞かれたら、本物の画面と同じく返事をする。ふだんは返事をしないので、聞かれないはずの場面で聞かれると、待たされて気づく
const answering = (c: Client) => c.on('areYouThere', reply => reply());
const comeBack = async (c: Client, room: Entered) => (await c.emitWithAck('returnToSeat', room.roomId, room.token!)) as Entered;
const reopen = (c: Client, room: Entered) => join(c, room.roomId, room.token);
// 席に残っている画面に「まだいるか」が届くまで待つ。この後、サーバーは返事を待っている
const asked = (c: Client) => within(new Promise<void>(resolve => c.once('areYouThere', () => resolve())));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
// 画面を閉じたときと同じく、通信路だけを閉じる。disconnect() だと切断の知らせも送り、同時に届いた操作は捨てられる
const closePage = (c: Client) => { c.io.engine.close(); };
// 電波が遅い画面を閉じたとき。閉じる手続きが終わるまでの間、サーバーからは、まだつながって見える
const closeSlowly = (c: Client) => {
  const { _socket: line } = (c.io.engine.transport as unknown as { ws: { _socket: NetSocket } }).ws;
  line.pause();
  closePage(c);
  setTimeout(() => line.resume(), 500);
};
const stayOpen = () => {};
// 抜けて、席に戻れるかの答えが出る前に、画面を閉じる
const leaveAndClose = (back: Client, { roomId, token }: Entered, close: (c: Client) => void = closePage) => {
  back.emit('returnToSeat', roomId, token!, () => {});
  back.emit('leaveRoom', () => {});
  close(back);
};
// 部屋を作った人が離れている間に、友達が席に着いた部屋。対局は始まっていない
const friendAlone = async (connect: () => Promise<Client>) => {
  const [host, friend] = [await connect(), await connect()];
  const room = await create(host);
  await join(friend, room.roomId, WATCH_ONLY);
  await Promise.all([new Promise(resolve => friend.once('playerStatus', resolve)), host.disconnect()]);
  return { friend, room, seat: await join(friend, room.roomId) };
};
const LATE = Symbol('late');
const within = <T>(promise: Promise<T>, ms = 1500) => Promise.race([promise, wait(ms).then(() => LATE)]) as Promise<T>;
const nextState = (c: Client) => within(new Promise<GameState>(resolve => c.once('gameState', s => resolve(s))));
const closed = (c: Client) => within(new Promise<boolean>(resolve => c.once('roomClosed', () => resolve(true))));

const OPENING: [string, HexCoord] = ['black-13', { q: 2, r: -1 }];

test('部屋を作った人が離れている間に友達が入れて、戻った時点で対局が始まる', async () => {
  const { connect } = await serve({ seatGraceMs: 2000 });
  const host = await connect();
  const room = await create(host);
  host.disconnect();
  await wait(50);

  const friend = await connect();
  const joined = await join(friend, room.roomId);
  assert.equal(joined.color, 'white');
  assert.equal(joined.gameState, null);
  assert.equal(joined.seats.black.connected, false);

  const started = nextState(friend);
  const back = await join(await connect(), room.roomId, room.token);
  assert.equal(back.color, 'black');
  assert.ok(back.gameState);
  assert.equal((await started).currentTurn, 'black');
});

test('部屋を作った人が戻らなければ部屋は閉じ、待っている友達に知らせる', async () => {
  const { connect } = await serve({ seatGraceMs: 1000 });
  const host = await connect();
  const room = await create(host);
  host.disconnect();
  await wait(50);
  const friend = await connect();
  await join(friend, room.roomId);
  assert.equal(await closed(friend), true);
  assert.deepEqual(await join(friend, room.roomId), { success: false, error: 'ROOM_NOT_FOUND' });
});

test('投了すると相手の勝ちになる', async () => {
  const { startGame } = await serve();
  const { black, white } = await startGame();
  const both = Promise.all([nextState(black), nextState(white)]);
  assert.deepEqual(await black.emitWithAck('resign'), { success: true });
  for (const state of await both) {
    assert.equal(state.winner, 'white');
    assert.equal(state.endReason, 'resign');
  }
  assert.deepEqual(await white.emitWithAck('resign'), { success: false });
});

test('対局中に退室すると相手の勝ちになり、空いた席には誰も座れない', async () => {
  const { connect, startGame } = await serve();
  const { black, white, room } = await startGame();
  const watcher = await connect();
  await join(watcher, room.roomId);

  const result = nextState(white);
  assert.deepEqual(await black.emitWithAck('leaveRoom'), { success: true });
  assert.equal((await result).winner, 'white');
  assert.equal((await result).endReason, 'left');

  assert.equal((await join(await connect(), room.roomId)).color, 'spectator');
  assert.equal((await join(watcher, room.roomId)).color, 'spectator');
  assert.equal((await join(black, room.roomId, room.token)).color, 'spectator');
  assert.deepEqual(await white.emitWithAck('resetGame'), { success: false });
});

test('時間内に指さないと負けになる。つながっていても、切断していても同じ', async () => {
  const { startGame } = await serve({ firstTurnMs: 200, turnMs: 200 });
  for (const online of [true, false]) {
    const { black, white } = await startGame();
    const result = nextState(white);
    if (!online) black.disconnect();
    assert.equal((await result).winner, 'white');
    assert.equal((await result).endReason, 'timeout');
  }
});

test('最初の1手だけ待ち時間が長く、残り時間が届く', async () => {
  const { startGame } = await serve({ firstTurnMs: 5000, turnMs: 200 });
  const { black, white, joined } = await startGame();
  assert.ok(joined.turnLeftMs! > 4000 && joined.turnLeftMs! <= 5000);
  await wait(300);
  const left = within(new Promise<number | null>(resolve => white.once('gameState', (_, ms) => resolve(ms))));
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });
  const ms = await left;
  assert.ok(typeof ms === 'number' && ms > 0 && ms <= 200);
  assert.equal((await nextState(black)).winner, 'black');
});

test('切断中に決着しても、戻って結果を見られる', async () => {
  // 切れた時から数えると席を残す時間は過ぎていて、決着した時から数えると過ぎていない
  const { connect, startGame } = await serve({ seatGraceMs: 1500, firstTurnMs: 800 });
  const { black, white, room } = await startGame();
  const result = nextState(white);
  black.disconnect();
  await result;
  await wait(900);
  const back = await join(await connect(), room.roomId, room.token);
  assert.equal(back.color, 'black');
  assert.equal(back.gameState?.winner, 'white');
});

test('決着後に両者とも戻らなければ部屋は消え、観戦者に知らせる', async () => {
  const { connect, startGame } = await serve({ seatGraceMs: 200, firstTurnMs: 200 });
  const { black, white, room } = await startGame();
  const watcher = await connect();
  await join(watcher, room.roomId);
  const end = closed(watcher);
  black.disconnect();
  white.disconnect();
  assert.equal(await end, true);
});

test('再戦は両者がそろって始まり、先手が入れ替わる', async () => {
  const { connect, startGame } = await serve();
  const { black, white, room } = await startGame();
  await black.emitWithAck('resign');
  const watcher = await connect();
  await join(watcher, room.roomId);
  assert.deepEqual(await watcher.emitWithAck('resetGame'), { success: false });

  const offered = within(new Promise<string>(resolve => white.once('rematchOffered', resolve)));
  assert.deepEqual(await black.emitWithAck('resetGame'), { success: true });
  assert.equal(await offered, 'black');
  assert.equal((await join(watcher, room.roomId)).gameState?.winner, 'white');

  const started = nextState(black);
  assert.deepEqual(await white.emitWithAck('resetGame'), { success: true });
  assert.equal((await started).winner, null);
  assert.equal((await started).currentTurn, 'white');
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: false });
});

test('再戦では、最初の1手も普段と同じ持ち時間になる', async () => {
  const { startGame } = await serve({ firstTurnMs: 5000, turnMs: 1000 });
  const { black, white } = await startGame();
  await black.emitWithAck('resign');
  await black.emitWithAck('resetGame');
  const left = within(new Promise<number | null>(resolve => black.once('gameState', (_, ms) => resolve(ms))));
  await white.emitWithAck('resetGame');
  const ms = await left;
  assert.ok(typeof ms === 'number' && ms > 0 && ms <= 1000);
});

test('再戦を申し込んだ人が切断したら、申し込みは取り消される', async () => {
  const { startGame } = await serve();
  const { black, white } = await startGame();
  await white.emitWithAck('resign');
  await black.emitWithAck('resetGame');
  black.disconnect();
  await wait(50);
  let restarted = false;
  white.on('gameState', () => { restarted = true; });
  await white.emitWithAck('resetGame');
  await wait(50);
  assert.equal(restarted, false);
});

test('誰かが入室しても、ほかの人に盤面を送り直さない', async () => {
  const { connect, startGame } = await serve();
  const { black, room } = await startGame();
  await black.emitWithAck('move', ...OPENING);
  await wait(50);
  let sent = 0;
  black.on('gameState', () => { sent++; });
  const watcher = await connect();
  assert.equal((await join(watcher, room.roomId)).gameState?.currentTurn, 'white');
  await join(watcher, room.roomId);
  await wait(50);
  assert.equal(sent, 0);
});

test('始まった対局の空いた席には、白の席でも、合言葉を持たない人は座れない', async () => {
  const { connect, startGame } = await serve();
  for (const leave of [(c: Client) => c.disconnect(), (c: Client) => c.emitWithAck('leaveRoom')]) {
    const { white, room, joined } = await startGame();
    await leave(white);
    await wait(50);
    assert.equal((await join(await connect(), room.roomId)).color, 'spectator');
    assert.equal((await join(await connect(), room.roomId, joined.token)).color, white.connected ? 'spectator' : 'white');
  }
});

test('観戦者には両方の席の様子が届き、人数には上限がある', async () => {
  const { connect, startGame } = await serve();
  const { black, room } = await startGame();
  const watchers = await Promise.all(Array.from({ length: 20 }, () => connect()));
  for (const watcher of watchers) assert.equal((await join(watcher, room.roomId)).color, 'spectator');
  assert.deepEqual(await join(await connect(), room.roomId), { success: false, error: 'ROOM_FULL' });

  const status = within(new Promise<unknown>(resolve => watchers[0].once('playerStatus', resolve)));
  black.disconnect();
  assert.deepEqual(await status, { color: 'black', connected: false, left: false });
});

test('同じ席を別の画面で開くと、古い画面の接続は切れる', async () => {
  const { connect, startGame } = await serve();
  const { black, room } = await startGame();
  const reason = within(new Promise<string>(resolve => black.once('disconnect', resolve)));
  const second = await connect();
  assert.equal((await join(second, room.roomId, room.token)).color, 'black');
  assert.equal(await reason, 'io server disconnect');
  assert.deepEqual(await second.emitWithAck('move', ...OPENING), { success: true });
});

test('自動で戻るときは、ほかの画面がいる席を取らない。断られた人が退室しても、席は空かない', async () => {
  const { connect, startGame } = await serve();
  const { black, white, room } = await startGame();
  answering(black);
  const late = await connect();
  assert.deepEqual(await comeBack(late, room), { success: false, error: 'SEAT_TAKEN' });
  assert.deepEqual(await late.emitWithAck('leaveRoom'), { success: false });
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });

  // 席にだれもいなくなれば戻れる。続けて退室すれば、席が空いて負けになる
  const isGone = within(new Promise<unknown>(resolve => white.once('playerStatus', resolve)));
  black.disconnect();
  await isGone;
  const result = nextState(white);
  assert.equal((await comeBack(late, room)).color, 'black');
  assert.deepEqual(await late.emitWithAck('leaveRoom'), { success: true });
  assert.equal((await result).endReason, 'left');
});

test('自動で戻るとき、席に残っているのが同じ画面の前の接続なら、席に戻り、前の接続は切れる', async () => {
  const { connect } = await serve();
  const before = answering(await connect({}, { tab: 'a' }));
  const room = await create(before);
  for (const auth of [{ tab: 'b' }, {}]) {
    assert.deepEqual(await comeBack(await connect({}, auth), room), { success: false, error: 'SEAT_TAKEN' });
  }
  const reason = within(new Promise<string>(resolve => before.once('disconnect', resolve)));
  assert.equal((await comeBack(await connect({}, { tab: 'a' }), room)).color, 'black');
  assert.equal(await reason, 'io server disconnect');
});

test('自動で戻るとき、席に残っている別の画面が返事をしなければ、もういないとみて席に戻る', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const { black, room } = await startGame(); // 黒は返事をしない。電波が切れて、サーバーがまだ気づいていないのと同じ
  const reason = within(new Promise<string>(resolve => black.once('disconnect', resolve)));
  const back = await connect();
  assert.equal((await comeBack(back, room)).color, 'black');
  assert.equal(await reason, 'io server disconnect');
  assert.deepEqual(await back.emitWithAck('move', ...OPENING), { success: true });
  // 戻った後の退室は、ふつうの退室と同じく、操作の回数を使い切っていても受け付ける
  for (let i = 0; i < 60; i++) back.emit('move', ...OPENING, () => {});
  assert.deepEqual(await back.emitWithAck('leaveRoom'), { success: true });
});

test('席に残っている別の画面の返事は、3秒待つ', async () => {
  const { connect, startGame } = await serve();
  const { room } = await startGame();
  const back = await connect();
  const since = performance.now();
  const entered = await back.timeout(10_000).emitWithAck('returnToSeat', room.roomId, room.token!);
  assert.deepEqual([(entered as Entered).color, performance.now() - since > 2_990], ['black', true]);
});

test('別の画面の返事を待つ間に、ほかの画面が席に着けば譲り、戻ろうとした人が切れれば何も変わらない', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const { black, room } = await startGame();
  const gone = await connect();
  gone.emit('returnToSeat', room.roomId, room.token!, () => {});
  await asked(black);
  gone.disconnect();
  await wait(400);
  assert.equal(black.connected, true);

  const reply = comeBack(await connect(), room);
  await asked(black);
  const other = await connect();
  assert.equal((await join(other, room.roomId, room.token)).color, 'black');
  assert.deepEqual(await reply, { success: false, error: 'SEAT_TAKEN' });
  assert.equal(other.connected, true);
});

test('別の画面の返事を待つ間に退室しても、席に戻れるかが決まってから扱われ、席は残らない', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const { white, room } = await startGame();
  const back = await connect();
  const result = nextState(white);
  const [entered, left] = await Promise.all([comeBack(back, room), back.emitWithAck('leaveRoom')]);
  assert.deepEqual([entered.color, left], ['black', { success: true }]);
  assert.equal((await result).endReason, 'left');
});

test('別の画面の返事を待つ間に退室したら、待つ間に作った部屋も閉じる。続けて戻ろうとしても、退室は取り消されない', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const { white, room } = await startGame();
  const back = await connect();
  const result = nextState(white);
  back.emit('returnToSeat', room.roomId, room.token!, () => {});
  const made = await create(back);
  const left = back.emitWithAck('leaveRoom');
  back.emit('returnToSeat', room.roomId, room.token!, () => {});
  assert.deepEqual(await left, { success: true });
  assert.equal((await result).endReason, 'left');
  assert.deepEqual(await join(await connect(), made.roomId), { success: false, error: 'ROOM_NOT_FOUND' });
});

test('別の画面の返事を待つ間に退室して、答えが出る前に切れても、退室として扱われ、席は残らない', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  // 対局中。席に残っていた接続が切れたと、途中でサーバーが気づいても同じ
  for (const isNoticed of [false, true]) {
    const { black, white, room } = await startGame();
    const result = nextState(white);
    leaveAndClose(await connect(), room);
    if (isNoticed) black.disconnect();
    assert.equal((await result).endReason, 'left');
  }
  // 友達を待つ部屋
  const before = await connect();
  const room = await create(before);
  const reason = within(new Promise<string>(resolve => before.once('disconnect', resolve)));
  leaveAndClose(await connect(), room);
  assert.equal(await reason, 'io server disconnect');
  assert.deepEqual(await join(await connect(), room.roomId), { success: false, error: 'ROOM_NOT_FOUND' });
});

test('別の画面の返事を待つ間に退室して、閉じる手続きの途中で答えが出ても、退室として扱われる', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const { white, room } = await startGame();
  const result = nextState(white);
  leaveAndClose(await connect(), room, closeSlowly);
  assert.equal((await result).endReason, 'left');
});

test('別の画面の返事を待つ間に、その画面が切れれば、待たずに決まる', async () => {
  const { connect, startGame } = await serve(); // 返事は3秒待つ
  const { black, room } = await startGame();
  const isAsked = asked(black);
  const reply = comeBack(await connect(), room);
  await isAsked;
  black.disconnect();
  assert.equal((await within(reply)).color, 'black');

  // 退室も届いていれば、そこで退室になる
  for (const close of [closePage, stayOpen]) {
    const { black, white, room } = await startGame();
    const isAsked = asked(black);
    leaveAndClose(await connect(), room, close);
    await isAsked;
    const result = nextState(white);
    black.disconnect();
    assert.equal((await result).endReason, 'left');
  }
});

// 戻ろうとした画面の電波もまた切れると、サーバーには、その画面の前の接続と今の接続が、両方とも答えを待っているように見える
test('別の画面の返事を待つ間につなぎ直したら、前の接続ではなく、今の接続が席に戻る。退室も扱われる', async () => {
  const { connect, startGame } = await serve(); // 答えが出るのは3秒後。混んだPCでも、それまでに両方が聞ける
  const scene = async (isNoticed: boolean, isLeaving: boolean) => {
    const { black, white, room } = await startGame();
    const [before, now] = [await connect({}, { tab: 'a' }), await connect({}, { tab: 'a' })];
    const replies: Promise<RoomResponse>[] = [];
    for (const c of [before, now]) {
      const isAsked = asked(black);
      replies.push(c.timeout(10_000).emitWithAck('returnToSeat', room.roomId, room.token!));
      assert.notEqual(await isAsked, LATE);
    }
    replies[0].catch(() => {}); // 前の接続は、返事が届く前に切られることがある
    const end = new Promise<GameState>(resolve => white.once('gameState', resolve));
    const left = isLeaving ? now.timeout(10_000).emitWithAck('leaveRoom') : null;
    if (isNoticed) black.disconnect(); // 席に残っていた接続が切れたと、答えが出る前にサーバーが気づいても同じ
    assert.equal(((await replies[1]) as Entered).color, 'black');
    if (left) assert.deepEqual([await left, (await end).endReason], [{ success: true }, 'left']);
    else assert.deepEqual(await now.emitWithAck('move', ...OPENING), { success: true });
  };
  await Promise.all([true, false].flatMap(isNoticed => [true, false].map(isLeaving => scene(isNoticed, isLeaving))));
});

// 途中で止まっていた操作は、電波が戻ると、つなぎ直した後で届くことがある
test('同じ画面の前の接続への操作が遅れて届いても、今の接続の席は取られず、退室にもならない', async () => {
  const { connect, startGame } = await serve();
  for (const enter of [comeBack, reopen]) {
    const { room } = await startGame();
    const [before, now] = [await connect({}, { tab: 'a' }), await connect({}, { tab: 'a' })];
    await reopen(now, room); // この後は、まだいるかと聞かれても、返事をしない
    assert.deepEqual(await enter(before, room), { success: false, error: 'SEAT_TAKEN' });
    assert.deepEqual(await before.emitWithAck('leaveRoom'), { success: false });
    assert.deepEqual(await now.emitWithAck('move', ...OPENING), { success: true });
  }
});

// 前の退室が後から効くと、席に戻って指していた人が、また切れただけで負けになる
test('別の画面の返事を待つ間の退室は、その後に席に戻った画面には効かない。その画面が切れても、席は残る', async () => {
  const { connect, startGame } = await serve(); // 答えが出るのは3秒後。混んだPCでも、それまでに席に戻れる
  const scene = async (close: (c: Client) => void, tab: string, enter: typeof comeBack, isPlaying: boolean) => {
    const { roomId, token } = isPlaying ? (await startGame()).room : await create(await connect());
    const holder = await connect({}, { tab: 'a' });
    const room = await join(holder, roomId, token);
    const isAsked = asked(holder);
    leaveAndClose(await connect({}, { tab: 'b' }), room, close);
    await isAsked;

    const again = await connect({}, { tab });
    assert.equal((await enter(again, room)).color, 'black');
    if (isPlaying) assert.deepEqual(await again.emitWithAck('move', ...OPENING), { success: true });
    closePage(again);
    await wait(3400);
    const { color, gameState } = await join(await connect(), roomId, token);
    assert.deepEqual([color, gameState?.winner], ['black', isPlaying ? null : undefined]);
  };
  // 退室した画面は、閉じたか、開いたまま。戻るのは、その画面か、開き直した画面か、席にいた画面（自分で開いたか、つなぎ直した）
  const returns = [['b', reopen], ['c', reopen], ['a', reopen], ['a', comeBack]] as const;
  await Promise.all([closePage, stayOpen].flatMap(close => returns.flatMap(([tab, enter]) =>
    [true, false].map(isPlaying => scene(close, tab, enter, isPlaying)))));
});

test('部屋を作った人が、別の画面の返事を待つ間に退室したら、その画面が切れた時点で部屋は閉じ、友達は入れない', async () => {
  const { connect } = await serve({ askMs: 500 });
  for (const close of [closePage, stayOpen]) {
    const host = await connect();
    const room = await create(host);
    const watcher = await connect();
    await join(watcher, room.roomId, WATCH_ONLY);
    const left = await connect();
    const isAsked = asked(host);
    leaveAndClose(left, room, close);
    await isAsked;
    const isNoticed = within(new Promise(resolve => watcher.once('playerStatus', resolve)));
    closePage(host);
    assert.notEqual(await isNoticed, LATE);
    assert.deepEqual(await join(await connect(), room.roomId), { success: false, error: 'ROOM_NOT_FOUND' });
  }
});

test('返事を待つ間に対局が始まったとき、始まる前に届いた退室なら勝敗を付けずに部屋を閉じ、始まった後なら負けになる', async () => {
  const { connect, startGame } = await serve(); // 答えが出るのは3秒後。混んだPCでも、それまでに始められる
  // 抜ける人の席に残っている画面・その席・相手の画面・相手が対局を始める操作
  const friendEnters = async () => {
    const [host, friend] = [await connect(), await connect()];
    const room = await create(host);
    await join(friend, room.roomId, WATCH_ONLY);
    return { holder: host, seat: room, rival: friend, start: async () => (await join(friend, room.roomId)).gameState };
  };
  const hostReturns = async () => {
    const { friend, seat, room } = await friendAlone(connect);
    const host = await connect();
    return { holder: friend, seat, rival: host, start: async () => (await reopen(host, room)).gameState };
  };
  const rematch = async () => {
    const { black, white, room } = await startGame();
    await white.emitWithAck('resign');
    await black.emitWithAck('resetGame');
    const start = async () => { white.emit('resetGame', () => {}); return nextState(white); };
    return { holder: black, seat: room, rival: white, start };
  };
  const scene = async (setUp: typeof friendEnters, isBeforeStart: boolean) => {
    const { holder, seat, rival, start } = await setUp();
    const back = await connect();
    const isAsked = asked(holder);
    back.emit('returnToSeat', seat.roomId, seat.token!, () => {});
    await isAsked;
    const leave = () => back.timeout(10_000).emitWithAck('leaveRoom');
    const early = isBeforeStart ? leave() : null;
    await back.emitWithAck('move', ...OPENING); // この返事が来れば、先に送った退室は届いている

    assert.equal((await start())?.winner, null);
    const end = new Promise(resolve => {
      rival.once('roomClosed', () => resolve('closed'));
      rival.once('gameState', state => resolve(state.endReason));
    });
    assert.deepEqual(await (early ?? leave()), { success: true });
    assert.equal(await within(end), isBeforeStart ? 'closed' : 'left');
  };
  await Promise.all([friendEnters, hostReturns, rematch].flatMap(setUp => [true, false].map(isBeforeStart => scene(setUp, isBeforeStart))));
});

test('返事を待つ間に友達が抜けても、対局が始まっていなければ部屋は残り、部屋を作った人は席に戻れる', async () => {
  const { connect } = await serve();
  const { friend, seat, room } = await friendAlone(connect);
  const back = await connect();
  const isAsked = asked(friend);
  back.emit('returnToSeat', seat.roomId, seat.token!, () => {});
  const left = back.emitWithAck('leaveRoom');
  await isAsked;
  friend.disconnect(); // 待たずに決まる
  assert.deepEqual(await left, { success: true });
  const { color, gameState } = await reopen(await connect(), room);
  assert.deepEqual([color, gameState], ['black', null]);
});

test('席に戻る操作を、返事を待たずにもう一度送っても、どちらにも返事をする', async () => {
  const { connect, startGame } = await serve();
  const { black, room } = await startGame();
  const back = await connect();
  const first = comeBack(back, room);
  assert.deepEqual(await comeBack(back, room), { success: false, error: 'SEAT_TAKEN' });
  black.disconnect(); // 待たずに決まる
  assert.equal((await first).color, 'black');
});

test('2つの画面が続けて席に戻ろうとし、先の画面が退室したら、後の画面には決着した対局が映る', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  for (const close of [closePage, stayOpen]) {
    const { room } = await startGame();
    leaveAndClose(await connect(), room, close);
    const other = await comeBack(await connect(), room);
    assert.deepEqual([other.color, other.gameState?.endReason], ['spectator', 'left']);
  }
});

test('席にいる画面に何度聞いても、サーバーに待ち受けが溜まらない', async () => {
  const { connect, startGame } = await serve();
  const { black, room } = await startGame();
  answering(black);
  const warnings: string[] = [];
  const warn = (warning: Error) => void warnings.push(warning.name);
  process.on('warning', warn);
  for (let i = 0; i < 12; i++) assert.deepEqual(await comeBack(await connect(), room), { success: false, error: 'SEAT_TAKEN' });
  process.off('warning', warn);
  assert.deepEqual(warnings, []);
});

test('退室した接続が、別の対局の席に戻る途中で切れただけなら、席は残る', async () => {
  const { connect, startGame } = await serve({ askMs: 200 });
  const back = await connect();
  const { room: left } = await startGame();
  back.emit('returnToSeat', left.roomId, left.token!, () => {});
  assert.deepEqual(await back.emitWithAck('leaveRoom'), { success: true });

  const { black, room } = await startGame();
  back.emit('returnToSeat', room.roomId, room.token!, () => {});
  closePage(back);
  await wait(400);
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });
});

test('別の画面の返事を待つ間に退室して切れても、席に人がいるか、もう自分の席でなければ、何も変わらない', async () => {
  const { connect, startGame } = await serve({ askMs: 500 });
  const { black, room } = await startGame();
  black.on('areYouThere', reply => setTimeout(reply, 100)); // 切れたことに、サーバーが気づいてから
  leaveAndClose(await connect(), room);
  await wait(300);
  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });

  // 答えが出る前に、友達が別の画面で退室し、部屋を作った人が戻った。いない人との対局は始まらない
  for (const close of [closePage, stayOpen]) {
    const host = await connect();
    const waiting = await create(host);
    host.disconnect();
    await wait(50);
    const friend = await connect();
    leaveAndClose(await connect(), await join(friend, waiting.roomId), close);
    await friend.emitWithAck('leaveRoom');
    const back = await connect();
    const started = within(new Promise(resolve => back.once('gameState', resolve)), 800);
    assert.equal((await join(back, waiting.roomId, waiting.token)).gameState, null);
    assert.equal(await started, LATE);
    assert.equal((await join(await connect(), waiting.roomId)).color, 'white'); // 部屋は残り、次の友達が入れる
  }
});

test('別の画面の返事を待つ間に自分の席が無くなっても、席に戻る操作と退室に返事をする', async () => {
  const { connect, startGame } = await serve();
  const { white, joined } = await startGame();
  const back = await connect();
  const isAsked = asked(white);
  const replies = Promise.all([comeBack(back, joined), back.emitWithAck('leaveRoom')]);
  await isAsked;
  await white.emitWithAck('leaveRoom');
  white.disconnect(); // 待たずに決まる
  const [entered, left] = await replies;
  assert.deepEqual([entered.color, left], ['spectator', { success: true }]);
});

test('1つの接続元が同時に持てる部屋の数には上限がある', async () => {
  const { connect } = await serve({ roomsPerClient: 2 });
  for (let i = 0; i < 2; i++) assert.equal((await create(await connect())).success, true);
  assert.deepEqual(await create(await connect()), { success: false, error: 'TOO_MANY_ROOMS' });
});

test('接続元をヘッダーで見分ける設定では、値ごとに数え、値が無い人は別にまとめる', async () => {
  const { connect } = await serve({ roomsPerClient: 1, clientIpHeader: 'X-Test-Ip' });
  const from = async (ip?: string) => (await create(await connect(ip ? { 'x-test-ip': ip } : {}))).success;
  assert.equal(await from('203.0.113.1'), true);
  assert.equal(await from('203.0.113.1'), false);
  assert.equal(await from('203.0.113.2'), true);
  assert.equal(await from('2001:db8:1:2::1'), true);
  assert.equal(await from('2001:db8:1:2:ffff::9'), false);
  assert.equal(await from('2001:db8:1:3::1'), true);
  assert.equal(await from(), true);
  assert.equal(await from(), true);
});

test('接続元が分からない人たちにも、部屋の数の上限がある', async () => {
  const { connect } = await serve({ roomsForUnknown: 2, clientIpHeader: 'X-Test-Ip' });
  const from = async (ip?: string) => create(await connect(ip ? { 'x-test-ip': ip } : {}));
  for (const ip of [undefined, 'not-an-address']) assert.equal((await from(ip)).success, true);
  assert.deepEqual(await from('203.0.113.1, 203.0.113.2'), { success: false, error: 'TOO_MANY_ROOMS' });
  assert.equal((await from('203.0.113.1')).success, true);
});

test('部屋の数が上限に達しても、待機中と対局中の部屋は、誰もつながっていなくても閉じない', async () => {
  for (const [limit, error] of [[{ roomsPerClient: 2 }, 'TOO_MANY_ROOMS'], [{ maxRooms: 2 }, 'SERVER_BUSY']] as const) {
    const { connect, startGame } = await serve(limit);
    const match = await startGame();
    match.black.disconnect();
    match.white.disconnect();
    const host = await connect();
    const waiting = await create(host);
    host.disconnect();
    await wait(50);
    assert.deepEqual(await create(await connect()), { success: false, error });
    assert.equal((await join(await connect(), waiting.roomId, waiting.token)).color, 'black');
    assert.equal((await join(await connect(), match.room.roomId, match.room.token)).color, 'black');
  }
});

test('部屋の数が上限に達したら、決着して誰もいない部屋を、古い順に閉じて空ける', async () => {
  for (const limit of [{ roomsPerClient: 3 }, { maxRooms: 3 }]) {
    const { connect, startGame } = await serve(limit);
    const host = await connect();
    const waiting = await create(host);
    host.disconnect();
    const matches = [await startGame(), await startGame()];
    for (const { black } of matches) await black.emitWithAck('resign');
    // 2局目を先に離れる
    for (const { black, white } of [matches[1], matches[0]]) {
      black.disconnect();
      white.disconnect();
      await wait(30);
    }
    const back = async ({ roomId, token }: Entered) => (await join(await connect(), roomId, token)).success;
    assert.equal((await create(await connect())).success, true);
    assert.equal(await back(matches[1].room), false);
    assert.equal(await back(matches[0].room), true);
    assert.equal(await back(waiting), true);
    // 人がいる部屋は、決着していても閉じない
    assert.equal((await create(await connect())).success, false);
  }
});

test('部屋の数が上限に達しても、観戦者が残っている部屋は、決着していても閉じない', async () => {
  const { connect, startGame } = await serve({ maxRooms: 1 });
  const { black, white, room } = await startGame();
  const watcher = await connect();
  assert.equal((await join(watcher, room.roomId)).color, 'spectator');
  await black.emitWithAck('resign');
  black.disconnect();
  white.disconnect();
  await wait(50);
  assert.deepEqual(await create(await connect()), { success: false, error: 'SERVER_BUSY' });
  watcher.disconnect();
  await wait(50);
  assert.equal((await create(await connect())).success, true);
});

test('設定しなければ、部屋は全体で2,000まで作れる', async () => {
  const { connect } = await serve({ clientIpHeader: 'X-Test-Ip' });
  // 接続元ごとの上限（20）に掛からないよう、接続元を分ける
  const createFrom = async (i: number) => {
    const host = await connect({ 'x-test-ip': `10.0.${Math.floor(i / 20)}.1` });
    const room = await create(host);
    host.disconnect();
    return room.success;
  };
  for (let i = 0; i < 2000; i += 100) {
    const made = await Promise.all(Array.from({ length: 100 }, (_, n) => createFrom(i + n)));
    assert.ok(made.every(Boolean), `${i} 件目から`);
  }
  assert.deepEqual(await create(await connect({ 'x-test-ip': '10.1.0.1' })), { success: false, error: 'SERVER_BUSY' });
});

test('部屋を作った人が退室したら、その部屋は残った人の数に入る', async () => {
  const { connect } = await serve({ roomsPerClient: 1, clientIpHeader: 'X-Test-Ip' });
  const [a, b] = [{ 'x-test-ip': '203.0.113.1' }, { 'x-test-ip': '203.0.113.2' }];
  const host = await connect(a);
  const room = await create(host);
  const friend = await connect(b);
  await join(friend, room.roomId);
  await host.emitWithAck('leaveRoom');
  assert.equal((await create(await connect(a))).success, true);
  assert.deepEqual(await create(await connect(b)), { success: false, error: 'TOO_MANY_ROOMS' });
});

test('操作を送り続ける接続は切れる。部屋にいる人の退室は、制限を超えていても通る', async () => {
  const { connect, startGame } = await serve();
  const { black, white } = await startGame();
  const result = nextState(white);
  for (let i = 0; i < 100; i++) black.emit('resetGame', () => {});
  assert.deepEqual(await black.emitWithAck('leaveRoom'), { success: true });
  assert.equal((await result).endReason, 'left');

  const flood = await connect();
  const reason = within(new Promise<string>(resolve => flood.once('disconnect', resolve)));
  let answers = 0;
  // 切断されると、返事の無かった分にはエラーが渡る。サーバーの返事だけを数える
  for (let i = 0; i < 1000; i++) flood.timeout(1500).emit('leaveRoom', (err) => { if (!err) answers++; });
  assert.notEqual(await reason, LATE);
  assert.ok(answers <= 60);
});

test('同じ接続元からの操作と接続の数には、合計の上限がある', async () => {
  const { connect, open } = await serve();
  let answers = 0;
  const clients = await Promise.all(Array.from({ length: 15 }, () => connect()));
  for (const client of clients) {
    // 返事が来なかった分にはエラーが渡る。サーバーの返事だけを数える
    for (let i = 0; i < 60; i++) client.timeout(10_000).emit('joinRoom', 'AAAAAA', null, (err) => { if (!err) answers++; });
  }
  for (let i = 0; i < 50 && answers < 600; i++) await wait(100);
  await wait(300);
  assert.equal(answers, 600);
  // 部屋の作成も、入室と同じ合計に数える
  await assert.rejects((await connect()).emitWithAck('createRoom', 'wrestle'));

  await Promise.all(Array.from({ length: 184 }, () => connect()));
  const extra = open();
  assert.equal(await within(new Promise(resolve => {
    extra.once('connect', () => resolve('connected'));
    extra.once('connect_error', () => resolve('refused'));
  })), 'refused');
  clients[0].disconnect();
  await wait(50);
  assert.ok((await connect()).connected);
});

test('接続元が分からない人たちの操作の合計は、10倍まで受け付ける', async () => {
  const { connect } = await serve({ clientIpHeader: 'X-Test-Ip', rateWindowMs: 60_000 });
  const clients = await Promise.all(Array.from({ length: 101 }, () => connect()));
  let answers = 0;
  for (const client of clients) {
    for (let i = 0; i < 60; i++) client.timeout(10_000).emit('joinRoom', 'AAAAAA', null, (err) => { if (!err) answers++; });
  }
  for (let i = 0; i < 50 && answers < 6000; i++) await wait(100);
  await wait(300);
  assert.equal(answers, 6000);
});

test('開始前に友達が別のブラウザで入り直しても、対局者になれる', async () => {
  const { connect } = await serve();
  const host = await connect();
  const room = await create(host);
  host.disconnect();
  await wait(50);
  const friend = await connect();
  await join(friend, room.roomId);
  friend.disconnect();
  await wait(50);
  assert.equal((await join(await connect(), room.roomId)).color, 'white');
  assert.ok((await join(await connect(), room.roomId, room.token)).gameState);
});

test('開始前に席が空いたら、待っている観戦者が入り直して座れる', async () => {
  const { connect } = await serve();
  const host = await connect();
  const room = await create(host);
  host.disconnect();
  await wait(50);
  const [first, second] = [await connect(), await connect()];
  await join(first, room.roomId);
  assert.equal((await join(second, room.roomId)).color, 'spectator');
  first.disconnect();
  await wait(50);
  assert.equal((await join(second, room.roomId, WATCH_ONLY)).color, 'spectator');
  assert.equal((await join(second, room.roomId)).color, 'white');

  const back = await connect();
  assert.ok((await join(back, room.roomId, room.token)).gameState);
  assert.deepEqual(await back.emitWithAck('move', ...OPENING), { success: true });
  // 席に着いた人は、観戦の人数に入らない
  for (let i = 0; i < 20; i++) assert.equal((await join(await connect(), room.roomId)).success, true);
  const result = nextState(back);
  await second.emitWithAck('leaveRoom');
  assert.equal((await result).endReason, 'left');
});

test('観戦のままでつなぎ直した人は、席が空いていても座らない', async () => {
  const { connect } = await serve();
  const room = await create(await connect());
  const watcher = await connect();
  assert.equal((await join(watcher, room.roomId, WATCH_ONLY)).color, 'spectator');
  assert.equal((await join(await connect(), room.roomId)).color, 'white');
});

test('端末が作った合言葉で入ると、返事が届かなくても同じ席に戻れる', async () => {
  const { connect } = await serve();
  const room = await create(await connect());
  const token = '0123456789abcdef0123456789abcdef';
  const friend = await connect();
  friend.emit('joinRoom', room.roomId, token, () => {});
  await wait(50);
  friend.disconnect();
  const back = await join(await connect(), room.roomId, token);
  assert.equal(back.color, 'white');
  assert.equal(back.token, token);
  assert.ok(back.gameState);
});

test('合言葉の形が合わなければ、サーバーが作る', async () => {
  const { connect } = await serve();
  for (const token of ['abc', 'A'.repeat(32), '0'.repeat(33), '']) {
    const room = await create(await connect());
    const joined = await join(await connect(), room.roomId, token);
    assert.equal(joined.color, 'white');
    assert.notEqual(joined.token, token);
    assert.ok(joined.token!.length >= 32);
  }
});

test('同じ接続元の人が入室を送り続けても、対局と、席に戻ることは止まらない', async () => {
  const { connect, startGame } = await serve();
  const { black, white, room } = await startGame();
  const others = await Promise.all(Array.from({ length: 11 }, () => connect()));
  for (const other of others) for (let i = 0; i < 60; i++) other.emit('joinRoom', 'AAAAAA', null, () => {});
  await wait(300);
  const visitor = (await connect()).timeout(500);
  await assert.rejects(visitor.emitWithAck('joinRoom', 'AAAAAA', null));

  assert.deepEqual(await black.emitWithAck('move', ...OPENING), { success: true });
  black.disconnect();
  assert.equal((await join(await connect(), room.roomId, room.token)).color, 'black');
  assert.deepEqual(await white.emitWithAck('resign'), { success: true });
});

// 前の接続が残っているうちに次をつなぐときと、1つも無くなってからつなぐとき。回数を消してしまう壊れ方は、片方にしか出ないことがある
for (const [when, pause] of [['切れてすぐに', 0], ['間を空けて', 50]] as const) {
  test(`操作の回数は、${when}つなぎ直しても戻らない`, async () => {
    const { connect } = await serve();
    let answers = 0;
    for (let i = 0; i < 11; i++) {
      const client = await connect();
      // 切断されると、返事の無かった分にはエラーが渡る。サーバーの返事だけを数える
      for (let n = 0; n < 59; n++) client.timeout(10_000).emit('joinRoom', 'AAAAAA', null, (err) => { if (!err) answers++; });
      await client.timeout(10_000).emitWithAck('leaveRoom'); // 返事は送った順に来るので、ここまでの返事は、もう届いている
      client.disconnect();
      if (pause) await wait(pause);
    }
    assert.equal(answers, 600);
  });
}

test('操作の回数は、区切りごとに戻る', async () => {
  const { connect } = await serve({ rateWindowMs: 1000 });
  const clients = await Promise.all(Array.from({ length: 11 }, () => connect()));
  for (const client of clients) for (let n = 0; n < 59; n++) client.emit('joinRoom', 'AAAAAA', null, () => {});
  await Promise.all(clients.map(client => client.timeout(10_000).emitWithAck('leaveRoom')));
  await wait(1000);
  assert.deepEqual(await join(clients[10], 'AAAAAA'), { success: false, error: 'ROOM_NOT_FOUND' });
});

// 600回の操作が届いた後も、少し遅れて切られることは無く、次の1回で切られる
const isCutByNext = async (client: Client) => {
  await wait(200);
  assert.equal(client.connected, true);
  const reason = within(new Promise<string>(resolve => client.once('disconnect', resolve)));
  client.emit('leaveRoom', () => {});
  assert.equal(await reason, 'io server disconnect');
};

test('1つの回線の操作は、10秒に600回までは切らない', async () => {
  const { connect } = await serve();
  const client = await connect();
  await create(client);
  for (let i = 0; i < 598; i++) client.emit('move', ...OPENING, () => {});
  // 部屋にいる人の退室には、操作の回数を使い切っていても返事が来る。返事が来れば、600回目まで届いている
  assert.deepEqual(await client.timeout(10_000).emitWithAck('leaveRoom'), { success: true });
  await isCutByNext(client);
});

test('部屋にいない人が退室を繰り返しても、10秒に600回までは切らない', async () => {
  const { connect } = await serve();
  const client = await connect();
  for (let i = 0; i < 600; i++) client.emit('leaveRoom', () => {});
  await connect(); // 61回目からは返事が来ない。別の回線をつなぐ間に、先に送った600回は届いている
  await isCutByNext(client);
});

test('操作の回数の上限を超えたら、続けて届いていた次の操作から受け付けない', async () => {
  const { connect } = await serve();
  const client = await connect();
  const room = await create(client);
  for (let i = 0; i < 600; i++) client.emit('move', ...OPENING, () => {}); // 部屋の作成と合わせて601回
  // 切るのが少しでも遅れると、部屋にいる人の退室には返事が来て、席も空く
  await assert.rejects(client.timeout(10_000).emitWithAck('leaveRoom'), /disconnected/);
  assert.equal((await reopen(await connect(), room)).color, 'black');
});

test('別の画面の返事を待つ間に送った退室も、操作の回数に数える', async () => {
  const { connect, startGame } = await serve();
  const { room } = await startGame();
  const client = await connect();
  const reason = within(new Promise<string>(resolve => client.once('disconnect', resolve)));
  client.emit('returnToSeat', room.roomId, room.token!, () => {});
  for (let i = 0; i < 600; i++) client.emit('leaveRoom', () => {});
  assert.equal(await reason, 'io server disconnect');
});

test('既定では、1つの接続元は20部屋、分からない人たちは合わせて200部屋まで持てる', async () => {
  const { connect } = await serve({ clientIpHeader: 'X-Test-Ip' });
  const one = { 'x-test-ip': '203.0.113.1' };
  for (let i = 0; i < 20; i++) assert.equal((await create(await connect(one))).success, true);
  assert.deepEqual(await create(await connect(one)), { success: false, error: 'TOO_MANY_ROOMS' });

  // 分からない人は大勢いることがあるので、同時につながる数の上限も広げている
  const unknown = await Promise.all(Array.from({ length: 201 }, () => connect()));
  const made = await Promise.all(unknown.map(create));
  assert.equal(made.filter(res => res.success).length, 200);
});

test('部屋は、席に着いた時点の接続元の数に入り続ける', async () => {
  const { connect } = await serve({ roomsPerClient: 1, clientIpHeader: 'X-Test-Ip' });
  const [home, mobile] = [{ 'x-test-ip': '203.0.113.1' }, { 'x-test-ip': '203.0.113.2' }];
  const host = await connect(home);
  const room = await create(host);
  host.disconnect();
  assert.equal((await join(await connect(mobile), room.roomId, room.token)).color, 'black');
  assert.deepEqual(await create(await connect(home)), { success: false, error: 'TOO_MANY_ROOMS' });
  assert.equal((await create(await connect(mobile))).success, true);
});

test('相手の退室で部屋を引き継いで上限を超えた人は、上限に収まるまで作れない', async () => {
  const { connect } = await serve({ roomsPerClient: 2, clientIpHeader: 'X-Test-Ip' });
  const guests: Client[] = [];
  for (let i = 0; i < 3; i++) {
    const host = await connect({ 'x-test-ip': `203.0.113.${i + 10}` });
    const room = await create(host);
    guests.push(await connect({ 'x-test-ip': '203.0.113.1' }));
    await join(guests[i], room.roomId);
    await host.emitWithAck('leaveRoom');
  }
  const make = async () => (await create(await connect({ 'x-test-ip': '203.0.113.1' }))).success;
  guests[0].disconnect();
  await wait(50);
  assert.equal(await make(), false);
  guests[1].disconnect();
  await wait(50);
  assert.equal(await make(), true);
});

test('許可したサイトの画面だけが接続できる', async () => {
  const { open, connect } = await serve({ allowedOrigins: ['https://example.com', 'capacitor://localhost'] });
  for (const origin of ['https://example.com', 'capacitor://localhost']) assert.ok((await connect({ origin })).connected);
  for (const headers of [{ origin: 'https://other.example' }, undefined]) {
    const client = open(headers);
    assert.equal(await within(new Promise(resolve => {
      client.once('connect', () => resolve('connected'));
      client.once('connect_error', () => resolve('refused'));
    })), 'refused');
  }
});
