// Q10 Cloudflare の作りかえ: 自前のバイト列の写し (pack)、DO の SQLite の保存 (圧縮はあとから)、起動を 30 秒に収める作り直し、
// DO (寝る形の WebSocket・アラーム) の起動。どれも手元の Node で確かめる (Cloudflare に置くのはユーザー)。サーバー部
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { stateHash, step, type World } from '@game/sim';
import { decodeWorld as nodeDecode } from '../src/codec';
import { gunzipAsync, gzipAsync, webCodec } from '../src/codec.web';
import { packValue, packWorld, unpackValue, unpackWorld } from '../src/pack';
import { WorldRoom } from '../src/room';
import { DoStore, PART_BYTES } from '../src/store.do';
import { MS_PER_TICK } from '../src/clock';
import { fakeDoStorage } from './doSql';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

vi.mock('../../packages/data/world/map.bin.gz', () => {
  const b = readFileSync(fileURLToPath(new URL('../../packages/data/world/map.bin.gz', import.meta.url)));
  return { default: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('自前のバイト列 (pack)', () => {
  it('型付き配列・Map・Set・undefined・NaN・-0 をそのまま戻す', () => {
    const v = {
      a: new Uint16Array([1, 2, 65535]),
      b: new Float64Array([0.5, -0]),
      m: new Map<unknown, unknown>([
        [1, { x: undefined }],
        ['k', new Set([1, 'z'])],
      ]),
      n: [NaN, Infinity, -Infinity, -0, null, undefined],
      s: 'あ',
      i: new Int32Array(new Int32Array([7, 8, 9]).buffer, 4, 2),
    };
    const back = unpackValue(packValue(v)) as typeof v;
    expect(back).toEqual(v);
    expect(Object.is(back.n[3], -0)).toBe(true);
    expect('x' in (back.m.get(1) as object)).toBe(true);
    expect([...back.i]).toEqual([8, 9]);
  });

  it('世界: 指紋が同じで、そのあと進めても同じ。手元の Codec も読める', () => {
    const w = makeWorld(5);
    const t0 = performance.now();
    const bytes = packWorld(w);
    const t1 = performance.now();
    const back = unpackWorld(bytes);
    const t2 = performance.now();
    console.log(`pack ${bytes.length} バイト ${Math.round(t1 - t0)} ms、unpack ${Math.round(t2 - t1)} ms`);
    expect(stateHash(back)).toBe(stateHash(w));
    expect(stateHash(nodeDecode(bytes))).toBe(stateHash(w));
    for (let i = 0; i < 3; i++) {
      step(w, []);
      step(back, []);
    }
    expect(stateHash(back)).toBe(stateHash(w));
  });

  it('CompressionStream の gzip は行き来できる', async () => {
    const b = new Uint8Array(100_000).map((_, i) => i % 7);
    const z = await gzipAsync(b);
    expect(z.length).toBeLessThan(b.length / 10);
    expect(await gunzipAsync(z)).toEqual(b);
  });
});

const said: string[] = [];
function doRoom(storage: ReturnType<typeof fakeDoStorage>, time: FakeTime, replayLimit?: number) {
  const store = new DoStore(storage);
  const r = new WorldRoom({
    codec: webCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 5,
    replayLimit,
    log: (t) => said.push(t),
  });
  return { store, r };
}

describe('DO の SQLite の保存 (store.do)', () => {
  it(
    '写しは分けて書き、あとで gzip にする。圧縮した写しは warm してから読む。起動し直すと同じ世界',
    { timeout: 90_000 },
    async () => {
      const storage = fakeDoStorage();
      const time = new FakeTime();
      const a = doRoom(storage, time);
      a.r.open();
      const c = new FakeConn();
      a.r
        .connect(c, { remoteAddress: '127.0.0.1' })
        .onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'くも' }));
      time.advance(MS_PER_TICK * 5);
      // 圧縮していない写しは 1 MB ずつ
      const parts = storage.db.prepare('SELECT COUNT(*) AS n FROM snapshot_parts WHERE id = 1').get() as {
        n: number;
      };
      expect(parts.n).toBeGreaterThanOrEqual(1);
      await a.store.idle();
      const enc = storage.db.prepare('SELECT enc, size FROM snapshots ORDER BY id').all() as {
        enc: number;
        size: number;
      }[];
      expect(enc.every((x) => x.enc === 1 && x.size < PART_BYTES)).toBe(true); // みな gzip になった (1 行)
      expect(c.of('welcome')).toHaveLength(1);
      expect(c.last('error')).toBeUndefined();
      const hash = stateHash(a.r.world);
      const tick = a.r.world.tick;
      a.r.close();
      await a.store.idle();
      // 起動し直す: warm しないと読めない
      const b = doRoom(storage, time);
      expect(() => b.r.open()).toThrow(/圧縮したまま/);
      const b2 = doRoom(storage, time);
      await b2.store.warmForOpen();
      b2.r.open();
      b2.store.clearWarm();
      expect(b2.r.world.tick).toBe(tick);
      expect(stateHash(b2.r.world)).toBe(hash);
      expect(b2.r.halted).toBeNull();
      b2.r.crash();
    },
  );

  it(
    '起動を 30 秒に収める: まるごとの写しから遠ければ、いまの写しから作り直す',
    { timeout: 120_000 },
    async () => {
      const storage = fakeDoStorage();
      const time = new FakeTime();
      const a = doRoom(storage, time, 10);
      a.r.open();
      const c = new FakeConn();
      a.r
        .connect(c, { remoteAddress: '127.0.0.1' })
        .onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'くも' }));
      time.advance(MS_PER_TICK * 125); // いまの写し (120 刻み目) ができる
      const tick = a.r.world.tick;
      const hash = stateHash(a.r.world);
      a.r.crash(); // 落ちる (いまの写しは 120、命令はそのあとも)
      await a.store.idle();
      const b = doRoom(storage, time, 10);
      await b.store.warmForOpen();
      const t0 = performance.now();
      b.r.open();
      time.advance(1);
      const ms = performance.now() - t0;
      console.log(`起動の作り直し ${Math.round(ms)} ms (刻み ${b.r.world.tick})`);
      expect(said.at(-1)).toMatch(/いまの写しから/);
      expect(b.r.world.tick).toBe(tick);
      expect(stateHash(b.r.world)).toBe(hash);
      expect(ms).toBeLessThan(30_000);
      b.r.crash();
    },
  );
});

describe('DO (do.ts)', () => {
  it('起動: 新しい世界を作り、だれもいなければ DO のアラームで起きる', { timeout: 120_000 }, async () => {
    const { WorldDO } = await import('../src/do');
    const storage = fakeDoStorage();
    let started: Promise<unknown> = Promise.resolve();
    const ctx = {
      storage,
      blockConcurrencyWhile: <T>(fn: () => Promise<T>) => (started = fn()) as Promise<T>,
      acceptWebSocket: () => {},
      getWebSockets: () => [],
    };
    const d = new WorldDO(ctx, { SEED: '5', ADMIN_LABEL: 'かんり' });
    await started;
    expect(d.room.world.tick).toBe(0);
    expect(d.startMs).toBeLessThan(30_000);
    expect(storage.alarmAt).toBeGreaterThan(Date.now()); // だれもいない: アラーム
    const health = (await (await d.fetch(new Request('http://x/health'))).json()) as { tick: number };
    expect(health.tick).toBe(0);
    d.room.crash();
    await d.store.idle();
  });
});

describe('毎日の作り直し (11/19 ユーザー「毎日午前10時にサーバーを再起動させる」)', () => {
  it(
    '/restart: 写しを書いてつなぎを閉じ、1 秒あとのアラームを置いて DO を作り直す。Worker の scheduled はそこへ送る',
    { timeout: 120_000 },
    async () => {
      const { WorldDO } = await import('../src/do');
      const storage = fakeDoStorage();
      let started: Promise<unknown> = Promise.resolve();
      let aborted = '';
      const ctx = {
        storage,
        blockConcurrencyWhile: <T>(fn: () => Promise<T>) => (started = fn()) as Promise<T>,
        acceptWebSocket: () => {},
        getWebSockets: () => [],
        abort: (r?: string) => {
          aborted = r ?? '?';
        },
      };
      const d = new WorldDO(ctx, { SEED: '5', ADMIN_LABEL: 'かんり' });
      await started;
      const r = (await (
        await d.fetch(new Request('https://stormring.internal/restart', { method: 'POST' }))
      ).json()) as {
        restarted: number;
      };
      expect(r.restarted).toBe(d.room.world.tick);
      expect(storage.alarmAt).toBeGreaterThan(Date.now() - 1000);
      expect(storage.alarmAt).toBeLessThanOrEqual(Date.now() + 1500);
      await new Promise((ok) => setTimeout(ok, 10));
      expect(aborted).toBe('毎日の作り直し');
      await d.store.idle();
      // Worker の決まった時刻の呼び出し → 世界の DO の /restart
      const worker = (await import('../src/worker')).default;
      const seen: string[] = [];
      const { restartDay } = await import('../src/worker');
      const d0 = Date.UTC(2026, 10, 20, 1); // 11/20 10 時 (日本時間)
      const DAYMS = 86_400_000;
      expect(restartDay(d0)).not.toBe(restartDay(d0 + DAYMS)); // 2 日に 1 回 (ユーザー「2日に1回でいいよ」)
      expect(restartDay(d0)).toBe(restartDay(d0 + 2 * DAYMS));
      const on = restartDay(d0) ? d0 : d0 + DAYMS;
      const env = {
        WORLD: {
          idFromName: (n: string) => n,
          get: () => ({
            fetch: async (q: Request) => (seen.push(new URL(q.url).pathname), new Response('{}')),
          }),
        },
      };
      await worker.scheduled({ scheduledTime: on + DAYMS }, env); // 作り直さない日
      expect(seen).toEqual([]);
      await worker.scheduled({ scheduledTime: on }, env);
      expect(seen).toEqual(['/restart']);
      // 外からの /restart は画面のファイルへ (DO へは渡さない)
      const viaFetch: string[] = [];
      await worker.fetch(new Request('https://x/restart'), {
        WORLD: {
          idFromName: (n: string) => n,
          get: () => ({ fetch: async () => (viaFetch.push('do'), new Response('')) }),
        },
        ASSETS: { fetch: async () => (viaFetch.push('assets'), new Response('')) },
      });
      expect(viaFetch).toEqual(['assets']);
    },
  );
});

describe('世界の作り直し (WORLD_RESET、ユーザーの決定 11/13)', () => {
  it(
    '同じ番号なら消さない。大きい番号で全部消して新しい世界と招待。古い版 (小さい番号) では消さない',
    { timeout: 180_000 },
    async () => {
      const { WorldDO, RESET_KEY } = await import('../src/do');
      const storage = fakeDoStorage();
      const logs: string[] = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((t: unknown) => void logs.push(String(t)));
      const boot = async (WORLD_RESET: string) => {
        let started: Promise<unknown> = Promise.resolve();
        const ctx = {
          storage,
          blockConcurrencyWhile: <T>(fn: () => Promise<T>) => (started = fn()) as Promise<T>,
          acceptWebSocket: () => {},
          getWebSockets: () => [],
        };
        logs.length = 0;
        const d = new WorldDO(ctx, { SEED: '5', ADMIN_LABEL: 'かんり', ADMIN_INVITE: '1', WORLD_RESET });
        await started;
        d.room.crash();
        await d.store.idle();
        return d;
      };
      try {
        // はじめて (保存に番号がない): 消さずに番号を書くだけ
        let d = await boot('1');
        expect(d.store.getMeta(RESET_KEY)).toBe('1');
        expect(logs.some((t) => t.includes('#invite=inv_'))).toBe(true);
        expect(logs.some((t) => t.includes('作り直した'))).toBe(false);
        d.store.setMeta('marker', 'まえの世界');
        // 同じ番号で寝て起きる: 消さない、招待も作り直さない
        d = await boot('1');
        expect(d.store.getMeta('marker')).toBe('まえの世界');
        expect(logs.some((t) => t.includes('#invite='))).toBe(false);
        // 大きい番号: 全部消して新しい世界・新しい招待
        d = await boot('2');
        expect(d.store.getMeta('marker')).toBeUndefined();
        expect(d.store.getMeta(RESET_KEY)).toBe('2');
        expect(d.room.world.tick).toBe(0);
        expect(logs).toContain('世界を作り直した (WORLD_RESET=2)');
        expect(logs.some((t) => t.includes('#invite=inv_'))).toBe(true);
        // 置き直した直後の古い版 (小さい番号) が起きても消さない
        d.store.setMeta('marker', 'あたらしい世界');
        d = await boot('1');
        expect(d.store.getMeta('marker')).toBe('あたらしい世界');
        expect(d.store.getMeta(RESET_KEY)).toBe('2');
        // 今までの世界 (番号を書く前の保存) に番号が入っても消さない
        storage.db.prepare('DELETE FROM meta WHERE key = ?').run(RESET_KEY);
        d = await boot('3');
        expect(d.store.getMeta('marker')).toBe('あたらしい世界');
        expect(d.store.getMeta(RESET_KEY)).toBe('3');
      } finally {
        spy.mockRestore();
      }
    },
  );
});
