// 聞くだけの答えのうち、Worker (web/src/worker/sim.worker.ts) が sim の上で組み立てていた物をサーバーにも置く。
// 見積もり・見た目だけ (sim の状態は変えない、命令の記録にも入らない)。Worker と同じ答えの形。
import { stage2Tables } from '@game/data';
import {
  CHUNK_HEXES,
  CHUNK_STRIDE,
  bigCells,
  canRailWork,
  distance,
  foundStartBuildings,
  foundingKit,
  hexToPixel,
  neighbor,
  pixelToHex,
  planBuildMany,
  planEdges,
  type BuildPace,
  type World,
} from '@game/sim';

export type TraceMode = 'road' | 'rail' | 'railRaze' | 'railFix' | { fort: string };
export type TracePlan = {
  mode: TraceMode;
  hexes: number[];
  ok: boolean;
  reason?: string;
  bad: number[];
  cost: Record<string, number>;
  days: number;
  startNow?: number;
  count: number;
};

/** 2 つのマスの間の一直線 (マスの真ん中を細かくたどる) */
export function hexLine(w: World, a: number, b: number): number[] {
  if (a === undefined || b === undefined) return [];
  const L = w.map;
  const pa = hexToPixel(L, a, 1);
  const pb = hexToPixel(L, b, 1);
  const W = L.columnOrder.length * 25 * Math.sqrt(3);
  let dx = pb.x - pa.x;
  dx -= Math.round(dx / W) * W;
  const n = Math.max(1, Math.ceil(Math.hypot(dx, pb.y - pa.y) * 4));
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    const h = pixelToHex(L, pa.x + (dx * k) / n, pa.y + ((pb.y - pa.y) * k) / n, 1);
    if (h >= 0 && out[out.length - 1] !== h) out.push(h);
  }
  return out;
}

/** となりどうしでない所を、となりを 1 つずつたどってつなぐ (道路・鉄道は辺なので) */
export function joinEdges(w: World, hs: number[]): number[] {
  const L = w.map;
  const out: number[] = [];
  for (const h of hs) {
    let cur = out[out.length - 1];
    if (cur === h) continue;
    let guard = 0;
    while (cur !== undefined && distance(L, cur, h) > 1 && guard++ < 64) {
      let best = -1;
      let bd = Infinity;
      for (let d = 0; d < 6; d++) {
        const nb = neighbor(L, cur, d);
        if (nb < 0) continue;
        const dd = distance(L, nb, h);
        if (dd < bd) {
          bd = dd;
          best = nb;
        }
      }
      if (best < 0) break;
      out.push(best);
      cur = best;
    }
    out.push(h);
  }
  return out;
}

/** なぞった並びの見積もり (sim の planEdges / planBuildMany / canRailWork) */
export function tracePlan(w: World, me: number, mode: TraceMode, raw: number[], pace: BuildPace): TracePlan {
  const top = (why: Map<string, number>) => [...why.entries()].sort((a, b) => b[1] - a[1])[0];
  if (mode === 'railRaze' || mode === 'railFix') {
    const hexes = joinEdges(w, raw);
    const bad: number[] = [];
    const why = new Map<string, number>();
    let ok = 0;
    for (let k = 0; k + 1 < hexes.length; k++) {
      const r = canRailWork(w, me, hexes[k], hexes[k + 1], mode === 'railFix');
      if (r.ok) ok++;
      else {
        bad.push(hexes[k + 1]);
        why.set(r.reason ?? '', (why.get(r.reason ?? '') ?? 0) + 1);
      }
    }
    const t = top(why);
    const reason = t ? `${t[0]} (${t[1]} 辺)` : hexes.length < 2 ? '2 マス以上なぞる' : undefined;
    return { mode, hexes, ok: ok > 0 && !bad.length, reason, bad, cost: {}, days: ok ? 1 : 0, count: ok };
  }
  if (typeof mode === 'string') {
    const hexes = joinEdges(w, raw);
    if (hexes.length < 2)
      return { mode, hexes, ok: false, reason: '2 マス以上なぞる', bad: [], cost: {}, days: 0, count: 0 };
    const r = planEdges(w, me, hexes, mode);
    const bad = r.ok ? [] : hexes.slice((r.badIndex ?? 0) + 1);
    const count = r.ok ? hexes.length - 1 : (r.badIndex ?? 0);
    return { mode, hexes, ok: r.ok, reason: r.reason, bad, cost: r.cost, days: r.days, count };
  }
  const uniq = [...new Set(raw)];
  const r = planBuildMany(w, me, mode.fort, uniq, pace);
  const why = new Map<string, number>();
  for (const s of r.skipped) why.set(s.reason, (why.get(s.reason) ?? 0) + 1);
  const t = top(why);
  return {
    mode,
    hexes: uniq,
    ok: r.ok && r.hexes.length > 0,
    reason: r.reason ?? (t ? `${t[0]} (${t[1]} マス)` : undefined),
    bad: r.skipped.map((s) => s.hex),
    cost: r.cost as Record<string, number>,
    days: r.days,
    startNow: r.startNow,
    count: r.hexes.length,
  };
}

const WALL_KIND = stage2Tables.forts.find((f) => f.key === 'wall')?.id ?? -1;
const GATE_KIND = stage2Tables.forts.find((f) => f.key === 'gate')?.id ?? -1;

/**
 * 防壁のつながり (web/src/worker/walls.ts と同じ: 同じ国が支配する防壁・城門どうしの辺のビット)。
 * fort は送る形 (霧で 0 にした後) の値で数える (霧の中の壁のつながりは出さない)
 */
export function wallBits(w: World, ids: number[], fort: Uint8Array): Uint8Array {
  const out = new Uint8Array(ids.length * CHUNK_HEXES);
  const pos = new Map(ids.map((id, k) => [id, k]));
  const fortAt = (h: number): number => {
    const k = pos.get(Math.floor(h / CHUNK_STRIDE));
    return k === undefined ? w.map.hex.fort[h] : fort[k * CHUNK_HEXES + (h % CHUNK_STRIDE)];
  };
  const isWall = (f: number) => f === WALL_KIND || f === GATE_KIND;
  const ctl = w.map.hex.controller;
  ids.forEach((id, k) => {
    for (let i = 0; i < CHUNK_HEXES; i++) {
      if (!isWall(fort[k * CHUNK_HEXES + i])) continue;
      const h = id * CHUNK_STRIDE + i;
      let bits = 0;
      for (let d = 0; d < 6; d++) {
        const n = neighbor(w.map, h, d);
        if (n >= 0 && isWall(fortAt(n)) && ctl[n] === ctl[h]) bits |= 1 << d;
      }
      out[k * CHUNK_HEXES + i] = bits;
    }
  });
  return out;
}

/** 大きな建物 (2〜4 マス)。建物は霧に関係なく見える */
export function bigBuildingsMsg(w: World) {
  const hx = w.map.hex;
  const items = (w.bigBuildings ?? []).map((b) => {
    const cells = bigCells(w, b).filter((h) => h >= 0);
    const c0 = hx.controller[b.hex];
    const taken = cells.map((h) => hx.controller[h] !== c0);
    return {
      key: b.key,
      hex: b.hex,
      rot: b.rot,
      cells,
      stopped: taken.some(Boolean),
      taken,
      damage: cells.map((h) => hx.buildingDamage[h] ?? 0),
    };
  });
  return { type: 'bigBuildings' as const, items };
}

/** 建国の場所の下見 (Worker の foundCheck.look) */
export function foundLook(w: World, hex: number, territory: number[]) {
  const kit = foundingKit(w, hex);
  const deposits: Record<number, number> = {};
  for (const h of territory) {
    const d = w.map.hex.deposit[h];
    if (d & 7 && !(d & 0x20)) deposits[d & 7] = (deposits[d & 7] ?? 0) + 1;
  }
  return {
    danger: { level: kit.danger.level, name: kit.danger.name },
    divisions: kit.divisions,
    trenches: kit.trenches.length,
    buildings: foundStartBuildings(w, hex),
    deposits,
  };
}
