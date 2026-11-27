// 帯を DO の中で作る (Cloudflare): 組み立てに入れた帯のデータ (strips.data.ts) が今のファイルと同じで、
// 手元 (ファイルから) と同じ帯ができる。入り口 (worker.ts) の出どころの確かめと画面のファイル。サーバー部
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { stateHash, type World } from '@game/sim';
import { makeGrow } from '../src/strips';
import { localGrow } from '../src/strips.local';
import { STRIP_FILES } from '../src/strips.data';
import worker, { originAllowed } from '../src/worker';
import { realWorld } from './helpers';
// @ts-expect-error 型のない手元の道具 (.mjs)
import { stripsSource } from '../../scripts/embed-strips.mjs';

vi.mock('../../packages/data/world/map.bin.gz', () => ({ default: new ArrayBuffer(0) }));

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('帯のデータ (Cloudflare の組み立て)', () => {
  it('strips.data.ts は今の帯のファイルと同じ (違えば node scripts/embed-strips.mjs)', () => {
    const file = readFileSync(fileURLToPath(new URL('../src/strips.data.ts', import.meta.url)), 'utf8');
    expect(file).toBe(stripsSource());
  });

  it('組み立てに入れたデータから、手元と同じ帯ができる', { timeout: 60_000 }, () => {
    const files = new Map(
      Object.entries(STRIP_FILES).map(([f, b]) => {
        const raw = Buffer.from(b, 'base64');
        return [f, new Uint8Array(f.endsWith('.gz') ? gunzipSync(raw) : raw)];
      }),
    );
    const a = makeWorld(2);
    const b = makeWorld(2);
    expect(makeGrow((f) => files.get(f))(1, a)).toBeNull();
    expect(
      localGrow(fileURLToPath(new URL('../../packages/data/world/strips/', import.meta.url)))(1, b),
    ).toBeNull();
    expect(a.map.width).toBeGreaterThan(makeWorld(2).map.width);
    expect(stateHash(a)).toBe(stateHash(b));
  });
});

describe('入り口 (worker.ts)', () => {
  it('同じ出どころと Origin のない要求はよい。ほかは ALLOWED_ORIGINS にある物だけ', () => {
    const self = 'https://stormring.example.workers.dev';
    expect(originAllowed(self, '', self)).toBe(true);
    expect(originAllowed(null, '', self)).toBe(true);
    expect(originAllowed('https://evil.example', '', self)).toBe(false);
    expect(originAllowed('https://evil.example', 'https://a.example', self)).toBe(false);
    expect(originAllowed('https://a.example', 'https://b.example, https://a.example', self)).toBe(true);
  });

  it('/ws・/health は世界の DO へ、ほかは画面のファイルへ。ほかの出どころの /ws は断る', async () => {
    const hit: string[] = [];
    const env = {
      WORLD: {
        idFromName: (n: string) => n,
        get: () => ({
          fetch: async (r: Request) => (hit.push(`do ${new URL(r.url).pathname}`), new Response('do')),
        }),
      },
      ASSETS: {
        fetch: async (r: Request) => (hit.push(`assets ${new URL(r.url).pathname}`), new Response('page')),
      },
    };
    const base = 'https://stormring.example.workers.dev';
    await worker.fetch(new Request(`${base}/`), env);
    await worker.fetch(new Request(`${base}/health`), env);
    await worker.fetch(new Request(`${base}/ws`, { headers: { origin: base } }), env);
    const bad = await worker.fetch(
      new Request(`${base}/ws`, { headers: { origin: 'https://evil.example' } }),
      env,
    );
    expect(bad.status).toBe(403);
    expect(hit).toEqual(['assets /', 'do /health', 'do /ws']);
  });
});
