// 植民地 (design/STAGE6_DIPLO_MILITARY.md 5 章、S6-05)。運なし・整数 (満足は ×1000)。
// - 植民地にできるのは、自国の陸のまとまり (持ち・支配する陸のマスが陸でつながる所) で、
//   (1) 首都のある陸のまとまり (大陸・島。持ち主を問わない陸のつながり) と別の陸にある (2) 30 マス以上 (3) 首都から 100 マス以上
// - 遊ぶ人は「植民地にする / 本土のまま (飛び地)」を選ぶ (はじめは本土のまま)。コンピューターの国は条件を満たせば植民地にする
// - 植民地は総督の町 (いちばん大きい都市・町) から自国の陸でつながるマス全部。開拓でとなりを取れば植民地のマスになる
// - 治め方 (軽い・ふつう・重い。180 日に 1 回): 税の倍率・本国へ送る資源の割合・満足の動き
// - 植民地の産地の産出のうち送らない分 (海の道が切れていれば全部) は植民地の倉庫へ (上限 30 日分、あふれた分は売る)
// - 兵員の上限は植民地の人口 ×0.5。植民地のマスは飛び地として半分にしない (植民地の決まりで数える)
// - 満足 30 未満: 30 日ごとに反乱軍の歩兵 1。10 未満が 60 日続くと独立 (新しいコンピューターの国、戦争にはならない)
// まだ入れていない物 (引き継ぎ書): 現地の部隊 (費用 −20%・満足 −0.5)・自治 (保護国にする。従属国 S6-03 が入ってから)・地図の斜線
import { colonyTable as K, plain, resourcesTable as RT, unitTypeByKey } from '@game/data';
import { SITE, distance, neighbors } from './hex';
import type { Changes } from './occupy';
import type { Country, World } from './state';
import { emptyLedger, emptyStock, foodEatenPerDay, manpowerCapOf } from './economy';
import { govMul } from './politics';
import { techEffect } from './research';
import { addRelation } from './diplomacy';
import { REBELS_OFF, rebelCountry } from './rebels';
import { lanesOf, laneStrength } from './sealanes';
import { placeNameOf } from './realm';
import { personaOf } from './ai2b';
import { addLog, chunksControlledBy, isLandHex, makeUnit, touchControl } from './world';

const ONE = 1000;
const m = (x: number) => Math.round(x * ONE);
const DAY = plain.ticksPerDay;

export type ColonyRule = 'light' | 'normal' | 'heavy';
export type Colony = {
  id: number;
  country: number;
  /** 総督の町 (植民地の中心のマス) */
  seat: number;
  rule: ColonyRule;
  /** 治め方を最後に変えた刻み */
  ruleTick: number;
  /** 満足 ×1000 (0〜100,000、はじめ 60,000) */
  sat: number;
  /** 植民地の倉庫 (×1000) */
  store: Record<string, number>;
  /** 満足 10 未満が続いた日数 */
  lowDays: number;
  /** 最後に反乱軍が立った刻み */
  rebelTick: number;
  since: number;
  /** きのうの満足の動き ×1000/日 (画面の「↓0.06/日」) */
  satDelta: number;
  /** きのう本国へ送った量・倉庫に入れた量・売ったお金 (×1000。画面用) */
  sent: Record<string, number>;
  kept: Record<string, number>;
  soldMoney: number;
};
export type ColonyState = { list: Colony[]; nextId: number };

export function coloniesOf(world: World): ColonyState {
  return (world.colonies ??= { list: [], nextId: 1 });
}

// ------------------------------------------------------------------ 陸のまとまり

const landCache = new WeakMap<World, { v: number; cap: number; id: Int32Array }>();
/** 陸のまとまりの番号 (持ち主を問わない陸のつながり。海は −1)。地図が広がったら作り直す */
export function landmassOf(world: World): Int32Array {
  const c = landCache.get(world);
  const n = world.map.capacity << 10;
  if (c && c.v === world.mapVersion && c.cap === n) return c.id;
  const id = new Int32Array(n).fill(-1);
  const nb = new Int32Array(6);
  let next = 0;
  const q: number[] = [];
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const s = (cid << 10) + i;
      if (id[s] >= 0 || !isLandHex(world, s)) continue;
      id[s] = next;
      q.length = 0;
      q.push(s);
      for (let k = 0; k < q.length; k++) {
        neighbors(world.map, q[k], nb);
        for (const x of nb)
          if (x >= 0 && id[x] < 0 && isLandHex(world, x)) {
            id[x] = next;
            q.push(x);
          }
      }
      next++;
    }
  landCache.set(world, { v: world.mapVersion, cap: n, id });
  return id;
}

const ownLand = (world: World, country: number, h: number) =>
  h >= 0 &&
  world.map.hex.owner[h] === country &&
  world.map.hex.controller[h] === country &&
  isLandHex(world, h);

/** h から自国の陸でつながるマス (番号の順) */
function componentFrom(world: World, country: number, h: number): number[] {
  if (!ownLand(world, country, h)) return [];
  const seen = new Set([h]);
  const out = [h];
  const nb = new Int32Array(6);
  for (let k = 0; k < out.length; k++) {
    neighbors(world.map, out[k], nb);
    for (const x of nb)
      if (!seen.has(x) && ownLand(world, country, x)) {
        seen.add(x);
        out.push(x);
      }
  }
  return out.sort((a, b) => a - b);
}

/** 植民地のマス (総督の町からつながる自国の陸)。economy・飛び地・画面が使う */
export function colonyHexes(world: World, col: Colony): number[] {
  return componentFrom(world, col.country, col.seat);
}

/** 国の植民地のマス全部 (なければ null) */
export function colonySetOf(world: World, country: number): Set<number> | null {
  const list = world.colonies?.list.filter((x) => x.country === country);
  if (!list?.length) return null;
  const s = new Set<number>();
  for (const col of list) for (const h of colonyHexes(world, col)) s.add(h);
  return s;
}

/** 国の植民地のマスごとの植民地の番号 (economy が産地の産出を分ける。なければ null) */
export function colonyIdByHex(world: World, country: number): Map<number, number> | null {
  const list = world.colonies?.list.filter((x) => x.country === country);
  if (!list?.length) return null;
  const out = new Map<number, number>();
  for (const col of list) for (const h of colonyHexes(world, col)) out.set(h, col.id);
  return out;
}

/** まとまりの総督の町 (いちばん大きい町・都市、同じなら番号の小さい所。なければいちばん小さい番号) */
function seatOf(world: World, hexes: number[]): number {
  const hx = world.map.hex;
  let best = hexes[0];
  for (const h of hexes) if (hx.site[h] > hx.site[best]) best = h;
  return best;
}

/** まとまりが植民地にできるか (できなければ理由) */
export function colonyCheck(world: World, country: number, hexes: number[]): string | null {
  const c = world.countries[country];
  if (!hexes.length) return '自国が持ち、支配する陸のマスを選ぶ';
  if (c.capital < 0) return '首都がない';
  const land = landmassOf(world);
  if (land[hexes[0]] === land[c.capital]) return '首都と同じ陸 (大陸・島) のまとまりは植民地にできない';
  if (hexes.length < K.minHexes) return `${K.minHexes} マス以上のまとまりだけ (いま ${hexes.length} マス)`;
  let near = Infinity;
  for (const h of hexes) near = Math.min(near, distance(world.map, c.capital, h));
  if (near < K.minDistance) return `首都から ${K.minDistance} マス以上離れたまとまりだけ (いま ${near} マス)`;
  return null;
}

/** 国の自分の陸のまとまりのうち、植民地にできて まだ植民地でない物 (総督の町の番号) */
export function colonyCandidates(world: World, country: number): number[] {
  const done = colonySetOf(world, country) ?? new Set<number>();
  const c = world.countries[country];
  if (c.capital < 0) return [];
  const land = landmassOf(world);
  const home = land[c.capital];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (seen.has(h) || done.has(h) || !ownLand(world, country, h) || land[h] === home) continue;
      const part = componentFrom(world, country, h);
      for (const x of part) seen.add(x);
      if (part.some((x) => done.has(x))) continue;
      if (colonyCheck(world, country, part) === null) out.push(seatOf(world, part));
    }
  return out.sort((a, b) => a - b);
}

// ------------------------------------------------------------------ 命令

function aiRule(world: World, c: Country, sat: number): ColonyRule {
  if (sat < m(K.aiLightBelow)) return 'light';
  const p = personaOf(c);
  if (p.economy >= K.aiHeavyEconomy) return 'heavy';
  if (c.personality.caution >= K.aiLightCaution) return 'light';
  return 'normal';
}

function makeColony(world: World, country: number, seat: number, rule: ColonyRule): Colony {
  const s = coloniesOf(world);
  const col: Colony = {
    id: s.nextId++,
    country,
    seat,
    rule,
    ruleTick: world.tick,
    sat: m(K.start),
    store: {},
    lowDays: 0,
    rebelTick: world.tick,
    since: world.tick,
    satDelta: 0,
    sent: {},
    kept: {},
    soldMoney: 0,
  };
  s.list.push(col);
  addLog(
    world,
    'colony',
    [country],
    seat,
    `${world.countries[country].name}、${placeNameOf(world, seat)}を総督の町とする植民地を置く。`,
  );
  return col;
}

/** 命令 setColony: hex のまとまりを植民地にする (on) / 本土のまま (飛び地) に戻す (off) */
export function orderSetColony(world: World, country: number, hex: number, on: boolean): string | null {
  const hexes = componentFrom(world, country, hex);
  if (!hexes.length) return '自国が持ち、支配する陸のマスを選ぶ';
  const set = new Set(hexes);
  const s = coloniesOf(world);
  const mine = s.list.find((x) => x.country === country && set.has(x.seat));
  if (!on) {
    if (!mine) return '植民地ではない';
    s.list = s.list.filter((x) => x !== mine);
    addLog(world, 'colony', [country], mine.seat, `${world.countries[country].name}、植民地を本土に戻す。`);
    return null;
  }
  if (mine) return 'もう植民地';
  const why = colonyCheck(world, country, hexes);
  if (why) return why;
  makeColony(world, country, seatOf(world, hexes), 'normal');
  return null;
}

/** 命令 setColonyRule: 治め方を変える (180 日に 1 回) */
export function orderColonyRule(world: World, country: number, id: number, rule: string): string | null {
  const col = world.colonies?.list.find((x) => x.id === id && x.country === country);
  if (!col) return 'その植民地はない';
  if (!(rule in K.rule)) return '治め方は light / normal / heavy';
  if (col.rule === rule) return 'もうその治め方';
  const wait = col.ruleTick + K.ruleChangeDays * DAY - world.tick;
  if (wait > 0) return `治め方は ${K.ruleChangeDays} 日に 1 回 (あと ${Math.ceil(wait / DAY)} 日)`;
  col.rule = rule as ColonyRule;
  col.ruleTick = world.tick;
  return null;
}

// ------------------------------------------------------------------ 1 日

/** 植民地の人口 (人)。economy の peopleOf と同じ数え方 */
function peopleIn(world: World, c: Country, hexes: number[]): number {
  const hx = world.map.hex;
  const SP = RT.map.sitePeople;
  let v = 0;
  let sp = 0;
  for (const h of hexes) {
    v += hx.population[h];
    const st = hx.site[h];
    if (st) sp += st === SITE.town ? SP.town : st === SITE.city ? SP.city : SP.capital;
  }
  return Math.floor(((v * RT.map.peoplePerPopValue + sp) * (1_000_000 + c.popGrowth)) / 1_000_000);
}

/** 植民地と本土が自国の海の道でつながっているか (切れていない線) */
function laneLinked(world: World, country: number, hexes: Set<number>): boolean {
  const c = world.countries[country];
  const home = new Set(componentFrom(world, country, c.capital));
  for (const l of lanesOf(world, country)) {
    if (l.partner !== country || laneStrength(world, country, l) <= 0) continue;
    if ((hexes.has(l.from) && home.has(l.to)) || (hexes.has(l.to) && home.has(l.from))) return true;
  }
  return false;
}

/** 国の 1 日 (countryDay の中、economyDay のあと): 税・兵員・資源・満足・反乱・独立。コンピューターの国は植民地を置き、治め方を選ぶ */
export function colonyDay(world: World, country: number, ch: Changes): void {
  const c = world.countries[country];
  if (!c.alive || c.rebel) return;
  // コンピューターの国: 7 日に 1 回、植民地にできるまとまりを植民地にする
  if (!c.isPlayer && Math.floor(world.tick / DAY) % 7 === country % 7 && c.exclave?.length)
    for (const seat of colonyCandidates(world, country))
      makeColony(world, country, seat, aiRule(world, c, m(K.start)));
  const list = world.colonies?.list.filter((x) => x.country === country);
  if (!list?.length) return;
  const L = c.ledger;
  const land = landmassOf(world);
  for (const col of list) {
    let hexes = colonyHexes(world, col);
    if (!hexes.length || land[hexes[0]] === land[c.capital]) {
      // 総督の町を失った: 同じ陸の残りのまとまりのうち いちばん大きい町へ移す。なければ植民地は終わり
      const rest = hexes.length ? [] : colonyFallback(world, country, col.seat);
      if (!rest.length || land[rest[0]] === land[c.capital]) {
        coloniesOf(world).list = coloniesOf(world).list.filter((x) => x !== col);
        addLog(world, 'colony', [country], col.seat, `${c.name}の植民地がなくなる。`);
        continue;
      }
      hexes = rest;
    }
    col.seat = seatOf(world, hexes);
    const set = new Set(hexes);
    const r = K.rule[col.rule];
    // 税: 植民地の人口の税 × 治め方の倍率 (economy は ×1 で数えたので差を足す)
    const people = peopleIn(world, c, hexes);
    const tax = Math.floor(
      (Math.floor(
        (Math.floor((people * RT.taxPerPeople.perDay * 1000) / RT.taxPerPeople.people) * govMul(c, 'money')) /
          1000,
      ) *
        (1000 + techEffect(c, 'tax'))) /
        1000,
    );
    const dTax = Math.floor((tax * (m(r.tax) - ONE)) / ONE);
    if (dTax) {
      c.stock.money += dTax;
      if (dTax > 0) L.in.money = (L.in.money ?? 0) + dTax;
      else L.out.money = (L.out.money ?? 0) - dTax;
    }
    // 兵員: 植民地の人口は ×0.5
    const cut = Math.floor((manpowerCapOf(people, c.gov) * (ONE - m(K.manpowerMul))) / ONE);
    if (cut > 0) {
      L.manpowerCap = Math.max(0, L.manpowerCap - cut);
      c.stock.manpower = Math.min(c.stock.manpower ?? 0, L.manpowerCap * 1000);
    }
    // 資源: 植民地の産地の産出のうち、送らない分は植民地の倉庫へ。海の道が切れていれば全部
    const linked = laneLinked(world, country, set);
    const mined = L.colonyMined?.[col.id] ?? {};
    col.sent = {};
    col.kept = {};
    col.soldMoney = 0;
    for (const [k, v] of Object.entries(mined).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (v <= 0) continue;
      const keep = linked ? v - Math.floor((v * m(r.send)) / ONE) : v;
      const take = Math.min(keep, c.stock[k] ?? 0);
      c.stock[k] = (c.stock[k] ?? 0) - take;
      L.in[k] = Math.max(0, (L.in[k] ?? 0) - take);
      col.store[k] = (col.store[k] ?? 0) + take;
      col.sent[k] = v - take;
      col.kept[k] = take;
      // 倉庫の上限 = きょうの産出の 30 日分。あふれた分は売る
      const cap = v * K.stockDays;
      if (col.store[k] > cap) {
        const over = col.store[k] - cap;
        col.store[k] = cap;
        const price = (RT.sell as unknown as Record<string, number | string>)[k];
        if (typeof price === 'number') {
          const money = Math.floor((over * Math.round(price * 1000)) / 1000);
          col.soldMoney += money;
          c.stock.money += money;
          L.in.money = (L.in.money ?? 0) + money;
        }
      }
    }
    // 満足
    const hx = world.map.hex;
    let bld = 0;
    for (const h of hexes) if (hx.building[h]) bld++;
    let gar = 0;
    for (const u of world.units.values()) if (u.country === country && !u.atSea && set.has(u.hex)) gar++;
    let d = m(r.sat);
    d += Math.min(m(K.buildingCap), bld * m(K.building));
    d += Math.min(m(K.garrisonCap), gar * m(K.garrison));
    if (c.atWarWith.some((o) => !world.countries[o]?.rebel)) d += m(K.war);
    if (c.stability < K.lowStabFrom) d += m(K.lowStab);
    if (distance(world.map, c.capital, col.seat) >= K.farFrom) d += m(K.far);
    if (!linked) d += m(K.laneCut);
    col.satDelta = d;
    col.sat = Math.max(0, Math.min(100 * ONE, col.sat + d));
    // コンピューターの国の治め方
    if (!c.isPlayer) {
      const want = aiRule(world, c, col.sat);
      const urgent = want === 'light' && col.sat < m(K.aiLightBelow);
      if (want !== col.rule && (urgent || world.tick - col.ruleTick >= K.ruleChangeDays * DAY)) {
        col.rule = want;
        col.ruleTick = world.tick;
      }
    }
    // 反乱 (満足 30 未満、30 日ごと)
    if (col.sat < m(K.unrest) && world.logistics && world.tick - col.rebelTick >= K.rebelDays * DAY) {
      col.rebelTick = world.tick;
      colonyRebels(world, c, col, hexes);
    }
    // 独立 (満足 10 未満が 60 日)
    col.lowDays = col.sat < m(K.independence) ? col.lowDays + 1 : 0;
    if (col.lowDays >= K.independenceDays) independence(world, c, col, hexes, ch);
  }
  if (L.colonyMined) delete L.colonyMined;
}

/** 総督の町を失った植民地の、同じ陸の残り (いちばん大きいまとまり) */
function colonyFallback(world: World, country: number, oldSeat: number): number[] {
  const land = landmassOf(world);
  const want = land[oldSeat];
  let best: number[] = [];
  const seen = new Set<number>();
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (seen.has(h) || land[h] !== want || !ownLand(world, country, h)) continue;
      const part = componentFrom(world, country, h);
      for (const x of part) seen.add(x);
      if (part.length > best.length) best = part;
    }
  return best;
}

/** 植民地の反乱: 総督の町からいちばん遠い植民地の町に反乱軍の歩兵 1 */
function colonyRebels(world: World, c: Country, col: Colony, hexes: number[]): void {
  if (REBELS_OFF) return; // 反乱軍はなくした (11/16)
  const hx = world.map.hex;
  const busy = new Set<number>();
  for (const u of world.units.values()) busy.add(u.hex);
  const towns = hexes.filter((h) => hx.site[h] && h !== col.seat && !busy.has(h));
  if (!towns.length) return;
  const at = towns.sort(
    (a, b) => distance(world.map, col.seat, b) - distance(world.map, col.seat, a) || a - b,
  )[0];
  const r = rebelCountry(world);
  const rc = world.countries[r];
  rc.alive = true;
  const inf = unitTypeByKey[plain.reinforceUnitType] ?? unitTypeByKey.infantry;
  const u = makeUnit(world, r, inf.id, at);
  u.carry = { food: 10 * 10_000, fuel: 0, ammo: 10 * 4_000 };
  world.units.set(u.id, u);
  hx.controller[at] = r;
  touchControl(world);
  if (!c.atWarWith.includes(r)) {
    c.atWarWith = [...c.atWarWith, r].sort((a, b) => a - b);
    rc.atWarWith = [...rc.atWarWith, c.id].sort((a, b) => a - b);
    world.wars.push({
      a: r,
      b: c.id,
      startTick: world.tick,
      checkTick: world.tick,
      aHexesAtCheck: 0,
      bHexesAtCheck: 0,
    });
  }
  addLog(world, 'rebels', [r, c.id], at, `${c.name}の植民地で独立の動き。反乱軍が町を押さえる。`);
}

/** 独立: 植民地のマス全部が新しいコンピューターの国に (戦争にはならない) */
function independence(world: World, c: Country, col: Colony, hexes: number[], ch: Changes): void {
  const hx = world.map.hex;
  const id = world.countries.length;
  const gov =
    col.rule === 'heavy'
      ? 'council'
      : distance(world.map, c.capital, col.seat) >= K.farFrom
        ? 'constitutional'
        : 'democracy';
  const base = placeNameOf(world, col.seat);
  const name = `${base}${gov === 'council' ? '評議国' : gov === 'constitutional' ? '連合' : '共和国'}`;
  const nc: Country = {
    id,
    key: '',
    name,
    color: ((c.color ^ 0x5a3c1e) & 0xffffff) | 0x202020,
    capital: col.seat,
    capitalName: base,
    isPlayer: false,
    alive: true,
    personality: { aggression: 3, caution: 6 },
    atWarWith: [],
    reinforceDays: 0,
    startCities: 1,
    foundedTick: world.tick,
    protectedUntilTick: 0,
    warStartTick: {},
    reinforceTimers: {},
    capitalHeldSince: -1,
    warLineShift: 0,
    noWarUntil: {},
    colonized: { day: -1, count: 0 },
    stock: emptyStock(),
    ledger: emptyLedger(),
    popGrowth: c.popGrowth,
    gov,
    ammoShare: {},
    stability: 50,
    warWeariness: 0,
  };
  world.countries.push(nc);
  for (const h of hexes) {
    hx.owner[h] = id;
    hx.controller[h] = id;
    ch.hexes.add(h);
  }
  if (hx.site[col.seat] && hx.site[col.seat] < SITE.capital) hx.site[col.seat] = SITE.capital;
  touchControl(world);
  // 持ち物: 植民地の倉庫と、お金 1,000・食料 90 日分
  for (const [k, v] of Object.entries(col.store)) nc.stock[k] = (nc.stock[k] ?? 0) + v;
  nc.stock.money = 1000 * 1000;
  nc.stock.food = (nc.stock.food ?? 0) + foodEatenPerDay(peopleIn(world, nc, hexes)) * 90;
  // 中の本国の部隊は本国の首都へ戻る (設計書は 7 日で外へ。いまはすぐ戻す)
  const set = new Set(hexes);
  for (const u of world.units.values())
    if (u.country === c.id && !u.atSea && set.has(u.hex)) {
      ch.chunks.add(u.hex >> 10);
      u.hex = c.capital;
      u.order = { kind: 'idle' };
      u.path = [];
      ch.chunks.add(u.hex >> 10);
    }
  // 守りの歩兵 2
  const inf = unitTypeByKey[plain.reinforceUnitType] ?? unitTypeByKey.infantry;
  for (let k = 0; k < 2; k++) {
    const u = makeUnit(world, id, inf.id, col.seat);
    world.units.set(u.id, u);
    ch.chunks.add(col.seat >> 10);
  }
  addRelation(world, c.id, id, m(K.indepRelation));
  world.tension = Math.min(100_000, world.tension + m(K.indepTension));
  coloniesOf(world).list = coloniesOf(world).list.filter((x) => x !== col);
  addLog(world, 'colony', [c.id, id], col.seat, `${c.name}の植民地が独立、${name}が生まれる。`);
}

// ------------------------------------------------------------------ 画面

export type ColonyView = {
  id: number;
  seat: number;
  seatName: string;
  hexes: number;
  rule: ColonyRule;
  ruleName: string;
  /** 治め方を変えられるまでの日数 (0 = いま) */
  ruleWait: number;
  sat: number;
  satDelta: number;
  linked: boolean;
  store: Record<string, number>;
  sent: Record<string, number>;
  kept: Record<string, number>;
  soldMoney: number;
  lowDays: number;
};

/** 国の植民地の一覧と、植民地にできるまとまり (総督の町になる所) */
export function colonyView(
  world: World,
  country: number,
): { colonies: ColonyView[]; candidates: { seat: number; name: string }[] } {
  const list = world.colonies?.list.filter((x) => x.country === country) ?? [];
  const colonies = list.map((col) => {
    const hexes = colonyHexes(world, col);
    return {
      id: col.id,
      seat: col.seat,
      seatName: placeNameOf(world, col.seat),
      hexes: hexes.length,
      rule: col.rule,
      ruleName: K.rule[col.rule].name,
      ruleWait: Math.max(0, Math.ceil((col.ruleTick + K.ruleChangeDays * DAY - world.tick) / DAY)),
      sat: col.sat,
      satDelta: col.satDelta,
      linked: laneLinked(world, country, new Set(hexes)),
      store: { ...col.store },
      sent: { ...col.sent },
      kept: { ...col.kept },
      soldMoney: col.soldMoney,
      lowDays: col.lowDays,
    };
  });
  const candidates = world.countries[country]?.alive
    ? colonyCandidates(world, country).map((seat) => ({ seat, name: placeNameOf(world, seat) }))
    : [];
  return { colonies, candidates };
}

export const COLONY_COMMANDS = new Set<string>(['setColony', 'setColonyRule']);
export type ColonyCommand =
  { kind: 'setColony'; hex: number; on: boolean } | { kind: 'setColonyRule'; id: number; rule: ColonyRule };

export function applyColony(world: World, country: number, cmd: ColonyCommand): string | null {
  switch (cmd.kind) {
    case 'setColony':
      return orderSetColony(world, country, Math.floor(Number(cmd.hex)), !!cmd.on);
    case 'setColonyRule':
      return orderColonyRule(world, country, Math.floor(Number(cmd.id)), String(cmd.rule));
  }
  return 'ない命令';
}
