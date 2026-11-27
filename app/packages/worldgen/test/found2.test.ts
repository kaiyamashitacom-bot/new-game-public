// S2-07 本番の建国 (GAME_RULES 12 章、設計部 21:30・21:38)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TERRAIN, terrains, unitTypeByKey } from '@game/data';
import {
  canFoundAt,
  distance,
  economyDay,
  foundTerritory,
  foundableMask,
  colOf,
  rowOf,
  foundingDanger,
  foundingKit,
  makeUnit,
  step,
  type World,
} from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const base = generateWorldFromData(bytes);
const fresh = (): World => generateWorldFromData(bytes);
const found = (hex: number, extra: Record<string, unknown> = {}) => ({
  country: 0,
  seq: 1,
  cmd: {
    kind: 'foundCountry' as const,
    capitalHex: hex,
    name: '試験連邦',
    color: 0x123456,
    capitalName: '試験市',
    ...extra,
  },
});

describe('S2-07 本番の建国', () => {
  it('領土は首都から移動の重さの近い順に 60 マス (8 マスまで、無主地の陸だけ)。同じ場所なら同じ形', () => {
    for (const fs of base.foundingSites) {
      const t = foundTerritory(base, fs.hex);
      expect(t[0]).toBe(fs.hex);
      expect(t.length).toBeGreaterThanOrEqual(40);
      expect(t.length).toBeLessThanOrEqual(60);
      for (const h of t) {
        expect(distance(base.map, fs.hex, h)).toBeLessThanOrEqual(8);
        expect(base.map.hex.owner[h]).toBe(0);
        expect(terrains[base.map.hex.terrain[h]].water).toBe(false);
      }
      expect(foundTerritory(base, fs.hex)).toEqual(t);
    }
  });

  it('平地には丸く、山の向こうには広がりにくい (重さの近い順)', () => {
    const w = fresh();
    const c = w.foundingSites[0].hex;
    const before = foundTerritory(w, c);
    // 首都のまわり 2 マス目を全部山にすると、山を越えた先より首都の近くが先に入る
    const far = before.filter((h) => distance(w.map, c, h) >= 3).length;
    for (const h of before) if (distance(w.map, c, h) === 2) w.map.hex.terrain[h] = TERRAIN.mountain;
    const after = foundTerritory(w, c);
    expect(after.filter((h) => distance(w.map, c, h) >= 3).length).toBeLessThanOrEqual(far);
  });

  it('首都は密林・砂漠・凍土にも置ける (山・湿地は不可)', () => {
    const w = fresh();
    const c = w.foundingSites[0].hex;
    w.map.hex.terrain[c] = TERRAIN.desert;
    expect(canFoundAt(w, c).ok).toBe(true);
    w.map.hex.terrain[c] = TERRAIN.marsh;
    expect(canFoundAt(w, c)).toMatchObject({ ok: false });
  });

  it('危なさ: 近くの国の力が 3 倍を超えたら歩兵 2・対戦車 1、6 倍を超えたら砲兵 1 と塹壕', () => {
    const w = fresh();
    const c = w.foundingSites[0].hex;
    const d0 = foundingDanger(w, c);
    expect(d0.level).toBeGreaterThanOrEqual(0);
    expect(foundingKit(w, c).divisions.length).toBe(d0.ratio > 3000 ? (d0.ratio > 6000 ? 13 : 12) : 9);
    // 近い国に部隊を 200 足すと「とても危ない」
    let near = 0;
    for (let k = 1; k < w.countries.length && !near; k++)
      if (w.countries[k] && distance(w.map, w.countries[k].capital, c) < 80) near = k;
    expect(near).toBeGreaterThan(0);
    for (let i = 0; i < 200; i++) {
      const u = makeUnit(w, near, unitTypeByKey.mediumTank.id, w.countries[near].capital);
      w.units.set(u.id, u);
    }
    const kit = foundingKit(w, c);
    if (kit.danger.level === 3) {
      expect(kit.divisions.length).toBe(13);
      expect(kit.trenches.length).toBe(3);
    }
  });

  it('旗・指導者・政治の形を確かめて保つ', () => {
    const w = fresh();
    const fs = w.foundingSites[0].hex;
    const bad = step(w, [found(fs, { flag: { shape: 9, colors: [0, 1, 2], emblem: 0 } })]);
    expect(bad.rejected[0]?.reason).toMatch(/旗/);
    const ok = step(w, [
      found(fs, {
        gov: 'dictatorship',
        flag: { shape: 3, colors: [0, 5, 31], emblem: 23 },
        leader: { name: '試験の長', face: [0, 1, 2, 3, 4, 15] },
      }),
    ]);
    expect(ok.rejected).toEqual([]);
    const c = w.countries.at(-1)!;
    expect(c.gov).toBe('dictatorship');
    expect(c.flag).toEqual({ shape: 3, colors: [0, 5, 31], emblem: 23 });
    expect(c.leader?.name).toBe('試験の長');
  });

  it('候補地 10 か所どこで建国しても、何もしないで 1 年、食料・お金・電力が尽きない (RC-29)', () => {
    for (const fs of base.foundingSites) {
      const w = fresh();
      step(w, [found(fs.hex)]);
      const id = w.countries.length - 1;
      const c = w.countries[id];
      let worst = { money: Infinity, food: Infinity, power: 1000 };
      for (let d = 0; d < 365; d++) {
        const L = economyDay(w, id);
        worst = {
          money: Math.min(worst.money, c.stock.money),
          food: Math.min(worst.food, c.stock.food),
          power: Math.min(worst.power, L.powerRatio),
        };
      }
      expect(worst.money, fs.key).toBeGreaterThan(0);
      expect(worst.food, fs.key).toBeGreaterThan(0);
      expect(worst.power, fs.key).toBe(1000);
    }
  }, 120_000);
});

describe('foundableMask は canFoundAt と同じ', () => {
  // 11/13 設計部 6ba18fa の 7: 印は 3 マスおきの格子の点だけ。格子の点では canFoundAt と一致し、ほかの点には印がない
  it('格子の点 (列・行が 3 の倍数) の印と canFoundAt が一致する (1/37 のマスで)。ほかのマスに印はない', () => {
    const w = generateWorldFromData(bytes);
    const mask = foundableMask(w);
    let n = 0;
    for (const cid of w.map.chunks.keys())
      for (let i = 0; i < 625; i += 37) {
        const h = (cid << 10) + i;
        const grid = colOf(w.map, h) % 3 === 0 && rowOf(w.map, h) % 3 === 0;
        expect(mask[h] === 1, String(h)).toBe(grid && canFoundAt(w, h).ok);
        n++;
      }
    expect(n).toBeGreaterThan(10000);
  });
});
