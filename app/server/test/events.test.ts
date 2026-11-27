// 時刻の決まった出来事で早く起きる (nextEventTick)・書き込みを減らす (meta を毎回書かない、いまの写しは 10 分ごと)。サーバー部
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { nextEventTick } from '../src/events';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('早く起きる・書き込みを減らす', () => {
  it('だれもいない間も、保護の終わりの刻みに起きる', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const make = (seed: number) => {
      const w = makeWorld(seed);
      w.countries.find((x) => x && x.alive)!.protectedUntilTick = 50;
      return w;
    };
    const r = new WorldRoom({ codec: nodeCodec, clock: time, alarm: time, store, makeWorld: make, seed: 7 });
    r.open();
    expect(nextEventTick(r.world)).toBe(50);
    // だれもいない: ふつうは 10 分後 (120 刻み) に起きるが、保護の終わり (刻み 50) に起きる
    expect(time.nextAt! - time.now()).toBe(50 * 5000);
    time.advance(50 * 5000);
    expect(r.world.tick).toBe(50);
  });

  it('つないでいる間、meta を毎刻み書かない・いまの写しは 120 刻みごと', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    let metaWrites = 0;
    const set = store.setMeta.bind(store);
    store.setMeta = (k, v) => {
      metaWrites++;
      set(k, v);
    };
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 7,
      allowClaim: true,
    });
    r.open();
    const conn = new FakeConn();
    const h = r.connect(conn, { remoteAddress: '127.0.0.1' });
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'あきら' }));
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    metaWrites = 0;
    for (let k = 0; k < 10; k++)
      h.onMessage(
        JSON.stringify({ type: 'command', id: k, cmd: { kind: 'setPlayer', isPlayer: true }, country: me }),
      );
    time.advance(5000 * 240);
    expect(r.world.tick).toBeGreaterThanOrEqual(239);
    expect(metaWrites).toBeLessThan(40); // 前は 1 刻み 1 回 + 命令 1 つ 1 回 (250 回ほど)
    const days = [...store.snaps.values()].filter((s) => s.kind === 'day');
    expect(days).toHaveLength(1);
    expect(days[0].tick % 120).toBe(0);
    // 通し番号は落ちても戻らない (先に取った番号から)
    const seq = Number(store.getMeta('nextSeq'));
    expect(seq).toBeGreaterThan(Math.max(...[...store.cmds.keys()]));
  });
});
