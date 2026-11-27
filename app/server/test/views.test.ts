// 画面へ送る物を作っても世界 (指紋) が変わらない・建国したての国にも留守と開拓の欄が届く (検証部 H1)。サーバー部
import { describe, expect, it } from 'vitest';
import { stateHash, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('画面へ送る物 (検証部 H1)', () => {
  it('留守と開拓の欄が届き、送っても指紋は変わらず、作り直しも合う', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const opts = {
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 8,
      allowClaim: true,
    };
    const r = new WorldRoom(opts);
    r.open();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'けんしょう' }));
    h.onMessage(
      JSON.stringify({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me }),
    );
    time.advance(5000 * 30);
    // 留守の命令を出していない国にも awayState (世界には入れない)
    const away = c.last('awayState') as unknown as {
      nation: number;
      state: { policy: string; armies: unknown[] };
    };
    expect(away).toMatchObject({ nation: me, state: { policy: 'defend', armies: [] } });
    expect(r.world.stage3?.nations[me]).toBeUndefined();
    // 帳簿に自動の開拓・研究所・作業所・灰燼弾の欄 (Worker と同じ)
    const lg = c.last('ledger')!.ledger as Record<string, unknown>;
    expect(lg.auto).toMatchObject({ on: false });
    expect(lg.labs).toBeDefined();
    expect(lg.workshops).toBeDefined();
    expect(lg.wmd).toMatchObject({ count: 0 });
    expect(c.last('countries')!.countries.every((x) => typeof x.wmd === 'number')).toBe(true); // Worker と同じ欄
    // 段階 2b の知らせと問い合わせ (Worker と同じ形)
    const hash0 = stateHash(r.world);
    const unit = [...r.world.units.values()].find((u) => u.country === me)!;
    h.onMessage(JSON.stringify({ type: 'research', open: true }));
    h.onMessage(JSON.stringify({ type: 'refitOptions', unitIds: [unit.id] }));
    h.onMessage(JSON.stringify({ type: 'wmdCheck', carrier: unit.id, target: unit.hex }));
    h.onMessage(JSON.stringify({ type: 'designPreview', node: 'x', alloc: {} }));
    expect(c.last('research')).toMatchObject({ type: 'research' });
    expect(Array.isArray(c.last('research')!.designs)).toBe(true);
    expect(c.last('refitOptions')).toMatchObject({ unitIds: [unit.id] });
    expect(c.last('wmdCheck')!.reason).toBeTruthy();
    expect(c.of('error')).toHaveLength(0);
    if (r.world.depots) expect(c.last('depots')!.items.length).toBeGreaterThan(0);
    if (r.world.b2) expect(c.last('naval')).toBeDefined();
    expect(stateHash(r.world)).toBe(hash0); // 問い合わせで世界は変わらない
    // 送り直しても指紋は変わらない
    const hash = stateHash(r.world);
    const d = new FakeConn();
    d.msgs = [];
    r.connect(d, { remoteAddress: '127.0.0.1' }).onMessage(
      JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'けんしょう' }),
    );
    expect(d.last('ledger')).toBeDefined();
    expect(stateHash(r.world)).toBe(hash);
    // もう少し進めて落ちる → 作り直しが いまの写しと合う (halted にならない)
    time.advance(5000 * 60);
    const tick = r.world.tick;
    const h2 = stateHash(r.world);
    r.crash();
    const r2 = new WorldRoom(opts);
    r2.open();
    expect(r2.halted).toBeNull();
    if (r2.world.tick === tick) expect(stateHash(r2.world)).toBe(h2);
  });
});
