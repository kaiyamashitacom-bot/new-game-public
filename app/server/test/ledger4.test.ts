// サーバーの世界の帳簿の飛び地・きょう取った数 (中身 b3421fe、画面 c87fb01) と、相場のパネル (S4-11、Worker と同じ形)。
// どれも世界を変えずに作る (指紋が変わらない)。サーバー部
import { describe, expect, it } from 'vitest';
import { stateHash, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('帳簿の飛び地・きょう取った数と相場 (サーバーの世界)', () => {
  it('Worker と同じ欄を送り、世界は変えない', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 7,
      allowClaim: true,
      admins: ['かんり'],
    });
    r.open();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' });
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 2);
    r.world.countries[me].exclave = [123, 456];
    time.advance(5000 * 3); // 国の中身 (帳簿ほか) は 3 刻みに 1 回作る (11/18 OWN_EVERY_TICKS)
    const lg = c.last('ledger')!.ledger as { exclave?: number[]; walkClaim?: { count: number; cap: number } };
    expect(lg.exclave).toEqual([123, 456]);
    expect(lg.walkClaim).toMatchObject({ count: expect.any(Number), cap: expect.any(Number) });
    // 相場: 開いたら送る (開発用の指標は管理する人だけ)。世界は変えない
    const hadMarket = r.world.market !== undefined;
    const hash = stateHash(r.world);
    send({ type: 'market', open: true, dev: true });
    const mk = c.last('market')!;
    expect(mk.view).toMatchObject({ country: me });
    expect(r.world.market !== undefined).toBe(hadMarket);
    expect(stateHash(r.world)).toBe(hash);
    const n = c.of('market').length;
    send({ type: 'market', open: false });
    time.advance(5000 * 3);
    expect(c.of('market').length).toBe(n); // 閉じたら送らない
    r.crash();
  });
});
