// 運河・海峡の封鎖 (STAGE5_NEW_RULES 7 章 S5-07)。開発部 11/16。ユーザーの答え「閉じられるが重い」
// 場所は世界づくりの地形から見つけた表 (@game/data の straitDefs、world/tools/straits.mjs)。
// - 持ち主: 海峡 = 両岸の陸 (shores) の半分以上を持つ国 / 運河 = 運河のマスを全部持つ国 (同盟国と合わせない)
// - 封鎖の力 (海峡だけ): 水のマスから 2 マス以内の自国の陸に沿岸砲台・砲台 (壊れていない) か、水のマスに自国の水上艦。
//   力が切れた日・持ち主でなくなった日に開くに戻る
// - 形: open 開く / toll 通行料 (通る他国の運送線 1 本 お金 2/日、払えない日はその線は止まる。払う国と関係 −0.05/日)
//        closed 閉じる (targets: 'war' 戦争の相手 / 'others' 自国と同盟国のほか全部 / 国の番号 3 つまで)。
//        平和な国を含めると その国と関係 −0.2/日、閉じた日に緊張 +2 (同じ海峡で 1 年 1 回)、協約会議に「封鎖の解除」の議案
// - 切り替えは命令から 3 日で効く。閉じる・通行料のあいだ維持 お金 20/日
// - 海の運送線 (sealanes.ts の laneThreat): 通れない海峡を通る線は回り道 (量 × もとの長さ ÷ 回り道の長さ、下限 0.25)、
//   回り道がなければ止まる
// まだしないこと (TO_DEV_SIM に書いた): 艦そのものの通行 (閉じた海峡に入れない・艦の通行料 50)、運河を掘る建物、地図の門の印
import { blockadeTable as B, fortsTable, straitDefs, TERRAIN, unitDefs, type StraitDef } from '@game/data';
import { personaOf } from './ai2b';
import { councilOf } from './council';
import { addRelation, alliesOf, relationOf } from './diplomacy';
import { hexAt, neighbors } from './hex';
import { moveTension, nations } from './mods';
import { lanePath, lanesOf } from './sealanes';
import type { SeaLane, World } from './state';
import { addLog, atWar, dateOf, TICKS_PER_DAY } from './world';

const ONE = 1000;
export type StraitMode = 'open' | 'toll' | 'closed';
export type StraitTargets = 'war' | 'others' | number[];

export type StraitState = {
  mode: StraitMode;
  targets?: StraitTargets;
  /** 命令から 3 日で効く形 */
  pending?: { mode: StraitMode; targets?: StraitTargets; at: number };
  /** いまの形を決めた国 (持ち主が替わると開くに戻る) */
  by: number;
  /** 平和な国を閉じて緊張度を上げた年 (同じ海峡で 1 年 1 回) */
  tensionYear?: number;
  /** 通行料を払えなかった国 (その日はその国の線が止まる) */
  unpaid?: number[];
};
export type StraitsState = { s: Record<number, StraitState> };

/** 世界のマスに直した海峡 (世界の地図ごとに 1 回) */
type Strait = StraitDef & { waterSet: Set<number>; shoreHexes: number[]; hexes: number[]; near?: number[] };
const cache = new WeakMap<object, { v: number; list: Strait[] }>();
const nb6 = new Int32Array(6);

export function straitsOf(world: World): Strait[] {
  const c = cache.get(world.map);
  if (c && c.v === world.mapVersion) return c.list;
  const at = (i: number) => hexAt(world.map, i % 1000, Math.floor(i / 1000));
  const list = straitDefs.map((d) => {
    const hexes = d.water.map(at).filter((h) => h >= 0);
    return { ...d, hexes, waterSet: new Set(hexes), shoreHexes: d.shores.map(at).filter((h) => h >= 0) };
  });
  cache.set(world.map, { v: world.mapVersion, list });
  return list;
}

/** 持ち主 (海峡: 両岸の陸の半分以上、運河: 全部。いなければ 0) */
export function straitOwner(world: World, s: Strait): number {
  const own = world.map.hex.owner;
  const cells = s.kind === 'strait' ? s.shoreHexes : s.hexes;
  if (!cells.length) return 0;
  const n = new Map<number, number>();
  for (const h of cells) if (own[h]) n.set(own[h], (n.get(own[h]) ?? 0) + 1);
  for (const [k, v] of [...n].sort((a, b) => a[0] - b[0]))
    if (s.kind === 'strait' ? v * 2 >= cells.length : v === cells.length)
      return world.countries[k]?.alive ? k : 0;
  return 0;
}

const FORT_IDS = new Set(
  B.batteryKeys.map((k) => fortsTable.forts.findIndex((f) => f.key === k) + 1).filter((x) => x > 0),
);
const SHIP_KEYS = new Set(B.shipKeys);

/** 水のマスから batteryRange マス以内の陸 (砲台を探す所) */
function nearLand(world: World, s: Strait): number[] {
  if (s.near) return s.near;
  const seen = new Set<number>(s.hexes);
  let front = [...s.hexes];
  const out: number[] = [];
  for (let k = 0; k < B.batteryRange; k++) {
    const next: number[] = [];
    for (const h of front) {
      neighbors(world.map, h, nb6);
      for (const x of nb6) {
        if (x < 0 || seen.has(x)) continue;
        seen.add(x);
        next.push(x);
        const t = world.map.hex.terrain[x];
        if (t !== TERRAIN.deepSea && t !== TERRAIN.shallowSea) out.push(x);
      }
    }
    front = next;
  }
  return (s.near = out.sort((a, b) => a - b));
}

/** 封鎖の力があるか (運河は持つだけでよい) */
export function straitPower(world: World, s: Strait, country: number): boolean {
  if (s.kind !== 'strait') return true;
  const hx = world.map.hex;
  for (const h of nearLand(world, s))
    if (hx.owner[h] === country && FORT_IDS.has(hx.fort[h]) && hx.fortHp[h] > 0) return true;
  for (const x of world.b2?.ships ?? [])
    if (
      x.country === country &&
      x.strength > 0 &&
      s.waterSet.has(x.hex) &&
      SHIP_KEYS.has(unitDefs[x.type].key)
    )
      return true;
  return false;
}

function stateOf(world: World, id: number): StraitState | undefined {
  return world.straits?.s[id];
}

/** 閉じた海峡で、country が対象か */
function targeted(world: World, owner: number, t: StraitTargets | undefined, country: number): boolean {
  if (country === owner || !country) return false;
  if (t === 'war' || t === undefined) return atWar(world, owner, country);
  if (t === 'others') return !alliesOf(world, owner).includes(country);
  return t.includes(country);
}

/** country (と相手 partner) の線が通れない海峡の番号 (番号の順) */
function blockedFor(world: World, parties: number[]): number[] {
  const out: number[] = [];
  for (const s of straitsOf(world)) {
    const st = stateOf(world, s.id);
    if (!st || st.mode === 'open') continue;
    if (st.mode === 'closed' && parties.some((p) => targeted(world, st.by, st.targets, p))) out.push(s.id);
    else if (st.mode === 'toll' && parties.some((p) => p !== st.by && st.unpaid?.includes(p))) out.push(s.id);
  }
  return out;
}

const detourCache = new WeakMap<object, { v: number; m: Map<string, number> }>();

/** 通れない水のマスをよけた海路の長さ (なければ -1)。sealanes の道さがしと同じ (深い・浅い海、6 方向、1500 マスまで) */
function detourLength(world: World, from: number, to: number, blocked: Set<number>): number {
  const hx = world.map.hex;
  const sail = (h: number) =>
    h >= 0 && (hx.terrain[h] === TERRAIN.deepSea || hx.terrain[h] === TERRAIN.shallowSea);
  const dist = new Map<number, number>();
  const starts: number[] = [];
  neighbors(world.map, from, nb6);
  for (const x of [...nb6].sort((a, b) => a - b)) if (sail(x) && !blocked.has(x)) starts.push(x);
  const goal = new Set<number>();
  neighbors(world.map, to, nb6);
  for (const x of nb6) if (sail(x)) goal.add(x);
  const q: number[] = [];
  for (const s of starts)
    if (!dist.has(s)) {
      dist.set(s, 1);
      q.push(s);
    }
  for (let i = 0; i < q.length; i++) {
    const h = q[i];
    const d = dist.get(h)!;
    if (goal.has(h)) return d + 1;
    if (d >= 1500) continue;
    neighbors(world.map, h, nb6);
    for (const x of [...nb6].sort((a, b) => a - b)) {
      if (!sail(x) || blocked.has(x) || dist.has(x)) continue;
      dist.set(x, d + 1);
      q.push(x);
    }
  }
  return -1;
}

/**
 * 海の運送線の太さにかける倍率 ‰ (sealanes.ts の laneThreat が使う)。1000 = 響きなし。
 * 通れない海峡を通る線は回り道 (もとの長さ ÷ 回り道の長さ、下限 detourFloor)、回り道がなければ 0 (止まる)
 */
export function blockadeFactor(world: World, owner: number, lane: SeaLane): number {
  if (!world.straits) return ONE;
  const parties = lane.partner === owner ? [owner] : [owner, lane.partner];
  const ids = blockedFor(world, parties);
  if (!ids.length) return ONE;
  const path = lanePath(world, lane.from, lane.to);
  if (!path) return ONE;
  const hit = straitsOf(world).filter((s) => ids.includes(s.id) && path.some((h) => s.waterSet.has(h)));
  if (!hit.length) return ONE;
  let c = detourCache.get(world.map);
  if (!c || c.v !== world.mapVersion) detourCache.set(world.map, (c = { v: world.mapVersion, m: new Map() }));
  const key = `${lane.from}>${lane.to}|${hit.map((s) => s.id).join(',')}`;
  let len = c.m.get(key);
  if (len === undefined) {
    const blocked = new Set<number>();
    for (const s of hit) for (const h of s.hexes) blocked.add(h);
    len = detourLength(world, lane.from, lane.to, blocked);
    c.m.set(key, len);
  }
  if (len < 0) return 0;
  return Math.max(
    Math.round(B.detourFloor * ONE),
    Math.min(ONE, Math.floor((path.length * ONE) / Math.max(1, len))),
  );
}

/** 線が通る海峡 (通行料を数える) */
function lanesThrough(world: World, s: Strait, country: number): number {
  let n = 0;
  for (const l of lanesOf(world, country)) {
    const p = lanePath(world, l.from, l.to);
    if (p && p.some((h) => s.waterSet.has(h))) n++;
  }
  return n;
}

// ---------------------------------------------------------------- 命令

export type StraitCommand = {
  kind: 'setStraitMode';
  strait: number;
  mode: StraitMode;
  targets?: StraitTargets;
};

/** 形を選ぶ (3 日後に効く)。断るときは理由 */
export function setStraitMode(
  world: World,
  country: number,
  cmd: Omit<StraitCommand, 'kind'>,
): string | null {
  const s = straitsOf(world).find((x) => x.id === Number(cmd.strait));
  if (!s || s.kind === 'isthmus') return 'その海峡・運河はない';
  if (straitOwner(world, s) !== country)
    return s.kind === 'canal' ? '運河のマスを全部持つ国だけ' : '両岸の半分以上を持つ国だけ';
  if (!['open', 'toll', 'closed'].includes(cmd.mode)) return '形は open・toll・closed';
  let targets: StraitTargets | undefined;
  if (cmd.mode === 'closed') {
    const t = cmd.targets ?? 'war';
    if (t === 'war' || t === 'others') targets = t;
    else if (Array.isArray(t)) {
      const ids = [...new Set(t.map(Number))].filter((x) => x !== country && world.countries[x]?.alive);
      if (!ids.length || ids.length > B.maxTargets) return `閉じる相手は 1〜${B.maxTargets} 国`;
      targets = ids.sort((a, b) => a - b);
    } else return '閉じる相手は war・others か国の番号';
  }
  if (cmd.mode !== 'open' && !straitPower(world, s, country))
    return '封鎖の力がない (2 マス以内の沿岸砲台・砲台か、海峡の自国の水上艦)';
  const ss = (world.straits ??= { s: {} });
  const st = (ss.s[s.id] ??= { mode: 'open', by: country });
  st.pending = {
    mode: cmd.mode,
    ...(targets ? { targets } : {}),
    at: world.tick + B.switchDays * TICKS_PER_DAY,
  };
  return null;
}

// ---------------------------------------------------------------- 1 日 (0 時、stage5d.ts から)

export function straitsDay(world: World): void {
  const day = Math.floor(world.tick / TICKS_PER_DAY);
  if (world.straits) for (const s of straitsOf(world)) straitDay(world, s);
  // コンピューターの国: 1 週に 1 回見直す
  for (const s of straitsOf(world)) {
    if (s.kind === 'isthmus') continue;
    const owner = straitOwner(world, s);
    const c = world.countries[owner];
    if (!c || c.isPlayer || c.rebel || day % B.aiReviewDays !== owner % B.aiReviewDays) continue;
    aiStrait(world, s, owner);
  }
}

function straitDay(world: World, s: Strait): void {
  const st = stateOf(world, s.id);
  if (!st) return;
  const owner = straitOwner(world, s);
  if (st.pending && st.pending.at <= world.tick) {
    const p = st.pending;
    delete st.pending;
    const was = st.mode;
    st.mode = p.mode;
    st.by = owner;
    if (p.targets) st.targets = p.targets;
    else delete st.targets;
    delete st.unpaid;
    if (owner) announce(world, s, st, was);
  }
  if (st.mode === 'open') return;
  // 持ち主でなくなった・力が切れた: 開くに戻る
  if (owner !== st.by || !owner || !straitPower(world, s, owner)) {
    st.mode = 'open';
    delete st.targets;
    delete st.unpaid;
    addLog(
      world,
      'strait',
      [st.by],
      s.hexes[0] ?? -1,
      `${s.name}の封鎖が解けた (${owner !== st.by ? '持ち主が替わった' : '封鎖の力がなくなった'})`,
    );
    return;
  }
  const o = world.countries[owner];
  o.stock.money = (o.stock.money ?? 0) - B.upkeep * ONE;
  if (st.mode === 'closed') {
    for (const c of nations(world))
      if (targeted(world, owner, st.targets, c.id) && !atWar(world, owner, c.id))
        addRelation(world, owner, c.id, Math.round(B.closedRelationDaily * ONE));
    return;
  }
  // 通行料: 通る他国の線 1 本につき 2/日
  const unpaid: number[] = [];
  for (const c of nations(world)) {
    if (c.id === owner) continue;
    const n = lanesThrough(world, s, c.id);
    if (!n) continue;
    const fee = n * B.tollPerLane * ONE;
    if ((c.stock.money ?? 0) < fee) {
      unpaid.push(c.id);
      continue;
    }
    c.stock.money -= fee;
    o.stock.money += fee;
    addRelation(world, owner, c.id, Math.round(B.tollRelationDaily * ONE));
  }
  if (unpaid.length) st.unpaid = unpaid;
  else delete st.unpaid;
}

/** 形が効いた日: 記録・平和な国を閉じた響き (緊張 +2・会議の議案) */
function announce(world: World, s: Strait, st: StraitState, was: StraitMode): void {
  const o = world.countries[st.by];
  if (st.mode === was && st.mode === 'open') return;
  const what = st.mode === 'open' ? 'を開いた' : st.mode === 'toll' ? 'に通行料をかけた' : 'を閉じた';
  addLog(world, 'strait', [st.by], s.hexes[0] ?? -1, `${o.name}が${s.name}${what}`);
  if (st.mode !== 'closed') return;
  const peaceful = nations(world).filter(
    (c) => targeted(world, st.by, st.targets, c.id) && !atWar(world, st.by, c.id),
  );
  if (!peaceful.length) return;
  const year = dateOf(world.tick).year;
  if (st.tensionYear !== year) {
    st.tensionYear = year;
    moveTension(world, B.closedTension * ONE);
  }
  const k = councilOf(world);
  if (!k.motions.some((m) => m.kind === 'unblock' && m.target === st.by && m.what === String(s.id)))
    k.motions.push({
      kind: 'unblock',
      target: st.by,
      what: String(s.id),
      id: k.nextId++,
      by: 0,
      support: [],
      tick: world.tick,
    });
}

/** 会議の「封鎖の解除」が可決: 開く (council.ts から) */
export function liftBlockade(world: World, owner: number, strait: number): void {
  const st = stateOf(world, strait);
  if (!st || st.by !== owner || st.mode === 'open') return;
  st.mode = 'open';
  delete st.targets;
  delete st.pending;
  delete st.unpaid;
  const s = straitsOf(world).find((x) => x.id === strait);
  addLog(world, 'strait', [owner], s?.hexes[0] ?? -1, `協約会議の決議で${s?.name ?? '海峡'}の封鎖が解かれた`);
}

/** 封鎖している海峡があるか (会議の議案の確かめ) */
export function blockading(world: World, owner: number, strait: number): boolean {
  const st = stateOf(world, strait);
  return !!st && st.by === owner && st.mode === 'closed';
}

/**
 * コンピューターの国 (7-4): 戦争中は力があれば戦争の相手を閉じる。平和: 経済好き ≥ 7 → 通行料、
 * 攻めっ気 ≥ 8 で関係 −50 以下の国がいれば閉じる (慎重さ ≥ 7 はしない)。ほかは開く
 */
function aiStrait(world: World, s: Strait, owner: number): void {
  const c = world.countries[owner];
  const p = personaOf(c);
  const st = stateOf(world, s.id);
  const now = st?.pending ?? st ?? { mode: 'open' as StraitMode, targets: undefined };
  const power = straitPower(world, s, owner);
  let want: { mode: StraitMode; targets?: StraitTargets } = { mode: 'open' };
  if (power && c.atWarWith.length) want = { mode: 'closed', targets: 'war' };
  else if (power) {
    const foe = nations(world)
      .filter((x) => x.id !== owner && relationOf(world, owner, x.id) <= -50 * ONE)
      .sort((a, b) => relationOf(world, owner, a.id) - relationOf(world, owner, b.id) || a.id - b.id)[0];
    if (p.aggression >= 8 && p.caution < 7 && foe) want = { mode: 'closed', targets: [foe.id] };
    else if (p.economy >= 7) want = { mode: 'toll' };
  }
  if (want.mode === now.mode && JSON.stringify(want.targets ?? null) === JSON.stringify(now.targets ?? null))
    return;
  if (want.mode === 'open' && !st) return;
  setStraitMode(world, owner, { strait: s.id, mode: want.mode, targets: want.targets });
}

/** 画面: 海峡・運河の一覧 (持ち主・形・自分が選べるか・自分の線が止まっているか) */
export function straitsView(world: World, me: number) {
  return straitsOf(world).map((s) => {
    const st = stateOf(world, s.id);
    const owner = straitOwner(world, s);
    return {
      id: s.id,
      kind: s.kind,
      name: s.name,
      hex: s.hexes[Math.floor(s.hexes.length / 2)] ?? -1,
      owner,
      mode: st?.mode ?? 'open',
      targets: st?.targets ?? null,
      pending: st?.pending ?? null,
      mine: owner === me && me > 0,
      power: owner === me && me > 0 ? straitPower(world, s, me) : false,
      blocksMe: me > 0 && !!st && st.mode === 'closed' && targeted(world, st.by, st.targets, me),
      tollMe:
        me > 0 && !!st && st.mode === 'toll' && st.by !== me ? lanesThrough(world, s, me) * B.tollPerLane : 0,
    };
  });
}
