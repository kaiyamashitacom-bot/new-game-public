// 状態の指紋 (FNV-1a 32 ビット)。ブラウザとサーバー、保存の前後で同じかを確かめる。
import { hash2b } from './state2b';
import { HEX_FIELDS } from './hex';
import { RESOURCE_KEYS } from './economy';
import type { World } from './state';

class Fnv {
  h = 0x811c9dc5;
  int(v: number): void {
    // 32 ビットに入る整数として 4 バイト混ぜる (負の数・大きい数も決まった形に)
    let x = v | 0;
    for (let k = 0; k < 4; k++) {
      this.h ^= x & 0xff;
      this.h = Math.imul(this.h, 0x01000193);
      x >>>= 8;
    }
    // 2^32 を超える整数 (刻みなど) は上の桁も
    if (v > 0x7fffffff || v < -0x80000000) this.int(Math.floor(v / 0x100000000));
  }
  bytes(a: ArrayLike<number>): void {
    for (let i = 0; i < a.length; i++) {
      this.h ^= a[i] & 0xff;
      this.h = Math.imul(this.h, 0x01000193);
      if (a[i] > 0xff) {
        this.h ^= (a[i] >>> 8) & 0xff;
        this.h = Math.imul(this.h, 0x01000193);
      }
    }
  }
  str(s: string): void {
    for (let i = 0; i < s.length; i++) this.int(s.charCodeAt(i));
  }
  hex(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0');
  }
}

/** 地図 (区画の並びとマスの値) だけの指紋 */
export function mapHash(world: Pick<World, 'map'>): string {
  const f = new Fnv();
  const m = world.map;
  f.int(m.rows);
  for (const cx of m.columnOrder) f.int(cx);
  const ids = [...m.chunks.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    const c = m.chunks.get(id)!;
    f.int(id);
    f.int(c.cx);
    f.int(c.cy);
    for (const k of HEX_FIELDS) f.bytes(c[k]);
  }
  return f.hex();
}

/** 世界全体の指紋 */
export function stateHash(world: World): string {
  const f = new Fnv();
  f.str(mapHash(world));
  f.int(world.seed);
  f.int(world.tick);
  f.int(world.mapVersion);
  f.int(world.tension);
  f.int(world.logistics ? 1 : 0);
  f.int(world.warStarts?.week ?? -1);
  f.int(world.warStarts?.count ?? 0);
  f.int(world.nextUnitId);
  f.int(world.nextBattleId);
  const ids = [...world.map.chunks.keys()].sort((a, b) => a - b);
  for (const id of ids) f.bytes(world.supply.subarray(id << 10, (id << 10) + 625));
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    f.int(u.id);
    f.int(u.country);
    f.int(u.type);
    f.int(u.hex);
    f.int(u.strength);
    f.int(u.org);
    f.int(u.entrench);
    f.int(u.stillTicks);
    f.str(u.order.kind);
    f.int('target' in u.order ? u.order.target : -1);
    f.int(u.path.length);
    for (const h of u.path) f.int(h);
    f.int(u.moveProgress);
    f.int(u.trapped ? 1 : 0);
    f.int(u.atSea ? 1 : 0);
    f.int(u.regroupUntil);
    f.int(u.supplyFood);
    f.int(u.supplyFuel);
    f.int(u.supplyAmmo);
    f.int(u.exp);
    f.int(u.training ? 1 : 0);
    if (u.model) f.str(u.model); // 型 (2b)
    f.int(u.upkeepFreeUntil ?? -1);
    if (u.walkTarget !== undefined) f.int(u.walkTarget);
    f.int(u.wallEntry ?? -1);
    f.int(u.carry?.food ?? -1);
    f.int(u.carry?.fuel ?? -1);
    f.int(u.carry?.ammo ?? -1);
    f.int(u.act ?? 0);
    f.str(u.halted ?? '');
    f.int(u.outOfReach ? 1 : 0);
    if (u.volunteer) f.str(`V${u.volunteer.owner}>${u.volunteer.host}`); // 義勇軍 (S5-03。使ったときだけ)
    if (u.homeGuard) f.str('homeGuard'); // 郷土守備旅団 (段階 6。使ったときだけ)
  }
  for (const c of world.countries) {
    if (!c) continue;
    f.int(c.id);
    f.str(c.name);
    f.int(c.color);
    f.int(c.capital);
    f.int(c.isPlayer ? 1 : 0);
    f.int(c.alive ? 1 : 0);
    f.int(c.personality.aggression);
    f.int(c.personality.caution);
    for (const w of c.atWarWith) f.int(w);
    f.int(-1);
    f.int(c.reinforceDays);
    f.int(c.startCities);
    f.int(c.foundedTick ?? -1);
    f.int(c.protectedUntilTick);
    f.int(c.capitalHeldSince);
    for (const k of Object.keys(c.noWarUntil)
      .map(Number)
      .sort((x, y) => x - y)) {
      f.int(k);
      f.int(c.noWarUntil[k]);
    }
    f.int(-3);
    f.int(c.warLineShift);
    f.int(c.colonized.day);
    f.int(c.colonized.count);
    for (const k of Object.keys(c.warStartTick)
      .map(Number)
      .sort((x, y) => x - y)) {
      f.int(k);
      f.int(c.warStartTick[k]);
    }
    f.int(-2);
    for (const k of Object.keys(c.reinforceTimers)
      .map(Number)
      .sort((x, y) => x - y)) {
      f.int(k);
      f.int(c.reinforceTimers[k]);
    }
    for (const k of RESOURCE_KEYS) f.int(c.stock[k] ?? 0);
    f.int(c.popGrowth);
    f.str(c.gov);
    f.int(c.stability);
    f.str(c.govChange?.to ?? '');
    f.int(c.govChange?.until ?? -1);
    f.int(c.warWeariness);
    f.int(c.armyLowDays ?? 0);
    f.int(c.stabilityFrac ?? 0);
    f.int(c.wearinessFrac ?? 0);
    f.int(c.lostManpower ?? 0);
    f.int(c.startSites ?? -1);
    f.int(c.chaosUntil ?? -1);
    if (c.chaosMul !== undefined) f.int(c.chaosMul);
    if (c.capitalMovedTick !== undefined) f.int(c.capitalMovedTick);
    if (c.autoModel === false) f.str('noAutoModel');
    // 首都名は指紋に入れない (11/16: 入れると、名前を変えていない今までの保存も指紋が変わり、手元の保存が開けなくなる。名前は見た目だけ)
    f.int(c.rebel ? 1 : 0);
    f.int(c.rebelTick ?? -1);
    f.str(c.invasion ? JSON.stringify(c.invasion) : '');
    if (c.boost) f.str(JSON.stringify(c.boost));
    // 国の歩み (S5-01): 使った国だけ (使っていない今までの保存の指紋を変えない)
    if (c.policy) f.str(`P${c.policy.doing ?? ''}:${c.policy.progress}:${c.policy.done.join(',')}:${(c.policy.broken ?? []).join(',')}`);
    if (c.walked) f.str(JSON.stringify(c.walked));
    if (c.sold) f.str(JSON.stringify(c.sold));
    if (c.exclave) f.str(c.exclave.join(','));
    if (c.seaLanes) for (const l of c.seaLanes) f.str(`L${l.from}>${l.to}/${l.partner}`);
    if (c.airLanes) for (const l of c.airLanes) f.str(`A${l.from}>${l.to}`); // 空の道 (11/16。線がある国だけ)
    if (c.mods) f.str(JSON.stringify(c.mods)); // 段階 5 の一時の効き目 (使ったときだけ)
    for (const k of Object.keys(c.ammoShare)
      .map(Number)
      .sort((x, y) => x - y)) {
      f.int(k);
      f.int(c.ammoShare[k]);
    }
    f.int(c.defaultSpawn ?? -1);
    f.int(-6);
    f.int(c.ledger.production);
    f.int(c.ledger.shipProduction);
    f.int(c.ledger.powerRatio);
    f.int(c.ledger.debtCap);
    f.int(c.ledger.overDebt ? 1 : 0);
  }
  // 段階 6 (stage6state.ts): 使ったときだけ (今までの保存の指紋を変えない)
  if (world.s6) f.str(JSON.stringify(world.s6));
  for (const c of world.countries) if (c?.s6) f.str(`${c.id}:${JSON.stringify(c.s6)}`);
  if (world.placeNames)
    for (const k of Object.keys(world.placeNames)
      .map(Number)
      .sort((x, y) => x - y)) {
      f.int(k);
      f.str(world.placeNames[k]);
    }
  for (const w of world.wars) {
    f.int(w.a);
    f.int(w.b);
    f.int(w.startTick);
    f.int(w.checkTick);
    f.int(w.aHexesAtCheck);
    f.int(w.bHexesAtCheck);
  }
  for (const b of world.battles) {
    f.int(b.id);
    f.int(b.hex);
    f.int(b.attacker);
    f.int(b.defender);
    f.int(b.startTick);
    f.int(b.amphibious ? 1 : 0);
  }
  for (const o of world.peaceOffers) {
    f.int(o.from);
    f.int(o.to);
    f.int(o.tick);
  }
  // 段階 2 (S2-01): 建設・生産の列と拠点の在庫
  f.int(world.nextJobId);
  for (const j of world.buildJobs) {
    f.int(j.id);
    f.int(j.country);
    f.str(j.what);
    f.str(j.key);
    f.int(j.hex);
    f.int(j.hexB);
    f.int(j.daysLeft);
    f.int(j.daysTotal);
    f.int(j.rot ?? -1);
    f.int(j.progress);
    f.str(j.pace);
    f.int(j.paid ? 1 : 0);
    f.int(j.batch ?? -1);
    f.int(j.replace ? 1 : 0);
    f.int(j.blockedSince ?? -1);
    for (const k of Object.keys(j.cost).sort()) {
      f.str(k);
      f.int(j.cost[k]);
    }
  }
  f.int(-4);
  for (const a of world.bigBuildings) {
    f.str(a.key);
    f.int(a.hex);
    f.int(a.rot);
  }
  f.int(-8);
  f.str(JSON.stringify(world.giftsUsed ?? []));
  if (world.freeForts) f.str(JSON.stringify(world.freeForts));
  f.int(world.armyYearAgo ?? -1);
  f.str(JSON.stringify(world.adminLog ?? []));
  for (const t of world.treaties) {
    f.int(t.id);
    for (const p of t.parties) f.int(p);
    f.int(t.start);
    f.int(t.end);
    for (const c of t.clauses) {
      f.str(c.kind);
      if (c.kind === 'nonAggression') f.int(c.until);
      else if (c.kind !== 'statusQuo') f.str(JSON.stringify(c)); // 段階 4 の条項 (S4-03)
    }
    if (t.template) f.str(t.template);
  }
  f.int(-7);
  for (const j of world.prodJobs) {
    f.int(j.id);
    f.int(j.country);
    f.int(j.unitType);
    f.int(j.count);
    f.int(j.done);
    f.int(j.progress);
    f.int(j.spawnAt ?? -1);
    if (j.deliverTo !== undefined) f.int(-1000 - j.deliverTo); // 部隊の援助 (S5-02。使ったときだけ)
  }
  f.int(-5);
  for (const d of world.depots) {
    f.int(d.hex);
    f.int(d.country);
    f.int(d.food);
    f.int(d.fuel);
    f.int(d.ammo);
    f.int(d.priority ? 1 : 0);
  }
  f.int(world.log.length);
  hash2b(world, f); // 段階 2b (研究・設計・海・空・灰燼弾)
  // 段階 3a (away/state.ts): 留守の指示・軍・交代中の印・留守の報告
  if (world.stage3) {
    f.int(-30);
    f.str(JSON.stringify(world.stage3));
  }
  // 段階 4 (diplomacy.ts): 関係の値・提案
  if (world.diplo) {
    f.int(-40);
    f.str(JSON.stringify(world.diplo));
  }
  // STAGE6 (colony.ts・exercise.ts): 植民地・共同軍事演習 (使ったときだけ。今までの保存の指紋は変えない)
  if (world.colonies) {
    f.int(-60);
    f.str(JSON.stringify(world.colonies));
  }
  if (world.exercises) {
    f.int(-61);
    f.str(JSON.stringify(world.exercises));
  }
  // 段階 4 (council.ts): 協約会議
  if (world.council) {
    f.int(-42);
    f.str(JSON.stringify(world.council));
  }
  // S5-08 (heritage.ts): 世界遺産の持ち主の記録 (本物の地図の世界だけ)
  if (world.heritage) {
    f.int(-50);
    for (const o of world.heritage.owner) f.int(o);
  }
  // 段階 4 (market.ts): 株の市場・資源の相場
  if (world.market) {
    f.int(-41);
    f.str(JSON.stringify(world.market));
  }
  // 段階 5 (aid.ts): 物資の援助・義勇軍 (使ったときだけ)
  if (world.aid) {
    f.int(-50);
    f.str(JSON.stringify(world.aid));
  }
  // 段階 5 (cycle.ts・worldEvents.ts・straits.ts): 景気の波・世界の出来事・海峡の形。使ったときだけ
  if (world.cycle) {
    f.int(-55);
    f.str(JSON.stringify(world.cycle));
  }
  if (world.wevents) {
    f.int(-56);
    f.str(JSON.stringify(world.wevents));
  }
  if (world.straits) {
    f.int(-57);
    f.str(JSON.stringify(world.straits));
  }
  return f.hex();
}
