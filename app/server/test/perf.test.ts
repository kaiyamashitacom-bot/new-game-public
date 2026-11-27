// STAGE3 4 章の 5・S3-06 の目安: 8 人が同じ世界で、1 刻みの送りが 1 人 20 KB 以内、8 国ぶんの視界が 1 刻み 3 ms 以内
import { describe, expect, it } from 'vitest';
import { chunkOf, type World } from '@game/sim';
import { MS_PER_TICK } from '../src/clock';
import { Fog } from '../src/fog';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('8 人の重さ', () => {
  it('8 人がつないで 48 刻み: 1 人 1 刻みの送りが 20 KB 以内', { timeout: 120_000 }, () => {
    const time = new FakeTime();
    const room = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 5,
      allowClaim: true,
    });
    room.open();
    const w = room.world;
    const picks = w.countries.filter((c) => c && c.alive).slice(0, 8);
    const conns = picks.map((c, i) => {
      const conn = new FakeConn();
      const h = room.connect(conn, { remoteAddress: '127.0.0.1' });
      h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: `p${i}` }));
      h.onMessage(
        JSON.stringify({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: c.id }),
      );
      // スマホで寄ったときの 3×2 区画 (首都のまわり)
      const cc = chunkOf(c.capital);
      const view = [cc, cc + 1, cc - 1, cc + 40, cc + 41, cc + 39].filter((id) => w.map.chunks.has(id));
      h.onMessage(JSON.stringify({ type: 'view', chunkIds: view, hexPx: 20 }));
      return conn;
    });
    time.advance(MS_PER_TICK * 2);
    const start = conns.map((c) => c.bytes);
    const t0 = performance.now();
    for (let i = 0; i < 48; i++) time.advance(MS_PER_TICK);
    const ms = (performance.now() - t0) / 48;
    const perTick = conns.map((c, i) => (c.bytes - start[i]) / 48);
    console.log(
      `1 刻み ${ms.toFixed(1)} ms (計算 + 8 人への送り)、1 人 1 刻み 最大 ${Math.max(...perTick).toFixed(0)} B`,
    );
    for (const b of perTick) expect(b).toBeLessThan(20 * 1024);
    room.crash();
  });

  it(
    '8 国ぶんの視界の作り直しが 1 刻み 3 ms 以内 (PC の目安。ゆとりを見て 6 ms で落とす)',
    { timeout: 120_000 },
    () => {
      const w = makeWorld(5);
      const fogs = w.countries
        .filter((c) => c && c.alive)
        .slice(0, 8)
        .map((c) => new Fog(w, c.id));
      const t0 = performance.now();
      for (let k = 0; k < 20; k++) {
        w.tick++; // 刻みが変わったことにする (町・建物の出どころを毎回数え直す)
        for (const f of fogs) f.recompute();
      }
      const ms = (performance.now() - t0) / 20;
      console.log(`8 国の視界 ${ms.toFixed(2)} ms / 刻み`);
      expect(ms).toBeLessThan(6);
    },
  );
});
