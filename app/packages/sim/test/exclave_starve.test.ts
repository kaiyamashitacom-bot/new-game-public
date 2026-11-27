// 11/16 遊んでいる人の知らせ「飛び地にいる師団が消える」: 補給の届かない飛び地では糧食が 0 のままで、兵力が 1 日 0.5% ずつ減って 0 になり、
// 世界のどこかで戦いがある刻みに resolveBattles が記録なしで消していた。飢えで減る兵力は 10% まで (logistics.json foodShort.minStrengthPct)
import { describe, expect, it } from 'vitest';
import { TERRAIN } from '@game/data';
import { TICKS_PER_DAY, hexAt, step, type LogEntry, type World } from '../src/index';
import { addUnit, setWar, testWorld } from './helpers';

/** 国 1 の飛び地 (国 2 の土地の中の 1 マス) */
function exclaveWorld(): { w: World; h: number } {
  const w = testWorld();
  w.logistics = true; // 運ぶ形の補給 (本番の世界と同じ)
  w.countries[1].isPlayer = true;
  w.countries[2].isPlayer = true; // コンピューターが攻めないように
  const h = hexAt(w.map, 70, 30);
  // 海に囲まれた島 (港なし): 補給の道がつながらない
  for (let y = 26; y <= 34; y++)
    for (let x = 66; x <= 74; x++) {
      const s = hexAt(w.map, x, y);
      w.map.hex.terrain[s] = TERRAIN.deepSea;
      w.map.hex.owner[s] = 0;
      w.map.hex.controller[s] = 0;
    }
  w.map.hex.terrain[h] = TERRAIN.plain;
  w.map.hex.owner[h] = 1;
  w.map.hex.controller[h] = 1;
  return { w, h };
}

describe('飛び地の師団', () => {
  it('補給の届かない飛び地で 1 年いても消えない (兵力は 10% まで。落ちたら記録で知らせる)', () => {
    const { w, h } = exclaveWorld();
    const u = addUnit(w, 1, 'infantry', h, { order: { kind: 'hold' } });
    // 維持の払えない減り (economy.ts) と分けて見るため、お金は十分に (段階 5 の景気・世界の出来事でお金が減ることがある)
    w.countries[1].stock.money = 1_000_000_000_000;
    // 古い記録は消える (11/19 logprune) ので、刻みごとの記録を集めて見る
    const seen: LogEntry[] = [];
    for (let t = 0; t < TICKS_PER_DAY * 365; t++) seen.push(...step(w).log);
    expect(u.supplyFood).toBeLessThan(1000);
    // ほかの所で戦いがある刻み (兵力 0 の部隊は、ここで記録なしで消されていた)
    setWar(w, 1, 2);
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 5));
    w.battles.push({
      id: w.nextBattleId++,
      hex: hexAt(w.map, 11, 5),
      attacker: 2,
      defender: 1,
      startTick: w.tick,
      amphibious: false,
    });
    void a;
    seen.push(...step(w).log);
    expect(w.units.has(u.id)).toBe(true);
    expect(u.strength).toBe(10_000);
    expect(seen.some((e) => e.kind === 'unsupplied' && e.text.includes('兵力 10%'))).toBe(true);
  });
});
