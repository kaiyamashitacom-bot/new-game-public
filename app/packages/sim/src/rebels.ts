// 反乱軍 (S2-09、GAME_RULES 11 章・RC-36)。運ぶ形の世界だけ。
// - 国の番号は「反乱軍」1 つ (はじめて要るときに world.countries の最後に足す。Country.rebel = true)。お金も建物も持たず、帳簿・建設・生産・戦略は動かない
// - 安定度が 20 を切った国では、30 日ごとに 首都からいちばん遠い自国の町・都市 (同じなら番号の小さい方) に反乱軍の歩兵 2 が立ち、そのマスを支配する。
//   反乱軍はその国と戦争になり、コンピューターの作戦 (攻める) だけで動く。補給の拠点がないので、携行が尽きると弱る
// - 反乱軍の部隊が全部消えると、反乱軍が支配していたマスは無主地になる (持ち主も 0)。戦争も終わる
import { plain, unitTypeByKey } from '@game/data';
import { SITE, chunkOf, distance } from './hex';
import type { Country, World } from './state';
import { emptyLedger, emptyStock } from './economy';
import { siteHexesOwned } from './politics';
import { TICKS_PER_DAY, addLog, makeUnit, touchControl } from './world';
import type { Occupancy } from './world';
import type { Changes } from './occupy';

const REBEL_BELOW = 20;
const REBEL_EVERY_DAYS = 30;
const REBEL_UNITS = 2;
/**
 * 反乱軍を止めるか。11/16 にいったん止め (ユーザー「バグったので反乱軍を消して」)、11/17 に戻した (ユーザー「反乱軍復活させて」)、
 * 11/30 にまた止めた (ユーザー「反乱軍を消す」)。
 * true にすると安定度・植民地の反乱で立たず、今いる反乱軍は removeRebels で消える
 */
export const REBELS_OFF = true;

/** 反乱軍の国の番号 (なければ足す) */
export function rebelCountry(world: World): number {
  const k = world.countries.findIndex((c) => c?.rebel);
  if (k > 0) return k;
  const id = world.countries.length;
  const c: Country = {
    id,
    key: 'REBEL',
    name: '反乱軍',
    color: 0x5a5a5a,
    capital: -1,
    capitalName: '',
    isPlayer: false,
    alive: true,
    personality: { aggression: 10, caution: 0 },
    atWarWith: [],
    reinforceDays: 0,
    startCities: 0,
    foundedTick: null,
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
    gov: 'dictatorship',
    ammoShare: {},
    stability: 0,
    warWeariness: 0,
    rebel: true,
  };
  world.countries.push(c);
  return id;
}

/** 国 country の 1 日 (politicsDay から): 安定度が 20 を切っていれば 30 日ごとに反乱軍が立つ */
export function rebelDay(world: World, country: number): void {
  if (REBELS_OFF) return;
  const c = world.countries[country];
  if (c.rebel || c.stability >= REBEL_BELOW) return;
  if (world.tick - (c.rebelTick ?? -Infinity) < REBEL_EVERY_DAYS * TICKS_PER_DAY) return;
  const hx = world.map.hex;
  // 自国の部隊のいない町・都市だけ (同じマスで向かい合わないように)
  const busy = new Set<number>();
  for (const u of world.units.values()) busy.add(u.hex);
  const sites = siteHexesOwned(world, country).filter(
    (h) => h !== c.capital && hx.controller[h] === country && !busy.has(h),
  );
  if (!sites.length) return;
  const far = (h: number) => (c.capital >= 0 ? distance(world.map, c.capital, h) : 0);
  const at = [...sites].sort((a, b) => far(b) - far(a) || a - b)[0];
  c.rebelTick = world.tick;
  const r = rebelCountry(world);
  const rc = world.countries[r];
  rc.alive = true;
  const inf = unitTypeByKey[plain.reinforceUnitType] ?? unitTypeByKey.infantry;
  for (let k = 0; k < REBEL_UNITS; k++) {
    const u = makeUnit(world, r, inf.id, at);
    u.carry = { food: 10 * 10_000, fuel: 0, ammo: 10 * 4_000 }; // 携行は町で手に入れた 10 日分だけ
    world.units.set(u.id, u);
  }
  hx.controller[at] = r;
  touchControl(world);
  if (!c.atWarWith.includes(r)) {
    c.atWarWith = [...c.atWarWith, r].sort((a, b) => a - b);
    rc.atWarWith = [...rc.atWarWith, country].sort((a, b) => a - b);
    world.wars.push({
      a: r,
      b: country,
      startTick: world.tick,
      checkTick: world.tick,
      aHexesAtCheck: 0,
      bHexesAtCheck: 0,
    });
  }
  addLog(world, 'rebels', [r, country], at, `${c.name}で反乱。反乱軍が町を押さえる。`);
}

/** 毎日 (世界の 1 日): 反乱軍の部隊が全部消えたら、反乱軍のマスを無主地にして戦争を終える */
export function rebelCleanup(world: World): void {
  const r = world.countries.findIndex((c) => c?.rebel);
  if (r <= 0 || !world.countries[r].alive) return;
  for (const u of world.units.values()) if (u.country === r) return;
  const hx = world.map.hex;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== r) continue;
      hx.controller[h] = 0;
      hx.owner[h] = 0;
      if (hx.site[h] === SITE.capital) hx.site[h] = SITE.city;
    }
  touchControl(world);
  const rc = world.countries[r];
  for (const o of rc.atWarWith) {
    const oc = world.countries[o];
    if (oc) oc.atWarWith = oc.atWarWith.filter((x) => x !== r);
  }
  rc.atWarWith = [];
  rc.alive = false; // 次に要るときにまた生きかえる (番号はそのまま)
  world.wars = world.wars.filter((w) => w.a !== r && w.b !== r);
  world.battles = world.battles.filter((b) => b.attacker !== r && b.defender !== r);
}

/**
 * 反乱軍を消す (REBELS_OFF のとき世界の 1 日のはじめに)。反乱軍の部隊を全部消し、反乱軍が押さえていたマスは
 * 持ち主 (生きている国) がいればその国の支配に戻す (いなければ無主地)。戦争・戦いも終える
 */
export function removeRebels(world: World, occ: Occupancy, ch: Changes): void {
  const r = world.countries.findIndex((c) => c?.rebel);
  if (r <= 0) return;
  const gone = [...world.units.values()].filter((u) => u.country === r).sort((a, b) => a.id - b.id);
  for (const u of gone) {
    world.units.delete(u.id);
    occ.remove(u.hex, u.id);
    ch.removedUnits.push(u.id);
    ch.chunks.add(chunkOf(u.hex));
  }
  const hx = world.map.hex;
  let back = 0;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== r) continue;
      const o = hx.owner[h];
      const oc = o > 0 && o !== r ? world.countries[o] : undefined;
      hx.controller[h] = oc && oc.alive ? o : 0;
      if (!oc || !oc.alive) hx.owner[h] = 0;
      ch.chunks.add(cid);
      back++;
    }
  if (!gone.length && !back && !world.countries[r].alive) return;
  touchControl(world);
  const rc = world.countries[r];
  for (const o of rc.atWarWith) {
    const oc = world.countries[o];
    if (oc) oc.atWarWith = oc.atWarWith.filter((x) => x !== r);
  }
  rc.atWarWith = [];
  rc.alive = false;
  world.wars = world.wars.filter((w) => w.a !== r && w.b !== r);
  world.battles = world.battles.filter((b) => b.attacker !== r && b.defender !== r);
  if (gone.length || back) addLog(world, 'rebels', [r], -1, `反乱軍は消えた (部隊 ${gone.length}・マス ${back} を戻した)。`);
}
