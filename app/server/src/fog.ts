// 霧をサーバーで (STAGE3 S3-06、GAME_RULES 10 章)。国ごとに「見えるマス」を作り、見えない敵の部隊は送らない。
// sim にまだ見えるマスの関数がない (S2-30 は作業中) ので、サーバーに 10 章の決まりの形を置く。
// sim に visibleHexes が入ったら、この fogOf の中身をそれに替える (呼ぶ側は変えない)。
// まだ入れていない決まり: 監視塔 (表にない)・レーダー (研究)・偵察機・潜水艦の探知・高山の向こう (一直線)。
import { TERRAIN, unitDefs } from '@game/data';
import { CHUNK_STRIDE, SITE, neighbor, satVisionZones, type World } from '@game/sim';

/** 部隊の見える半径の基準 (GAME_RULES 5 章「部隊の視界」)。表にない種類は 2 */
export const UNIT_VISION: Record<string, number> = {
  infantry: 2,
  mountain: 2,
  cavalry: 4,
  motorized: 2,
  mechanized: 2,
  lightTank: 2,
  mediumTank: 1,
  heavyTank: 1,
  artillery: 1,
  antiTank: 1,
  antiAir: 1,
  engineer: 2,
  airborne: 2,
  assaultGun: 1,
  tankDestroyer: 1,
  selfPropelledGun: 1,
  armoredCar: 5,
  destroyer: 4,
  lightCruiser: 4,
  heavyCruiser: 3,
  battleship: 3,
  carrier: 5,
  submarine: 2,
  transport: 2,
  minesweeper: 3,
};
const MAX_RADIUS = 12;

/** 見る側がいるマスの地形で足す数 (丘 +1・山 +2・森・密林 −1) */
function terrainBonus(t: number): number {
  if (t === TERRAIN.hill) return 1;
  if (t === TERRAIN.mountain) return 2;
  if (t === TERRAIN.forest || t === TERRAIN.jungle) return -1;
  return 0;
}

/** 隠れる地形 (森・密林・山・都市): となりのマスからしか見えない */
function hides(world: World, h: number): boolean {
  const t = world.map.hex.terrain[h];
  if (t === TERRAIN.forest || t === TERRAIN.jungle || t === TERRAIN.mountain) return true;
  const s = world.map.hex.site[h];
  return s === SITE.city || s === SITE.capital;
}

export class Fog {
  /** 半径の中 (0 = 見えない、1 以上 = 見える。中の数は広げるときの残りの半径 + 1) */
  readonly seen: Uint8Array;
  /** 出どころのとなり以内 (隠れる地形の敵も見える) */
  readonly near: Uint8Array;
  /** 戦場で戦っている相手の部隊 */
  readonly battleFoes = new Set<number>();
  /** 軍事衛星の視界だけで見えるマス (潜水艦は見えない。S2-39) */
  readonly satOnly = new Set<number>();
  private touched: number[] = [];

  constructor(
    readonly world: World,
    readonly country: number,
  ) {
    const n = world.map.capacity * CHUNK_STRIDE;
    this.seen = new Uint8Array(n);
    this.near = new Uint8Array(n);
    this.recompute();
  }

  /** 部隊が動いた・国境が変わったときに作り直す */
  recompute(): void {
    const w = this.world;
    const cap = w.map.capacity * CHUNK_STRIDE;
    if (this.seen.length < cap) throw new Error('地図が広がった (Fog を作り直す)');
    for (const h of this.touched) {
      this.seen[h] = 0;
      this.near[h] = 0;
    }
    this.touched = [];
    this.battleFoes.clear();
    this.satOnly.clear();
    const me = this.country;
    if (!me) return;
    const hx = w.map.hex;
    // 部隊
    for (const u of w.units.values()) {
      if (u.country !== me) continue;
      const key = unitDefs[u.type]?.key ?? '';
      const base = UNIT_VISION[key] ?? 2;
      const bonus = u.atSea
        ? 0
        : terrainBonus(hx.terrain[u.hex]) +
          (key === 'mountain' && hx.terrain[u.hex] === TERRAIN.mountain ? 1 : 0);
      this.spread(u.hex, Math.min(MAX_RADIUS, Math.max(1, base + bonus)));
    }
    // 自国の町・都市・首都と、ほかの建物。自国のマスはとなり 1 (isVisible で見る)
    for (const [h, r] of siteSources(w).get(me) ?? []) this.spread(h, r);
    // 戦場: 戦っている相手の部隊は、その戦場のあいだずっと見える
    // (守る側 = 戦場のマスにいる部隊、攻める側 = そのマスへ攻める命令でとなりにいる部隊)
    const mine = w.battles.filter((b) => b.attacker === me || b.defender === me);
    if (mine.length) {
      const byHex = new Map(mine.map((b) => [b.hex, b.attacker === me ? b.defender : b.attacker]));
      for (const b of mine) this.mark(b.hex, true);
      for (const u of w.units.values()) {
        const foe = byHex.get(u.hex);
        if (foe !== undefined && u.country === foe) this.battleFoes.add(u.id);
        if (u.order.kind === 'attack') {
          const f2 = byHex.get(u.order.target);
          if (f2 !== undefined && u.country === f2) this.battleFoes.add(u.id);
        }
      }
    }
    // 軍事衛星 (S2-39、GAME_RULES 10 章の視界の出どころ): 自国・同盟国の衛星が見張る空域の全マス (隠れる地形の部隊も)
    for (const z of satVisionZones(w, me)) {
      if (!w.map.chunks.has(z)) continue;
      for (let i = 0; i < 625; i++) {
        const h = z * CHUNK_STRIDE + i;
        if (!this.seen[h] && !this.ownOrNextToOwn(h)) this.satOnly.add(h);
        this.mark(h, true);
      }
    }
  }

  /** 潜水艦が見えるか: 衛星の視界だけのマスでは見えない */
  seesSub(h: number): boolean {
    return this.isVisible(h) && !this.satOnly.has(h);
  }

  /** マス h が見えるか (部隊の半径・建物の半径・自国のマスとそのとなり) */
  isVisible(h: number): boolean {
    if (!this.country) return false;
    if (this.seen[h]) return true;
    return this.ownOrNextToOwn(h);
  }

  /** 部隊が見えるか (自国・戦っている相手・見えるマスで、隠れる地形なら となりから) */
  seesUnit(u: { id: number; country: number; hex: number }): boolean {
    if (!this.country) return false;
    if (u.country === this.country) return true;
    if (this.battleFoes.has(u.id)) return true;
    if (!this.isVisible(u.hex)) return false;
    if (!hides(this.world, u.hex)) return true;
    return this.near[u.hex] === 1 || this.ownOrNextToOwn(u.hex);
  }

  private ownOrNextToOwn(h: number): boolean {
    const me = this.country;
    const hx = this.world.map.hex;
    if (hx.controller[h] === me) return true;
    for (let d = 0; d < 6; d++) {
      const n = neighbor(this.world.map, h, d);
      if (n >= 0 && hx.controller[n] === me) return true;
    }
    return false;
  }

  private mark(h: number, near: boolean): void {
    if (!this.seen[h]) {
      this.seen[h] = 1;
      this.touched.push(h);
    }
    if (near) this.near[h] = 1;
  }

  /**
   * h から半径 r のマスを見えるにする。range[マス] = 残りの半径 + 1 を持ち、
   * もっと遠くまで届く出どころがもう通ったマスは広げない (出どころが重なっても速い)
   */
  private spread(h: number, r: number): void {
    const range = this.seen;
    this.mark(h, true);
    if (range[h] > r) return;
    range[h] = r + 1;
    let ring = [h];
    for (let rem = r; rem > 0 && ring.length; rem--) {
      const next: number[] = [];
      for (const x of ring)
        for (let d = 0; d < 6; d++) {
          const n = neighbor(this.world.map, x, d);
          if (n < 0 || range[n] >= rem) continue;
          this.mark(n, rem === r);
          range[n] = rem;
          next.push(n);
        }
      ring = next;
    }
  }
}

/** 町・都市・建物の出どころ (国 → [マス, 半径])。世界の刻みごとに 1 回だけ全部のマスを見る (国ごとに見ない) */
const siteCache = new WeakMap<World, { tick: number; v: number; map: Map<number, [number, number][]> }>();
function siteSources(w: World): Map<number, [number, number][]> {
  const c = siteCache.get(w);
  if (c && c.tick === w.tick && c.v === w.mapVersion) return c.map;
  const map = new Map<number, [number, number][]>();
  const hx = w.map.hex;
  // 読み込んだ部品の値は先に手元へ (試験の変換では 1 回ずつ読むと遅い)
  const town = SITE.town;
  const city = SITE.city;
  const capital = SITE.capital;
  const { site, building, controller } = hx;
  for (const cid of [...w.map.chunks.keys()].sort((a, b) => a - b)) {
    const a = cid * CHUNK_STRIDE;
    for (let i = 0; i < 625; i++) {
      const h = a + i;
      const s = site[h];
      const r = s === town ? 2 : s === city || s === capital ? 3 : building[h] ? 1 : 0;
      if (!r) continue;
      const owner = controller[h];
      if (!owner) continue;
      let l = map.get(owner);
      if (!l) map.set(owner, (l = []));
      l.push([h, Math.min(MAX_RADIUS, Math.max(1, r + terrainBonus(hx.terrain[h])))]);
    }
  }
  siteCache.set(w, { tick: w.tick, v: w.mapVersion, map });
  return map;
}
