// 地図の広がり (S3-12): 管理する人が帯を足す → つないでいる人に地図を送り直す → 保存から戻しても同じ。サーバー部
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hexAt, isLandHex, stateHash, type World } from '@game/sim';
import { localGrow } from '../src/strips.local';
import { nodeCodec } from '../src/codec';
import { NO_GROWTH, WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const dir = new URL('../../packages/data/world/strips/', import.meta.url);
const meta = JSON.parse(readFileSync(fileURLToPath(new URL('dawn_meta.json', dir)), 'utf8')) as {
  layers: string[];
  strips: { n: number; file: string; width: number; height: number; landHexes: number }[];
};
const grow = localGrow(fileURLToPath(dir));

describe('地図の広がり (S3-12)', () => {
  it('帯を足すと地図を送り直し、保存から戻しても同じ (暁の大陸 1 本目)', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const opts = {
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 3,
      admins: ['かんり'],
      grow,
    };
    const r = new WorldRoom(opts);
    r.open();
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' }));
    time.advance(5000 * 30);
    const width0 = r.world.map.width;
    const land0 = r.world.map.chunks.size;
    const owner0 = Uint8Array.from(r.world.map.hex.owner);
    const v0 = r.world.mapVersion;
    c.msgs = [];
    // ふつうの人は断る
    const d = new FakeConn();
    const hd = r.connect(d, { remoteAddress: '127.0.0.1' });
    hd.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'ふつう' }));
    hd.onMessage(JSON.stringify({ type: 'admin', op: 'growMap' }));
    expect(d.last('error')?.message).toMatch(/管理/);
    expect(r.world.map.width).toBe(width0);
    h.onMessage(JSON.stringify({ type: 'admin', op: 'status' }));
    expect(c.last('adminState')).toMatchObject({ paused: false, growth: { strips: 0, pending: false } });
    d.msgs = [];
    h.onMessage(JSON.stringify({ type: 'admin', op: 'growMap' }));
    const w = r.world;
    expect(w.map.width).toBe(width0 + 100);
    expect(w.map.chunks.size).toBe(land0 + 4 * w.map.rows);
    expect(w.mapVersion).toBe(v0 + 1);
    expect(owner0.every((o, i) => w.map.hex.owner[i] === o)).toBe(true); // もとのマスの持ち主はそのまま
    expect(c.last('adminState')!.growth).toMatchObject({ strips: 1, pending: false });
    expect(c.last('welcome')).toMatchObject({ mapVersion: v0 + 1, resume: false });
    expect(c.last('map')).toMatchObject({ reason: 'grow' });
    expect(c.last('map')!.chunks.length).toBe(w.map.chunks.size);
    expect(d.last('map')).toMatchObject({ reason: 'grow' }); // ほかの人にも送り直す
    expect(c.of('serverLog').some((m) => m.entries.some((e) => e.kind === 'mapGrown'))).toBe(true);
    expect(w.log.at(-1)!.kind).toBe('mapGrown');
    // 帯はもとの列 950 (東の嵐の岸) から。陸の数は世界づくり部の数と同じ
    let land = 0;
    for (let x = 950; x < 1050; x++)
      for (let y = 0; y < w.map.height; y++) if (isLandHex(w, hexAt(w.map, x, y))) land++;
    expect(land).toBe(meta.strips[0].landHexes);
    // 帯 2・3 本目: 帯の国 (オルセン古王国・ティラナ首長国) が世界の次の番号で来る
    const n0 = w.countries.length;
    h.onMessage(JSON.stringify({ type: 'admin', op: 'growMap' }));
    const orsen = w.countries[n0];
    expect(orsen).toMatchObject({ name: 'オルセン古王国', alive: true, isPlayer: false });
    expect(w.map.hex.owner[orsen.capital]).toBe(n0);
    expect([...w.units.values()].filter((u) => u.country === n0).length).toBeGreaterThan(0);
    expect([...w.map.hex.building].some((b, i) => b && w.map.hex.owner[i] === n0)).toBe(true); // 帯 2 の工場など
    const ownedBy = (id: number) => {
      let k = 0;
      for (let i = 0; i < w.map.hex.owner.length; i++) if (w.map.hex.owner[i] === id) k++;
      return k;
    };
    const o2 = ownedBy(n0);
    h.onMessage(JSON.stringify({ type: 'admin', op: 'growMap' }));
    expect(w.countries[n0 + 1]).toMatchObject({ name: 'ティラナ首長国', alive: true });
    // 11/13「スタートは NPC も小さい国から」(世界づくり部 HANDOFF_DEV 14 章): オルセンは首都のある帯 2 の 60 マスだけで、
    // 帯 3 の土地・空港はない (前は帯 3 の土地が加わり、空港 2 つが帯 3 にあった)
    expect(ownedBy(n0)).toBe(o2);
    expect(o2).toBe(60);
    expect(w.bigBuildings.some((b) => b.key === 'airport' && w.map.hex.owner[b.hex] === n0)).toBe(false);
    expect(w.map.width).toBe(width0 + 300);
    expect(c.last('adminState')!.growth.strips).toBe(3);
    // 少し進めて、保存から戻す
    time.advance(5000 * 40);
    const tick = w.tick;
    const hash = stateHash(w);
    r.close();
    const r2 = new WorldRoom({ ...opts, store });
    r2.open();
    expect(r2.world.tick).toBe(tick);
    expect(r2.world.map.width).toBe(width0 + 300);
    expect(stateHash(r2.world)).toBe(hash);
  });
  it('帯の作り方 (grow) を渡さない世界は広がらない (世界の拡張をなくした 11/16)', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 3,
      admins: ['かんり'],
    });
    r.open();
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' }));
    const width0 = r.world.map.width;
    // 7 日ごとの条件の確かめをまたぐ
    time.advance(5000 * 24 * 8);
    h.onMessage(JSON.stringify({ type: 'admin', op: 'growMap' }));
    expect(c.last('error')?.message).toBe(NO_GROWTH);
    expect(r.world.map.width).toBe(width0);
    expect(c.last('adminState')).toMatchObject({ growth: { strips: 0, pending: false, held: true } });
    r.crash();
  });
});
