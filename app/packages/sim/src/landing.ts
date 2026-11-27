// 上陸がうまくいかなかった部隊の扱い (11/16 遊んでいる人の知らせ「敵の領土に上陸しようとすると、師団が海の上に出たまま動けなくなる」)。
// 上陸 (landShip) の部隊は、陸に上がるまで輸送船団の積み荷に残る (naval.ts orderLand)。上陸の戦いに負けた・幅 12 で入れなかった・
// 入れないマスだった部隊は、そのまま船に乗っている (もう一度上陸を命じられる)。
// 船にも乗らず上陸の途中でもない「海の上の部隊」(前の版で取り残された部隊・船が離れた部隊) は毎刻み:
//   1. 同じマスに自国の輸送船団があって積める → 乗る (コンピューターの国は 2 へ)
//   2. となりの自国が支配する陸のマス (入れる・敵がいない・幅が入る) → 上がる (補給の強い所 → 番号の小さい所)
//   3. いちばん近い自国が支配する陸のマス (幅が入る、距離 → 番号の小さい所) → 引き揚げる
// コンピューターの国は、上陸の作戦 (c.invasion) のない輸送船団に残った部隊も 2・3 で陸へ戻す (作戦は空の船団だけを使うため)
import { plain } from '@game/data';
import { chunkOf, distance, neighbors } from './hex';
import { canEnter } from './move';
import type { Changes } from './occupy';
import type { Unit, World } from './state';
import type { Ship } from './state2b';
import { Occupancy, addLog, chunksControlledBy, countryName, isLandHex, unitDef, widthAt } from './world';
import { seaOf } from './naval';

const nb = new Int32Array(6);

/** 上陸の途中 (陸へ向かって動いている) か */
const landingNow = (u: Unit) => u.order.kind === 'sea' && u.path.length > 0;

/** 積み荷の掃除: いない部隊・陸に上がった部隊・ほかの国の部隊を外す */
export function pruneCargo(world: World): void {
  if (!world.b2) return;
  for (const s of world.b2.ships) {
    if (!s.cargo.length) continue;
    const keep = s.cargo.filter((id) => {
      const u = world.units.get(id);
      return !!u && u.atSea && u.country === s.country;
    });
    if (keep.length !== s.cargo.length) s.cargo = keep;
  }
}

const isAi = (world: World, c: number) => {
  const k = world.countries[c];
  return !!k && k.alive && !k.isPlayer;
};

/** 陸のマス h へ部隊 u が上がれるか (入れる・敵の部隊がいない・幅が入る) */
function canStep(world: World, occ: Occupancy, u: Unit, h: number): boolean {
  if (h < 0 || !isLandHex(world, h) || world.map.hex.controller[h] !== u.country) return false;
  if (!canEnter(world, u.country, h, false)) return false;
  for (const id of occ.get(h)) {
    const v = world.units.get(id);
    if (v && !v.atSea && v.country !== u.country) return false;
  }
  return widthAt(world, occ, h) + unitDef(u).width <= plain.maxWidthPerHex;
}

/** 陸へ戻す先 (となり → いちばん近い自国の陸)。なければ −1 */
function shoreFor(world: World, occ: Occupancy, u: Unit): number {
  neighbors(world.map, u.hex, nb);
  let best = -1;
  let bestSup = -1;
  for (let d = 0; d < 6; d++) {
    const h = nb[d];
    if (!canStep(world, occ, u, h)) continue;
    const sup = world.supply[h] ?? 0;
    if (sup > bestSup || (sup === bestSup && h < best)) {
      bestSup = sup;
      best = h;
    }
  }
  if (best >= 0) return best;
  let bestD = Infinity;
  for (const cid of chunksControlledBy(world, u.country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (world.map.hex.controller[h] !== u.country) continue;
      const dd = distance(world.map, u.hex, h);
      if (dd > bestD || (dd === bestD && h > best)) continue;
      if (!canStep(world, occ, u, h)) continue;
      bestD = dd;
      best = h;
    }
  return best;
}

function goAshore(world: World, occ: Occupancy, u: Unit, to: number, ch: Changes): void {
  const near = distance(world.map, u.hex, to) <= 1;
  occ.move(u.id, u.hex, to);
  ch.chunks.add(chunkOf(u.hex));
  ch.chunks.add(chunkOf(to));
  u.hex = to;
  u.atSea = false;
  u.order = { kind: 'idle' };
  u.path = [];
  u.moveProgress = 0;
  u.entrench = 0;
  u.stillTicks = 0;
  addLog(
    world,
    'landing',
    [u.country],
    to,
    near
      ? `${countryName(world, u.country)}軍の一個師団、上陸をあきらめて自国の岸へ戻った。`
      : `${countryName(world, u.country)}軍の一個師団、海から自国の地へ引き揚げた。`,
  );
}

/** 毎刻み (戦いのあと、艦の 1 刻みの前): 積み荷の掃除と、海の上に取り残された部隊の扱い */
export function strandedAtSea(world: World, occ: Occupancy, ch: Changes): void {
  pruneCargo(world);
  let any = false;
  for (const u of world.units.values())
    if (u.atSea && !landingNow(u)) {
      any = true;
      break;
    }
  if (!any) return;
  const ships = world.b2?.ships ?? [];
  const shipOf = new Map<number, Ship>();
  for (const s of ships) for (const id of s.cargo) shipOf.set(id, s);
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    if (!u.atSea || landingNow(u)) continue;
    const ai = isAi(world, u.country);
    const on = shipOf.get(u.id);
    if (on) {
      // 船に乗っている (ふつう)。コンピューターの国は、作戦のない船団に残った部隊だけ陸へ戻す
      if (!ai || world.countries[u.country]?.invasion?.ship === on.id) continue;
      const to = shoreFor(world, occ, u);
      if (to < 0) continue;
      on.cargo = on.cargo.filter((id) => id !== u.id);
      goAshore(world, occ, u, to, ch);
      continue;
    }
    // 船にも乗っていない: 同じマスの自国の輸送船団に乗る (プレイヤーの国)
    if (!ai) {
      const s = ships.find(
        (x) =>
          x.country === u.country &&
          x.hex === u.hex &&
          !x.retreating &&
          x.cargo.length < (seaOf(world, x).cargo ?? 0),
      );
      if (s) {
        s.cargo.push(u.id);
        shipOf.set(u.id, s);
        u.order = { kind: 'idle' };
        u.path = [];
        u.moveProgress = 0;
        continue;
      }
    }
    const to = shoreFor(world, occ, u);
    if (to >= 0) goAshore(world, occ, u, to, ch);
  }
}
