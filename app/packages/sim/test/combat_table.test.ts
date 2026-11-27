// S1-09 済んだ形 (2): GAME_RULES 6 章の「目安の表」17 行 (22:45 K = 0.25 で取り直し) が、決着の日数 ±1 日・勝つ側まで合う
// (design/tools/combat_ratio.py と同じ場面を sim で作る。平地・補給 100%・結束 100・掘り込み 0 から)
import { describe, expect, it } from 'vitest';
import { TERRAIN, unitTypeByKey, veterancyTable } from '@game/data';
import { SITE, b2, neighbor, seaControl, chunkOf, step, type World } from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

type Row = {
  name: string;
  att: [string, number][];
  def: [string, number][];
  dirs: number;
  days: number;
  win: '攻め' | '守り';
  terrain?: number;
  river?: boolean;
  capital?: boolean;
  noEntrench?: boolean;
  amphibious?: boolean;
  /** 道具に無い場面: 勝つ側だけ見る (GAME_RULES 6 章、22:45) */
  winOnly?: boolean;
  /** 日数は「これ以下」だけ見る (表は山岳師団の「山で攻守 +25%」を入れていない。入れると守る側がもっと早く勝つ) */
  atMost?: boolean;
};

const ROWS: Row[] = [
  {
    name: '歩兵 6 対 6・1 方向',
    att: [['infantry', 6]],
    def: [['infantry', 6]],
    dirs: 1,
    days: 19.5,
    win: '守り',
  },
  {
    name: '歩兵 12 対 6・1 方向',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 1,
    days: 39.8,
    win: '守り',
  },
  {
    name: '歩兵 12 対 6・2 方向',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 2,
    days: 30.8,
    win: '攻め',
  },
  {
    name: '歩兵 18 対 6・3 方向',
    att: [['infantry', 18]],
    def: [['infantry', 6]],
    dirs: 3,
    days: 22.5,
    win: '攻め',
  },
  {
    name: '歩兵 12 対 6・2 方向・掘り込みなし',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 2,
    days: 26.5,
    win: '攻め',
    noEntrench: true,
  },
  {
    name: '歩兵 12 対 山岳 6・2 方向・山',
    att: [['infantry', 12]],
    def: [['mountain', 6]],
    dirs: 2,
    days: 79.4,
    win: '守り',
    terrain: TERRAIN.mountain,
    atMost: true,
  },
  {
    name: '歩兵 12 対 6・2 方向・森',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 2,
    days: 47.9,
    win: '攻め',
    terrain: TERRAIN.forest,
  },
  {
    name: '歩兵 12 対 6・2 方向・川越し',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 2,
    days: 39.8,
    win: '守り',
    river: true,
  },
  {
    name: '歩兵 12 対 6・2 方向・首都',
    att: [['infantry', 12]],
    def: [['infantry', 6]],
    dirs: 2,
    days: 39.8,
    win: '守り',
    capital: true,
  },
  {
    name: '歩兵 18 対 6・3 方向・首都',
    att: [['infantry', 18]],
    def: [['infantry', 6]],
    dirs: 3,
    days: 34.6,
    win: '攻め',
    capital: true,
  },
  {
    name: '中戦車 6 対 歩兵 6・1 方向',
    att: [['mediumTank', 6]],
    def: [['infantry', 6]],
    dirs: 1,
    days: 16.2,
    win: '攻め',
  },
  {
    name: '中戦車 6 対 歩兵 4 + 対戦車 4',
    att: [['mediumTank', 6]],
    def: [
      ['infantry', 4],
      ['antiTank', 4],
    ],
    dirs: 1,
    days: 21.3,
    win: '攻め',
  },
  {
    name: '中戦車 6 対 歩兵 2 + 対戦車 8',
    att: [['mediumTank', 6]],
    def: [
      ['infantry', 2],
      ['antiTank', 8],
    ],
    dirs: 1,
    days: 3.0,
    winOnly: true,
    win: '守り',
  },
  {
    name: '歩兵 8 + 砲兵 4 対 歩兵 6',
    att: [
      ['infantry', 8],
      ['artillery', 4],
    ],
    def: [['infantry', 6]],
    dirs: 1,
    days: 26.0,
    win: '攻め',
  },
  {
    name: '上陸 歩兵 6 対 2',
    att: [['infantry', 6]],
    def: [['infantry', 2]],
    dirs: 1,
    days: 30.2,
    win: '攻め',
    amphibious: true,
  },
  {
    name: '上陸 歩兵 6 対 2・首都',
    att: [['infantry', 6]],
    def: [['infantry', 2]],
    dirs: 1,
    days: 46.5,
    win: '攻め',
    amphibious: true,
    capital: true,
  },
  {
    name: '上陸 歩兵 6 対 4・首都',
    att: [['infantry', 6]],
    def: [['infantry', 4]],
    dirs: 1,
    days: 29.1,
    win: '守り',
    amphibious: true,
    capital: true,
  },
];

/** 戦場 = (50, 20)。西・北西・南西 (方向 3・2・4) から攻める */
function run(r: Row): { days: number; win: string } {
  const w: World = testWorld();
  const target = hexAt(w.map, 50, 20);
  // 補給 100% にするため、両方の首都を前線の近くへ
  const cap1 = hexAt(w.map, 45, 20);
  const cap2 = r.capital ? target : hexAt(w.map, 55, 20);
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  w.map.hex.site[cap1] = SITE.capital;
  w.map.hex.site[cap2] = SITE.capital;
  w.countries[1].capital = cap1;
  w.countries[2].capital = cap2;
  if (r.terrain !== undefined) w.map.hex.terrain[target] = r.terrain;
  const dirs = [3, 2, 4].slice(0, r.dirs);
  for (const d of dirs) {
    const h = neighbor(w.map, target, d);
    // 目安の表の「川越し ×0.7」は中くらいの川 (太さ 2。D3)
    if (r.river) {
      w.map.hex.river[h] |= 1 << ((d + 3) % 6);
      w.map.hex.river[target] |= 1 << d;
      w.map.hex.riverSize[h] = 2;
    }
    if (r.amphibious) w.map.hex.terrain[h] = TERRAIN.shallowSea;
  }
  setWar(w, 1, 2);
  prepareWorld(w);
  // 目安の表の上陸 ×0.5 は制海 500 のとき (S6-01 から制海で 0.4〜0.75)。攻める側の駆逐艦 3 (9 点) 対 守る側 2 (6 点) を
  // 上陸の浅い海と同じ区画の離れた所に置く (海戦にならない・艦砲射撃のない艦)
  if (r.amphibious) {
    const s = b2(w);
    const dd = unitTypeByKey.destroyer.id;
    const at: [number, number, number][] = [
      [1, 28, 3],
      [1, 31, 3],
      [1, 34, 3],
      [2, 28, 9],
      [2, 31, 9],
    ];
    for (const [c, x, y] of at)
      s.ships.push({
        id: s.nextId++,
        country: c,
        type: dd,
        hex: hexAt(w.map, x, y),
        strength: 100000,
        order: { kind: 'idle' },
        path: [],
        moveProgress: 0,
        retreating: false,
        chasedUntil: -1,
        cargo: [],
        exp: 100,
      });
    expect(seaControl(w, chunkOf(neighbor(w.map, target, 3)), 1)).toBe(500);
  }
  for (const [k, n] of r.def) for (let i = 0; i < n; i++) addUnit(w, 2, k, target);
  const ids: number[] = [];
  let i = 0;
  for (const [k, n] of r.att)
    for (let j = 0; j < n; j++) {
      const h = neighbor(w.map, target, dirs[i++ % dirs.length]);
      const u = addUnit(
        w,
        1,
        k,
        h,
        r.amphibious
          ? { atSea: true, order: { kind: 'sea', target }, path: [target] }
          : { order: { kind: 'attack', target }, path: [target] },
      );
      ids.push(u.id);
    }
  for (let t = 1; t <= 24 * 120; t++) {
    if (r.noEntrench) for (const u of w.units.values()) u.entrench = 0;
    step(w);
    // 部隊の維持は払える (PRD-06。段階 1 のわく補充はもうない)
    for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000_000;
    // 補給は 100% のまま (海の上も含めて)
    for (const u of w.units.values()) u.supplyFood = u.supplyFuel = u.supplyAmmo = 1000;
    if (t > 1 && w.battles.length === 0) {
      const won = w.map.hex.controller[target] === 1;
      return { days: (t - 1) / 24, win: won ? '攻め' : '守り' };
    }
  }
  return { days: -1, win: '決着せず' };
}

describe('S1-09 目安の表 (GAME_RULES 6 章、combat_ratio.py)', () => {
  for (const r of ROWS) {
    it(`${r.name}: ${r.days} 日・${r.win}`, () => {
      // 表は戦いの中で経験が増えない前提 (道具に経験がない)。30 日を超える戦いでは正規 → 熟練に上がるので、表と同じ前提で比べる (DQ25)
      const V = veterancyTable as { frontPerTick: number };
      const keep = V.frontPerTick;
      V.frontPerTick = 0;
      let got: { days: number; win: string };
      try {
        got = run(r);
      } finally {
        V.frontPerTick = keep;
      }
      expect(got.win).toBe(r.win);
      if (r.winOnly) return;
      if (r.atMost) expect(got.days).toBeLessThanOrEqual(r.days + 1);
      else expect(Math.abs(got.days - r.days)).toBeLessThanOrEqual(1); // ±1 日 (22:45)
    });
  }
});
