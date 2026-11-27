// S2-10 コンピューターの国の経済 (GAME_RULES 14 章): 建設・防御物・鉄道の修理・弾薬の割合・借金をしない
import { describe, expect, it } from 'vitest';
import { SITE, buildingId, economyDay, hexAt, type World } from '../src/index';
import { aiEconomyDay } from '../src/ai/economy';
import { addUnit, prepareWorld, road, setWar, testWorld } from './helpers';

/** コンピューターの国 1 (運ぶ形の世界)。週の判断の日 (day % 7 === 1) に合わせる */
function cpu(money = 100_000_000): World {
  const w = testWorld();
  w.logistics = true;
  const c = w.countries[1];
  c.isPlayer = false;
  c.stock.money = money;
  c.stock.iron = 10_000_000;
  c.stock.coal = 10_000_000;
  w.map.hex.site[hexAt(w.map, 6, 6)] = SITE.city;
  prepareWorld(w);
  w.tick = 24; // 1 日目
  return w;
}
const jobs = (w: World) => w.buildJobs.filter((j) => j.country === 1);

describe('S2-10 コンピューターの経済', () => {
  it('電力が足りないと首都に近い所に発電所を「ゆっくり」で建てる。お金が 30 日分の支出を割るなら建てない', () => {
    const w = cpu();
    w.map.hex.building[hexAt(w.map, 3, 3)] = buildingId('armsFactory'); // 電力を使うのに発電所がない
    economyDay(w, 1);
    expect(w.countries[1].ledger.powerRatio).toBeLessThan(1000);
    aiEconomyDay(w, 1);
    const j = jobs(w).find((x) => x.key.startsWith('power'));
    expect(j?.pace).toBe('slow');
    const poor = cpu(0);
    poor.map.hex.building[hexAt(poor.map, 3, 3)] = buildingId('armsFactory');
    economyDay(poor, 1);
    aiEconomyDay(poor, 1);
    expect(jobs(poor)).toHaveLength(0);
  });

  it('戦争中は 相手と接する国境の 2 マス後ろに塹壕を「急ぎ」で 20 マスまで', () => {
    const w = cpu();
    setWar(w, 1, 2);
    economyDay(w, 1);
    aiEconomyDay(w, 1);
    const t = jobs(w).filter((j) => j.key === 'trench');
    expect(t.length).toBeGreaterThan(0);
    expect(t.length).toBeLessThanOrEqual(20);
    expect(t.every((j) => j.pace === 'rush')).toBe(true);
  });

  it('壊れた鉄道を 1 日 3 辺まで直す。弾薬が 30 日分を切ると軍需工場の弾薬の割合を 50% に', () => {
    const w = cpu();
    const line = road(w, hexAt(w.map, 2, 12), 0, 8, 2);
    for (const h of line) w.map.hex.railDamage[h] = 63;
    const f = hexAt(w.map, 3, 3);
    w.map.hex.building[f] = buildingId('armsFactory');
    for (let k = 0; k < 10; k++) addUnit(w, 1, 'artillery', hexAt(w.map, 10, 10 + (k % 3)));
    w.countries[1].stock.ammo = 0;
    w.tick = 24 * 2; // 週の判断の日ではない
    economyDay(w, 1);
    aiEconomyDay(w, 1);
    expect(jobs(w).filter((j) => j.key === 'railFix')).toHaveLength(3);
    expect(w.countries[1].ammoShare[f]).toBe(500);
    w.countries[1].stock.ammo = 1_000_000_000;
    aiEconomyDay(w, 1);
    expect(w.countries[1].ammoShare[f]).toBe(300);
  });

  it('平和なあいだ 国境 15 マスごとに監視塔 (ほかの監視塔から 7 マス以上はなれた国境のマス)', () => {
    const w = cpu();
    w.map.hex.food.fill(3); // 食料は足りている (町を先に建てないように)
    economyDay(w, 1);
    aiEconomyDay(w, 1);
    const t = jobs(w).filter((j) => j.key === 'watchtower');
    expect(t, JSON.stringify(jobs(w).map((j) => j.key))).toHaveLength(1);
    expect(w.map.hex.controller[t[0].hex]).toBe(1);
  });

  it('戦争中、補給の届かない前線へ いちばん近い鉄道のマスから鉄道を 5 辺まで「急ぎ」で延ばす', () => {
    const w = cpu();
    setWar(w, 1, 2);
    road(w, hexAt(w.map, 2, 12), 0, 20, 2); // 首都から (22, 12) まで
    for (let h = 0; h < w.supply.length; h++) w.supply[h] = 100;
    const front = hexAt(w.map, 49, 12);
    w.supply[front] = 25; // 前線の 1 マスが届かない
    w.map.hex.food.fill(3);
    economyDay(w, 1);
    aiEconomyDay(w, 1);
    const r = jobs(w).filter((j) => j.what === 'edge' && j.key === 'rail');
    expect(r.length).toBe(5);
    expect(r.every((j) => j.pace === 'rush')).toBe(true);
    expect(r[0].hex).toBe(hexAt(w.map, 22, 12)); // 鉄道の終わりから
  });
});
