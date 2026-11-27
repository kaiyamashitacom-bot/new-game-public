// 公開の組み立ての入り口 (src/index.ts) からたどれるファイルに、開発用のログイン・手元だけの部品・Node の部品が入らない
// (STAGE3 4 章の 14、検証部 AUTH-01 の「組み立てた物を探す」の代わり。3b の公開の組み立てはまだない)。サーバー部
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src/', import.meta.url));

/** 入り口から相対の import (./ ../) をたどったファイル */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
      const p = resolve(dirname(file), m[1]);
      if (!p.startsWith(src)) continue; // 地図などのデータ (src の外)
      walk(p.endsWith('.ts') ? p : `${p}.ts`);
    }
  };
  walk(resolve(src, entry));
  return seen;
}

describe('Cloudflare の入り口 (src/worker.ts、Q10)', () => {
  it('開発用のログイン・手元だけの部品・Node の部品をたどらない', () => {
    const files = [...reachable('worker.ts')];
    const rel = files.map((f) => f.slice(src.length));
    expect(rel).toEqual(
      expect.arrayContaining(['do.ts', 'room.ts', 'store.do.ts', 'codec.web.ts', 'invite.ts']),
    );
    for (const f of rel) {
      expect(f, f).not.toMatch(/^dev\//);
      expect(f, f).not.toMatch(/\.local\.ts$/);
      expect(f, f).not.toMatch(/^(codec|store\.sqlite|ws)\.ts$/);
    }
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/from 'node:/);
  });
});

describe('公開の入り口 (src/index.ts)', () => {
  it('開発用のログイン・手元だけの部品・Node の部品をたどらない', () => {
    const files = [...reachable('index.ts')];
    const rel = files.map((f) => f.slice(src.length));
    expect(rel).toContain('room.ts');
    for (const f of rel) {
      expect(f, f).not.toMatch(/^dev\//);
      expect(f, f).not.toMatch(/\.local\.ts$/);
      expect(f, f).not.toMatch(/^(codec|store\.sqlite|ws)\.ts$/);
    }
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/from 'node:/);
  });
});
