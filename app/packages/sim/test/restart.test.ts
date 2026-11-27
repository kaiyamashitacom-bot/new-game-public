// 段階 3a: 滅んだあとの再開 (S3-12) と人どうしの建国 (S3-09)。サーバー部
import { describe, expect, it } from 'vitest';
import { TECH_NODES, b2, hexAt, newEraWaiting, newResearch, step, type CommandEnvelope, type World } from '../src/index';
import { CATCH_UP_FROM_TICKS, RESTART_WAIT_TICKS, fixFreshNewEra } from '../src/away/restart';
import { testWorld } from './helpers';

let seq = 1;
const env = (country: number, cmd: unknown): CommandEnvelope =>
  ({ country, seq: seq++, cmd }) as CommandEnvelope;
const found = (country: number, hex: number, color: number, name = 'アルファ国') =>
  env(country, { kind: 'foundCountry', capitalHex: hex, name, color, capitalName: '新都' });

/** 横 6 区画。列 60〜139 を無主地にする (国 1 は西、国 2 は東) */
function openWorld(): World {
  const w = testWorld({ cols: 6, split: 140 });
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 60; x < 140; x++) {
      const h = hexAt(w.map, x, y);
      hx.owner[h] = 0;
      hx.controller[h] = 0;
    }
  return w;
}

describe('人どうしの建国 (S3-09)', () => {
  it('同じ刻みにとなりを選ぶと、通し番号の小さいほうが建国し、もう片方は理由つきで断られる', () => {
    const w = openWorld();
    const n0 = w.countries.length;
    const r = step(w, [
      found(0, hexAt(w.map, 100, 25), 0x2050c0, 'ベータ国'),
      found(0, hexAt(w.map, 90, 25), 0xc03020),
    ]);
    expect(w.countries.length).toBe(n0 + 1);
    expect(w.countries[n0].capital).toBe(hexAt(w.map, 100, 25));
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].reason).toMatch(/近くに新しい国ができました/);
  });

  it('建国の保護中の国の国境から 10 マス以上', () => {
    const w = openWorld();
    step(w, [found(0, hexAt(w.map, 75, 25), 0x2050c0, 'ベータ国')]);
    const b = w.countries.length - 1;
    // 保護中の国が東へ広がっていた所 (新しい首都から 7 マス)
    for (let y = 20; y < 30; y++) w.map.hex.owner[hexAt(w.map, 112, y)] = b;
    for (let y = 20; y < 30; y++) w.map.hex.controller[hexAt(w.map, 112, y)] = b;
    const r = step(w, [found(0, hexAt(w.map, 119, 25), 0xc03020)]);
    expect(r.rejected[0]?.reason).toMatch(/保護中の国の国境/);
  });
});

describe('滅んだあとの再開 (S3-12)', () => {
  const extra = TECH_NODES.filter((n) => !n.start && !n.fork)
    .slice(0, 6)
    .map((n) => n.key);
  // 渡すのは段の低い順に半分 (11/17)。同じ段は済んだ順
  const TIER = new Map(TECH_NODES.map((n) => [n.key, n.tier ?? 0]));
  const byTier = extra.map((k, i) => ({ k, i })).sort((a, b) => TIER.get(a.k)! - TIER.get(b.k)! || a.i - b.i).map((x) => x.k);
  const given = byTier.slice(0, 3);
  const kept = byTier.slice(3);

  function fallen(): World {
    const w = openWorld();
    const c = w.countries[1];
    c.research = newResearch();
    c.research.done.push(...extra);
    c.alive = false;
    w.log.push({ tick: w.tick, kind: 'countryDefeated', countries: [1, 2], hex: c.capital, text: '' });
    return w;
  }

  it('滅んでから 12 か月は再開できない。そのあと建国すると研究の半分を持ち越す', () => {
    const w = fallen();
    const r = step(w, [found(1, hexAt(w.map, 100, 25), 0x2050c0)]);
    expect(r.rejected[0]?.reason).toMatch(/再開まで あと/);
    w.tick += RESTART_WAIT_TICKS;
    const r2 = step(w, [found(1, hexAt(w.map, 100, 25), 0x2050c0)]);
    expect(r2.rejected).toEqual([]);
    const n = w.countries[w.countries.length - 1];
    expect(n.capital).toBe(hexAt(w.map, 100, 25));
    for (const k of given) expect(n.research!.done).toContain(k);
    for (const k of kept) expect(n.research!.done).not.toContain(k);
  });

  it('コンピューターの国を引き継いでも持ち越す (図面は全部)', () => {
    const w = fallen();
    w.countries[2].isPlayer = false;
    b2(w).designs.push({ id: 1, country: 1 } as never);
    w.tick += RESTART_WAIT_TICKS;
    const r = step(w, [env(1, { kind: 'takeOverCountry', country: 2 })]);
    expect(r.rejected).toEqual([]);
    expect(w.countries[2].isPlayer).toBe(true);
    expect(w.countries[2].research!.done).toEqual(expect.arrayContaining(given));
    expect(w.b2!.designs[0].country).toBe(2);
  });

  it('追いつきの手当て: 世界が 5 年をこえたら、建国の時に「世界のふつうの研究」の半分をもらう', () => {
    const w = openWorld();
    const ai = w.countries[2];
    ai.isPlayer = false;
    ai.research = newResearch();
    ai.research.done.push(...extra);
    w.tick = CATCH_UP_FROM_TICKS;
    step(w, [found(0, hexAt(w.map, 100, 25), 0x2050c0)]);
    const n = w.countries[w.countries.length - 1];
    expect(n.research!.done).toEqual(expect.arrayContaining(given));
    for (const k of kept) expect(n.research!.done).not.toContain(k);
  });

  it('追いつきの手当てで新時代には届かない: 全部を終えた国の半分でも、隠しの時代の節は渡さず、建国したての国は新時代を待たない (11/17)', () => {
    const w = openWorld();
    const ai = w.countries[2];
    ai.isPlayer = false;
    ai.research = newResearch();
    // 本筋を全部終えてから足された節・隠しの時代の節を終えた国 (本番のコンピューターの国の形)
    const main = TECH_NODES.filter((n) => !n.start && !n.hidden && !n.extra).map((n) => n.key);
    const hidden = TECH_NODES.filter((n) => n.hidden).map((n) => n.key);
    const ext = TECH_NODES.filter((n) => !n.start && !n.hidden && n.extra).map((n) => n.key);
    ai.research.done.push(...main, ...hidden, ...ext);
    w.tick = CATCH_UP_FROM_TICKS;
    step(w, [found(0, hexAt(w.map, 100, 25), 0x2050c0)]);
    const n = w.countries[w.countries.length - 1];
    for (const k of hidden) expect(n.research!.done).not.toContain(k);
    expect(newEraWaiting(n)).toBe(false);
    expect(n.research!.newEra).toBeFalsy();
    expect(w.log.some((e) => e.kind === 'newEra' && e.countries[0] === n.id)).toBe(false);
  });

  it('版 28 の更新の日: 建国したてで新時代に届いていた人の国の研究を戻し、その記録も消す (ほかの国は触らない)', () => {
    const w = openWorld();
    const ai = w.countries[2];
    ai.isPlayer = false;
    ai.research = newResearch();
    const main = TECH_NODES.filter((n) => !n.start && !n.hidden && !n.extra).map((n) => n.key);
    const hidden = TECH_NODES.filter((n) => n.hidden).map((n) => n.key);
    ai.research.done.push(...main, ...hidden);
    ai.research.newEra = true;
    w.tick = CATCH_UP_FROM_TICKS;
    step(w, [found(0, hexAt(w.map, 100, 25), 0x2050c0)]);
    const n = w.countries[w.countries.length - 1];
    // 直しの前の形を作る (全部 + 新時代 + 記録)
    n.research!.done.push(...main.filter((k) => !n.research!.done.includes(k)), ...hidden);
    n.research!.newEra = true;
    w.log.push({ tick: w.tick, kind: 'newEra', countries: [n.id], hex: n.capital, text: 'x' } as never);
    const logLen = w.log.length;
    const aiDone = ai.research.done.length;
    expect(fixFreshNewEra(w)).toEqual([n.id]);
    expect(n.research!.newEra).toBeFalsy();
    for (const k of hidden) expect(n.research!.done).not.toContain(k);
    expect(newEraWaiting(n)).toBe(false);
    expect(w.log.length).toBe(logLen - 1);
    expect(ai.research.newEra).toBe(true); // コンピューターの国はそのまま
    expect(ai.research.done.length).toBe(aiDone);
  });
});
