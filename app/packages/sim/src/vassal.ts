// 従属国 (design/STAGE6_DIPLO_MILITARY.md 0・3・7・9 章): 保護国 (S6-03) と傀儡国 (S6-07) は同じ仕組みの 2 つの種類。平和の合同 (S6-09) もここ。
// - Country.s6.overlord = { of, kind, since, unrest? }。違いは vassal.json の数だけ
// - 従属国は自分で宣戦できない。本国が宣戦すると従属国も同じ相手と戦争、従属国が攻められると本国が参戦 (どちらも猶予なし・2 か国に数えない)
// - 毎日 お金の入りの 10% (傀儡は 20%) を本国へ。傀儡は資源の入りの 10% も。本国の部隊は従属国の土地を通れる
// - 保護国: 自分の領土を切り離して作る (makeProtectorate、30 日後に生まれるコンピューターの国)。関係 20 未満が 90 日で外れる
// - 傀儡国: 講和の条項 puppet で。独立の気運 (はじめ 50) が 100 になると、力があれば独立の戦争、なければ独立の交渉
// - 指示 (vassalOrder): 生産を頼む・研究を頼む (関係 −2)、傀儡には政変を命じる (1 年に 1 回)
// - 平和の合同: 保護国 (1 年・関係 50)・傀儡国 (1 年・気運 30 以下)・仲の良い国 (関係 80・同盟 1 年・相手が半分以下)。
//   相手の同意のあと 90 日の準備 (戦争中は止まる) で、マス・建物・部隊・お金・資源・研究が全部移る
import { found, politicsTable, unitTypeByKey, vassalTable as VT } from '@game/data';
import { SITE, chunkOf, neighbors } from './hex';
import type { ClauseInput, Country, World } from './state';
import { b2 } from './state2b';
import { c6Of, s6Of, type Merge, type Overlord } from './stage6state';
import { addRelation, alliesOf, relationOf, victoryPoints } from './diplomacy';
import {
  TICKS_PER_DAY,
  addLog,
  atWar,
  chunksControlledBy,
  countryName,
  isLandHex,
  makeUnit,
  touchControl,
} from './world';
import { emptyLedger, emptyStock, RESOURCE_KEYS } from './economy';
import { checkPlaceName } from './realm';
import { researchOf, TECH_BY_KEY, orderResearch } from './research';
import { orderProduction } from './production';
import { orderChangeGov, siteHexesOwned } from './politics';
import { personaOf } from './ai2b';
import { powerOf, markNoGrace } from './ultimatum';
import type { Changes } from './occupy';

const K = 1000;
const DAY = TICKS_PER_DAY;
const PR = VT.protectorate;
const PU = VT.puppet;
const MG = VT.merge;
const m = (x: number) => Math.round(x * K);
type Declare = (world: World, a: number, b: number) => void;
export type VassalHooks = {
  declare: Declare;
  /** 参戦の宣戦 (猶予なし・2 か国に数えない。diplomacy の joining) */
  join: Declare;
  makePeace: (world: World, a: number, b: number) => void;
};

// ------------------------------------------------------------------ 従属国の見方

export const overlordOf = (world: World, c: number): Overlord | undefined => world.countries[c]?.s6?.overlord;

/** 本国 o の従属国 (生きているもの、番号の小さい順) */
export function vassalsOf(world: World, o: number): number[] {
  const out: number[] = [];
  for (const c of world.countries) if (c && c.alive && c.s6?.overlord?.of === o) out.push(c.id);
  return out;
}

/** 従属国と準備中の保護国の数 (3 つまで) */
function vassalCount(world: World, o: number): number {
  return vassalsOf(world, o).length + (world.s6?.protectorates.filter((p) => p.country === o).length ?? 0);
}

function setRelation(world: World, a: number, b: number, v: number): void {
  addRelation(world, a, b, v - relationOf(world, a, b));
}

/** 従属国にする */
export function makeVassal(world: World, who: number, of: number, kind: Overlord['kind']): void {
  const c = world.countries[who];
  c6Of(c).overlord = {
    of,
    kind,
    since: world.tick,
    ...(kind === 'puppet' ? { unrest: m(PU.unrestStart) } : { lowDays: 0 }),
  };
  setRelation(world, who, of, m(kind === 'puppet' ? PU.startRelation : PR.startRelation));
  addLog(
    world,
    'vassal',
    [who, of],
    c.capital,
    kind === 'puppet'
      ? `${c.name}、${countryName(world, of)}の傀儡国となる。`
      : `${c.name}、${countryName(world, of)}の保護国として発足。`,
  );
}

/** 従属から外れる (独立) */
function freeVassal(world: World, who: number, text: string): void {
  const c = world.countries[who];
  if (!c?.s6?.overlord) return;
  const of = c.s6.overlord.of;
  delete c.s6.overlord;
  addLog(world, 'vassal', [who, of], c.capital, text);
}

/** 宣戦できないなら理由 (cannotDeclareWar から): 従属国は自分で宣戦できない・自分の従属国・合同の準備中の相手 */
export function vassalWarBlock(world: World, from: number, target: number): string | null {
  if (overlordOf(world, from)) return '従属国は自分で宣戦できない (本国の戦争に入る)';
  if (overlordOf(world, target)?.of === from) return '自分の従属国には宣戦できない (解放してから)';
  if (
    world.s6?.merges.some(
      (x) => x.state === 'preparing' && [x.from, x.to].includes(from) && [x.from, x.to].includes(target),
    )
  )
    return '合同の準備中の相手';
  return null;
}

/** 戦争が始まったとき (commands.ts の declareWar のあと): 本国と従属国を同じ戦争に入れる */
export function vassalsOnWar(world: World, a: number, b: number, join: Declare): void {
  if (!world.countries.some((c) => c?.s6?.overlord)) return;
  const go = (x: number, y: number) => {
    if (x === y || !world.countries[x]?.alive || !world.countries[y]?.alive || atWar(world, x, y)) return;
    if (overlordOf(world, y)?.of === x || overlordOf(world, x)?.of === y) return;
    join(world, x, y);
  };
  for (const v of vassalsOf(world, a)) go(v, b); // 本国が宣戦 → 従属国も
  for (const v of vassalsOf(world, b)) go(v, a); // 本国が攻められた → 従属国も
  const ob = overlordOf(world, b)?.of;
  if (ob !== undefined) go(ob, a); // 従属国が攻められた → 本国が参戦
}

// ------------------------------------------------------------------ 傀儡にする (講和の条項 puppet)

/** 傀儡の条項の重さ × 1000 (40 + 都市・町の数 × 10) */
export function puppetWeight(world: World, who: number): number {
  return (PU.weightBase + siteHexesOwned(world, who).length * PU.weightPerSite) * K;
}

/** of が who を傀儡にできないなら理由 (首都を占領しているか、都市・町の半分以上を占領している) */
export function puppetBlock(world: World, of: number, who: number): string | null {
  const t = world.countries[who];
  if (!t || !t.alive || t.rebel) return '傀儡にできない相手';
  if (t.s6?.overlord) return 'もう従属国';
  if (overlordOf(world, of)) return '従属国は傀儡を持てない';
  if (vassalsOf(world, who).length) return '従属国を持つ国は傀儡にできない (先に解放させる)';
  if (vassalCount(world, of) >= VT.maxVassals) return `従属国は ${VT.maxVassals} つまで`;
  const hx = world.map.hex;
  if (t.capital >= 0 && hx.controller[t.capital] === of) return null;
  const sites = siteHexesOwned(world, who);
  if (sites.length && sites.filter((h) => hx.controller[h] === of).length * 2 >= sites.length) return null;
  return '相手の首都か、都市・町の半分以上を占領していない';
}

/** 講和の条項 puppet を確かめる (diplomacy.ts の checkClauses から。from・to = 提案の 2 国) */
export function checkPuppetClause(world: World, from: number, to: number, c: ClauseInput): string | null {
  if (c.kind !== 'puppet') return null;
  if (c.country !== from && c.country !== to) return '傀儡になるのは 2 国のどちらか';
  return puppetBlock(world, c.country === from ? to : from, c.country);
}

// ------------------------------------------------------------------ 保護国をつくる (S6-03)

const nb = new Int32Array(6);

/** 地図で選んだ所からの、保護国にできるまとまりの候補 (自国の陸を広がり順に size マス。首都は入れない。画面の下見) */
export function protectorateRegion(world: World, country: number, start: number, size: number): number[] {
  const hx = world.map.hex;
  const c = world.countries[country];
  const ok = (h: number) =>
    h >= 0 &&
    hx.owner[h] === country &&
    hx.controller[h] === country &&
    isLandHex(world, h) &&
    h !== c?.capital;
  if (!ok(start)) return [];
  const out = [start];
  const seen = new Set(out);
  for (let i = 0; i < out.length && out.length < size; i++) {
    neighbors(world.map, out[i], nb);
    for (const y of nb)
      if (out.length < size && !seen.has(y) && ok(y)) {
        seen.add(y);
        out.push(y);
      }
  }
  return out;
}

/** 自国の領土のマス数 */
function territoryOf(world: World, country: number): number {
  const hx = world.map.hex;
  let n = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) if (hx.owner[(cid << 10) + i] === country) n++;
  return n;
}

/** 保護国をつくれないなら理由 */
export function protectorateBlock(world: World, country: number, hexes: number[]): string | null {
  const c = world.countries[country];
  if (!c || !c.alive) return '国がない';
  if (c.s6?.overlord) return '従属国は保護国をつくれない';
  if (c.atWarWith.length) return '戦争中はつくれない';
  if (c.stability < PR.minStability) return `安定度 ${PR.minStability} 以上が要る`;
  const total = territoryOf(world, country);
  if (total < PR.minHexes) return `領土 ${PR.minHexes} マス以上が要る`;
  if (vassalCount(world, country) >= VT.maxVassals) return `従属国は ${VT.maxVassals} つまで`;
  const list = [...new Set((Array.isArray(hexes) ? hexes : []).map(Number))];
  if (list.length < PR.cutMin) return `${PR.cutMin} マス以上を選ぶ`;
  if (list.length > Math.floor(total * PR.cutMaxShare))
    return `自国の領土の 3 分の 1 (${Math.floor(total * PR.cutMaxShare)} マス) まで`;
  const hx = world.map.hex;
  for (const h of list) {
    if (!(Number.isInteger(h) && world.map.chunks.has(h >> 10) && (h & 1023) < 625)) return '地図の外のマス';
    if (hx.owner[h] !== country || hx.controller[h] !== country || !isLandHex(world, h))
      return '自国が持って支配する陸のマスだけ';
  }
  if (list.includes(c.capital)) return '首都は入れられない';
  if (!list.some((h) => hx.site[h] !== SITE.none)) return '都市か町を 1 つ以上入れる';
  // 陸でつながる 1 つのまとまり
  const set = new Set(list);
  const seen = new Set([list[0]]);
  const q = [list[0]];
  while (q.length) {
    neighbors(world.map, q.pop()!, nb);
    for (const y of nb)
      if (set.has(y) && !seen.has(y)) {
        seen.add(y);
        q.push(y);
      }
  }
  if (seen.size !== set.size) return '陸でつながる 1 つのまとまりだけ';
  if (world.s6?.protectorates.some((p) => p.hexes.some((h) => set.has(h)))) return '準備中の保護国と重なる';
  if (c.stock.money < PR.cost * K) return `お金 ${PR.cost} が要る`;
  return null;
}

/** 命令 makeProtectorate { hexes, name, gov } */
export function orderProtectorate(
  world: World,
  country: number,
  hexes: number[],
  name: unknown,
  gov: unknown,
): string | null {
  const why = protectorateBlock(world, country, hexes);
  if (why) return why;
  const v = checkPlaceName(name, '国名');
  if (typeof v !== 'string') return v.why;
  const [nmin, nmax] = [found.nameMin, found.nameMax];
  if ([...v].length < nmin || [...v].length > nmax) return `国名は ${nmin}〜${nmax} 字`;
  const g = String(gov ?? 'democracy');
  if (!(g in politicsTable.govs)) return 'ない政治';
  const c = world.countries[country];
  c.stock.money -= PR.cost * K;
  s6Of(world).protectorates.push({
    country,
    hexes: [...new Set(hexes.map(Number))].sort((a, b) => a - b),
    name: v,
    gov: g,
    cost: PR.cost * K,
    ready: world.tick + PR.days * DAY,
  });
  addLog(
    world,
    'vassal',
    [country],
    c.capital,
    `${c.name}、${v}を保護国として切り離す準備に入る (${PR.days} 日)。`,
  );
  return null;
}

/** 色が近すぎないか (commands.ts の colorTaken と同じ見方) */
function colorFree(world: World, color: number): boolean {
  for (const c of world.countries) {
    if (!c || !c.alive) continue;
    const d =
      Math.abs(((c.color >> 16) & 255) - ((color >> 16) & 255)) +
      Math.abs(((c.color >> 8) & 255) - ((color >> 8) & 255)) +
      Math.abs((c.color & 255) - (color & 255));
    if (d < found.colorMinDiff) return false;
  }
  return true;
}
function vassalColor(world: World, parent: number): number {
  const p = world.countries[parent].color;
  for (let k = 1; k < 32; k++) {
    // 本国の色を明るさ・色合いの順にずらして、空いている色を探す (決まった順)
    const f = (v: number, s: number) => Math.max(0, Math.min(255, v + s));
    const r = f((p >> 16) & 255, ((k * 37) % 160) - 80);
    const g = f((p >> 8) & 255, ((k * 53) % 160) - 80);
    const b = f(p & 255, ((k * 71) % 160) - 80);
    const col = (r << 16) | (g << 8) | b;
    if (colorFree(world, col)) return col;
  }
  return p ^ 0x404040;
}

/** 準備の終わった保護国を生む (戦争中なら取りやめ・お金は戻る) */
function bornProtectorates(world: World, ch: Changes | null): void {
  const s = world.s6;
  if (!s?.protectorates.length) return;
  for (const p of [...s.protectorates]) {
    const parent = world.countries[p.country];
    if (world.tick < p.ready && parent?.alive && !parent.atWarWith.length) continue;
    s.protectorates = s.protectorates.filter((x) => x !== p);
    if (!parent?.alive) continue;
    if (parent.atWarWith.length) {
      parent.stock.money += p.cost;
      addLog(
        world,
        'vassal',
        [p.country],
        parent.capital,
        `${parent.name}、戦争のため${p.name}の切り離しを取りやめ。`,
      );
      continue;
    }
    const hx = world.map.hex;
    const hexes = p.hexes.filter((h) => hx.owner[h] === p.country && hx.controller[h] === p.country);
    const sites = hexes.filter((h) => hx.site[h] !== SITE.none && h !== parent.capital);
    if (!sites.length) {
      parent.stock.money += p.cost;
      continue;
    }
    newVassalCountry(world, parent, hexes, sites, p.name, p.gov, ch);
  }
}

/** 本国 parent のマス hexes から新しいコンピューターの国 (保護国) をつくる */
function newVassalCountry(
  world: World,
  parent: Country,
  hexes: number[],
  sites: number[],
  name: string,
  gov: string,
  ch: Changes | null,
): Country {
  const hx = world.map.hex;
  const id = world.countries.length;
  const cap = [...sites].sort((a, b) => hx.site[b] - hx.site[a] || a - b)[0];
  const capName =
    world.placeNames?.[cap] ??
    (hx.site[cap] === SITE.capital ? parent.capitalName : `${name}の都`).slice(0, found.capitalNameMax);
  for (const h of hexes) {
    hx.owner[h] = id;
    hx.controller[h] = id;
    ch?.hexes.add(h);
    ch?.chunks.add(chunkOf(h));
  }
  touchControl(world);
  hx.site[cap] = SITE.capital;
  const c: Country = {
    id,
    key: '',
    name,
    color: vassalColor(world, parent.id),
    capital: cap,
    capitalName: capName,
    isPlayer: false,
    alive: true,
    personality: { aggression: PR.persona.aggression, caution: PR.persona.caution },
    atWarWith: [],
    reinforceDays: 0,
    startCities: sites.length,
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
    popGrowth: 0,
    gov,
    ammoShare: {},
    stability: 70,
    warWeariness: 0,
    startSites: sites.length,
  };
  world.countries.push(c);
  // 持ち物: お金 = 本国の 10% (最低 1,000、本国から)、資源は本国の倉庫の 10% (本国から。1 日の使う量はまだ分からないため)
  const money = Math.max(PR.moneyMin * K, Math.floor(Math.max(0, parent.stock.money) * PR.moneyShare));
  parent.stock.money -= money;
  c.stock.money = money;
  for (const k of RESOURCE_KEYS) {
    if (k === 'money' || k === 'manpower' || k === 'population') continue;
    const amt = Math.floor(Math.max(0, parent.stock[k] ?? 0) * PR.moneyShare);
    parent.stock[k] -= amt;
    c.stock[k] = amt;
  }
  c.stock.manpower = Math.floor(Math.max(0, parent.stock.manpower ?? 0) * PR.moneyShare);
  parent.stock.manpower -= c.stock.manpower;
  // 研究: 本国の済んだ節のうち段 1 の物だけ
  const r = researchOf(c);
  for (const k of researchOf(parent).done) if ((TECH_BY_KEY.get(k)?.tier ?? 9) <= 1) r.done.push(k);
  // 部隊: 歩兵 2 師団 (経験 300)
  for (let i = 0; i < PR.startInf; i++) {
    const u = makeUnit(world, id, unitTypeByKey.infantry.id, cap);
    u.exp = PR.startExp;
    world.units.set(u.id, u);
    ch?.chunks.add(chunkOf(cap));
  }
  makeVassal(world, id, parent.id, 'protectorate');
  return c;
}

// ------------------------------------------------------------------ 指示・解放・独立

export type VassalOrder =
  | { kind: 'vassalOrder'; vassal: number; order: 'production'; unitType: string; count: number }
  | { kind: 'vassalOrder'; vassal: number; order: 'research'; node: string }
  | { kind: 'vassalOrder'; vassal: number; order: 'gov'; gov: string };

/** 命令 vassalOrder: 生産を頼む・研究を頼む (関係 −2)、傀儡に政変を命じる (1 年に 1 回) */
export function orderVassal(world: World, country: number, cmd: VassalOrder): string | null {
  const v = Math.floor(Number(cmd.vassal));
  const o = overlordOf(world, v);
  if (!o || o.of !== country || !world.countries[v].alive) return '自分の従属国ではない';
  let why: string | null;
  if (cmd.order === 'production') why = orderProduction(world, v, String(cmd.unitType), Number(cmd.count));
  else if (cmd.order === 'research') {
    why = orderResearch(world, v, String(cmd.node), 'add');
    if (!why) orderResearch(world, v, String(cmd.node), 'front');
  } else if (cmd.order === 'gov') {
    if (o.kind !== 'puppet') return '政変を命じられるのは傀儡国だけ';
    if (o.govTick !== undefined && world.tick < o.govTick + PU.govChangeDays * DAY)
      return `政変を命じられるのは ${PU.govChangeDays} 日に 1 回`;
    why = orderChangeGov(world, v, String(cmd.gov));
    if (!why) o.govTick = world.tick;
    return why;
  } else return 'ない指示';
  if (!why) addRelation(world, v, country, m(PR.askRel));
  return why;
}

/** 命令 releaseVassal: 本国がいつでも独立させる (保護国 関係 +10・傀儡 +20、緊張度 −1) */
export function releaseVassal(world: World, country: number, vassal: number): string | null {
  const v = Math.floor(Number(vassal));
  const o = overlordOf(world, v);
  if (!o || o.of !== country) return '自分の従属国ではない';
  const puppet = o.kind === 'puppet';
  freeVassal(world, v, `${countryName(world, country)}、${countryName(world, v)}を独立させる。`);
  addRelation(world, v, country, m(puppet ? PU.releaseRel : PR.releaseRel));
  world.tension = Math.max(0, world.tension + m(puppet ? PU.releaseTension : PR.releaseTension));
  return null;
}

/** 独立の戦争 (猶予なし、緊張度 +3) */
function independenceWar(world: World, v: number, hooks: VassalHooks): void {
  const of = overlordOf(world, v)?.of;
  if (of === undefined) return;
  freeVassal(world, v, `${countryName(world, v)}、${countryName(world, of)}からの独立を宣言。`);
  if (!world.countries[of]?.alive || atWar(world, v, of)) return;
  hooks.declare(world, v, of);
  markNoGrace(world, v, of);
  world.tension = Math.min(100 * K, world.tension + m(PU.warTension));
}

/** 命令 declareIndependence: 傀儡国 (遊ぶ人) の独立の気運が 100 のとき、独立を宣言する (戦争になる) */
export function declareIndependence(world: World, country: number, hooks: VassalHooks): string | null {
  const o = overlordOf(world, country);
  if (!o || o.kind !== 'puppet') return '傀儡国ではない';
  if ((o.unrest ?? 0) < 100 * K) return '独立の気運が 100 に達していない';
  independenceWar(world, country, hooks);
  return null;
}

/** 命令 answerIndependence: 遊ぶ人の本国が、傀儡国の独立の交渉に答える (受ける = 独立・関係 −20 / 断る = 気運 80 へ) */
export function answerIndependence(
  world: World,
  country: number,
  puppet: number,
  yes: boolean,
): string | null {
  const s = world.s6;
  const ask = s?.indepAsks.find((x) => x.puppet === Number(puppet) && x.overlord === country);
  if (!s || !ask) return 'その独立の交渉はない';
  s.indepAsks = s.indepAsks.filter((x) => x !== ask);
  settleIndependence(world, ask.puppet, yes);
  return null;
}

function settleIndependence(world: World, v: number, yes: boolean): void {
  const o = overlordOf(world, v);
  if (!o) return;
  if (yes) {
    freeVassal(world, v, `${countryName(world, v)}、${countryName(world, o.of)}との交渉で独立。`);
    addRelation(world, v, o.of, m(PU.indepRelation));
  } else {
    o.unrest = m(PU.negotiateBack);
    addLog(
      world,
      'vassal',
      [v, o.of],
      -1,
      `${countryName(world, o.of)}、${countryName(world, v)}の独立の求めを退ける。`,
    );
  }
}

// ------------------------------------------------------------------ 平和の合同 (S6-09)

/** from が to を合わせられないなら理由。よければ理由の種類 */
export function mergeCheck(world: World, from: number, to: number): { why: Merge['why'] } | string {
  const A = world.countries[from];
  const B = world.countries[to];
  if (!B || !B.alive || B.rebel || from === to) return '合同できない相手';
  if (A.s6?.overlord) return '従属国は合わせる側になれない';
  if (atWar(world, from, to)) return '戦争中の相手';
  if (world.s6?.merges.some((x) => [x.from, x.to].includes(from) || [x.from, x.to].includes(to)))
    return 'どちらかがもう合同の話の途中';
  const o = B.s6?.overlord;
  const years = (since: number, y: number) => world.tick >= since + y * 360 * DAY;
  if (o?.of === from) {
    if (o.kind === 'protectorate') {
      if (!years(o.since, MG.protectorateYears))
        return `保護国になって ${MG.protectorateYears} 年たっていない`;
      if (relationOf(world, from, to) < m(MG.protectorateRelation))
        return `関係 ${MG.protectorateRelation} 以上が要る`;
      return { why: 'protectorate' };
    }
    if (!years(o.since, MG.puppetYears)) return `傀儡国になって ${MG.puppetYears} 年たっていない`;
    if ((o.unrest ?? 0) > m(MG.puppetUnrestMax)) return `独立の気運が ${MG.puppetUnrestMax} を超えている`;
    return { why: 'puppet' };
  }
  if (o) return 'ほかの国の従属国';
  if (relationOf(world, from, to) < m(MG.friendRelation)) return `関係 ${MG.friendRelation} 以上が要る`;
  const ally = world.treaties.find(
    (t) => t.parties.includes(from) && t.parties.includes(to) && t.clauses.some((c) => c.kind === 'alliance'),
  );
  if (!ally || !alliesOf(world, from).includes(to) || !years(ally.start, MG.friendAllianceYears))
    return `同盟 ${MG.friendAllianceYears} 年以上が要る`;
  if (territoryOf(world, to) * K > territoryOf(world, from) * m(MG.friendSizeShare))
    return '相手の領土が自分の半分を超えている (小さい方が入る)';
  return { why: 'friend' };
}

/** コンピューターの答えの点 (0 より大きければ受ける) */
export function aiMergeScore(world: World, mg: Merge): number {
  const p = personaOf(world.countries[mg.to]);
  let s =
    Math.floor(relationOf(world, mg.from, mg.to) / K) +
    MG.aiBase +
    p.alliance * MG.aiAlliance +
    p.aggression * MG.aiAggr;
  if (powerOf(world, mg.from) >= powerOf(world, mg.to) * 2) s += MG.aiPower;
  if (mg.why !== 'friend') s += MG.aiVassal;
  return s;
}

/** 命令 proposeMerge { target }: 相手 (入る国) に合同を申し入れる */
export function proposeMerge(world: World, from: number, target: number): string | null {
  const to = Math.floor(Number(target));
  const r = mergeCheck(world, from, to);
  if (typeof r === 'string') return r;
  const s = s6Of(world);
  const mg: Merge = { id: s.nextId++, from, to, why: r.why, state: 'proposal', tick: world.tick, ready: -1 };
  s.merges.push(mg);
  addLog(
    world,
    'merge',
    [from, to],
    -1,
    `${countryName(world, from)}、${countryName(world, to)}に合同を申し入れる。`,
  );
  if (!world.countries[to].isPlayer) settleMerge(world, mg, aiMergeScore(world, mg) > 0);
  return null;
}

function settleMerge(world: World, mg: Merge, yes: boolean): void {
  const s = s6Of(world);
  if (!yes) {
    s.merges = s.merges.filter((x) => x !== mg);
    addLog(world, 'merge', [mg.to, mg.from], -1, `${countryName(world, mg.to)}、合同の申し入れを断る。`);
    return;
  }
  mg.state = 'preparing';
  mg.ready = world.tick + MG.days * DAY;
  addLog(
    world,
    'merge',
    [mg.to, mg.from],
    -1,
    `${countryName(world, mg.to)}、${countryName(world, mg.from)}との合同を受け入れる (準備 ${MG.days} 日)。`,
  );
}

/** 命令 answerMerge { id, accept } (入る国だけ。画面は 2 回たしかめる) */
export function answerMerge(world: World, country: number, id: number, yes: boolean): string | null {
  const mg = world.s6?.merges.find((x) => x.id === Number(id));
  if (!mg || mg.to !== country || mg.state !== 'proposal') return 'その合同の申し入れはない';
  if (yes) {
    const r = mergeCheck(world, mg.from, mg.to);
    // 自分の話の途中なので「途中」の理由は除いて確かめ直す
    if (typeof r === 'string' && !r.includes('途中')) return r;
  }
  settleMerge(world, mg, yes);
  return null;
}

/** 命令 cancelMerge { id } (どちらからでも。取りやめた側と関係 −20) */
export function cancelMerge(world: World, country: number, id: number): string | null {
  const s = world.s6;
  const mg = s?.merges.find((x) => x.id === Number(id));
  if (!s || !mg || (mg.from !== country && mg.to !== country)) return 'その合同の話はない';
  s.merges = s.merges.filter((x) => x !== mg);
  if (mg.state === 'preparing') addRelation(world, mg.from, mg.to, m(MG.cancelRelation));
  addLog(
    world,
    'merge',
    [country, mg.from === country ? mg.to : mg.from],
    -1,
    `${countryName(world, country)}、合同を取りやめる。`,
  );
  return null;
}

/** 合同の日: to の全部が from のものに */
function executeMerge(world: World, mg: Merge, ch: Changes | null): void {
  const A = world.countries[mg.from];
  const B = world.countries[mg.to];
  const hx = world.map.hex;
  for (const cid of world.map.chunks.keys())
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      let hit = false;
      if (hx.owner[h] === B.id) {
        hx.owner[h] = A.id;
        hit = true;
      }
      if (hx.controller[h] === B.id) {
        hx.controller[h] = A.id;
        hit = true;
      }
      if (hit) {
        ch?.hexes.add(h);
        ch?.chunks.add(cid);
      }
    }
  touchControl(world);
  if (B.capital >= 0 && hx.site[B.capital] === SITE.capital) {
    hx.site[B.capital] = SITE.city;
    if (B.capitalName) (world.placeNames ??= {})[B.capital] = B.capitalName;
  }
  for (const u of world.units.values())
    if (u.country === B.id) {
      u.country = A.id;
      ch?.chunks.add(chunkOf(u.hex));
    }
  if (world.b2) {
    for (const x of b2(world).ships) if (x.country === B.id) x.country = A.id;
    for (const w of b2(world).wings) if (w.country === B.id) w.country = A.id;
  }
  for (const k of RESOURCE_KEYS) A.stock[k] = (A.stock[k] ?? 0) + (B.stock[k] ?? 0);
  const ra = researchOf(A);
  for (const k of researchOf(B).done) if (!ra.done.includes(k)) ra.done.push(k);
  world.treaties = world.treaties.filter((t) => !t.parties.includes(B.id));
  world.prodJobs = world.prodJobs.filter((j) => j.country !== B.id);
  for (const j of world.buildJobs) if (j.country === B.id) j.country = A.id;
  for (const d of world.depots) if (d.country === B.id) d.country = A.id;
  // 入る国の従属国は自分の従属国に (3 つを超えた分は独立)
  for (const v of vassalsOf(world, B.id)) {
    const o = world.countries[v].s6!.overlord!;
    if (vassalsOf(world, A.id).filter((x) => x !== B.id).length < VT.maxVassals) o.of = A.id;
    else freeVassal(world, v, `${countryName(world, v)}、合同を機に独立。`);
  }
  B.alive = false;
  B.atWarWith = [];
  if (B.s6?.overlord) delete B.s6.overlord;
  // 響き
  if (mg.why === 'friend') {
    world.tension = Math.min(100 * K, world.tension + m(MG.tensionFriend));
    for (const c of world.countries)
      if (c && c.alive && !c.rebel && c.id !== A.id) addRelation(world, A.id, c.id, m(MG.relationAllFriend));
  }
  A.stability = Math.max(0, A.stability + MG.stab);
  c6Of(A).mergeProdUntil = world.tick + MG.prodDays * DAY;
  addLog(world, 'merge', [A.id, B.id], A.capital, `${A.name}と${B.name}、ひとつの国に合同。`);
}

// ------------------------------------------------------------------ 世界の 1 日

/** 世界の 1 日 (tick.ts、diploDay のあと): 保護国の誕生・貢ぎ・関係・独立の気運・本国の講和に合わせる・合同の準備 */
export function vassalDay(world: World, hooks: VassalHooks, ch: Changes | null): void {
  bornProtectorates(world, ch);
  for (const v of world.countries) {
    const o = v?.s6?.overlord;
    if (!v || !v.alive || !o) continue;
    const O = world.countries[o.of];
    if (!O?.alive) {
      freeVassal(world, v.id, `${v.name}、本国の滅亡で独立。`);
      continue;
    }
    const puppet = o.kind === 'puppet';
    // 貢ぎ: お金の入りの 10% (傀儡 20%)、傀儡は資源の入りの 10% も
    const pay = (res: string, share: number) => {
      const amt = Math.min(Math.max(0, v.stock[res] ?? 0), Math.floor((v.ledger.in[res] ?? 0) * share));
      if (amt <= 0) return;
      v.stock[res] -= amt;
      O.stock[res] = (O.stock[res] ?? 0) + amt;
      v.ledger.out[res] = (v.ledger.out[res] ?? 0) + amt;
    };
    pay('money', puppet ? PU.tribute : PR.tribute);
    if (puppet)
      for (const k of RESOURCE_KEYS)
        if (!['money', 'manpower', 'population', 'power'].includes(k)) pay(k, PU.resourceShare);
    // 本国が講和した相手とは従属国も講和 (独立の戦争は除く)
    for (const e of [...v.atWarWith])
      if (e !== o.of && !atWar(world, o.of, e)) hooks.makePeace(world, v.id, e);
    const rel = relationOf(world, v.id, o.of);
    if (!puppet) {
      if (!v.atWarWith.length) addRelation(world, v.id, o.of, m(PR.peaceRel));
      o.lowDays = rel < m(PR.leaveBelow) ? (o.lowDays ?? 0) + 1 : 0;
      if (o.lowDays >= PR.leaveDays) freeVassal(world, v.id, `${v.name}、${O.name}の保護を外れる。`);
      continue;
    }
    addRelation(world, v.id, o.of, m(PU.relPerDay));
    // 独立の気運
    let d = m(PU.unrestDaily);
    if (O.atWarWith.some((e) => victoryPoints(world, o.of, e) < 0)) d += m(PU.losing);
    if (O.stability < PU.lowStabFrom) d += m(PU.lowStab);
    let g = 0;
    for (const u of world.units.values())
      if (u.country === o.of && world.map.hex.owner[u.hex] === v.id) g += m(PU.garrison);
    d += Math.max(m(PU.garrisonCap), g);
    if (rel >= m(PU.friendlyFrom)) d += m(PU.friendly);
    o.unrest = Math.max(0, Math.min(100 * K, (o.unrest ?? 0) + d));
    if (o.unrest < 100 * K || v.isPlayer) continue;
    // 気運 100 (コンピューターの傀儡国): 力があれば独立の戦争、なければ独立の交渉
    if (powerOf(world, v.id) * K >= powerOf(world, o.of) * m(PU.warRatio))
      independenceWar(world, v.id, hooks);
    else if (O.isPlayer) {
      const s = s6Of(world);
      if (!s.indepAsks.some((x) => x.puppet === v.id)) {
        s.indepAsks.push({ puppet: v.id, overlord: o.of, tick: world.tick });
        addLog(world, 'vassal', [v.id, o.of], -1, `${v.name}、${O.name}に独立を求める。`);
      }
    } else settleIndependence(world, v.id, personaOf(O).aggression <= 5);
  }
  // 合同の準備 (戦争中は止まる = 1 日ずつ先へ)
  const s = world.s6;
  if (s?.merges.length)
    for (const mg of [...s.merges]) {
      const A = world.countries[mg.from];
      const B = world.countries[mg.to];
      if (!A?.alive || !B?.alive) {
        s.merges = s.merges.filter((x) => x !== mg);
        continue;
      }
      if (mg.state !== 'preparing') {
        if (world.tick > mg.tick + 60 * DAY) s.merges = s.merges.filter((x) => x !== mg); // 答えのない申し入れは 60 日で消える
        continue;
      }
      if (A.atWarWith.length || B.atWarWith.length) {
        mg.ready += DAY;
        continue;
      }
      if (world.tick >= mg.ready) {
        s.merges = s.merges.filter((x) => x !== mg);
        executeMerge(world, mg, ch);
      }
    }
  if (s?.indepAsks.length)
    s.indepAsks = s.indepAsks.filter((x) => overlordOf(world, x.puppet)?.of === x.overlord);
}
