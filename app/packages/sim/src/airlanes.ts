// 空の道 (11/16 ユーザー「囲まれて海のない飛び地にも本土から補給を」→「両方」(同盟・通行の許可の陸と、空港どうし))。
// - 端 = 使える自国の空港 (found.ts exclaveDay と同じ: 3 マスとも自国が持ち・支配し、全部は壊れていない。小さな飛行場も)
// - 線の作り方は海の道 (sealanes.ts ownLanes) と同じ: 空港を「自国の陸でつながったまとまり」に分け、首都のまとまりから順に、
//   まだつながらないまとまりのうち いちばん近い空港の組を 1 本ずつ結ぶ (maxLen マスより遠い組は結ばない)。
//   国の 1 日に作り直す (Country.airLanes に端だけ。線がなければ持たない = 今までの保存・指紋は前のまま)
// - 太さ ‰: 両端の空港の空域 (区画) の自国の制空 c (air.ts airControl) のいちばん低い所で
//   c ≥ fullControl (500) → 1000、minControl (300) 〜 fullControl → minMul (500) から 1000 へまっすぐ、minControl 未満 → 0 (切れた)。
//   (海の道は制海 500 から細り 0 で切れる・上陸は 300 から。空輸は敵の戦闘機に弱いので上陸と同じ 300 で切る)
//   空港が壊れた (全部のマス) ・敵に 1 マスでも取られた → 0
// - 運べる量は海の道より細い: 港 (port.other 120) × capShare (1/4) = 1 日 30 × 太さ (logistics.ts の幹線)。
//   重さ = 空港の間のマスの数 × costPerHex (海の道と同じ 0.05) + 積み下ろし handling (20。海の道の 2 倍)
// - 使う所: 段階 1 の補給 (supply.ts)・運ぶ形の補給 (logistics.ts の幹線と拠点)・画面 (airLanesView)
import { logisticsTable, milli } from '@game/data';
import type { AirLane, BigBuilding, World } from './state';
import { chunkOf, distance, neighbors } from './hex';
import { isLandHex } from './world';
import { bigCells, bigWork } from './shape';
import { airControl } from './air';

const AL = logisticsTable.airLane;
const MIN_MUL = milli(AL.minMul);
const nb6 = new Int32Array(6);

/** 使える自国の空港か (exclaveDay と同じ: 全部のマスを自国が持ち・支配する陸で、全部は壊れていない) */
export function airportUsable(world: World, b: BigBuilding, country: number): boolean {
  if (b.key !== 'airport') return false;
  const hx = world.map.hex;
  if (hx.controller[b.hex] !== country) return false; // 速くはじく (よその国の空港)
  for (const h of bigCells(world, b))
    if (h < 0 || hx.owner[h] !== country || hx.controller[h] !== country || !isLandHex(world, h))
      return false;
  return bigWork(world, b, country) > 0;
}

/** 国の使える空港 (起点のマス。番号の小さい順) */
export function usableAirports(world: World, country: number): number[] {
  const out: number[] = [];
  for (const b of world.bigBuildings) if (airportUsable(world, b, country)) out.push(b.hex);
  return out.sort((a, b) => a - b);
}

/** 起点のマス h の空港が country の使える空港か */
function airportAtUsable(world: World, h: number, country: number): boolean {
  for (const b of world.bigBuildings)
    if (b.hex === h && b.key === 'airport') return airportUsable(world, b, country);
  return false;
}

let stampBuf = new Int32Array(0);
let round = 0;

/**
 * 国の線を作る (書き込まない)。使える空港を「自国が持ち・支配する陸でつながったまとまり」に分け、
 * 首都のまとまりから順に、まだつながらないまとまりのうち いちばん近い空港の組 (近さ → 起点のマスの番号の順) を 1 本ずつ結ぶ
 */
export function buildAirLanes(world: World, country: number): AirLane[] {
  const c = world.countries[country];
  if (!c || !c.alive) return [];
  const ports = usableAirports(world, country);
  if (ports.length < 2) return [];
  const hx = world.map.hex;
  const n = world.map.capacity << 10;
  if (stampBuf.length !== n) {
    stampBuf = new Int32Array(n);
    round = 0;
  }
  const r = ++round;
  const isPort = new Set(ports);
  const groups: { id: number; ports: number[] }[] = [];
  let capitalGroup = -1;
  const q: number[] = [];
  for (const p of ports) {
    if (stampBuf[p] === r) continue;
    const g = { id: p, ports: [] as number[] };
    groups.push(g);
    q.length = 0;
    q.push(p);
    stampBuf[p] = r;
    for (let k = 0; k < q.length; k++) {
      const h = q[k];
      if (h === c.capital) capitalGroup = p;
      if (isPort.has(h)) g.ports.push(h);
      neighbors(world.map, h, nb6);
      for (let d = 0; d < 6; d++) {
        const x = nb6[d];
        if (
          x >= 0 &&
          stampBuf[x] !== r &&
          hx.owner[x] === country &&
          hx.controller[x] === country &&
          isLandHex(world, x)
        ) {
          stampBuf[x] = r;
          q.push(x);
        }
      }
    }
    g.ports.sort((a, b) => a - b);
  }
  const out: AirLane[] = [];
  if (groups.length < 2) return out;
  type Best = { d: number; p: number; q: number } | null;
  const better = (b: Best, d: number, p: number, q: number) =>
    !b || d < b.d || (d === b.d && (p < b.p || (p === b.p && q < b.q)));
  const scan = (g: { ports: number[] }, targets: number[], b: Best): Best => {
    for (const p of g.ports)
      for (const t of targets) {
        const d = distance(world.map, p, t);
        if (d <= AL.maxLen && better(b, d, p, t)) b = { d, p, q: t };
      }
    return b;
  };
  const inTree = new Set<number>();
  const best = new Map<number, Best>();
  const join = (g: { id: number; ports: number[] }) => {
    inTree.add(g.id);
    for (const o of groups) if (!inTree.has(o.id)) best.set(o.id, scan(o, g.ports, best.get(o.id) ?? null));
  };
  join(groups.find((g) => g.id === capitalGroup) ?? groups[0]);
  while (inTree.size < groups.length && out.length < AL.maxOwn) {
    let pick: { id: number; ports: number[] } | undefined;
    for (const g of groups) {
      if (inTree.has(g.id)) continue;
      const b = best.get(g.id);
      if (!b) continue;
      const pb = pick ? best.get(pick.id)! : null;
      if (!pb || b.d < pb.d || (b.d === pb.d && g.id < pick!.id)) pick = g;
    }
    if (!pick) {
      // どの空港からも遠すぎるまとまり: そこから新しい木を始める
      join(groups.find((g) => !inTree.has(g.id))!);
      continue;
    }
    const b = best.get(pick.id)!;
    out.push({ from: b.p, to: b.q });
    join(pick);
  }
  return out;
}

/** 国の 1 日のはじめ: 線を作り直す (countryDay の中、海の道のあと)。線がなければ持たない */
export function airLanesDay(world: World, country: number): void {
  const c = world.countries[country];
  if (!c) return;
  const lanes = buildAirLanes(world, country);
  if (lanes.length) c.airLanes = lanes;
  else delete c.airLanes;
}

/** 制空 ‰ → 線の太さ ‰ (fullControl 以上 1000、minControl〜fullControl は minMul から 1000 へ、minControl 未満 0) */
export function airLaneMul(control: number): number {
  if (control >= AL.fullControl) return 1000;
  if (control < AL.minControl) return 0;
  return (
    MIN_MUL + Math.floor(((1000 - MIN_MUL) * (control - AL.minControl)) / (AL.fullControl - AL.minControl))
  );
}

export type AirLaneThreat = {
  strength: number;
  /** 両端の空港の空域のいちばん低い自国の制空 ‰ (敵の戦闘機がいなければ 1000) */
  control: number;
  /** 端の空港が使えない (壊れた・敵に取られた) */
  broken: boolean;
};

/** 線の太さ ‰ と、そのわけ (制空・空港) */
export function airLaneThreat(world: World, owner: number, lane: AirLane): AirLaneThreat {
  const broken = !airportAtUsable(world, lane.from, owner) || !airportAtUsable(world, lane.to, owner);
  let control = 1000;
  // 航空団がなければ制空は 1000 (b2 を作らないように先に見る)
  if (world.b2?.wings.length)
    for (const h of [lane.from, lane.to]) control = Math.min(control, airControl(world, chunkOf(h), owner));
  return { strength: broken ? 0 : airLaneMul(control), control, broken };
}

/** 自国の空港どうしの線 (補給が使う): 空港 → 相手の空港・太さ ‰・間のマスの数 */
export function ownAirLinks(
  world: World,
  country: number,
): { a: number; b: number; strength: number; len: number }[] {
  const lanes = world.countries[country]?.airLanes;
  if (!lanes?.length) return [];
  return lanes.map((l) => ({
    a: l.from,
    b: l.to,
    strength: airLaneThreat(world, country, l).strength,
    len: distance(world.map, l.from, l.to),
  }));
}

/** 段階 1 の補給の重さ ×1000 (線の太さで割る。海の道と同じ形) */
export function airHopCost(len: number, strength: number): number {
  return Math.floor((len * milli(AL.costPerHex) * 1000) / strength) + AL.handling * 1000;
}
/** 運ぶ形の幹線の重さ ×1000 (海の道と同じ形: マス × costPerHex + 積み下ろし) */
export function airTrunkCost(len: number): number {
  return len * milli(AL.costPerHex) + AL.handling * 1000;
}
/** 運ぶ形の幹線の太さ ×1000 (1 日に運べる量 = 港 other × capShare × 太さ) */
export function airTrunkCap(strength: number): number {
  const full = Math.floor((logisticsTable.port.other * 1000 * milli(AL.capShare)) / 1000);
  return Math.floor((full * strength) / 1000);
}

// ---------------------------------------------------------------- 画面へ

export type AirLaneView = {
  owner: number;
  from: number;
  to: number;
  /** 空港の間のマスの数 */
  len: number;
  /** 太さ ‰ (1000 = ふつう、0 = 切れた) */
  strength: number;
  /** 両端の空域のいちばん低い制空 ‰・端の空港が使えない。viewer の線だけ */
  control?: number;
  broken?: boolean;
};

/** 画面へ: 線の一覧 (国の番号の順 → 作った順)。viewer の線は全部、ほかの国の線は seen(端の空港) が真の物だけ */
export function airLanesView(world: World, viewer: number, seen?: (h: number) => boolean): AirLaneView[] {
  const out: AirLaneView[] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || !c.airLanes?.length) continue;
    for (const l of c.airLanes) {
      const mine = c.id === viewer;
      if (!mine && seen && !seen(l.from) && !seen(l.to)) continue;
      const t = airLaneThreat(world, c.id, l);
      out.push({
        owner: c.id,
        from: l.from,
        to: l.to,
        len: distance(world.map, l.from, l.to),
        strength: t.strength,
        ...(mine ? { control: t.control, broken: t.broken } : {}),
      });
    }
  }
  return out;
}
