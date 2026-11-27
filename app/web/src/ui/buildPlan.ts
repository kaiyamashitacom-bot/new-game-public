// 建築のメニュー (ユーザーの頼み 11/13 00:1x): 1 マスの建物をまとめて置くときの見積もり。
// 道路・鉄道 (planEdges) と防御物 (planBuildMany) は sim の見積もりがあるが、1 マスの建物は無いので、
// マスごとの確かめ (手元は sim の canBuildAt、サーバーは buildCheck の答え) をここで足し合わせる。
// 費用・日数は工期の倍率 (buildings.json の pace) をかけた目安。資源が足りない分は「いまの在庫では」の一言だけ (列で待つ)
import { buildingsTable, stage2Tables } from '@game/data';
import type { BuildPace, TracePlan } from '../worker/protocol';

export type HexCheck = { ok: boolean; reason?: string; cost: Record<string, number>; days: number };

const PACE = buildingsTable.pace as unknown as Record<BuildPace, { days: number; cost: number }>;

/** 建築のメニューに出す 1 マスの建物 (新しく建てられる・形が 1 マス。大きな建物はマスを押して向きを決める) */
export const MENU_BUILDINGS = stage2Tables.buildings.filter((b) => b.slot === 'building' && b.shape === 'single' && (b as { buildable?: boolean }).buildable !== false);
/** 建築のメニューに出す防御物 (城門は壁の上から作りかえるので、マスのパネルから) */
export const MENU_FORTS = stage2Tables.forts.filter((f) => f.key !== 'gate' && f.shape === 'single');

/** 1 回にまとめて置けるマスの数 (防御物の一括と同じ) */
export const MAX_CELLS = 60;

export function buildingPlan(key: string, raw: number[], check: (hex: number) => HexCheck | undefined, pace: BuildPace, stock?: Record<string, number>): TracePlan {
  const hexes = [...new Set(raw)].slice(0, MAX_CELLS);
  const mode = { building: key };
  const p = PACE[pace] ?? { days: 1, cost: 1 };
  const cost: Record<string, number> = {};
  const bad: number[] = [];
  const why = new Map<string, number>();
  let days = 0;
  let count = 0;
  let waiting = false;
  for (const h of hexes) {
    const c = check(h);
    if (!c) {
      waiting = true;
      continue;
    }
    if (!c.ok) {
      bad.push(h);
      const r = c.reason ?? '置けない';
      why.set(r, (why.get(r) ?? 0) + 1);
      continue;
    }
    count++;
    for (const [k, v] of Object.entries(c.cost)) cost[k] = (cost[k] ?? 0) + v * p.cost;
    days = Math.max(days, Math.ceil(c.days * p.days));
  }
  const top = [...why.entries()].sort((a, b) => b[1] - a[1])[0];
  const short = stock ? Object.entries(cost).filter(([k, v]) => v > (stock[k] ?? Infinity)).map(([k]) => k) : [];
  const reason = waiting
    ? '調べている…'
    : top
      ? `${top[0]}${why.size > 1 ? ' など' : ''} (${bad.length} マスは飛ばす)`
      : short.length
        ? 'いまの在庫では足りない (足りない分は列で待つ)'
        : undefined;
  return { mode, hexes, ok: count > 0 && !waiting, reason, bad, cost, days, count };
}
