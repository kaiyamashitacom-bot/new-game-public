// 画面 3 代目の頼み (11/12 18:2x): infra の wall・tracePlan・国のない人に player 0 を送らない・建国の下見
import { describe, expect, it } from 'vitest';
import { stage2Tables } from '@game/data';
import { chunkOf, neighbor, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('聞くだけの知らせ', () => {
  it('player 0 は送らない・wall が付く・tracePlan と建国の下見が返る', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 4,
      allowClaim: true,
    });
    r.open();
    const conn = new FakeConn();
    const h = r.connect(conn, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'が' });
    expect(conn.of('player')).toHaveLength(0);
    expect(conn.of('bigBuildings')).toHaveLength(1);
    // 建国の下見
    const site = r.world.foundingSites[0];
    send({ type: 'foundCheck', hex: site.hex });
    const fc = conn.last('foundCheck')!;
    if (fc.ok) expect(fc.look).toHaveProperty('danger');
    // もとからある国を選ぶ → 首都のとなりに防壁を 2 つ並べる
    const c = r.world.countries.find((x) => x && x.alive)!;
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: c.id });
    const wall = stage2Tables.forts.find((f) => f.key === 'wall')!.id;
    const a = neighbor(r.world.map, c.capital, 0);
    const b = neighbor(r.world.map, a, 0);
    r.world.map.hex.fort[a] = wall;
    r.world.map.hex.fort[b] = wall;
    r.world.map.hex.controller[a] = c.id;
    r.world.map.hex.controller[b] = c.id;
    send({ type: 'view', chunkIds: [chunkOf(a)], hexPx: 20 });
    const inf = conn.last('infra')!;
    const k = inf.chunkIds.indexOf(chunkOf(a));
    expect(inf.wall[k * 625 + (a % 1024)] & 1).toBe(1); // 方向 0 のとなり (b) も防壁
    // なぞった並びの見積もり
    send({ type: 'tracePlan', mode: 'road', hexes: [c.capital, b], line: true, pace: 'normal' });
    const tp = conn.last('tracePlan') as unknown as { hexes: number[]; ok: boolean; count: number };
    expect(tp.hexes[0]).toBe(c.capital);
    expect(tp.hexes.length).toBeGreaterThanOrEqual(3);
    // マスの建てられる物: 自国の都市・町なら地名と遷都の可否 (place) が付く (11/16「まず欄がないらしい」: 前はサーバーで抜けていた)
    send({ type: 'buildCheck', hex: c.capital });
    type BO = { place?: { name: string; site: number; isCapital: boolean; moveBlock: string | null } };
    // buildOptions は送る知らせの型の表にない (worker と同じ形の答え) ので、名前を文字で引く
    const lastBO = () => (conn.last as (t: string) => unknown)('buildOptions') as BO;
    const cap = lastBO();
    expect(cap.place?.isCapital).toBe(true);
    expect(cap.place?.name).toBeTruthy();
    const hx = r.world.map.hex;
    let town = -1;
    for (let h = 0; h < hx.site.length && town < 0; h++)
      if (hx.site[h] && hx.owner[h] === c.id && h !== c.capital) town = h;
    if (town >= 0) {
      send({ type: 'buildCheck', hex: town });
      const t = lastBO();
      expect(t.place?.isCapital).toBe(false);
      expect(t.place?.name).toBeTruthy();
    }
    // 自国でないマスには付かない
    send({ type: 'buildCheck', hex: r.world.foundingSites[0].hex });
    expect(lastBO().place).toBeUndefined();
    r.crash();
  });
});
