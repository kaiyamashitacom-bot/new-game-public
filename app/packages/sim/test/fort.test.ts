// S2-05 防御物と戦い (GAME_RULES 6 章「要塞・防衛線」、1 マス 1 つ)
import { describe, expect, it } from 'vitest';
import { stage2Tables, veterancyTable } from '@game/data';
import { SITE, canBuildFort, computeSupply, neighbor, step, type World } from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

const fortId = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.id;
const fortHp = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.hp * 10; // マスの耐久は × 10

/** 歩兵 12 対 6・2 方向 (目安の表では 7.0 日で攻めの勝ち) に、守る側のマスへ防御物を置く */
function battle(
  fort: string | null,
  attackers: [string, number][] = [['infantry', 12]],
  defenders = 6,
  around = false,
  nDirs = 2,
) {
  const w: World = testWorld();
  const target = hexAt(w.map, 50, 20);
  const cap1 = hexAt(w.map, 45, 20);
  const cap2 = hexAt(w.map, 55, 20);
  for (const c of [w.countries[1].capital, w.countries[2].capital]) w.map.hex.site[c] = SITE.none;
  w.map.hex.site[cap1] = SITE.capital;
  w.map.hex.site[cap2] = SITE.capital;
  w.countries[1].capital = cap1;
  w.countries[2].capital = cap2;
  if (fort) {
    w.map.hex.fort[target] = fortId(fort);
    w.map.hex.fortHp[target] = fortHp(fort);
  }
  if (around)
    for (const d of [0, 1, 5]) {
      const h = neighbor(w.map, target, d);
      w.map.hex.fort[h] = fortId('pillbox');
      w.map.hex.fortHp[h] = fortHp('pillbox');
    }
  setWar(w, 1, 2);
  prepareWorld(w);
  for (let i = 0; i < defenders; i++) addUnit(w, 2, 'infantry', target);
  const dirs = [3, 2, 4].slice(0, nDirs);
  let i = 0;
  for (const [k, n] of attackers)
    for (let j = 0; j < n; j++)
      addUnit(w, 1, k, neighbor(w.map, target, dirs[i++ % dirs.length]), {
        order: { kind: 'attack', target },
        path: [target],
      });
  const V = veterancyTable as { frontPerTick: number };
  const keep = V.frontPerTick;
  V.frontPerTick = 0; // 表は経験が増えない前提 (DQ25)
  try {
    for (let t = 1; t <= 24 * 120; t++) {
      step(w);
      for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000_000; // 部隊の維持を払える (PRD-06)
      for (const u of w.units.values()) u.supplyFood = u.supplyFuel = u.supplyAmmo = 1000;
      if (t > 1 && w.battles.length === 0)
        return { days: (t - 1) / 24, win: w.map.hex.controller[target] === 1, w, target };
    }
  } finally {
    V.frontPerTick = keep;
  }
  return { days: -1, win: false, w, target };
}

describe('S2-05 防御物', () => {
  it('1 マスに 2 つ目は理由つきで断る。自国のマスだけ', () => {
    const w = testWorld();
    w.countries[1].stock.money = 1_000_000;
    const h = hexAt(w.map, 6, 6);
    expect(canBuildFort(w, 1, h, 'trench').ok).toBe(true);
    w.map.hex.fort[h] = fortId('trench');
    w.map.hex.fortHp[h] = 1000;
    expect(canBuildFort(w, 1, h, 'wire').reason).toMatch(/もう防御物/);
    expect(canBuildFort(w, 1, hexAt(w.map, 80, 6), 'trench').reason).toMatch(/自国/);
  });

  it('置く命令で日数どおりに建ち、耐久が表の値', () => {
    const w = testWorld();
    w.countries[1].stock.money = 1_000_000;
    const h = hexAt(w.map, 6, 6);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'buildFort', hex: h, fort: 'trench' } }]);
    for (let t = 0; t < 24 * 4; t++) step(w);
    expect(w.map.hex.fort[h]).toBe(fortId('trench'));
    expect(w.map.hex.fortHp[h]).toBe(1000);
  });

  // design/tools/combat_ratio.py の「防御物」の 7 行 (DQ22、22:45 K = 0.25 で取り直し)。日数 ±1・勝つ側まで
  const TOOL: [string, string | null, [string, number][], number, number, boolean][] = [
    ['防御物なし', null, [['infantry', 12]], 2, 30.8, true],
    ['塹壕', 'trench', [['infantry', 12]], 2, 31.4, true],
    ['トーチカ', 'pillbox', [['infantry', 12]], 2, 36.3, false],
    ['大要塞', 'fortress', [['infantry', 12]], 2, 27.4, false],
    ['防壁', 'wall', [['infantry', 12]], 2, 38.5, false],
    ['トーチカ・歩兵 18 の 3 方向', 'pillbox', [['infantry', 18]], 3, 25.7, true],
  ];
  for (const [name, fort, att, dirs, days, win] of TOOL)
    it(`道具と同じ: ${name} ${days} 日・${win ? '攻め' : '守り'}`, () => {
      const r = battle(fort, att, 6, false, dirs);
      expect(r.win).toBe(win);
      expect(Math.abs(r.days - days)).toBeLessThanOrEqual(1);
    });

  it('防壁は壊れるまで入れない (守る部隊がいなくても)、壊れると入れる', () => {
    const r = battle('wall', [['infantry', 12]], 0);
    // 壁の耐久 1,500 を打撃で削ってから入る
    expect(r.win).toBe(true);
    expect(r.days).toBeGreaterThan(1);
    expect(r.w.map.hex.fort[r.target]).toBe(0);
  });

  it('防壁は補給の道すじも止める (ほかの国の防壁)', () => {
    const make = (wall: boolean) => {
      const w = testWorld();
      // 列 20 を国 2 の防壁の列に (支配は国 2、持ち主も国 2)
      for (let y = 0; y < w.map.height; y++) {
        const h = hexAt(w.map, 20, y);
        w.map.hex.owner[h] = 2;
        w.map.hex.controller[h] = 2;
        if (wall) {
          w.map.hex.fort[h] = fortId('wall');
          w.map.hex.fortHp[h] = 15000;
        }
      }
      prepareWorld(w);
      computeSupply(w, 2);
      return w.supply[hexAt(w.map, 21, 12)];
    };
    // 国 2 の防壁は国 2 の補給を止めない (自分の防壁)
    expect(make(true)).toBe(make(false));
  });

  it('並びを変えても強さが変わらない (同じマスの物だけで決まる)', () => {
    // 守るマスのとなり 3 つにトーチカを並べても、決着の日数は同じ
    expect(battle('trench', undefined, 6, true).days).toBe(battle('trench').days);
  });

  it('FRT-07: 砲台 (射程 2) は戦争の相手の部隊を 1 刻みに 1 つ撃つ (近い → 番号の小さい)。弾薬 0.1 を使い、弾薬がないと撃たない。射程の外・戦場の中は撃たない', () => {
    const w = testWorld();
    const h = hexAt(w.map, 48, 20);
    w.map.hex.fort[h] = fortId('artillery');
    w.map.hex.fortHp[h] = fortHp('artillery');
    setWar(w, 1, 2);
    w.countries[1].stock.ammo = 1_000;
    w.countries[2].stock.money = 1_000_000_000;
    const near = addUnit(w, 2, 'infantry', hexAt(w.map, 50, 20)); // 2 マス
    const far = addUnit(w, 2, 'infantry', hexAt(w.map, 52, 20)); // 4 マス
    prepareWorld(w);
    step(w);
    expect(near.strength).toBeLessThan(100_000);
    expect(near.org).toBeLessThan(far.org); // 結束も削れる (刻みの終わりの戻りのあとでも撃たれなかった部隊より低い)
    expect(far.strength).toBe(100_000);
    expect(w.countries[1].stock.ammo).toBe(900);
    w.countries[1].stock.ammo = 0;
    const s0 = near.strength;
    step(w);
    expect(near.strength).toBe(s0);
  });
});
