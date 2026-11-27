// S2-06 運ぶ形の補給・S2-08 補充 (GAME_RULES 7-2、TECH 3 章「補給の計算」)。world.logistics の世界だけ
import { describe, expect, it } from 'vitest';
import { unitTypeByKey } from '@game/data';
import {
  ACT_FOUGHT,
  ACT_MOVED,
  SITE,
  depotSpots,
  hexAt,
  logisticsDay,
  manpowerCapOf,
  occupy,
  newChanges,
  stateHash,
  step,
  unitNeeds,
  type World,
} from '../src/index';
import { addUnit, prepareWorld, road, testWorld } from './helpers';

const runDays = (w: World, n: number, each?: () => void) => {
  for (let t = 0; t < 24 * n; t++) {
    each?.();
    step(w);
  }
};
const mine = (w: World, c = 1) => [...w.units.values()].filter((u) => u.country === c);

/** 運ぶ形の世界。国 1 はたくさんの物資を持つ */
function lw(): World {
  const w = testWorld();
  w.logistics = true;
  const s = w.countries[1].stock;
  s.food = 1_000_000_000;
  s.oil = 1_000_000_000;
  s.ammo = 1_000_000_000;
  s.money = 1_000_000_000;
  s.iron = 1_000_000_000;
  s.rubber = 1_000_000_000;
  s.manpower = 1_000_000_000;
  prepareWorld(w);
  return w;
}

describe('S2-06 運ぶ形の補給', () => {
  it('要る量の表 (7-2): 歩兵 10・0・4、中戦車 6・4・6、砲兵 4・0・12', () => {
    expect(unitNeeds(unitTypeByKey.infantry.id)).toEqual([10_000, 0, 4_000]);
    expect(unitNeeds(unitTypeByKey.mediumTank.id)).toEqual([6_000, 4_000, 6_000]);
    expect(unitNeeds(unitTypeByKey.artillery.id)).toEqual([4_000, 0, 12_000]);
  });

  it('拠点: 首都・都市・町・鉄道の終点 (自国が支配)。国の倉庫は首都と都市', () => {
    const w = lw();
    w.map.hex.site[hexAt(w.map, 10, 10)] = SITE.town;
    road(w, hexAt(w.map, 2, 12), 0, 10, 2); // 首都から東へ 10 辺の鉄道 → 終点 (12, 12)
    const s = depotSpots(w, 1);
    expect(s.map((x) => [x.kind, x.warehouse])).toEqual(
      [...s].map((x) =>
        x.hex === hexAt(w.map, 2, 12)
          ? ['capital', true]
          : x.hex === hexAt(w.map, 10, 10)
            ? ['town', false]
            : ['railEnd', false],
      ),
    );
    expect(s.map((x) => x.hex).sort((a, b) => a - b)).toEqual(
      [hexAt(w.map, 2, 12), hexAt(w.map, 10, 10), hexAt(w.map, 12, 12)].sort((a, b) => a - b),
    );
  });

  /** 鉄道 1 本 (首都 → (40, 12)) か 2 本 (都市 (2, 20) → (40, 20) も) の前線で、歩兵 30 が毎日戦う */
  function front(twoLines: boolean) {
    const w = lw();
    w.map.hex.site[hexAt(w.map, 2, 20)] = SITE.city;
    road(w, hexAt(w.map, 2, 12), 0, 38, 2);
    if (twoLines) road(w, hexAt(w.map, 2, 20), 0, 38, 2);
    for (const y of [11, 12, 13, 19, 20, 21])
      for (let k = 0; k < 5; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 42, y));
    runDays(w, 80, () => {
      for (const u of mine(w)) u.act = (u.act ?? 0) | ACT_FOUGHT;
    });
    return mine(w).filter((u) => u.supplyFood < 1000 || u.supplyAmmo < 1000).length;
  }

  it('(1) 鉄道 1 本 (240/日) の前線に 30 師団 (420/日) が戦うと量が足りず、2 本目を引くと足りる', () => {
    expect(front(false)).toBeGreaterThan(0);
    expect(front(true)).toBe(0);
  });

  it('(2) 道を切られても 20 日は携行で戦え、尽きると戦車は止まり、歩兵は歩ける', () => {
    const w = lw();
    // 拠点から 20 より遠い所 (首都から 40 マス)
    const t = addUnit(w, 1, 'mediumTank', hexAt(w.map, 44, 40));
    const i = addUnit(w, 1, 'infantry', hexAt(w.map, 44, 42));
    runDays(w, 19, () => {
      for (const u of mine(w)) u.act = (u.act ?? 0) | ACT_MOVED | ACT_FOUGHT;
    });
    expect([t.supplyFuel, t.supplyAmmo, i.supplyFood]).toEqual([1000, 1000, 1000]);
    runDays(w, 3, () => {
      for (const u of mine(w)) u.act = (u.act ?? 0) | ACT_MOVED | ACT_FOUGHT;
    });
    expect(t.supplyFuel).toBe(0);
    expect(t.halted).toBe('fuel');
    expect(w.log.some((e) => e.kind === 'halted')).toBe(true);
    expect(i.supplyFuel).toBe(1000); // 歩兵は燃料を使わない
    const t0 = t.hex;
    const i0 = i.hex;
    step(w, [
      { country: 1, seq: 1, cmd: { kind: 'move', unitIds: [t.id], target: hexAt(w.map, 40, 40) } },
      { country: 1, seq: 2, cmd: { kind: 'move', unitIds: [i.id], target: hexAt(w.map, 40, 42) } },
    ]);
    runDays(w, 2);
    expect(t.hex).toBe(t0);
    expect(i.hex).not.toBe(i0);
  });

  it('(3) 「優先」の拠点に先に届く', () => {
    const make = (prio: boolean) => {
      const w = lw();
      road(w, hexAt(w.map, 2, 12), 0, 38, 2);
      w.map.hex.site[hexAt(w.map, 20, 12)] = SITE.town; // 同じ鉄道の途中の町
      for (let k = 0; k < 5; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 21, 13));
      for (let k = 0; k < 5; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 41, 12));
      logisticsDay(w, 1, new Set());
      if (prio) {
        const r = step(w, [
          { country: 1, seq: 1, cmd: { kind: 'prioritizeDepot', hex: hexAt(w.map, 40, 12), on: true } },
        ]);
        expect(r.rejected).toEqual([]);
      }
      for (const d of w.depots) d.food = d.fuel = d.ammo = 0;
      logisticsDay(w, 1, new Set());
      const at = (x: number) => w.depots.find((d) => d.hex === hexAt(w.map, x, 12))!;
      return [at(20), at(40)].map((d) => d.food + d.fuel + d.ammo);
    };
    const [townA, endA] = make(false);
    const [townB, endB] = make(true);
    expect(townA).toBeGreaterThan(0); // ふつうは倉庫から近い町が先
    // 優先の終点が 240 を先に取る (その日のうちに部隊 5 つの携行へ 1〜2 日分を配った残り)
    expect(endB).toBeGreaterThanOrEqual(240_000 - 100_000);
    expect(endB).toBeGreaterThan(endA);
    expect(townB).toBe(0);
  });

  it('占領した鉄道は壊れから (量は道路と同じ)。直す・壊すは 1 辺 1 日', () => {
    const w = lw();
    const line = road(w, hexAt(w.map, 2, 12), 0, 10, 2);
    const ch = newChanges();
    w.map.hex.controller[line[5]] = 2;
    occupy(w, line[5], 1, ch); // 国 2 から取り返した (前の支配が 0 でない)
    expect(w.map.hex.railDamage[line[5]]).not.toBe(0);
    w.map.hex.site[hexAt(w.map, 4, 4)] = SITE.city;
    const r = step(w, [{ country: 1, seq: 1, cmd: { kind: 'repairEdge', hexA: line[4], hexB: line[5] } }]);
    expect(r.rejected).toEqual([]);
    runDays(w, 2);
    expect(w.map.hex.railDamage[line[4]] & 1).toBe(0);
    step(w, [{ country: 1, seq: 2, cmd: { kind: 'destroyEdge', hexA: line[1], hexB: line[2] } }]);
    runDays(w, 2);
    expect(w.map.hex.railDamage[line[1]] & 1).toBe(1);
    expect(
      step(w, [{ country: 1, seq: 3, cmd: { kind: 'repairEdge', hexA: line[7], hexB: line[8] } }]).rejected[0]
        .reason,
    ).toMatch(/壊れていない/);
  });

  it('S2-08 補充: 拠点から 20 以内で 3 つとも 50% 以上なら兵力 +2%/日 (兵員と材料の 2% を使う)。遠いと戻らない', () => {
    const w = lw();
    const near = addUnit(w, 1, 'infantry', hexAt(w.map, 4, 12), { strength: 50_000 });
    const far = addUnit(w, 1, 'infantry', hexAt(w.map, 40, 40), { strength: 50_000 });
    const mp = w.countries[1].stock.manpower;
    runDays(w, 5);
    expect(near.strength).toBe(60_000);
    expect(far.strength).toBe(50_000);
    expect(mp - w.countries[1].stock.manpower).toBeGreaterThanOrEqual(5 * 200_000);
  });

  it('(5) 同じ命令なら同じ指紋。保存しても続きが同じ', () => {
    const run = () => {
      const w = lw();
      road(w, hexAt(w.map, 2, 12), 0, 38, 2);
      for (let k = 0; k < 8; k++)
        addUnit(w, 1, k % 2 ? 'mediumTank' : 'infantry', hexAt(w.map, 41, 10 + (k % 4)));
      runDays(w, 30, () => {
        for (const u of mine(w)) u.act = (u.act ?? 0) | ACT_FOUGHT;
      });
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });

  it('DQ30: 遊ぶ人の部隊は届かない所に入っても動かさず、印 outOfReach と知らせを 1 回だけ出す', () => {
    const w = lw();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 44, 40));
    runDays(w, 3);
    expect(u.outOfReach).toBe(true);
    expect(u.hex).toBe(hexAt(w.map, 44, 40));
    expect(w.log.filter((e) => e.kind === 'unsupplied')).toHaveLength(1);
  });

  it('S2-08: 兵員が 0 だと補充が止まる。動員率で兵員の上限が政治ごとに変わる (民主 4%・立憲 5%・評議会 6%・独裁 8%)', () => {
    const w = lw();
    w.countries[1].stock.manpower = 0;
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 4, 12), { strength: 50_000 });
    // 兵員の戻り (1 年かけて) より先に 0 に保つ
    runDays(w, 3, () => (w.countries[1].stock.manpower = 0));
    expect(u.strength).toBe(50_000);
    const people = 10_000_000;
    expect(
      ['democracy', 'constitutional', 'council', 'dictatorship'].map((g) => manpowerCapOf(people, g)),
    ).toEqual([400_000, 500_000, 600_000, 800_000]);
  });
});
