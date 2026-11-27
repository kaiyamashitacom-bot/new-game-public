// 運ぶ形の補給 (S2-06、GAME_RULES 7-2、TECH 3 章「補給の計算」) と補充 (S2-08)。world.logistics のときだけ動く。
// 国ごとにゲーム 1 日に 1 回 (countryDay の中):
//   1. 使う: きのう動いた・戦った部隊は 要る量を携行から使い、足り具合 q (糧食・燃料・弾薬 ‰) を部隊に書く
//   2. 拠点: 首都・都市・町・港・鉄道の終点・空の道の飛び地の側の空港 (自国が支配)。在庫の上限 = 受け取る部隊の 40 日分 (最低 800、町 4,000・都市 12,000)
//   3. 幹線: 国の倉庫 (自国の首都・都市) から「いちばん太い道」の木 (太さ = 道すじのいちばん細い所: 鉄道 240 / 道路 60 / 道なし 30 / 港と港 / 空港と空港)。
//      自国・同盟国・通行の許可をくれた国のマスを通る (11/16 囲まれた飛び地。末端は無主地も)
//      拠点を ① 優先 → ② 戦っている部隊が受け取る → ③ ほか、同じ中は倉庫から近い順 → マスの番号の順に、残っている道の量の中で運ぶ
//   4. 末端: 部隊は重さ 20 以内のいちばん近い拠点から受け取る (0〜8 は 100%、20 で 50%)。在庫が足りなければ同じ割合で、余りは番号の小さい部隊へ
//   5. 補充 (S2-08): 拠点から 20 以内で 3 つとも q ≥ 0.5 なら兵力 +2%/日 (兵員と材料の 2% を使う)
// 整数・決まった順だけ。まとめて進めても 1 刻みずつでも同じ。
import { TERRAIN, cityTerrain, infraRule, logisticsTable, terrains, unitDefs } from '@game/data';
import { SITE, neighbors, opposite } from './hex';
import { Heap } from './path';
import type { Depot, Unit, World } from './state';
import { isWallHex, wallBlocksSupply } from './fort';
import { markEnemyUnitHexes, markSupplyPass } from './supply';
import { addLog, chunksControlledBy } from './world';
import { buildingId } from './economy';
import { ownLaneLinks } from './sealanes';
import { airTrunkCap, airTrunkCost, ownAirLinks } from './airlanes';
import { replenishExp } from './veterancy';
import { policyMul } from './policy';

const LT = logisticsTable;
/** 末端の届かないマスの world.supply (段階 1 の「囲まれた」と同じ 25) */
const CUT_PCT = 25;
const K = 1000;
/** 部隊の印: きのう動いた / 戦った (move.ts・combat.ts が立て、logisticsDay が消す) */
export const ACT_MOVED = 1;
export const ACT_FOUGHT = 2;

const T_LAND = terrains.map((t) => !t.water && t.passable);
const T_MOVE = terrains.map((t) => t.moveCost);
const T_SUPPLY = terrains.map((t) => t.supplyCost);

/** 部隊 1 つの 1 日に要る量 [糧食, 燃料, 弾薬] (× 1000) */
export function unitNeeds(type: number): [number, number, number] {
  const n = (LT.needs as unknown as Record<string, number[]>)[unitDefs[type].key] ?? [10, 0, 4];
  return [n[0] * K, n[1] * K, n[2] * K];
}
/** 携行の上限 (20 日分) */
function carryMax(type: number): [number, number, number] {
  const n = unitNeeds(type);
  return [n[0] * LT.carryDays, n[1] * LT.carryDays, n[2] * LT.carryDays];
}
function carryOf(u: Unit): { food: number; fuel: number; ammo: number } {
  if (!u.carry) {
    const m = carryMax(u.type);
    u.carry = { food: m[0], fuel: m[1], ammo: m[2] };
  }
  return u.carry;
}

let nb = new Int32Array(6);
/** 使い回す配列 */
let stamp = new Int32Array(0);
let distA = new Int32Array(0);
let capA = new Int32Array(0);
let fromA = new Int32Array(0);
let srcA = new Int32Array(0);
let block = new Uint8Array(0);
/** 補給が通れる、ほかの国の印 (国の番号で引く。logisticsDay・supplyReach の中だけ立てる。11/16) */
let passA = new Uint8Array(0);
/** 調べ終えた印 (Set の代わり)・末端の答え (Map の代わり。tStamp が round と同じマスだけ) */
let closedA = new Int32Array(0);
let tStamp = new Int32Array(0);
let tDi = new Int32Array(0);
let tPct = new Uint8Array(0);
let round = 0;
function ensure(n: number) {
  if (stamp.length !== n) {
    stamp = new Int32Array(n);
    distA = new Int32Array(n);
    capA = new Int32Array(n);
    fromA = new Int32Array(n);
    srcA = new Int32Array(n);
    block = new Uint8Array(n);
    closedA = new Int32Array(n);
    tStamp = new Int32Array(n);
    tDi = new Int32Array(n);
    tPct = new Uint8Array(n);
    round = 0;
  }
  nb = new Int32Array(6);
  return ++round;
}

/**
 * 1 歩の重さ ×1000 (7-1 と同じ測り方: 地形 × 道路 0.5 / 鉄道 0.2 × 砂漠など)。own = 無主地を通らない (幹線)、そうでなければ無主地も (末端)。
 * 同盟国と通行の許可をくれた国 (passA に印) のマスはどちらも通る (11/16)
 */
function stepCost(
  world: World,
  country: number,
  from: number,
  to: number,
  dir: number,
  own: boolean,
): number {
  const hx = world.map.hex;
  const ctl = hx.controller[to];
  if (ctl !== country && (ctl === 0 ? own : !passA[ctl])) return -1;
  if (block[to]) return -1;
  // 防壁・城門 (防御物のあるマスだけ調べる。重さ PRF2-01)。城門は passA に印のある国 (同盟国・通行の許可) の物も通る (11/16)。
  // 出る側 (from) の isWallHex は城門を含まないので、誰の城門からも出られる (入れた国だけが入っている)
  if (
    (hx.fort[to] && wallBlocksSupply(world, country, to, passA)) ||
    (hx.fort[from] && isWallHex(world, from))
  )
    return -1;
  const tid = hx.terrain[to];
  if (!T_LAND[tid]) return -1;
  let c = hx.site[to] === SITE.city ? cityTerrain.moveCost : T_MOVE[tid];
  if (hx.rails[from] & (1 << dir) && !(hx.railDamage[from] & (1 << dir)))
    c = Math.floor((c * infraRule.railSupply) / 1000);
  else if (hx.roads[from] & (1 << dir) || hx.rails[from] & (1 << dir))
    c = Math.floor((c * infraRule.roadSupply) / 1000);
  return Math.floor((c * T_SUPPLY[tid]) / 1000);
}
/** 辺の太さ (1 日に運べる量 × 1000): 壊れていない鉄道 240・道路 60 (壊れた鉄道も道路の扱い)・道なし 15 */
function edgeCap(world: World, from: number, dir: number): number {
  const hx = world.map.hex;
  if (hx.rails[from] & (1 << dir) && !(hx.railDamage[from] & (1 << dir))) return LT.trunk.rail * K;
  if (hx.roads[from] & (1 << dir) || hx.rails[from] & (1 << dir)) return LT.trunk.road * K;
  return LT.trunk.none * K;
}
const edgeKey = (a: number, dir: number, b: number) => (a < b ? a * 6 + dir : b * 6 + opposite(dir));
const seaKey = (a: number, b: number) => -(Math.min(a, b) * 8388608 + Math.max(a, b)) - 1;

/** 拠点の種類と上限の元 */
type Spot = {
  hex: number;
  kind: 'capital' | 'city' | 'town' | 'port' | 'railEnd' | 'airport';
  warehouse: boolean;
  port: number;
};

/** 国の拠点になるマス (マスの番号の順) */
export function depotSpots(world: World, country: number): Spot[] {
  const hx = world.map.hex;
  const port = buildingId('port');
  const portMul = policyMul(world.countries[country], 'portSupply');
  // 空の道 (11/16) の飛び地の側の端 (from。本土の側の端は拠点にしない: 本土の空港が幹線の量を先に使い切らないように) も拠点。線のない国は空
  const airEnds = new Set<number>();
  for (const l of world.countries[country]?.airLanes ?? []) airEnds.add(l.from);
  const out: Spot[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.terrain[h] === TERRAIN.highMountain) continue;
      const site = hx.site[h];
      const isPort = hx.building[h] === port;
      let rails = 0;
      for (let d = 0; d < 6; d++) if (hx.rails[h] & (1 << d) && !(hx.railDamage[h] & (1 << d))) rails++;
      const railEnd = rails === 1;
      const air = airEnds.size > 0 && airEnds.has(h);
      if (site === SITE.none && !isPort && !railEnd && !air) continue;
      const kind =
        site === SITE.capital
          ? 'capital'
          : site === SITE.city
            ? 'city'
            : site === SITE.town
              ? 'town'
              : isPort
                ? 'port'
                : railEnd
                  ? 'railEnd'
                  : 'airport';
      const portCap = !isPort
        ? 0
        : Math.floor(
            ((site >= SITE.city ? LT.port.city : site === SITE.town ? LT.port.town : LT.port.other) * K * portMul) / 1000,
          ); // 国の歩み (S5-01)「港の整備」: 港の補給の量 +20%
      // 国の倉庫は自国の首都と都市 (7-2)
      out.push({ hex: h, kind, warehouse: site >= SITE.city && hx.owner[h] === country, port: portCap });
    }
  return out.sort((a, b) => a.hex - b.hex);
}

/** 国 country の 1 日の補給 (countryDay の中、economyDay・生産のあと)。inBattle = 戦場にいる部隊 */
export function logisticsDay(world: World, country: number, inBattle: Set<number>): void {
  if (!world.logistics) return;
  const c = world.countries[country];
  const hx = world.map.hex;
  const mine: Unit[] = [];
  for (const u of world.units.values()) if (u.country === country && !u.atSea) mine.push(u);

  // 1. 使う (きのうの分)
  for (const u of mine) {
    const need = unitNeeds(u.type);
    const cr = carryOf(u);
    const act = u.act ?? 0;
    const use = (have: number, n: number, today: boolean): [number, number] => {
      if (n === 0) return [have, 1000];
      if (!today) return [have, have >= n ? 1000 : Math.floor((have * 1000) / n)];
      const got = Math.min(have, n);
      return [have - got, Math.floor((got * 1000) / n)];
    };
    let q: number;
    [cr.food, q] = use(cr.food, need[0], true);
    u.supplyFood = q;
    [cr.fuel, q] = use(cr.fuel, need[1], (act & (ACT_MOVED | ACT_FOUGHT)) !== 0);
    u.supplyFuel = q;
    [cr.ammo, q] = use(cr.ammo, need[2], (act & ACT_FOUGHT) !== 0);
    u.supplyAmmo = q;
    u.act = 0;
    // 糧食が足りないと 結束 −3(1−q)/日・兵力 −0.5(1−q)%/日 (結束の戻りは tick.ts で止める)
    if (u.supplyFood < 1000) {
      const lack = 1000 - u.supplyFood;
      u.org = Math.max(0, u.org - Math.floor((LT.foodShort.orgPerDay * 1000 * lack) / 1000));
      // 飢えでは消えない: 兵力は minStrengthPct (10%) まで (11/16「飛び地にいる師団が消える」。補給の届かない飛び地で
      // 兵力が 0 になり、どこかで戦いのある刻みに resolveBattles が記録なしで消していた)
      const floor = Math.min(u.strength, Math.round(LT.foodShort.minStrengthPct * 1000));
      const before = u.strength;
      u.strength = Math.max(
        floor,
        u.strength - Math.floor((LT.foodShort.strengthPctPerDay * 1000 * lack) / 1000),
      );
      if (before > floor && u.strength === floor)
        addLog(
          world,
          'unsupplied',
          [country],
          u.hex,
          `${unitDefs[u.type].name}、糧食が尽きて兵力 ${LT.foodShort.minStrengthPct}% まで落ちた (補給の届く所へ戻すまで回復しない)。`,
        );
    }
    const was = u.halted;
    const halted =
      need[1] > 0 && u.supplyFuel === 0
        ? 'fuel'
        : u.supplyFood === 0
          ? 'food'
          : u.supplyAmmo === 0 && need[2] > 0
            ? 'ammo'
            : undefined;
    if (halted) u.halted = halted;
    else delete u.halted;
    if (halted === 'fuel' && was !== 'fuel' && c.isPlayer)
      addLog(world, 'halted', [country], u.hex, `${unitDefs[u.type].name}、燃料欠乏により停止。`);
  }

  // 2. 拠点 (前の日の在庫を引き継ぐ。なくなった拠点の在庫は消える)
  const spots = depotSpots(world, country);
  const old = new Map<number, Depot>();
  for (const d of world.depots) if (d.country === country) old.set(d.hex, d);
  const depots: Depot[] = spots.map(
    (s) => old.get(s.hex) ?? { hex: s.hex, country, food: 0, fuel: 0, ammo: 0, priority: false },
  );
  const n = hx.owner.length;
  ensure(n);
  const blocked = markEnemyUnitHexes(world, country, block);
  const passed = passMarks(world, country);
  try {
    // 4 の前に: 末端 (重さ 20 以内のいちばん近い拠点)。部隊のマス → [拠点の番号, 重さ]
    const term = terminalReach(world, country, depots);
    // 重ね表示・コンピューターの置き場所・退く先の選び方は world.supply を読むので、末端の届く割合 % を書く (届かない所は 25)
    for (const cid of chunksControlledBy(world, country))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (hx.controller[h] === country) world.supply[h] = term.get(h)?.pct ?? CUT_PCT;
      }
    const served = depots.map(() => [0, 0, 0]);
    const fighting = new Set<number>();
    const assigned = new Map<number, { di: number; pct: number }>();
    for (const u of mine) {
      const r = term.get(u.hex);
      // 遊ぶ人の部隊は自動では動かさず、届かない所に入ったら印と知らせ (DQ30)
      if (!r !== !!u.outOfReach) {
        if (r) delete u.outOfReach;
        else {
          u.outOfReach = true;
          if (c.isPlayer)
            addLog(
              world,
              'unsupplied',
              [country],
              u.hex,
              `${unitDefs[u.type].name}、補給の届かない所にいる (携行だけで戦う)。`,
            );
        }
      }
      if (!r) continue;
      assigned.set(u.id, r);
      const need = unitNeeds(u.type);
      for (let g = 0; g < 3; g++) served[r.di][g] += need[g];
      if (inBattle.has(u.id)) fighting.add(r.di);
    }
    // 上限 = 40 日分 (最低 800、種類ごとの上限まで)
    const depotMul = policyMul(world.countries[country], 'depotCap');
    const caps = spots.map((s, k) =>
      // 国の歩み (S5-01)「辺境の守備」: 補給拠点の在庫の上限 +20%
      served[k].map((v) => Math.min(Math.floor((LT.depotMax[s.kind] * K * depotMul) / 1000), Math.max(LT.depotMin * K, v * LT.depotDays))),
    );

    // 3. 幹線
    const tree = trunkTree(world, country, spots);
    const left = new Map<number, number>();
    const order = depots
      .map((d, k) => ({
        d,
        k,
        rank: d.priority ? 0 : fighting.has(k) ? 1 : 2,
        dist: tree.dist.get(d.hex) ?? -1,
      }))
      .filter((o) => o.dist >= 0)
      .sort((a, b) => a.rank - b.rank || a.dist - b.dist || a.d.hex - b.d.hex);
    const stock = c.stock;
    const nat = () => [stock.food ?? 0, stock.oil ?? 0, stock.ammo ?? 0];
    for (const { d, k } of order) {
      const have = [d.food, d.fuel, d.ammo];
      const avail = nat();
      const want = [0, 1, 2].map((g) => Math.max(0, Math.min(caps[k][g] - have[g], avail[g])));
      const total = want[0] + want[1] + want[2];
      if (total <= 0) continue;
      // 道すじ (木をさかのぼる) のいちばん細い所の残り
      const path = tree.path(d.hex);
      let room = Infinity;
      for (const e of path) room = Math.min(room, left.get(e.key) ?? e.cap);
      const send = Math.min(total, room);
      if (send <= 0) continue;
      for (const e of path) left.set(e.key, (left.get(e.key) ?? e.cap) - send);
      let rest = send;
      const got = want.map((w) => {
        const v = Math.floor((w * send) / total);
        rest -= v;
        return v;
      });
      for (let g = 0; g < 3 && rest > 0; g++) {
        const add = Math.min(rest, want[g] - got[g]);
        got[g] += add;
        rest -= add;
      }
      d.food += got[0];
      d.fuel += got[1];
      d.ammo += got[2];
      stock.food -= got[0];
      stock.oil -= got[1];
      stock.ammo -= got[2];
    }

    // 4. 末端で配る (拠点ごとに部隊の番号の順)
    const byDepot = depots.map(() => [] as Unit[]);
    for (const u of mine) {
      const r = assigned.get(u.id);
      if (r) byDepot[r.di].push(u);
    }
    byDepot.forEach((us, di) => {
      if (!us.length) return;
      const d = depots[di];
      const keys = ['food', 'fuel', 'ammo'] as const;
      keys.forEach((key, g) => {
        const want = us.map((u) => {
          const mx = carryMax(u.type)[g];
          const cr = carryOf(u);
          return Math.floor((Math.max(0, mx - cr[key]) * assigned.get(u.id)!.pct) / 100);
        });
        const sum = want.reduce((a, b) => a + b, 0);
        if (sum === 0) return;
        const pool = d[key];
        const give = sum <= pool ? want : want.map((w) => Math.floor((w * pool) / sum));
        let rest = Math.min(pool, sum) - give.reduce((a, b) => a + b, 0);
        for (let k = 0; k < us.length && rest > 0; k++) {
          const add = Math.min(rest, want[k] - give[k]);
          give[k] += add;
          rest -= add;
        }
        us.forEach((u, k) => {
          carryOf(u)[key] += give[k];
          d[key] -= give[k];
        });
      });
    });

    // 5. 補充 (S2-08): 拠点から 20 以内・3 つとも q ≥ 0.5・維持が払えている・戦っていない
    const R = LT.reinforce;
    const paidOk = (c.ledger.armyPaid ?? 1000) >= 1000;
    for (const u of mine) {
      if (!paidOk || inBattle.has(u.id) || !assigned.has(u.id) || u.strength >= 100000) continue;
      const min = Math.round(R.minShare * 1000);
      if (u.supplyFood < min || u.supplyFuel < min || u.supplyAmmo < min) continue;
      const def = unitDefs[u.type];
      const mp = Math.floor(def.manpower * R.manpowerShare * K);
      const mat = Object.entries(def.cost).map(([r, v]) => [r, Math.floor(v * R.costShare * K)] as const);
      // 義勇軍 (S5-03) の補充の兵員は送った国が払う (材料は受けた国)
      const mpStock = u.volunteer ? (world.countries[u.volunteer.owner]?.stock ?? stock) : stock;
      if ((mpStock.manpower ?? 0) < mp || mat.some(([r, v]) => (stock[r] ?? 0) < v)) continue;
      mpStock.manpower -= mp;
      for (const [r, v] of mat) stock[r] -= v;
      const before = u.strength;
      u.strength = Math.min(100000, u.strength + R.strengthPctPerDay * 1000);
      replenishExp(u, before, u.strength - before); // 補充で経験が薄まる (S2-18)
    }
  } finally {
    for (const h of blocked) block[h] = 0;
    for (const p of passed) passA[p] = 0;
  }
  world.depots = [...world.depots.filter((d) => d.country !== country), ...depots].sort(
    (a, b) => a.hex - b.hex || a.country - b.country,
  );
}

/** 補給が通れる、ほかの国の印を立てる (立てた国の一覧を返す。後で消す用) */
function passMarks(world: World, country: number): number[] {
  if (passA.length < world.countries.length) passA = new Uint8Array(world.countries.length + 16);
  return markSupplyPass(world, country, passA);
}

/** 末端: 拠点を全部入れた「重さ 20 まで」のダイクストラ。マス → いちばん近い拠点と届く割合 % */
function terminalReach(
  world: World,
  country: number,
  depots: Depot[],
): { get(h: number): { di: number; pct: number } | undefined } {
  const r = ++round;
  const heap = new Heap();
  const T = LT.terminal;
  const max = T.maxDist * K;
  depots.forEach((d, k) => {
    if (block[d.hex]) return;
    stamp[d.hex] = r;
    distA[d.hex] = 0;
    srcA[d.hex] = k;
    heap.push(0, d.hex);
  });
  while (heap.size > 0) {
    const cur = heap.pop();
    if (closedA[cur] === r) continue;
    closedA[cur] = r;
    const g = distA[cur];
    const pct =
      g <= T.fullUntil * K
        ? 100
        : 100 - Math.floor(((g - T.fullUntil * K) * (100 - T.farPercent)) / (max - T.fullUntil * K));
    tStamp[cur] = r;
    tDi[cur] = srcA[cur];
    tPct[cur] = pct;
    neighbors(world.map, cur, nb);
    for (let d = 0; d < 6; d++) {
      const j = nb[d];
      if (j < 0 || closedA[j] === r) continue;
      const cst = stepCost(world, country, cur, j, d, false);
      if (cst < 0) continue;
      const ng = g + cst;
      if (ng > max) continue;
      if (stamp[j] !== r || ng < distA[j] || (ng === distA[j] && srcA[cur] < srcA[j])) {
        stamp[j] = r;
        distA[j] = ng;
        srcA[j] = srcA[cur];
        heap.push(ng, j);
      }
    }
  }
  return {
    get(h: number): { di: number; pct: number } | undefined {
      return tStamp[h] === r ? { di: tDi[h], pct: tPct[h] } : undefined;
    },
  };
}

type TrunkEdge = { key: number; cap: number };
/**
 * 幹線の木: 国の倉庫から、太さ (道すじのいちばん細い所) の大きい順 → 重さの小さい順 → マスの番号の順に広げる。
 * 自国が支配するマスだけ (防壁・敵の部隊のマス・敵の防壁は通らない)。港どうしは海の道の線でつながり、太さ = 小さい方の港の量 × 線の太さ
 */
function trunkTree(world: World, country: number, spots: Spot[]) {
  const r = ++round;
  const LEVELS = [LT.port.city, LT.trunk.rail, LT.port.town, LT.trunk.road, LT.trunk.none]
    .map((v) => v * K)
    .sort((a, b) => b - a)
    .filter((v, k, a) => a.indexOf(v) === k);
  const lvl = (cap: number) => {
    const k = LEVELS.indexOf(cap);
    return k < 0 ? LEVELS.length : k;
  };
  const BIG = 1 << 25;
  const heap = new Heap();
  const INF = 1 << 30;
  // 海の道 (11/16、sealanes.ts): 港どうしは国の線でだけつながる。太さ = 小さい方の港の量 × 線の太さ (切れた線は使えない)
  const portOf = new Map(spots.filter((s) => s.port > 0).map((s) => [s.hex, s.port]));
  const links = new Map<number, { to: number; cap: number; len: number; air?: boolean }[]>();
  const linkCap = new Map<number, number>();
  for (const l of ownLaneLinks(world, country)) {
    const pa = portOf.get(l.a);
    const pb = portOf.get(l.b);
    if (pa === undefined || pb === undefined || l.strength <= 0) continue;
    const cap = Math.floor((Math.min(pa, pb) * l.strength) / 1000);
    if (cap <= 0) continue;
    for (const [x, y] of [
      [l.a, l.b],
      [l.b, l.a],
    ]) {
      let a = links.get(x);
      if (!a) links.set(x, (a = []));
      a.push({ to: y, cap, len: l.len });
    }
    linkCap.set(seaKey(l.a, l.b), Math.max(cap, linkCap.get(seaKey(l.a, l.b)) ?? 0));
  }
  // 空の道 (11/16、airlanes.ts): 空港どうし。太さ = 港 other × 1/4 × 線の太さ (海の道より細い)。
  // 端の空港のマスは港のマスと重ならない (1 マスに建物 1 つ) ので、同じ線の名札 (seaKey) を使う
  for (const l of ownAirLinks(world, country)) {
    const cap = airTrunkCap(l.strength);
    if (cap <= 0) continue;
    for (const [x, y] of [
      [l.a, l.b],
      [l.b, l.a],
    ]) {
      let a = links.get(x);
      if (!a) links.set(x, (a = []));
      a.push({ to: y, cap, len: l.len, air: true });
    }
    linkCap.set(seaKey(l.a, l.b), Math.max(cap, linkCap.get(seaKey(l.a, l.b)) ?? 0));
  }
  for (const s of spots)
    if (s.warehouse && !block[s.hex]) {
      stamp[s.hex] = r;
      capA[s.hex] = INF;
      distA[s.hex] = 0;
      fromA[s.hex] = -1;
      heap.push(0, s.hex);
    }
  const better = (j: number, cap: number, d: number) =>
    stamp[j] !== r || cap > capA[j] || (cap === capA[j] && d < distA[j]);
  while (heap.size > 0) {
    const cur = heap.pop();
    if (closedA[cur] === r) continue;
    closedA[cur] = r;
    const cap0 = capA[cur];
    const g = distA[cur];
    const relax = (j: number, cap: number, d: number, from: number) => {
      if (!better(j, cap, d)) return;
      stamp[j] = r;
      capA[j] = cap;
      distA[j] = d;
      fromA[j] = from;
      heap.push((cap >= INF ? 0 : lvl(cap) + 1) * BIG + Math.min(d, BIG - 1), j);
    };
    neighbors(world.map, cur, nb);
    for (let d = 0; d < 6; d++) {
      const j = nb[d];
      if (j < 0 || closedA[j] === r) continue;
      const cst = stepCost(world, country, cur, j, d, true);
      if (cst < 0) continue;
      relax(j, Math.min(cap0, edgeCap(world, cur, d)), g + cst, cur * 8 + d);
    }
    for (const e of links.get(cur) ?? []) {
      if (closedA[e.to] === r) continue;
      const cost = e.air ? airTrunkCost(e.len) : Math.floor(e.len * LT.seaCostPerHex * K) + 10 * K;
      relax(e.to, Math.min(cap0, e.cap), g + cost, -2 - cur);
    }
  }
  const dist = new Map<number, number>();
  for (const s of spots) if (stamp[s.hex] === r && closedA[s.hex] === r) dist.set(s.hex, distA[s.hex]);
  // 道すじの辺 (使い回しの配列が書き変わる前に、拠点の分だけ写しておく)
  const paths = new Map<number, TrunkEdge[]>();
  for (const s of spots) {
    if (!dist.has(s.hex)) continue;
    const out: TrunkEdge[] = [];
    let h = s.hex;
    for (let guard = 0; guard < 100000 && fromA[h] !== -1; guard++) {
      const f = fromA[h];
      if (f <= -2) {
        const a = -2 - f;
        out.push({ key: seaKey(a, h), cap: linkCap.get(seaKey(a, h)) ?? 0 });
        h = a;
      } else {
        const a = f >> 3;
        const d = f & 7;
        out.push({ key: edgeKey(a, d, h), cap: edgeCap(world, a, d) });
        h = a;
      }
    }
    paths.set(s.hex, out);
  }
  return { dist, path: (h: number) => paths.get(h) ?? [] };
}

/** 拠点の一覧 (画面の重ね表示用。自分の国だけ送る) */
export function depotsOf(world: World, country: number) {
  return world.depots.filter((d) => d.country === country).map((d) => ({ ...d }));
}

/** 拠点の「優先」(命令 prioritizeDepot、Q25 = A) */
export function prioritizeDepot(world: World, country: number, hex: number, on: boolean): string | null {
  const d = world.depots.find((x) => x.country === country && x.hex === hex);
  if (!d) return 'そのマスは自国の補給の拠点ではない';
  d.priority = on;
  return null;
}

/**
 * 補給の届くマスか (末端 20 以内。拠点の在庫は見ない・何も変えない)。worldgen のはじめの部隊の置き場所に使う (DQ30)
 */
export function supplyReach(world: World, country: number): (h: number) => boolean {
  ensure(world.map.hex.owner.length);
  const passed = passMarks(world, country);
  const spots = depotSpots(world, country);
  const depots: Depot[] = spots.map((s) => ({
    hex: s.hex,
    country,
    food: 0,
    fuel: 0,
    ammo: 0,
    priority: false,
  }));
  const term = terminalReach(world, country, depots);
  for (const p of passed) passA[p] = 0;
  return (h) => term.get(h) !== undefined;
}
