// S3-01・S3-04・S3-05・S3-06: 本物の WebSocket で 2 つのブラウザが同じ世界に入る / 霧 / 断る / 開発用のログイン
import { createServer, type Server } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chunkOf, type World } from '@game/sim';
import { MS_PER_TICK } from '../src/clock';
import { devLogin } from '../src/dev/devLogin';
import { nodeCodec } from '../src/codec';
import { Fog } from '../src/fog';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { decodeFrame } from '../src/wire';
import { acceptWebSocket } from '../src/ws';
import type { ServerMsg } from '../src/protocol';
import { FakeTime, realWorld } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

let server: Server;
let room: WorldRoom;
let time: FakeTime;
let url = '';

beforeAll(async () => {
  time = new FakeTime();
  room = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store: new MemoryStore(),
    auth: devLogin(),
    makeWorld,
    seed: 3,
    allowClaim: true,
  });
  room.open();
  server = createServer();
  server.on('upgrade', (req, socket) => {
    const remoteAddress = req.socket.remoteAddress ?? '';
    acceptWebSocket(req, socket, (conn) => room.connect(conn, { remoteAddress }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const a = server.address();
  url = `ws://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/ws`;
}, 120_000);
afterAll(() => {
  room.crash();
  server.close();
});

/** ブラウザのふり (Node の WebSocket) */
class Client {
  ws: WebSocket;
  msgs: ServerMsg[] = [];
  bytes = 0;
  private waiters: { pred: (m: ServerMsg) => boolean; res: (m: ServerMsg) => void }[] = [];
  opened: Promise<void>;
  constructor() {
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.opened = new Promise((r) => this.ws.addEventListener('open', () => r()));
    this.ws.addEventListener('message', async (ev) => {
      this.bytes += (ev.data as ArrayBuffer).byteLength;
      const m = (await decodeFrame(ev.data as ArrayBuffer)) as ServerMsg;
      this.msgs.push(m);
      this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.res(m), false) : true));
    });
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  wait<T extends ServerMsg['type']>(
    type: T,
    pred: (m: Extract<ServerMsg, { type: T }>) => boolean = () => true,
  ): Promise<Extract<ServerMsg, { type: T }>> {
    const hit = this.msgs.find((m) => m.type === type && pred(m as Extract<ServerMsg, { type: T }>));
    if (hit) return Promise.resolve(hit as Extract<ServerMsg, { type: T }>);
    return new Promise((res) =>
      this.waiters.push({
        pred: (m) => m.type === type && pred(m as Extract<ServerMsg, { type: T }>),
        res: res as (m: ServerMsg) => void,
      }),
    );
  }
  clear() {
    this.msgs = [];
  }
  async login(name: string, lastTick = -1) {
    await this.opened;
    this.send({ type: 'hello', version: 1, lastTick, devName: name });
    return this.wait('welcome');
  }
}
const settle = () => new Promise((r) => setTimeout(r, 150));

describe('2 つのブラウザが同じ世界に', () => {
  it('入って、片方の命令がもう片方に見える', { timeout: 60_000 }, async () => {
    const a = new Client();
    const b = new Client();
    const wa = await a.login('あきら');
    const wb = await b.login('ゆう');
    expect(wa.country).toBe(0);
    expect(wb.tick).toBe(wa.tick);
    const map = await a.wait('map');
    expect(map.fields.terrain.length).toBe(room.world.map.capacity * 1024);
    // A がもとからある国を選ぶ → B の国の一覧で「人が遊んでいる」になる
    const pick = room.world.countries.find((c) => c && c.alive)!;
    a.send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: pick.id });
    const ack = await a.wait('ack', (m) => m.id === 1);
    expect(ack.tick).toBe(room.world.tick);
    // 同じ国は B は選べない
    b.send({ type: 'command', id: 9, cmd: { kind: 'setPlayer', isPlayer: true }, country: pick.id });
    expect((await b.wait('reject', (m) => m.id === 9)).code).toBe('taken');
    b.clear();
    time.advance(MS_PER_TICK);
    const cv = await b.wait('countries');
    expect(cv.countries.find((c) => c.id === pick.id)!.isPlayer).toBe(true);
    // A の部隊を動かす → A の画面に進む道
    const u = [...room.world.units.values()].find((x) => x.country === pick.id && !x.atSea)!;
    a.send({ type: 'view', chunkIds: [chunkOf(u.hex)], hexPx: 20 });
    a.send({ type: 'command', id: 2, cmd: { kind: 'hold', unitIds: [u.id] } });
    await a.wait('ack', (m) => m.id === 2);
    // B が A の部隊を動かそうとしたら断る
    b.send({ type: 'command', id: 3, cmd: { kind: 'hold', unitIds: [u.id] } });
    expect((await b.wait('reject', (m) => m.id === 3)).code).toBe('noCountry');
    const other = room.world.countries.find((c) => c && c.alive && c.id !== pick.id)!;
    b.send({ type: 'command', id: 4, cmd: { kind: 'setPlayer', isPlayer: true }, country: other.id });
    await b.wait('ack', (m) => m.id === 4);
    b.send({ type: 'command', id: 5, cmd: { kind: 'hold', unitIds: [u.id] } });
    expect((await b.wait('reject', (m) => m.id === 5)).code).toBe('notYourUnit');
    time.advance(MS_PER_TICK);
    await settle();
    expect(room.world.units.get(u.id)!.order.kind).toBe('hold');
    a.ws.close();
    b.ws.close();
    await settle();
  });

  it('多すぎる命令は断る (1 秒に 20)', { timeout: 30_000 }, async () => {
    const a = new Client();
    await a.login('あきら');
    for (let i = 0; i < 25; i++)
      a.send({
        type: 'command',
        id: 100 + i,
        cmd: { kind: 'renameCountry', name: `国${i}`, color: 0x336699 },
      });
    const r = await a.wait('reject', (m) => m.code === 'tooMany');
    expect(r.id).toBeGreaterThanOrEqual(120);
    a.ws.close();
    await settle();
  });

  it('つなぎ直し: 120 刻み以内なら差分だけ、それより前なら地図を丸ごと', { timeout: 60_000 }, async () => {
    const a = new Client();
    const w1 = await a.login('あきら');
    a.ws.close();
    await settle();
    time.advance(MS_PER_TICK * 20); // 閉じている間 (だれもいない → 10 分ごと。20 刻みでは起きない。1 回で追いつくのは MAX_TICKS_PER_WAKE = 20 まで)
    const b = new Client();
    const w2 = await b.login('あきら', w1.tick);
    expect(w2.tick).toBe(w1.tick + 20);
    expect(w2.resume).toBe(true);
    await settle();
    expect(b.msgs.some((m) => m.type === 'map')).toBe(false);
    b.ws.close();
    await settle();
    const c = new Client();
    const w3 = await c.login('あきら', w1.tick - 200);
    expect(w3.resume).toBe(false);
    await c.wait('map');
    c.ws.close();
    await settle();
  });
});

describe('霧をサーバーで (S3-06)', () => {
  it('霧の中の敵の部隊は送らない・ほかの国の帳簿は送らない', { timeout: 60_000 }, async () => {
    const a = new Client();
    await a.login('きり');
    const w = room.world;
    const taken = new Set([...w.countries].filter((c) => c && c.isPlayer).map((c) => c.id));
    const me = w.countries.find((c) => c && c.alive && !taken.has(c.id))!.id;
    a.send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    await a.wait('ack');
    time.advance(MS_PER_TICK);
    // 世界ぜんぶの区画を見ている (いちばん大きな見え方でも霧は効く)
    const all = [...w.map.chunks.keys()];
    a.clear();
    a.send({ type: 'view', chunkIds: all.slice(0, 64), hexPx: 20 });
    for (let k = 64; k < all.length; k += 64)
      a.send({ type: 'view', chunkIds: all.slice(k, k + 64), hexPx: 20 });
    await settle();
    const got = a.msgs
      .filter((m) => m.type === 'units')
      .flatMap((m) => (m as Extract<ServerMsg, { type: 'units' }>).units);
    const foreign = got.filter((u) => u.country !== me);
    const mine = got.filter((u) => u.country === me);
    const allForeign = [...w.units.values()].filter((u) => u.country !== me).length;
    expect(mine.length).toBeGreaterThan(0);
    expect(foreign.length).toBeLessThan(allForeign / 4); // ほとんどの敵は霧の中
    // 送った部隊 = 霧の答えで見える部隊 (ちょうど同じ。霧の中は 0 件。検証部 V2)
    const fog = new Fog(w, me);
    const sent = new Set(got.map((u) => u.id));
    for (const u of w.units.values())
      if (u.country !== me) expect(sent.has(u.id), `部隊 ${u.id}`).toBe(fog.seesUnit(u));
    // 見えている敵にも兵力・結束は付けない (戦場の相手でなければ)
    for (const u of foreign) expect(u.strength).toBeUndefined();
    // 帳簿は自分の国の分だけ
    for (const m of a.msgs.filter((x) => x.type === 'ledger'))
      expect((m as { ledger: { country: number } }).ledger.country).toBe(me);
    a.ws.close();
    await settle();
  });
});

describe('開発用のログイン (S3-05)', () => {
  it('localhost でなければ断る', () => {
    const auth = devLogin();
    expect(auth.authenticate({ devName: 'あ' }, { remoteAddress: '192.168.1.5' })).toHaveProperty('reject');
    expect(auth.authenticate({ devName: 'あ' }, { remoteAddress: '127.0.0.1' })).toEqual({
      player: 'dev:あ',
    });
    expect(devLogin({ lan: true }).authenticate({ devName: 'あ' }, { remoteAddress: '192.168.1.5' })).toEqual(
      { player: 'dev:あ' },
    );
    expect(
      devLogin({ lan: true }).authenticate({ devName: 'あ' }, { remoteAddress: '8.8.8.8' }),
    ).toHaveProperty('reject');
    expect(auth.authenticate({ devName: '   ' }, { remoteAddress: '127.0.0.1' })).toHaveProperty('reject');
  });

  it('ログインの差し口がない部屋は hello を断る', () => {
    const t = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: t,
      alarm: t,
      store: new MemoryStore(),
      makeWorld,
      seed: 3,
    });
    r.open();
    const sent: Uint8Array[] = [];
    let closed = false;
    const h = r.connect(
      { send: (f) => sent.push(f), close: () => (closed = true) },
      { remoteAddress: '127.0.0.1' },
    );
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'あ' }));
    expect(closed).toBe(true);
    r.crash();
  });

  it('置き場所に左右されない部分 (room・fog・views・wire・protocol・plan・gift・clock) は node: を読まない (検証部 V1)', () => {
    const dir = fileURLToPath(new URL('../src/', import.meta.url));
    for (const f of [
      'room.ts',
      'fog.ts',
      'views.ts',
      'wire.ts',
      'protocol.ts',
      'plan.ts',
      'gift.ts',
      'clock.ts',
      'ports.ts',
    ])
      expect(readFileSync(dir + f, 'utf8'), f).not.toMatch(/from 'node:/);
  });

  it('開発用のログインは main.local.ts からだけ読む (置き場所に左右されない部分に入っていない)', () => {
    const dir = fileURLToPath(new URL('../src/', import.meta.url));
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.ts') || f === 'main.local.ts') continue;
      expect(readFileSync(dir + f, 'utf8'), f).not.toMatch(/dev\/devLogin|from '\.\/dev/);
    }
  });
});
