// 段階 2 の経済 (S2-01・S2-02): 資源の帳簿と 1 日の計算。数は data/src/json/stage2/*.json (GAME_RULES 3・4 章)。
// 量はすべて × 1000 の整数 (小数の取れ高 0.5 なども同じ結果になるように)。
// 1 日の順番 (国ごとに、国の番号 % 24 の時に 1 回):
//   1. 支配するマスを番号の順に見て、建物の働き (壊れ度・占領で減る) と維持を数える
//   2. 発電所 (火力は石炭 → なければ石油を使う) で電力を作り、使う量と比べて「電力の足り具合」を出す
//   3. 電力を使う建物の働きに足り具合をかける。税・食料の取れ高・食べる量
//   4. 部隊の維持 (お金 = 生産点 × 0.01/日、払えた割合 armyPaid)。帳簿を動かす。借金の上限 (30 日分の収入) を超えたら止める印 (新しい生産・建設・研究)
import { cycleMul } from './cycleMul';
import { resistManpowerMul } from './stage6mul';
import { buildingsTable, resourcesTable, stage2Tables, unitDefs, councilTable } from '@game/data';
import type { Stock, World } from './state';
import { chunksControlledBy } from './world';
import { SITE } from './hex';
import { bigCells, bigWork } from './shape';
import { govChangeMul, govField, govMul } from './politics';
import { hasTech, techEffect } from './research';
import { isMember } from './council';
import { colonyIdByHex } from './colony';
import { policyDefWar, policyMul } from './policy';
import { reactorOff, techPowerOut } from './tech_buildings';
import { wasteShare } from './wmd';
import { sellLeftToday, sellPriceFor } from './sell';
import { heritageCount } from './heritage';

/** 資源の key の並び (表の順。指紋・保存もこの順) */
export const RESOURCE_KEYS: readonly string[] = stage2Tables.resourceKeys;

/** 空の帳簿 (すべて 0) */
export function emptyStock(): Stock {
  const s: Stock = {};
  for (const k of RESOURCE_KEYS) s[k] = 0;
  return s;
}

const m = (x: number) => Math.round(x * 1000);
const RT = resourcesTable;
const SP = resourcesTable.map.sitePeople;
const AMMO_SHARE = m(resourcesTable.ammoShareStart);
const MOB = resourcesTable.mobilization as unknown as Record<string, number>;
const AU = resourcesTable.armyUpkeep;
const ST = resourcesTable.storage;
const ST_FREE = new Set(ST.free);

/** 部隊 1 つの 1 日の維持のお金 (× 1000) = 生産点 × 0.01 (歩兵 3・中戦車 16・重戦車 26) */
export function unitUpkeepMoney(type: number): number {
  return Math.floor(unitDefs[type].production * AU.moneyPerProduction * 1000);
}

/** 国の部隊の維持の合計 (お金 × 1000 /日)。建国で付いてくる部隊は保護のあいだ 0 (DQ27) */
export function armyUpkeepOf(world: World, country: number): number {
  let n = 0;
  for (const u of world.units.values())
    // 義勇軍 (S5-03) の部隊の維持は送った国が払う
    if ((u.volunteer?.owner ?? u.country) === country && !((u.upkeepFreeUntil ?? -1) > world.tick)) n += unitUpkeepMoney(u.type);
  return n;
}

/** 兵員の上限 (人) = 人口 × 動員率 (政治で決まる。S2-08) */
export function manpowerCapOf(people: number, gov: string): number {
  return Math.floor((people * m(MOB[gov] ?? MOB.democracy)) / 1000);
}
/** 資源の産地の種類 (deposit bit0-2) → 資源の key */
const DEPOSIT_KEY = ['', 'iron', 'coal', 'oil', 'rubber', 'aluminium', 'lumen'];
const HIDDEN = 1 << 5; // 隠れた資源 (W8) は段階 2 では使わない

type BDef = {
  key: string;
  output: Stock; // × 1000
  upkeep: Stock; // × 1000
  upkeepAlt: Stock | null;
  byDeposit: number[] | null; // × 1000
  usesPower: boolean;
  makesPower: boolean;
};
const toMilli = (o: Record<string, number> | undefined): Stock => {
  const s: Stock = {};
  for (const [k, v] of Object.entries(o ?? {})) s[k] = m(v);
  return s;
};
/** 建物の id (1〜) → 計算用の表 */
const BUILD: (BDef | undefined)[] = [undefined];
for (const raw of buildingsTable.buildings as unknown as {
  key: string;
  output?: Record<string, number>;
  upkeep: Record<string, number>;
  upkeepAlt?: Record<string, number>;
  outputByDeposit?: number[];
}[]) {
  const up = toMilli(raw.upkeep);
  const out = toMilli(raw.output);
  BUILD.push({
    key: raw.key,
    output: out,
    upkeep: up,
    upkeepAlt: raw.upkeepAlt ? toMilli(raw.upkeepAlt) : null,
    byDeposit: raw.outputByDeposit ? raw.outputByDeposit.map(m) : null,
    usesPower: (up.power ?? 0) > 0,
    makesPower: (out.power ?? 0) > 0,
  });
}
export function buildingId(key: string): number {
  const b = stage2Tables.buildings.find((x) => x.key === key);
  if (!b) throw new Error(`建物の種類がない: ${key}`);
  return b.id;
}

/** 前の日の計算の結果 (画面の帳簿・試験・コンピューターの判断に使う) */
export type DayLedger = {
  /** その日に入った量・出た量 (× 1000) */
  in: Stock;
  out: Stock;
  /** 電力の足り具合 ‰ (使う量がなければ 1000) */
  powerRatio: number;
  /** 作った電力と使う電力 (× 1000) */
  powerMade: number;
  powerUsed: number;
  /** 軍需工場・造船所の生産点 (× 1000。S2-04 が使う) */
  production: number;
  shipProduction: number;
  /** production のうち弾薬に回す生産点 (× 1000。工場ごとの割合 ammoShare) */
  ammoPoints: number;
  /** 研究所 (GAME_RULES 8 章): 持っている数・数える数 (壊れ度と払えた割合で減る)・倍率 M ×1000 */
  labs: number;
  labCount: number;
  labMul: number;
  /** 作業所 (23:05): 持っている数・数える数 (壊れ度と払えた割合のあと)・建設の速さの倍率 ×1000 */
  workshops: number;
  workshopCount: number;
  workshopMul: number;
  /** 人口 (人) と兵員の上限 (人 = 人口 × 動員率) */
  people: number;
  manpowerCap: number;
  /** 借金の上限 (× 1000、30 日分の収入) と、超えているか */
  debtCap: number;
  overDebt: boolean;
  /** 部隊の維持 (22:34、GAME_RULES 5 章): 要るお金 (× 1000) と払えた割合 m ‰ (部隊がなければ 1000) */
  armyUpkeep: number;
  armyPaid: number;
  /** 倉庫の上限 (× 1000、資源ごとに同じ。DQ18) と、その日に入りきらずに捨てた量 */
  storeCap: number;
  wasted: Stock;
  /** あふれた資源を売って入ったお金 (× 1000。11/13 Q34 = A、GAME_RULES 3 章) */
  soldMoney?: number;
  /** 植民地の産地の産出 (植民地の番号 → 資源 → ×1000。colony.ts の colonyDay が倉庫へ分けて消す。STAGE6 S6-05) */
  colonyMined?: Record<number, Record<string, number>>;  /** 協約連盟の分担金 (お金 ×1000。league.ts。帳簿の出に入っている) */
  leagueDues?: number;
};

export function emptyLedger(): DayLedger {
  return {
    in: emptyStock(),
    out: emptyStock(),
    powerRatio: 1000,
    powerMade: 0,
    powerUsed: 0,
    production: 0,
    shipProduction: 0,
    ammoPoints: 0,
    labs: 0,
    labCount: 0,
    labMul: 1000,
    workshops: 0,
    workshopCount: 0,
    workshopMul: 1000,
    people: 0,
    manpowerCap: 0,
    debtCap: 0,
    overDebt: false,
    armyUpkeep: 0,
    armyPaid: 1000,
    storeCap: 0,
    wasted: {},
  };
}

/** 研究所の倍率 M ×1000: M(0) = 1000、M(n) = floor(M(n−1) × 1200 ÷ 1000) (上限なし。8 章) */
export function labMulOf(n: number): number {
  return stepMulOf(n, buildingsTable.lab.mul);
}
/** 作業所の倍率 ×1000 (23:05: 1 つごとに ×1.2、研究所と同じ形) */
export function workshopMulOf(n: number): number {
  return stepMulOf(n, buildingsTable.workshop.mul);
}
function stepMulOf(n: number, mul: number): number {
  let m = 1000;
  const k1 = Math.round(mul * 1000);
  for (let k = 0; k < n; k++) m = Math.floor((m * k1) / 1000);
  return m;
}

/** 国の飛び地のマス (found.ts の exclaveDay が国の 1 日の区切りで決める) */
const EMPTY_SET: ReadonlySet<number> = new Set();
const exCache = new WeakMap<number[], Set<number>>();
function exSet(world: World, country: number): ReadonlySet<number> {
  const a = world.countries[country]?.exclave;
  if (!a?.length) return EMPTY_SET;
  let s = exCache.get(a);
  if (!s) exCache.set(a, (s = new Set(a)));
  return s;
}

/** 国の人口 (人)。economyDay と同じ数え方 (自国が持ち、支配するマス) */
export function peopleOf(world: World, country: number): number {
  const hx = world.map.hex;
  const ex = exSet(world, country);
  let v = 0;
  let sp = 0;
  let exV = 0;
  let exS = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country || hx.owner[h] !== country) continue;
      const st = hx.site[h];
      const half = ex.has(h) ? 2 : 1; // 飛び地は半分 (11/13、economyDay と同じ: まとめて半分)
      if (half === 2) {
        exV += hx.population[h];
        if (st) exS += st === SITE.town ? SP.town : st === SITE.city ? SP.city : SP.capital;
        continue;
      }
      v += hx.population[h];
      if (st) sp += st === SITE.town ? SP.town : st === SITE.city ? SP.city : SP.capital;
    }
  v += Math.floor(exV / 2);
  sp += Math.floor(exS / 2);
  const c = world.countries[country];
  return Math.floor(((v * RT.map.peoplePerPopValue + sp) * (1_000_000 + c.popGrowth)) / 1_000_000);
}

/** 1 日に食べる量 (× 1000。部隊の糧食は S2-06 で足す) */
export function foodEatenPerDay(people: number): number {
  return Math.floor((people * RT.foodPerPeople.perDay * 1000) / RT.foodPerPeople.people);
}

/** 建物の働き ‰ (壊れ度・占領中 50%) */
function workShare(world: World, h: number, country: number): number {
  const hx = world.map.hex;
  let w = 1000 - hx.buildingDamage[h] * 10;
  if (world.b2?.wastes.length) w = Math.floor((w * wasteShare(world, h)) / 1000); // 荒れ地 (2b)
  if (hx.owner[h] !== country) w = Math.floor((w * m(buildingsTable.occupiedOutputShare)) / 1000);
  if (exSet(world, country).has(h)) w = Math.floor(w / 2); // 飛び地は半分 (11/13)
  return Math.max(0, w);
}

/**
 * 国 country の 1 日の帳簿を計算して、帳簿を動かす (S2-02)。戻り値はその日の結果 (country.ledger にも入れる)。
 * 日の計算の順は国の番号で決まるので、まとめて進めても 1 刻みずつでも同じ。
 */
export function economyDay(world: World, country: number): DayLedger {
  const c = world.countries[country];
  const hx = world.map.hex;
  const L = emptyLedger();
  const stock = c.stock;
  const add = (k: string, v: number) => (L.in[k] = (L.in[k] ?? 0) + v);
  // 段階 5 の倍率 ×1000 (景気の波・出来事。cycle.ts。なければ 1000)
  const money5 = cycleMul(world, c, 'money');
  const arms5 = cycleMul(world, c, 'arms');
  const civ5 = cycleMul(world, c, 'civ');
  const pay = (k: string, v: number) => (L.out[k] = (L.out[k] ?? 0) + v);
  const colIds = world.colonies?.list.length ? colonyIdByHex(world, country) : null;
  // 1. マスを番号の順に (区画の番号の小さい順 → 区画の中の順)
  type Work = { h: number; def: BDef; share: number };
  const works: Work[] = [];
  let labs = 0;
  let labHealth = 0;
  let shops = 0;
  let shopHealth = 0;
  // 大きな建物 (空港 3 マス・造船所 2 マスなど) は 1 つ: 起点のマスでだけ数え、1 マスでも支配していなければ動かない (維持もなし)
  const bigShare = new Map<number, number>();
  const bigOther = new Set<number>();
  for (const b of world.bigBuildings) {
    if (b.key === 'fortress') continue;
    bigShare.set(b.hex, bigWork(world, b, country));
    for (const h of bigCells(world, b)) if (h !== b.hex) bigOther.add(h);
  }
  let popValue = 0;
  let sitePeople = 0;
  let towns = 0;
  let cities = 0;
  let foodYield = 0;
  // 飛び地 (11/13): 食料の取れ高・人口 (税・研究点)・建物の働きを半分で数える。まず飛び地の分を別に足して最後に半分
  const ex = exSet(world, country);
  let exPop = 0;
  let exSite = 0;
  let exFood = 0;
  for (const cid of chunksControlledBy(world, country))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== country) continue;
      if (hx.owner[h] === country) {
        const st = hx.site[h];
        const sp = st ? (st === SITE.town ? SP.town : st === SITE.city ? SP.city : SP.capital) : 0;
        const fy = world.b2?.wastes.length
          ? Math.floor((m(RT.map.foodYieldByValue[hx.food[h]] ?? 0) * wasteShare(world, h)) / 1000)
          : m(RT.map.foodYieldByValue[hx.food[h]] ?? 0);
        if (ex.has(h)) {
          exPop += hx.population[h];
          exSite += sp;
          exFood += fy;
        } else {
          popValue += hx.population[h];
          sitePeople += sp;
          foodYield += fy;
        }
        if (st === SITE.town) towns++;
        else if (st) cities++;
      }
      const b = hx.building[h];
      if (!b) continue;
      const def = BUILD[b];
      if (!def) continue;
      if (def.key === 'lab') {
        if (hx.owner[h] === country) {
          labs++;
          labHealth += 100 - hx.buildingDamage[h];
        }
        continue;
      }
      if (def.key === 'workshop') {
        if (hx.owner[h] === country) {
          shops++;
          shopHealth += 100 - hx.buildingDamage[h];
        }
        continue;
      }
      if (bigShare.has(h) || bigOther.has(h)) {
        const s = bigShare.get(h);
        if (!s) continue;
        works.push({ h, def, share: s });
        continue;
      }
      works.push({ h, def, share: workShare(world, h, country) });
    }
  popValue += Math.floor(exPop / 2);
  sitePeople += Math.floor(exSite / 2);
  foodYield += Math.floor(exFood / 2);
  // 2. 電力: 火力は石炭 → 石油の順に、その日のはじめの在庫から使う
  const left: Stock = { ...stock };
  for (const w of works) {
    if (!w.def.makesPower || w.share === 0) continue;
    if (w.def.key === 'powerNuclear' && reactorOff(c, w.h)) {
      w.share = 0; // 安全停止中 (2b)
      continue;
    }
    let fuel: Stock | null = w.def.upkeep;
    const enough = (u: Stock) => Object.entries(u).every(([k, v]) => k === 'money' || (left[k] ?? 0) >= v);
    if (!enough(fuel)) fuel = w.def.upkeepAlt && enough(w.def.upkeepAlt) ? w.def.upkeepAlt : null;
    if (!fuel) {
      w.share = 0; // 燃料がなくて止まる
      continue;
    }
    for (const [k, v] of Object.entries(fuel)) {
      left[k] -= v;
      pay(k, v);
    }
    // 風力・太陽は場所で決まる量、研究の「発電の改良」+25% (2b)
    const out = techPowerOut(world, w.h, w.def.key) ?? w.def.output.power;
    L.powerMade += Math.floor((Math.floor((out * w.share) / 1000) * (1000 + techEffect(c, 'power'))) / 1000);
  }
  const labPow = 1000 + techEffect(c, 'specialLabPower'); // 送電網: 特殊研究所の電力 −30% (2b)
  for (const w of works)
    if (w.def.usesPower && w.share > 0)
      L.powerUsed +=
        w.def.key === 'specialLab' ? Math.floor((w.def.upkeep.power * labPow) / 1000) : w.def.upkeep.power;
  L.powerRatio = L.powerUsed === 0 ? 1000 : Math.min(1000, Math.floor((L.powerMade * 1000) / L.powerUsed));
  L.powerRatio = Math.max(L.powerRatio, Math.min(1000, techEffect(c, 'powerFloor'))); // 送電網 (2b)
  // 研究所 (8 章) と作業所 (4 章、23:05): n 個の維持 お金 10n(n−1) (1 つ目は無料。11/13 Q34 = A)・電力 2.5n(n+1) (別々に数える)。
  // 電力は工場のあとの余りから (研究所 → 作業所の順)。払えた割合 (お金と電力の小さい方) で数える数が減る
  let spare = Math.max(0, L.powerMade - L.powerUsed);
  const scaled = (n: number, health: number, T: { upkeepMoneyPerN: number; upkeepPowerPerN: number }) => {
    if (n === 0) return 0;
    const money = Math.floor((T.upkeepMoneyPerN * n * (n - 1)) / 2) * 1000;
    const power = Math.floor((T.upkeepPowerPerN * n * (n + 1) * 1000) / 2);
    const canPay = Math.max(0, (stock.money ?? 0) - (L.out.money ?? 0) + (c.ledger?.debtCap ?? 0));
    pay('money', money);
    const share = power === 0 ? 1000 : Math.min(1000, Math.floor((spare * 1000) / power));
    spare = Math.max(0, spare - power);
    const moneyShare = money === 0 ? 1000 : Math.min(1000, Math.floor((canPay * 1000) / money));
    return Math.floor((Math.floor(health / 100) * Math.min(share, moneyShare)) / 1000);
  };
  L.labs = labs;
  L.labCount = scaled(labs, labHealth, buildingsTable.lab);
  L.labMul = labMulOf(L.labCount);
  L.workshops = shops;
  L.workshopCount = scaled(shops, shopHealth, buildingsTable.workshop);
  L.workshopMul = workshopMulOf(L.workshopCount);
  // 3. 働きと維持 (電力は 2 で数えたので、ここでは電力以外)
  for (const w of works) {
    if (w.def.makesPower) continue;
    const share = w.def.usesPower ? Math.floor((w.share * L.powerRatio) / 1000) : w.share;
    // 国の歩み (S5-01): 港の自由 = 港の維持 0
    const upMul = w.def.key === 'port' ? policyMul(c, 'portUpkeep') : 1000;
    for (const [k, v] of Object.entries(w.def.upkeep)) if (k !== 'power') pay(k, upMul === 1000 ? v : Math.floor((v * upMul) / 1000));
    if (share === 0) continue;
    if (w.def.byDeposit) {
      const d = hx.deposit[w.h];
      const key = DEPOSIT_KEY[d & 7];
      const size = (d >> 3) & 3;
      const mine = 1000 + techEffect(c, 'mining'); // 採掘の改良 (2b)
      if (key === 'lumen') {
        // 光鉱 (2b): 原子の研究のあとだけ、1〜3/日
        if (size && hasTech(c, 'atomic')) add(key, Math.floor((size * 1000 * share * mine) / 1_000_000));
      } else if (key && size && !(d & HIDDEN)) {
        const got = Math.floor((Math.floor((w.def.byDeposit[size - 1] * share) / 1000) * mine) / 1000);
        add(key, got);
        // 植民地の産地 (STAGE6 S6-05): colonyDay が送らない分を植民地の倉庫へ分ける
        const col = colIds?.get(w.h);
        if (col !== undefined) {
          const cm = ((L.colonyMined ??= {})[col] ??= {});
          cm[key] = (cm[key] ?? 0) + got;
        }
      }
      continue;
    }
    for (const [k, v] of Object.entries(w.def.output)) {
      const got = Math.floor((v * share) / 1000);
      if (k === 'production') {
        // 評議会制 +15%、政変の途中 −20% (S2-09)
        // 段階 5: 景気の段階・出来事の効き目 (cycle.ts。景気がなければ ×1)
        const g = Math.floor(
          (Math.floor((got * govMul(c, 'arms') * govChangeMul(c, world.tick)) / 1_000_000) * arms5) / 1000,
        );
        L.production += g;
        L.ammoPoints += Math.floor((g * (c.ammoShare[w.h] ?? AMMO_SHARE)) / 1000);
        continue;
      }
      if (k === 'money') {
        // 民需工場: 評議会制 −20%、お金の得意・不得意 (S2-09)
        add(
          k,
          Math.floor(
            (Math.floor((Math.floor((got * govMul(c, 'civ') * govMul(c, 'money')) / 1_000_000) * money5) / 1000) * civ5) /
              1000,
          ),
        ); // 段階 5: 景気 × N'/100・出来事の効き目
        continue;
      }
      if (k === 'production') {
        L.production += got;
        L.ammoPoints += Math.floor((got * (c.ammoShare[w.h] ?? AMMO_SHARE)) / 1000);
      } else if (k === 'shipProduction')
        L.shipProduction += Math.floor((Math.floor((got * (1000 + techEffect(c, 'shipyard'))) / 1000) * arms5) / 1000); // 重工業 2 (2b)・段階 5 の景気
      else if (w.def.key === 'synthFuelPlant' || w.def.key === 'synthRubberPlant')
        add(k, Math.floor((got * (1000 + techEffect(c, 'synth'))) / 1000)); // 化学の改良: 合成 +25% (2b)
      else add(k, got);
    }
  }
  // 税・食料 (D8 の読み方。人口の増え = c.popGrowth ppm)
  L.people = Math.floor(
    ((popValue * RT.map.peoplePerPopValue + sitePeople) * (1_000_000 + c.popGrowth)) / 1_000_000,
  );
  const tax = Math.floor(
    (Math.floor(
      (Math.floor((L.people * RT.taxPerPeople.perDay * 1000) / RT.taxPerPeople.people) * govMul(c, 'money')) / 1000,
    ) *
      (1000 + techEffect(c, 'tax'))) /
      1000,
  ); // 税は国の研究 tax だけ多い (税制・銀行。11/16 総合受付)
  add('money', Math.floor((tax * money5) / 1000)); // 段階 5: 景気 × N'/100・出来事の効き目
  add('food', Math.floor((foodYield * (1000 + techEffect(c, 'food'))) / 1000)); // 農業の研究 food (11/16 総合受付)
  pay('food', foodEatenPerDay(L.people));
  // 部隊の維持 (22:34、GAME_RULES 5 章。上限の数はなく、これだけで抑える)。払えるのは 借金の上限まで
  L.armyUpkeep = armyUpkeepOf(world, country);
  if (L.armyUpkeep > 0) {
    const canPay = Math.max(
      0,
      (stock.money ?? 0) + (L.in.money ?? 0) - (L.out.money ?? 0) + (c.ledger?.debtCap ?? 0),
    );
    const paid = Math.min(L.armyUpkeep, canPay);
    pay('money', paid);
    L.armyPaid = Math.floor((paid * 1000) / L.armyUpkeep);
  }
  // 4. 帳簿を動かす (電力はためない)
  // 倉庫の上限 (DQ18): 超えた分はその日に捨てる。はじめから超えていれば持っている分は消えない
  L.storeCap = (ST.base + ST.perCity * cities + ST.perTown * towns) * policyMul(c, 'storageCap'); // 国の歩み: 資源の配分 +20%・人民の備蓄 +25%
  for (const k of RESOURCE_KEYS) {
    if (k === 'power' || k === 'population') continue;
    const before = stock[k] ?? 0;
    stock[k] = before + (L.in[k] ?? 0) - (L.out[k] ?? 0);
    if (k !== 'money' && stock[k] < 0) stock[k] = 0; // お金だけが借金になれる
    if (!ST_FREE.has(k)) {
      const cap = k === 'lumen' ? Math.floor(L.storeCap / 10) : L.storeCap; // 光鉱は 1/10 (DQ18、2b)
      const keep = Math.min(stock[k], Math.max(before, cap));
      if (keep < stock[k]) L.wasted[k] = stock[k] - keep;
      stock[k] = keep;
    }
  }
  // あふれた資源は捨てずに売る (11/13 Q34 = A、GAME_RULES 3 章「お金の稼ぎを良くする」): 1 あたり sell の値段
  let sold = 0;
  for (const [k, price] of Object.entries(RT.sell as unknown as Record<string, number | string>))
    if (typeof price === 'number' && L.wasted[k]) sold += Math.floor((L.wasted[k] * Math.round(price * 1000)) / 1000);
  if (sold > 0) {
    stock.money = (stock.money ?? 0) + sold;
    L.in.money = (L.in.money ?? 0) + sold;
    L.soldMoney = sold;
  }
  // 協約連盟の分担金 (STAGE6 S6-02): 加盟国は お金の入りの 1% (最低 1) を連盟の基金へ
  if (world.council && isMember(world, country)) {
    const dues = Math.max(
      Math.round(councilTable.duesMin * 1000),
      Math.floor(((L.in.money ?? 0) * Math.round(councilTable.duesShare * 1000)) / 1000),
    );
    stock.money -= dues;
    L.out.money = (L.out.money ?? 0) + dues;
    L.leagueDues = dues;
    world.council.fund = (world.council.fund ?? 0) + dues;
  }
  // 兵員: 上限まで 1 年かけて戻る (S2-08)
  // 国の研究 manpower (農業 3・衛生・予備役。11/16 総合受付) だけ上限が多い
  // 兵員の上限: 研究 (+) と政治 (商業共和制 −10%。S5-06) の差を足してからかける
  L.manpowerCap = Math.floor(
    (manpowerCapOf(L.people, c.gov) * (1000 + techEffect(c, 'manpower') + Math.round(govField(c, 'manpowerCap') * 1000) + policyDefWar(world, c, 'defWarManpower'))) / 1000, // + 国の歩み: 市民の守り (S5-01)
  );
  if (c.s6?.mob) L.manpowerCap = Math.floor((L.manpowerCap * resistManpowerMul(c)) / 1000); // 最後の総動員 +50% (段階 6)
  stock.manpower = Math.min(
    L.manpowerCap * 1000,
    (stock.manpower ?? 0) + Math.floor((L.manpowerCap * 1000) / RT.manpowerRecoverDays),
  );
  // 人口は食料が足りている間だけ 1 年 +1%
  // 国の研究 popGrowth (医学・衛生。11/16 総合受付) だけ速い
  if (stock.food > 0)
    c.popGrowth += Math.floor(
      (Math.floor((RT.popGrowthPerYear * 1_000_000) / 365) * (1000 + techEffect(c, 'popGrowth'))) / 1000,
    );
  // 借金の上限 = 30 日分の収入 (RC-30)
  L.debtCap = (L.in.money ?? 0) * RT.debtCapDays;
  L.overDebt = stock.money < -L.debtCap;
  // 維持が払えないと どの部隊も 結束 −2(1−m)/日・兵力 −0.5(1−m)%/日 (借金の上限の「兵力 −1%」はこれに置きかえた)
  if (L.armyPaid < 1000) {
    const lack = 1000 - L.armyPaid;
    const org = Math.floor((m(AU.orgLossPerDay) * lack) / 1000);
    const str = Math.floor((m(AU.strengthLossPctPerDay) * lack) / 1000);
    for (const u of world.units.values())
      if (u.country === country) {
        u.org = Math.max(0, u.org - org);
        u.strength = Math.max(0, u.strength - str);
      }
  }
  c.ledger = L;
  return L;
}

/** 画面の帳簿 (S2-11)。整数の単位 (× 1000 を切り捨て)。どの国でも呼べる (送るのは Worker が自分の国だけ。P8) */
export type LedgerEntry = {
  stock: number;
  cap?: number;
  wasted?: number;
  /** 資源を売る (11/13 Q34 = A): 1 あたりの値段 ×1000・きょう売れる残り (画面の単位)。売れない資源にはない */
  sellPrice?: number;
  sellLeft?: number;
  inPerDay: number;
  outPerDay: number;
};
/** 画面の帳簿の形 (開発部 (画面) 2 代目の LedgerView と同じ)。整数の単位 */
export type LedgerView = {
  country: number;
  tick: number;
  /** key は resources.json と同じ。電力は stock = その日に作った量・outPerDay = 使った量。兵員は cap = 上限、人口は stock = 人 */
  res: Record<string, LedgerEntry>;
  debt: number;
  debtCap: number;
  overDebt: boolean;
  /** 電力の足り具合 ‰ */
  powerRatio: number;
  stability: number;
  warWeariness: number;
  manpowerCap: number;
  /** democracy / constitutional / council / dictatorship */
  gov: string;
  /**
   * 部隊の維持 (PRD-06・22:34。部隊の数の上限はない): 部隊の数・1 日の維持のお金 (きのう要った分)・払えた割合 ‰・
   * 1 日の収入 (お金)・払えた割合が 50% 未満の日の続き (30 で 1 日 1 つ解散が始まる)
   */
  army: { units: number; upkeep: number; paid: number; income: number; lowDays: number };
  /** きのう倉庫からあふれた分を売って入ったお金 (11/13 Q34 = A) */
  soldMoney: number;
  /** 自国の世界遺産の数 (S5-08。本物の地図の世界だけ。数には効かない) */
  heritage: number;
};

export function ledger(world: World, country: number): LedgerView {
  const c = world.countries[country];
  const L = c.ledger;
  const res: Record<string, LedgerEntry> = {};
  for (const k of RESOURCE_KEYS)
    res[k] = {
      stock: Math.floor((c.stock[k] ?? 0) / 1000),
      inPerDay: Math.floor((L.in[k] ?? 0) / 1000),
      outPerDay: Math.floor((L.out[k] ?? 0) / 1000),
    };
  res.power = {
    stock: Math.floor(L.powerMade / 1000),
    inPerDay: Math.floor(L.powerMade / 1000),
    outPerDay: Math.floor(L.powerUsed / 1000),
  };
  res.population = { stock: L.people, inPerDay: 0, outPerDay: 0 };
  res.manpower.cap = L.manpowerCap;
  // 倉庫の上限 (DQ18)。wasted = その日に入りきらずに捨てた量
  for (const k of RESOURCE_KEYS)
    if (!ST_FREE.has(k) && res[k]) {
      res[k].cap = Math.floor(L.storeCap / 1000);
      if (L.wasted?.[k]) res[k].wasted = Math.floor(L.wasted[k] / 1000);
    }
  for (const k of RESOURCE_KEYS) {
    const p = sellPriceFor(c, k);
    if (p && res[k]) {
      res[k].sellPrice = p;
      res[k].sellLeft = sellLeftToday(world, country, k);
    }
  }
  return {
    country,
    tick: world.tick,
    res,
    debt: Math.max(0, -Math.floor(c.stock.money / 1000)),
    debtCap: Math.floor(L.debtCap / 1000),
    overDebt: L.overDebt,
    powerRatio: L.powerRatio,
    stability: c.stability,
    warWeariness: c.warWeariness,
    manpowerCap: L.manpowerCap,
    gov: c.gov,
    army: {
      units: [...world.units.values()].filter((u) => u.country === country).length,
      upkeep: Math.floor(L.armyUpkeep / 1000),
      paid: L.armyPaid,
      income: Math.floor((L.in.money ?? 0) / 1000),
      lowDays: c.armyLowDays ?? 0,
    },
    soldMoney: Math.floor((L.soldMoney ?? 0) / 1000),
    heritage: heritageCount(world, country),
  };
}
