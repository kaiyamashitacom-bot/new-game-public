// S2-09 の残り: 安定度と厭戦の 1 日・安定度が低いと生産が落ちる・首都の陥落 (遷都か降伏)。運ぶ形の世界だけ
import { describe, expect, it } from 'vitest';
import {
  SITE,
  capitalFallen,
  worldDay,
  govChangeMul,
  hexAt,
  newChanges,
  politicsDay,
  rebelCleanup,
  rebelCountry,
  removeRebels,
  Occupancy,
  type World,
} from '../src/index';
import { addUnit, testWorld } from './helpers';

function lw(): World {
  const w = testWorld();
  w.logistics = true;
  w.countries[1].stock.food = 1_000_000_000;
  w.countries[1].stock.money = 1_000_000;
  return w;
}
const days = (w: World, n: number) => {
  for (let k = 0; k < n; k++) {
    politicsDay(w, 1);
    w.tick += 24;
  }
};

describe('S2-09 安定度・厭戦・遷都と滅亡', () => {
  it('借金 −1/日・食料切れ −2/日 (民主制は × 0.75)。下がるものがなければ 基準 70 (立憲君主制 80) へ +0.2/日', () => {
    const w = lw();
    const c = w.countries[1];
    c.stock.money = -1;
    days(w, 10);
    expect(c.stability).toBe(60);
    c.stock.food = 0;
    days(w, 10);
    expect(c.stability).toBe(30);
    c.stock.money = 1;
    c.stock.food = 1;
    days(w, 50);
    expect(c.stability).toBe(40);
    c.gov = 'democracy';
    c.stock.money = -1;
    days(w, 4);
    expect(c.stability).toBe(37);
    c.gov = 'constitutional';
    c.stock.money = 1;
    c.stability = 79;
    days(w, 20);
    expect(c.stability).toBe(80);
  });

  it('厭戦: 失った兵員が兵員の上限の 1% ごとに +1 (民主制 × 2)、平和なら −0.5/日。厭戦で安定度も下がる', () => {
    const w = lw();
    const c = w.countries[1];
    c.ledger.manpowerCap = 1_000_000; // 人
    c.atWarWith = [2];
    c.lostManpower = 30_000 * 1000; // 3%
    days(w, 1);
    expect(c.warWeariness).toBe(3);
    c.gov = 'democracy';
    c.lostManpower = 30_000 * 1000;
    days(w, 1);
    expect(c.warWeariness).toBe(9);
    c.atWarWith = [];
    days(w, 4);
    expect(c.warWeariness).toBe(7);
  });

  it('安定度が 50 を切ると生産の倍率がまっすぐ下がる (0 で × 0.5)。遷都の混乱は −30%', () => {
    const w = lw();
    const c = w.countries[1];
    c.stability = 25;
    expect(govChangeMul(c, w.tick)).toBe(750);
    c.stability = 70;
    c.chaosUntil = w.tick + 10;
    expect(govChangeMul(c, w.tick)).toBe(700);
  });

  it('首都を反乱軍に取られた: 都市・町が残っていれば一番大きい所に遷都 (安定度 −25)、3 分の 2 以上を失っていれば降伏して滅亡 (占領したマスは占領した国へ、残りは無主地)', () => {
    const w = lw();
    const c = w.countries[1];
    const hx = w.map.hex;
    const town = hexAt(w.map, 10, 5);
    const city = hexAt(w.map, 10, 20);
    hx.site[town] = SITE.town;
    hx.site[city] = SITE.city;
    days(w, 1); // はじめの都市・町の数 = 3
    expect(c.startSites).toBe(3);
    const r = rebelCountry(w);
    const old = c.capital;
    hx.controller[old] = r;
    capitalFallen(w, 1, r, newChanges());
    expect(c.alive).toBe(true);
    expect(c.capital).toBe(city); // 町より都市
    expect(hx.site[city]).toBe(SITE.capital);
    expect(c.stability).toBe(45);
    expect(hx.owner[old]).toBe(1); // 反乱軍が取った旧首都は占領のまま
    // 都市も取られて町だけ (3 つのうち 1 つ) → 降伏
    hx.controller[city] = r;
    capitalFallen(w, 1, r, newChanges());
    expect(c.alive).toBe(false);
    expect(hx.owner[city]).toBe(r); // 反乱軍が占領していたマス
    expect(hx.owner[town]).toBe(0); // 残りは無主地
    expect(hx.controller[hexAt(w.map, 20, 20)]).toBe(0);
  });

  it('11/20 首都をほかの国に取られた: 遷都するときは旧首都が取った国の領土に、降伏して滅ぶときは土地が全部 取った国のものに', () => {
    const w = lw();
    const c = w.countries[1];
    const hx = w.map.hex;
    const town = hexAt(w.map, 10, 5);
    const city = hexAt(w.map, 10, 20);
    hx.site[town] = SITE.town;
    hx.site[city] = SITE.city;
    days(w, 1);
    const old = c.capital;
    hx.controller[old] = 2;
    capitalFallen(w, 1, 2, newChanges());
    expect(c.alive).toBe(true);
    expect(c.capital).toBe(city);
    expect(hx.owner[old]).toBe(2);
    expect(hx.controller[old]).toBe(2);
    expect(w.log.some((e) => e.kind === 'capitalMoved' && e.text.includes('旧首都は'))).toBe(true);
    const mine = [...Array(hx.owner.length).keys()].filter((h) => hx.owner[h] === 1);
    expect(mine.length).toBeGreaterThan(10);
    // 国 1 が国 2 のマスを 1 つ占領していた
    const theirs = [...Array(hx.owner.length).keys()].find((h) => hx.owner[h] === 2 && h !== old)!;
    hx.controller[theirs] = 1;
    // 都市も取られて町だけ → 降伏して滅ぶ。町も含めて全部 国 2 へ
    hx.controller[city] = 2;
    capitalFallen(w, 1, 2, newChanges());
    expect(c.alive).toBe(false);
    for (const h of mine) {
      expect(hx.owner[h]).toBe(2);
      expect(hx.controller[h]).toBe(2);
    }
    expect(hx.owner[town]).toBe(2);
    expect(hx.controller[theirs]).toBe(2);
    expect(w.log.some((e) => e.kind === 'countryDefeated' && e.text.includes('併合'))).toBe(true);
  });

  it('反乱軍: 安定度 20 未満で 30 日ごとに、首都からいちばん遠い町に反乱軍の歩兵 2 が立ち、その国と戦争。全部消えるとそのマスは無主地', () => {
    const w = lw();
    const c = w.countries[1];
    const hx = w.map.hex;
    const near = hexAt(w.map, 5, 12);
    const far = hexAt(w.map, 40, 30);
    hx.site[near] = SITE.town;
    hx.site[far] = SITE.town;
    c.stability = 10;
    days(w, 1);
    const r = w.countries.findIndex((x) => x?.rebel);
    expect(r).toBeGreaterThan(2);
    expect(hx.controller[far]).toBe(r);
    expect([...w.units.values()].filter((u) => u.country === r)).toHaveLength(2);
    expect(c.atWarWith).toContain(r);
    days(w, 10);
    expect([...w.units.values()].filter((u) => u.country === r)).toHaveLength(2); // 30 日たつまで次は立たない
    for (const u of [...w.units.values()]) if (u.country === r) w.units.delete(u.id);
    rebelCleanup(w);
    expect(hx.controller[far]).toBe(0);
    expect(hx.owner[far]).toBe(0);
    expect(c.atWarWith).not.toContain(r);
    expect(w.countries[r].alive).toBe(false);
  });

  it('removeRebels (REBELS_OFF のとき世界の 1 日に呼ぶ): 反乱軍の部隊を消し、押さえていたマスは持ち主に戻る', () => {
    const w = lw();
    const c = w.countries[1];
    const hx = w.map.hex;
    const near = hexAt(w.map, 5, 12);
    const far = hexAt(w.map, 40, 30);
    hx.site[near] = SITE.town;
    hx.site[far] = SITE.town;
    // 古い世界にいた反乱軍 (前の決まりで立った物) を作って消えるのを見る
    const r = rebelCountry(w);
    w.countries[r].alive = true;
    addUnit(w, r, 'infantry', far);
    hx.controller[far] = r;
    c.atWarWith = [...c.atWarWith, r];
    w.countries[r].atWarWith = [1];
    w.wars.push({ a: r, b: 1, startTick: w.tick, checkTick: w.tick, aHexesAtCheck: 0, bHexesAtCheck: 0 });
    removeRebels(w, new Occupancy(w), newChanges()); // tick の世界の 1 日のはじめに呼ばれる
    expect([...w.units.values()].filter((u) => u.country === r)).toHaveLength(0);
    expect(hx.controller[far]).toBe(hx.owner[far] || 0);
    expect(c.atWarWith).not.toContain(r);
    expect(w.wars.some((x) => x.a === r || x.b === r)).toBe(false);
    expect(w.countries[r].alive).toBe(false);
    void rebelCleanup;
  });

  it('DQ33: 暦の 1 年ごとに 世界の部隊の数が 1 年前より 10% 増えるごとに緊張度 +1 (N₀ の下限 600、1 年 +5 まで、減っても下げない)', () => {
    const w = lw();
    for (let k = 0; k < 20; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 3 + k, 3));
    w.tick = 0;
    worldDay(w);
    expect(w.armyYearAgo).toBe(20);
    for (let k = 0; k < 5; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 3 + k, 4)); // +25%
    const t0 = w.tension;
    w.tick = 24 * 100;
    worldDay(w);
    expect(w.armyYearAgo).toBe(20); // 1 月 1 日だけ数える
    w.tick = 24 * 365;
    worldDay(w);
    // 11/13 N₀ の下限 600: 20 → 25 は 5 × 10 ÷ 600 = 0 (+0)。戦争がないので平和の +0.03 × 2 日 (100 日目・365 日目) だけ
    expect(w.tension - t0).toBe(2 * 30);
    // 1 年前 600 → 720 (+20%) で +2
    w.armyYearAgo = 600;
    for (let k = 0; k < 720 - 25; k++)
      addUnit(w, 1, 'infantry', hexAt(w.map, 3 + (k % 40), 6 + Math.floor(k / 40)));
    const t1 = w.tension;
    w.tick = 24 * 730;
    worldDay(w);
    expect(w.tension - t1).toBe(2000 + 30);
  });
});
