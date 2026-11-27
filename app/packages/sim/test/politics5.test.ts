// S5-06 政治の仕組みを足す (design/STAGE5_NEW_RULES.md 6 章): 連邦制・商業共和制・軍政で 7 つ
import { describe, expect, it } from 'vitest';
import { found as F, politicsTable, resourcesTable } from '@game/data';
import {
  TICKS_PER_DAY,
  autoColonizeView,
  economyDay,
  hexAt,
  ledger,
  politicsDay,
  relationOf,
  stateHash,
  step,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { govChangeDays, govStabilityBase } from '../src/politics';
import { sellPriceFor } from '../src/sell';
import { testWorld } from './helpers';

let seq = 1;
const env = (country: number, cmd: unknown): CommandEnvelope => ({ country, seq: seq++, cmd }) as CommandEnvelope;

/** 横 6 区画。列 60〜139 を無主地に (国 1 は西、国 2 は東) */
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
function foundWith(gov: string): { w: World; id: number } {
  const w = openWorld();
  const id = w.countries.length;
  const r = step(w, [env(0, { kind: 'foundCountry', capitalHex: hexAt(w.map, 100, 25), name: 'アルファ国', color: 0x2050c0, capitalName: '新都', gov })]);
  expect(r.rejected).toEqual([]);
  expect(w.countries[id].gov).toBe(gov);
  return { w, id };
}

describe('S5-06 政治の仕組み 7 つ', () => {
  it('7 つの行が読み込め、建国で選べる', () => {
    const govs = politicsTable.govs as Record<string, { name: string }>;
    expect(Object.keys(govs)).toEqual(['democracy', 'constitutional', 'dictatorship', 'council', 'federal', 'mercantile', 'military']);
    expect(F.govs).toHaveLength(7);
    for (const g of F.govs) {
      expect(govs[g]?.name, g).toBeTruthy();
      expect((resourcesTable.mobilization as unknown as Record<string, number>)[g], g).toBeGreaterThan(0);
    }
  });

  it('軍政: 安定度のはじめ 60、ほかの国との関係 −10 から、結束の上限 +10、宣戦は緊張度 20 から', () => {
    const { w, id } = foundWith('military');
    const c = w.countries[id];
    expect(c.stability).toBe(60);
    expect(govStabilityBase(c)).toBe(60);
    expect(relationOf(w, id, 1)).toBe(-10_000);
    expect(relationOf(w, id, 2)).toBe(-10_000);
    // 下がるものがなくても 70 へは戻らない (基準が 60)
    w.logistics = true;
    c.stock.food = 1e9;
    c.stock.money = 1e6;
    for (let k = 0; k < 30; k++) {
      politicsDay(w, id);
      w.tick += TICKS_PER_DAY;
    }
    expect(c.stability).toBe(60);
  });

  it('民主制は関係 0 のまま、立憲君主制は +10・安定度 80 から', () => {
    const a = foundWith('democracy');
    expect(a.w.countries[a.id].stability).toBe(70);
    expect(relationOf(a.w, a.id, 1)).toBe(0);
    const b = foundWith('constitutional');
    expect(b.w.countries[b.id].stability).toBe(80);
    expect(relationOf(b.w, b.id, 1)).toBe(10_000);
  });

  it('商業共和制: 資源を売る値段 1.25 倍・兵員の上限 −10%', () => {
    const { w, id } = foundWith('mercantile');
    const c = w.countries[id];
    expect(sellPriceFor(c, 'iron')).toBe(375); // 0.3 × 1.25
    economyDay(w, id);
    expect(ledger(w, id).res.iron.sellPrice).toBe(375);
    const cap = c.ledger.manpowerCap;
    c.gov = 'democracy'; // 動員率は同じ 4%
    economyDay(w, id);
    expect(cap).toBe(Math.floor((c.ledger.manpowerCap * 900) / 1000));
  });

  it('連邦制: 自動の開拓の 1 日の上限 +1・政変の日数 135 日 (連邦制へ / から)', () => {
    const { w, id } = foundWith('federal');
    expect(autoColonizeView(w, id).perDay).toBe(F.colonizePerDay + 1);
    expect(govChangeDays('federal', 'democracy')).toBe(135);
    expect(govChangeDays('democracy', 'federal')).toBe(135);
    expect(govChangeDays('democracy', 'military')).toBe(90);
    const t0 = w.tick;
    step(w, [env(id, { kind: 'changeGov', gov: 'mercantile' })]);
    expect(w.countries[id].govChange?.until).toBe(t0 + 135 * TICKS_PER_DAY);
  });

  it('厭戦のたまり方: 連邦制・商業共和制は ×1.5、民主制は ×2', () => {
    const run = (gov: string) => {
      const w = testWorld();
      w.logistics = true;
      const c = w.countries[1];
      c.gov = gov;
      c.stock.food = 1e9;
      c.stock.money = 1e6;
      c.ledger.manpowerCap = 1_000_000;
      c.atWarWith = [2];
      c.lostManpower = 40_000_000; // 上限の 4% (兵員は × 1000)
      politicsDay(w, 1);
      return c.warWeariness;
    };
    expect(run('constitutional')).toBe(4);
    expect(run('federal')).toBe(6);
    expect(run('mercantile')).toBe(6);
    expect(run('democracy')).toBe(8);
  });

  it('同じ建国で同じ指紋', () => {
    const a = foundWith('military');
    const b = foundWith('military');
    expect(stateHash(a.w)).toBe(stateHash(b.w));
  });
});
