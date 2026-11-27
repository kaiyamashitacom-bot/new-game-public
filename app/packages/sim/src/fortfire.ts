// 防御物の自動の射撃 (S2-05 の残り・検証部 FRT-07、GAME_RULES 6 章「自動の射撃の当て方」DQ22)。毎刻み、戦いのあと。
// - 射程のある防御物 (砲台 2 マス・沿岸砲台 3 マス) が、支配する国と戦争している国の部隊を 1 つ撃つ (近い → 番号の小さい)
//   砲台は陸の部隊 (戦場の前の列にいる部隊は撃たない)、沿岸砲台は海の部隊 (艦)
// - 比 r = 打撃 (軽攻 × (1 − 硬さ) + 重攻 × 硬さ、沿岸は対艦) ÷ 受け止め (防御 × そのマスの守りの倍率)、0.10〜4.00
//   陸: 結束 −0.5 × K × r・兵力 −0.05 × r %。海: 兵力 −0.2 × r %
// - 1 刻みに弾薬 0.1 を国の在庫から使う (足りないと撃たない)。運ぶ形の世界では、防御物のマスに補給が届いていないと撃たない
// - 高射砲陣地 (空) は 2b の空の戦い (air.ts) の仕事
import { combat as C, fortsTable, terrains, unitDefs } from '@game/data';
import type { Changes } from './occupy';
import type { Unit, World } from './state';
import { distance, chunkOf } from './hex';
import { atWar, chunksControlledBy } from './world';
import { artyRangeAdd, coastalMul, fortFireMul } from './defense';

type Ranged = { id: number; key: string; range: number; soft: number; hard: number; antiShip: number };
const RANGED: Ranged[] = (
  fortsTable.forts as unknown as {
    key: string;
    fire?: { soft?: number; hard?: number; antiShip?: number; range?: number };
  }[]
)
  .map((f, i) => ({
    id: i + 1,
    key: f.key,
    range: f.fire?.range ?? 0,
    soft: Math.round((f.fire?.soft ?? 0) * 1000),
    hard: Math.round((f.fire?.hard ?? 0) * 1000),
    antiShip: Math.round((f.fire?.antiShip ?? 0) * 1000),
  }))
  .filter((f) => f.range > 0 && (f.soft || f.hard || f.antiShip));
const RANGED_BY_ID = new Map(RANGED.map((r) => [r.id, r]));
const AMMO_PER_TICK = 100; // 0.1 × 1000
const ONE = 1000;
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** 毎刻み: 射程のある防御物が撃つ。inFront = 戦場の前の列にいる部隊 */
export function fortFire(world: World, inFront: Set<number>, ch: Changes): void {
  if (RANGED.length === 0 || world.wars.length === 0) return;
  const hx = world.map.hex;
  const warring = new Set<number>();
  for (const w of world.wars) {
    warring.add(w.a);
    warring.add(w.b);
  }
  // 撃たれうる部隊 (戦争している国の部隊) を先に並べる
  const units = [...world.units.values()].filter((u) => warring.has(u.country)).sort((a, b) => a.id - b.id);
  for (const c of [...warring].sort((a, b) => a - b)) {
    const k = world.countries[c];
    if (!k || !k.alive) continue;
    for (const cid of chunksControlledBy(world, c))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        const f = hx.fort[h] ? RANGED_BY_ID.get(hx.fort[h]) : undefined;
        if (!f || hx.controller[h] !== c || hx.fortHp[h] <= 0) continue;
        const range = f.range + artyRangeAdd(k, f.key); // 要塞砲: 砲台の射程 2 → 3 (S2-40)
        if ((k.stock.ammo ?? 0) < AMMO_PER_TICK) continue;
        if (world.logistics && world.supply[h] < 50) continue;
        let best: Unit | undefined;
        let bd = Infinity;
        for (const u of units) {
          if (!atWar(world, c, u.country) || u.strength <= 0) continue;
          const sea = unitDefs[u.type].domain === 'sea';
          if (f.antiShip ? !sea || !u.atSea : sea || u.atSea || inFront.has(u.id)) continue;
          const d = distance(world.map, h, u.hex);
          if (d > range || d === 0) continue;
          if (d < bd) {
            bd = d;
            best = u;
          }
        }
        if (!best) continue;
        k.stock.ammo -= AMMO_PER_TICK;
        const def = unitDefs[best.type];
        const hard = def.hardness;
        // 要塞砲 +30%・沿岸の守り +20% (S2-40)
        const S = f.antiShip
          ? Math.floor((f.antiShip * coastalMul(k, f.key)) / ONE)
          : Math.floor((Math.floor((f.soft * (ONE - hard) + f.hard * hard) / ONE) * fortFireMul(k, f.key)) / ONE);
        const tm = ONE + (terrains[hx.terrain[best.hex]]?.defense ?? 0);
        const T = Math.max(1, Math.floor((Math.max(1, def.defense) * tm) / ONE));
        const r = clamp(Math.floor((S * ONE) / T), 100, 4000);
        if (f.antiShip) best.strength = Math.max(0, best.strength - Math.floor((200 * r) / ONE));
        else {
          best.org = Math.max(0, best.org - Math.floor((500 * Math.floor((C.K * r) / ONE)) / ONE));
          best.strength = Math.max(0, best.strength - Math.floor((50 * r) / ONE));
        }
        ch.chunks.add(chunkOf(best.hex));
      }
  }
}
