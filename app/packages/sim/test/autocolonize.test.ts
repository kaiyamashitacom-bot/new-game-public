// S2-34 自動の開拓の済んだ形 (小さな世界で)
import { describe, expect, it } from 'vitest';
import { TERRAIN, found as F } from '@game/data';
import {
  autoColonizeView,
  avoidHex,
  canColonize,
  colonizeCandidates,
  colonizeScore,
  stateHash,
  step,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

/** 国 1 は列 0〜9、列 10〜44 は無主地、国 2 は列 45〜 */
function world(): World {
  const w = testWorld();
  for (let y = 0; y < w.map.height; y++)
    for (let x = 10; x < 45; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.owner[h] = 0;
      w.map.hex.controller[h] = 0;
    }
  for (let y = 0; y < w.map.height; y++)
    for (let x = 45; x < 50; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.owner[h] = 2;
      w.map.hex.controller[h] = 2;
    }
  for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 100_000_000;
  return w;
}
const auto = (w: World, cmd: Record<string, unknown> = {}) =>
  step(w, [{ country: 1, seq: 1, cmd: { kind: 'setAutoColonize', on: true, ...cmd } as never }]).rejected;
// 古い記録は消える (11/19 logprune) ので、刻みごとの記録を集めておく
const seenLog = new WeakMap<World, World['log']>();
const days = (w: World, n: number) => {
  const seen = seenLog.get(w) ?? [];
  seenLog.set(w, seen);
  for (let t = 0; t < 24 * n; t++) seen.push(...step(w).log);
};
const jobs = (w: World, c = 1) =>
  w.buildJobs.filter((j) => j.country === c && j.what === 'colonize').map((j) => j.hex);

describe('S2-34 自動の開拓', () => {
  it('(1) 入れた国が 10 日で決まった順にマスを取り、同じ命令なら同じ指紋', () => {
    const run = () => {
      const w = world();
      w.countries[2].isPlayer = true;
      expect(auto(w, { slots: 2 })).toEqual([]);
      days(w, 10);
      return { w, h: stateHash(w) };
    };
    const a = run();
    const taken = [...a.w.buildJobs.filter((j) => j.what === 'colonize')].length;
    let owned = 0;
    for (let y = 0; y < a.w.map.height; y++)
      for (let x = 10; x < 45; x++) if (a.w.map.hex.owner[hexAt(a.w.map, x, y)] === 1) owned++;
    expect(taken + owned).toBeGreaterThanOrEqual(4);
    expect(seenLog.get(a.w)!.some((e) => e.kind === 'autoColonize')).toBe(true);
    expect(run().h).toBe(a.h);
  });

  it('(2) 方針で取るマスが変わる: 資源は産地を先に、方向は目印に向かう', () => {
    const w = world();
    const dep = hexAt(w.map, 10, 17); // 首都から 15 マス以内の国境のとなり
    w.map.hex.deposit[dep] = 1 | (2 << 3); // 鉄の産地
    const top = (p: 'round' | 'resource' | 'toward', mark = -1) => colonizeCandidates(w, 1, p, mark)[0].hex;
    expect(top('resource')).toBe(dep);
    expect(top('round')).not.toBe(dep);
    const mark = hexAt(w.map, 10, 1);
    // 方向: 目印 (北のはし) に近いマスが先 (丸くは首都の近く)
    const t = top('toward', mark);
    expect(Math.floor((t % 1024) / 25)).toBeLessThan(Math.floor((top('round') % 1024) / 25) + 1);
    expect(colonizeScore(w, 1, t, 'toward', mark)).toBeGreaterThan(
      colonizeScore(w, 1, top('round'), 'toward', mark),
    );
    // 平地は山より高い
    const m = hexAt(w.map, 10, 20);
    const before = colonizeScore(w, 1, m, 'round');
    w.map.hex.terrain[m] = TERRAIN.mountain;
    expect(colonizeScore(w, 1, m, 'round')).toBe(before - 60);
  });

  it('(3) 予備のお金・収支・借金・枠いっぱいで止まり、理由が返る (11/13: 枠待ちの建物の工事では止まらない)', () => {
    const w = world();
    auto(w, { reserve: { kind: 'fixed', money: 1_000_000 } });
    days(w, 1);
    expect(autoColonizeView(w, 1).status).toBe('reserve');
    auto(w, { reserve: { kind: 'days30' }, slots: 1 });
    days(w, 1);
    expect(jobs(w)).toHaveLength(1);
    days(w, 1);
    expect(autoColonizeView(w, 1).status).toBe('slots');
    w.buildJobs.push({ ...w.buildJobs[0], id: 999, what: 'building', key: 'armsFactory', paid: false });
    auto(w, { slots: 2 });
    days(w, 1);
    expect(autoColonizeView(w, 1).status).not.toBe('queue');
    w.buildJobs = w.buildJobs.filter((j) => j.id !== 999);
    auto(w, { slots: 10 }); // 枠に空きがある状態で借金を見る
    w.countries[1].stock.money = -1000;
    days(w, 1);
    expect(autoColonizeView(w, 1).status).toBe('debt');
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'setAutoColonize', on: false } as never }]);
    days(w, 1);
    expect(autoColonizeView(w, 1).status).toBe('off');
  });

  it('(4) 戦争中の相手の 5 マス以内・ほかの国の 2 マス以内・候補地のまわりは取らない (手なら取れる)', () => {
    const w = world();
    const nearEnemy = hexAt(w.map, 41, 10); // 国 2 (列 45〜) から 4 マス
    const near2 = hexAt(w.map, 43, 10);
    expect(avoidHex(w, 1, nearEnemy)).toBe(false);
    expect(avoidHex(w, 1, near2)).toBe(true);
    setWar(w, 1, 2);
    for (const x of w.wars) x.startTick = -1_000_000;
    expect(avoidHex(w, 1, nearEnemy)).toBe(true);
    const w2 = world();
    w2.map.hex.zone[hexAt(w2.map, 20, 12)] = 3; // まだ誰も建国していない候補地
    expect(avoidHex(w2, 1, hexAt(w2.map, 10, 12))).toBe(true);
    expect(canColonize(w2, 1, hexAt(w2.map, 10, 12)).ok).toBe(true); // 手なら取れる
    // 決まりを外した島 (found.json walkClaimFreeIslands) と同じ陸のまとまりなら避けない (11/17)
    const keep = F.walkClaimFreeIslands;
    (F as { walkClaimFreeIslands: number[][] }).walkClaimFreeIslands = [[10, 12]];
    try {
      expect(avoidHex(w2, 1, hexAt(w2.map, 10, 12))).toBe(false);
    } finally {
      (F as { walkClaimFreeIslands: number[][] }).walkClaimFreeIslands = keep;
    }
  });

  it('(5) 手で開拓した数と合わせて 1 日 2 マスを超えない', () => {
    const w = world();
    expect(auto(w, { slots: 2 })).toEqual([]); // 建設力 2
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'colonize', hex: hexAt(w.map, 10, 12) } }]);
    days(w, 1);
    expect(jobs(w)).toHaveLength(2);
  });

  it('(6) 部隊がいなくても都市・町から 15 マス以内は手でも取れ、16 マス目からは部隊が要る', () => {
    const w = world();
    for (let x = 10; x < 18; x++) {
      const h = hexAt(w.map, x, 12);
      w.map.hex.owner[h] = 1;
      w.map.hex.controller[h] = 1;
    }
    const far = hexAt(w.map, 18, 12); // 首都 (2, 12) から 16
    expect(canColonize(w, 1, hexAt(w.map, 16, 13)).ok).toBe(true); // 首都から 15 マス以内、部隊なし
    expect(canColonize(w, 1, far).reason).toContain('部隊');
    addUnit(w, 1, 'infantry', hexAt(w.map, 17, 12));
    expect(canColonize(w, 1, far).ok).toBe(true);
  });

  it('(7) コンピューターの国は部隊を動かさずに 1 日 2 マスまで広がる (11/13、前は 1)', () => {
    const w = world();
    const c2 = w.countries[2];
    c2.isPlayer = false;
    w.map.hex.site[hexAt(w.map, 46, 12)] = 1; // 国境の近くに国 2 の町
    const u = addUnit(w, 2, 'infantry', c2.capital);
    days(w, 3);
    expect(jobs(w, 2).length + 0).toBeGreaterThanOrEqual(1);
    expect(jobs(w, 2).length).toBeLessThanOrEqual(6);
    expect(u.order.kind).not.toBe('move');
  });

  it('G2: 収支がマイナスなだけでは止めず、赤字でお金が 180 日もたないときに止める (建国したての国は動く)', () => {
    const run = (money: number) => {
      const w = world();
      const c = w.countries[1];
      auto(w);
      for (let t = 0; t < 24; t++) {
        // 1 日の収支 −2 (建国したての国の目安) を保つ
        c.ledger.in.money = 0;
        c.ledger.out.money = 2000;
        c.stock.money = money;
        step(w);
      }
      return { jobs: jobs(w).length, view: autoColonizeView(w, 1) };
    };
    const ok = run(5_000_000); // お金 5,000: 赤字 2 で 2,500 日もつ
    expect(ok.jobs).toBeGreaterThan(0);
    const low = run(300_000); // お金 300: 180 日 × 2 = 360 に届かない
    expect(low.jobs).toBe(0);
    expect(low.view.status).toBe('deficit');
    expect(low.view.moneyDays).toBe(150);
  });
});
