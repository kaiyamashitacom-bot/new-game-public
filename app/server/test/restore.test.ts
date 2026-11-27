// 管理する人の道具: まるごとの写しから戻す (確かめに同じ番号を 2 回。戻した刻みより後の命令は消える)。サーバー部
import { describe, expect, it } from 'vitest';
import { stateHash, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('写しから戻す', () => {
  it('確かめの番号が違えば断る。戻すと時計も合わせ、立ち上げ直しても同じ', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const opts = {
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 6,
      admins: ['かんり'],
      allowClaim: true,
    };
    const r = new WorldRoom(opts);
    r.open();
    const h0 = stateHash(r.world);
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' });
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 30);
    expect(r.world.tick).toBeGreaterThanOrEqual(29);
    send({ type: 'admin', op: 'snapshots' });
    const list = c.last('adminState')!.snapshots!;
    const first = list.at(-1)!;
    expect(first.tick).toBe(0);
    send({ type: 'admin', op: 'restore', id: first.id, confirm: first.id + 1 });
    expect(c.last('error')?.message).toMatch(/確かめ/);
    expect(r.world.tick).toBeGreaterThan(0);
    c.msgs = [];
    send({ type: 'admin', op: 'restore', id: first.id, confirm: first.id });
    expect(r.world.tick).toBe(0);
    expect(stateHash(r.world)).toBe(h0);
    expect(store.commandsFrom(0)).toHaveLength(0); // 戻した刻みより後の命令は消えた
    expect(c.last('welcome')).toMatchObject({ tick: 0 });
    expect(store.serverLog().some((e) => e.kind === 'restored')).toBe(true);
    // 時計は戻した刻みから進む
    time.advance(5000 * 10);
    expect(r.world.tick).toBeGreaterThanOrEqual(9);
    expect(r.world.tick).toBeLessThanOrEqual(11);
    const tick = r.world.tick;
    const hash = stateHash(r.world);
    r.close();
    const r2 = new WorldRoom(opts);
    r2.open();
    expect(r2.halted).toBeNull();
    expect(r2.world.tick).toBe(tick);
    expect(stateHash(r2.world)).toBe(hash);
  });
});
