// 霧 (視界) と監視塔 (S2-30、GAME_RULES 10 章「視界」・5 章「部隊の視界」・4 章「監視塔」)。
// visibleHexes(world, country) = 国が見えるマスの印 (0 = 見えない、1 = 見える、2 = 近くから見える: 森・密林・山・都市に隠れた敵も見える)。
// - 出どころ: 自国の部隊 (種類ごと)・町 2 / 都市・首都 3・ほかの建物 1・監視塔 6・自国のマス (国境の外 1)
// - 半径 = 基準 + 見る側のマスの地形 (丘 +1・山 +2・森 密林 −1、最低 1)、最大 12。山岳師団は山で さらに +1。高山のとなりの山の監視塔 +1
// - 高山は向こうが見えない: 見る側から見られるマスへの六角形の一直線の上 (両はしを除く) に高山があれば見えない
// - 隠れる地形: 森・密林・山・都市の敵の部隊は、監視塔か となりのマスからしか見えない (印 2)
// - 戦っている相手の部隊は、その戦場のあいだずっと見える (unitVisibleTo)
// レーダー (電子の技術) は 2b の研究が入ってから。整数だけ・決まった順
import { TERRAIN, unitDefs, visionTable } from '@game/data';
import { SITE, colOf, hexAt, neighbors, rowOf } from './hex';
import type { Unit, World } from './state';
import { buildingId } from './economy';
import { chunksControlledBy } from './world';
import { alliesOf } from './diplomacy';

const V = visionTable;
const TERR_ADD: Record<number, number> = {
  [TERRAIN.hill]: V.terrain.hill,
  [TERRAIN.mountain]: V.terrain.mountain,
  [TERRAIN.forest]: V.terrain.forest,
  [TERRAIN.jungle]: V.terrain.jungle,
};
const HIDING = new Set(V.hidingTerrain.map((k) => (TERRAIN as Record<string, number>)[k]));

/** 部隊の種類の視界の基準 */
export function unitVision(type: number): number {
  return (V.units as Record<string, number>)[unitDefs[type].key] ?? V.unitDefault;
}

/** 見る側のマスの地形を足した半径 (最低 1、最大 12) */
function radiusAt(world: World, h: number, base: number): number {
  return Math.max(1, Math.min(V.max, base + (TERR_ADD[world.map.hex.terrain[h]] ?? 0)));
}

/** 監視塔の半径 (高山のとなりの山 +1、壊れ度 50% で半分・100% で 0、占領中は半分) */
export function watchtowerRadius(world: World, h: number): number {
  const hx = world.map.hex;
  let r = radiusAt(world, h, V.watchtower);
  if (hx.terrain[h] === TERRAIN.mountain) {
    const nb = new Int32Array(6);
    neighbors(world.map, h, nb);
    if ([...nb].some((j) => j >= 0 && hx.terrain[j] === TERRAIN.highMountain))
      r += V.watchtowerNearHighMountain;
  }
  const dmg = hx.buildingDamage[h];
  if (dmg >= 100) return 0;
  if (dmg >= 50) r = Math.floor(r / 2);
  if (hx.owner[h] !== hx.controller[h]) r = Math.floor(r / 2);
  return Math.min(V.max, r);
}

/** 奇数行ずらしの (列, 行) → 軸の座標 q */
const qOf = (col: number, row: number) => col - ((row - (row & 1)) >> 1);
/** 整数の割り算の四捨五入 (d > 0) */
const roundDiv = (x: number, d: number) => Math.floor((2 * x + d) / (2 * d));

/**
 * 出どころ h から半径 r のマスに印 v をつける (大きい方を残す)。
 * 半径の中に高山があるときだけ、一直線の上の高山でさえぎる
 */
function mark(world: World, out: Uint8Array, h: number, r: number, v: number, near: number): void {
  if (r <= 0) return;
  const L = world.map;
  const hx = L.hex;
  const c0 = colOf(L, h);
  const r0 = rowOf(L, h);
  const q0 = qOf(c0, r0);
  // 半径の中の高山 (なければ一直線を調べない)
  let hasHigh = false;
  for (let dq = -r; dq <= r && !hasHigh; dq++)
    for (let dr = Math.max(-r, -dq - r); dr <= Math.min(r, -dq + r); dr++) {
      const rr = r0 + dr;
      const j = hexAt(L, q0 + dq + ((rr - (rr & 1)) >> 1), rr);
      if (j >= 0 && hx.terrain[j] === TERRAIN.highMountain) {
        hasHigh = true;
        break;
      }
    }
  for (let dq = -r; dq <= r; dq++)
    for (let dr = Math.max(-r, -dq - r); dr <= Math.min(r, -dq + r); dr++) {
      const rr = r0 + dr;
      const j = hexAt(L, q0 + dq + ((rr - (rr & 1)) >> 1), rr);
      if (j < 0) continue;
      const n = (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) >> 1;
      if (hasHigh && n > 1 && blocked(world, q0, r0, dq, dr, n)) continue;
      const val = n <= near ? 2 : v;
      if (out[j] < val) out[j] = val;
    }
}

/** 六角形の一直線 (両はしを除く) に高山があるか。立方体の座標を N 等分して丸める (整数、少しずらして同じを避ける) */
function blocked(world: World, q0: number, r0: number, dq: number, dr: number, n: number): boolean {
  const L = world.map;
  const D = 6 * n;
  for (let i = 1; i < n; i++) {
    const x = 6 * (q0 * n + dq * i) + 1;
    const z = 6 * (r0 * n + dr * i) - 3;
    const y = -x - z; // ずらし +1・+2・−3 の合計は 0
    let rx = roundDiv(x, D);
    let rz = roundDiv(z, D);
    const ry = roundDiv(y, D);
    const ex = Math.abs(rx * D - x);
    const ey = Math.abs(ry * D - y);
    const ez = Math.abs(rz * D - z);
    if (ex > ey && ex > ez) rx = -ry - rz;
    else if (!(ey > ez)) rz = -rx - ry;
    const j = hexAt(L, rx + ((rz - (rz & 1)) >> 1), rz);
    if (j >= 0 && L.hex.terrain[j] === TERRAIN.highMountain) return true;
  }
  return false;
}

/**
 * 国 country が見えるマス (0 / 1 / 2)。マスの番号で引く (長さ = 区画の数 × 1024)。
 * satellites = false で軍事衛星 (S2-39) の視界を入れない (潜水艦は衛星では見えないので、visibleShips がそれで確かめる)
 */
/**
 * out[i] = max(out[i], o[i]) を 4 マスずつ (11/19「重さの原因探して」: コンピューターの国の作戦で、同盟国ごとに地図 82 万マスを
 * 1 マスずつ比べていた)。視界の印は 0・1・2 だけなので、OR して 3 (= 1 と 2) を 2 に戻せば max と同じ
 */
function maxInto(out: Uint8Array, o: Uint8Array): void {
  const n = out.length >> 2;
  const a = new Uint32Array(out.buffer, out.byteOffset, n);
  const b = new Uint32Array(o.buffer, o.byteOffset, n);
  for (let i = 0; i < n; i++) {
    const y = b[i];
    if (y === 0) continue;
    const m = a[i] | y;
    a[i] = m & ~(m & (m >>> 1) & 0x01010101);
  }
  for (let i = n << 2; i < out.length; i++) if (o[i] > out[i]) out[i] = o[i];
}

export function visibleHexes(world: World, country: number, satellites = true): Uint8Array {
  const out = ownVisible(world, country);
  // 同盟国どうしは視界を分け合う (10 章、S4-06)
  for (const a of world.treaties.length ? alliesOf(world, country) : []) {
    maxInto(out, ownVisible(world, a));
  }
  // 軍事衛星 (S2-39、Q31 = A): 見張る空域の全部のマスを「近くから見える」(印 2。地形・高山・隠れる地形を通す)
  if (satellites)
    for (const z of satVisionZones(world, country)) {
      if (!world.map.chunks.has(z)) continue;
      const o = z << 10;
      for (let i = 0; i < 625; i++) out[o + i] = 2;
    }
  return out;
}

// ---------------------------------------------------------------- 軍事衛星の視界 (S2-39)
/** 衛星が働いているか (軌道に着いていて、維持を払えた) */
export function satelliteWorking(world: World, s: { readyTick: number; unpaid?: boolean }): boolean {
  return s.readyTick <= world.tick && !s.unpaid;
}
/** country 自身の働いている衛星が見張る空域 (区画の番号の小さい順、重なりなし) */
export function ownSatZones(world: World, country: number): number[] {
  const list = world.b2?.satellites;
  if (!list?.length) return [];
  const out = new Set<number>();
  for (const s of list) if (s.country === country && satelliteWorking(world, s)) out.add(s.zone);
  return [...out].sort((a, b) => a - b);
}
/**
 * 国 country から衛星で見える空域 = 自国と同盟国の働いている衛星が見張る空域 (区画の番号の小さい順)。
 * サーバーの霧もこれを使う (空域 z の 625 マスが全部見える。潜水艦は除く)
 */
export function satVisionZones(world: World, country: number): number[] {
  const list = world.b2?.satellites;
  if (!list?.length) return [];
  const who = new Set<number>([country]);
  if (world.treaties.length) for (const a of alliesOf(world, country)) who.add(a);
  const out = new Set<number>();
  for (const s of list) if (who.has(s.country) && satelliteWorking(world, s)) out.add(s.zone);
  return [...out].sort((a, b) => a - b);
}

/**
 * 国 country から見える艦の番号 (自国の艦も。小さい順)。ほかの国の潜水艦は衛星の視界では見えない (S2-39)。
 * mask / noSat を渡せば作り直さない (noSat = visibleHexes(world, country, false))
 */
export function visibleShips(
  world: World,
  country: number,
  mask: Uint8Array = visibleHexes(world, country),
  noSat?: Uint8Array,
): number[] {
  const out: number[] = [];
  const ships = world.b2?.ships ?? [];
  let base = noSat;
  for (const x of ships) {
    if (x.country !== country && !mask[x.hex]) continue;
    if (x.country !== country && unitDefs[x.type].key === 'submarine') {
      base ??= satVisionZones(world, country).length ? visibleHexes(world, country, false) : mask;
      if (!base[x.hex]) continue;
    }
    out.push(x.id);
  }
  return out.sort((a, b) => a - b);
}

function ownVisible(world: World, country: number): Uint8Array {
  const L = world.map;
  const hx = L.hex;
  const out = new Uint8Array(L.capacity << 10);
  const tower = buildingId('watchtower');
  const nb = new Int32Array(6);
  // 自国のマスと建物・町・都市・監視塔
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      if (out[h] < 1) out[h] = 1;
      // 国境の外 1 マス
      neighbors(L, h, nb);
      for (const j of nb) if (j >= 0 && out[j] < 1) out[j] = 1;
      const st = hx.site[h];
      if (st !== SITE.none)
        mark(world, out, h, radiusAt(world, h, st === SITE.town ? V.sites.town : V.sites.city), 1, 1);
      else if (hx.building[h] === tower) mark(world, out, h, watchtowerRadius(world, h), 2, 99);
      else if (hx.building[h]) mark(world, out, h, radiusAt(world, h, V.building), 1, 1);
    }
  // 部隊
  for (const u of world.units.values()) {
    if (u.country !== country) continue;
    let r = radiusAt(world, u.hex, unitVision(u.type));
    if (unitDefs[u.type].key === 'mountain' && hx.terrain[u.hex] === TERRAIN.mountain)
      r += V.mountainUnitOnMountain;
    mark(world, out, u.hex, Math.min(V.max, r), 1, 1);
  }
  return out;
}

/** 国 country から部隊 u が見えるか (mask = visibleHexes の答え)。自国の部隊・戦っている相手はいつも見える */
export function unitVisibleTo(world: World, country: number, u: Unit, mask: Uint8Array): boolean {
  if (u.country === country) return true;
  const hx = world.map.hex;
  for (const b of world.battles)
    if (
      (b.attacker === country || b.defender === country) &&
      (b.attacker === u.country || b.defender === u.country)
    ) {
      if (b.hex === u.hex) return true;
      const nb = new Int32Array(6);
      neighbors(world.map, b.hex, nb);
      if ([...nb].includes(u.hex)) return true;
    }
  const v = mask[u.hex];
  if (!v) return false;
  // 森・密林・山・都市に隠れた部隊は、監視塔か となりからだけ
  if (v < 2 && (HIDING.has(hx.terrain[u.hex]) || hx.site[u.hex] >= SITE.city)) return false;
  return true;
}

/** 国 country から見える (ほかの国の) 部隊の番号 (小さい順)。Worker が画面へ返す部隊を選ぶのに使う */
export function visibleUnits(world: World, country: number): number[] {
  const mask = visibleHexes(world, country);
  const out: number[] = [];
  for (const u of world.units.values()) if (unitVisibleTo(world, country, u, mask)) out.push(u.id);
  return out.sort((a, b) => a - b);
}

/**
 * 国 country に見せてよい戦場 (F2、11/12 21:05 設計部): (a) 自分 (と同盟国、段階 4) が戦っている戦場は full = true (数値まで)、
 * (b) 戦場のマスがいま見えている戦場は full = false (国・見えている部隊の種類と数・段の印・予想まで。兵力・結束の数値は出さない)。
 * ほかは返さない。並びは戦場の番号の順
 */
export function visibleBattles(
  world: World,
  country: number,
  mask: Uint8Array = visibleHexes(world, country),
): { battle: World['battles'][number]; full: boolean }[] {
  const out: { battle: World['battles'][number]; full: boolean }[] = [];
  for (const b of [...world.battles].sort((x, y) => x.id - y.id)) {
    if (b.attacker === country || b.defender === country) out.push({ battle: b, full: true });
    else if (mask[b.hex]) out.push({ battle: b, full: false });
  }
  return out;
}
