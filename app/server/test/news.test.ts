// 朝刊 (S3-11)・年表と国境の早送り (S3-13) をサーバーの保存につなぐ。サーバー部
import { describe, expect, it } from 'vitest';
import { applyDiff, decodeDiff, type World } from '@game/sim';
import { gunzipSync } from 'node:zlib';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('朝刊と年表 (S3-11・S3-13)', () => {
  it('閉じて 1 時間 → 開くと朝刊 1 号 (保存もする)・年表・早送りの国境', { timeout: 120_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 5,
      allowClaim: true,
    });
    r.open();
    const me = r.world.countries.find((c) => c && c.alive)!.id;
    const join = () => {
      const c = new FakeConn();
      const h = r.connect(c, { remoteAddress: '127.0.0.1' });
      h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'あきら' }));
      return { c, h, send: (m: unknown) => h.onMessage(JSON.stringify(m)) };
    };
    const a = join();
    a.send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 3);
    expect(a.c.of('newspaper')).toHaveLength(0); // はじめては朝刊なし
    const closedAt = r.world.tick;
    a.h.onClose();
    time.advance(3600 * 1000); // 現実 1 時間 = ゲーム 30 日
    const b = join();
    const np = b.c.last('newspaper')!;
    expect(np.editions).toHaveLength(1);
    expect(np.editions[0]).toMatchObject({ nation: me, from: closedAt, kind: 'daily' });
    expect(np.editions[0].to).toBe(r.world.tick);
    expect(store.listArchive('edition', me, 0, r.world.tick)).toHaveLength(1);
    // 古い朝刊・年表
    b.send({ type: 'history', what: 'editions' });
    expect(b.c.last('history')!.editions).toHaveLength(1);
    b.send({ type: 'history', what: 'world' });
    expect(Array.isArray(b.c.last('history')!.years)).toBe(true);
    b.send({ type: 'history', what: 'nation' });
    expect(b.c.last('history')!.what).toBe('nation');
    // 早送り: 起点の写し + 日ごとの差分を重ねると、いまの持ち主になる
    const today = Math.floor(r.world.tick / 24);
    b.send({ type: 'history', what: 'owners', from: 0, to: today });
    const o = b.c.last('history')!.owners!;
    expect(o.base).not.toBeNull();
    expect(o.days.length).toBeGreaterThan(0);
    const raw = gunzipSync(o.base!.data);
    let owners: Uint16Array = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2).slice();
    for (const d of o.diffs) owners = applyDiff(owners, decodeDiff(d.data));
    // 今日の 0 時のあとに変わったマスは、まだ差分に入っていない: 今日の 0 時の持ち主と比べる
    const now = r.world.map.hex.owner;
    let diff = 0;
    for (let i = 0; i < now.length; i++) if (owners[i] !== now[i]) diff++;
    expect(diff).toBeLessThan(50);
  });
});
