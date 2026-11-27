// 段階 3a S3-12: 地図の広がり (GAME_RULES 2 章「地図の広がり方」)。サーバー部。
// - 帯 (区画の列 4 本 = 横 100 列) を東の嵐の帯の岸 (もとの列 950 = 区画の列 38 の手前) に差し込む。2 本目からはその東に続く
// - もとからあるマスの番号・持ち主・部隊は変わらない (insertChunkColumns)。地図の版 (mapVersion) を 1 つ上げる
// - 帯の土地はみな無主地 (帯の国・町・建物は、帯にはじめの建物ができてから。いまは地形・川・産地・人口・食料だけ)
// - 足すかどうかの 3 つの条件は growthReasons (世界の 1 日ごとにサーバーが見る)。足すのは更新の日 (S3-14) にサーバーが step の外で
//   (足した直後にまるごとの写しを取るので、命令の記録からの作り直しは帯をまたがない)
import { insertChunkColumns, type NewColumn } from '../hex';
import type { World } from '../state';
import { addLog, dateOf, touchControl } from '../world';
import { foundableMask, foundableSites } from '../found';

/** 東の嵐の帯の始まりの区画の列 (もとの列 950 / 25) */
export const EAST_STORM_CX = 38;
/** 人の国 1 つあたりの、建国できる無主地のマス (11/13 までの条件。いまは使わない) */
export const FOUNDABLE_PER_HUMAN = 2000;
/** 建国できる場所の数がこれより少なければ足す (11/13 設計部 6ba18fa の 7) */
export const MIN_FOUNDABLE_SITES = 8;
/** 最後に足してから人の国がこれだけ増えたら */
export const HUMANS_PER_STRIP = 4;
/** 1 つの世界の帯の上限 (約 300 万マス) */
export const MAX_STRIPS = 50;

export type GrowthState = {
  /** 足した帯の数 */
  strips: number;
  /** 最後に足したときの人の国の数 */
  humansAtLast: number;
  /** 最後に足した刻み (-1 = まだ) */
  lastTick: number;
  /** 帯のデータの国の番号 → 世界の国の番号 (世界づくり部の番号は、人の建国した国と重なりうるので付け替える) */
  nations?: Record<string, number>;
};

/**
 * 地図の広がりの状態 (読むだけ。世界を変えない: サーバーが step の外で呼んでも指紋が変わらないように)。
 * まだ足していなければ、人の国 0 から数える
 */
export function growthOf(world: World): GrowthState {
  return world.stage3?.growth ?? { strips: 0, humansAtLast: 0, lastTick: -1 };
}

export function humanCount(world: World): number {
  return world.countries.filter((c) => c && c.alive && c.isPlayer).length;
}

/** 建国できるマスの数 (foundableMask。重いのでサーバーは 1 日に 1 回まで) */
export function foundableCount(world: World): number {
  const m = foundableMask(world);
  let n = 0;
  for (let i = 0; i < m.length; i++) n += m[i];
  return n;
}

/**
 * 帯を足す理由 (あてはまる物を全部。空なら足さない)。noSite = 新しく参加した人が建国できる場所を選べなかった (サーバーが知る)。
 * foundable を渡さなければ数える
 */
export function growthReasons(world: World, opts: { noSite?: boolean; foundable?: number } = {}): string[] {
  const g = growthOf(world);
  if (g.strips >= MAX_STRIPS) return [];
  const humans = humanCount(world);
  const out: string[] = [];
  // opts.foundable = 建国できる場所の数 (渡さなければ数える)
  const sites = opts.foundable ?? foundableSites(world, MIN_FOUNDABLE_SITES);
  if (sites < MIN_FOUNDABLE_SITES) out.push(`建国できる場所が ${sites} (${MIN_FOUNDABLE_SITES} より少ない)`);
  if (opts.noSite) out.push('新しく参加した人が建国できる場所を選べなかった');
  if (humans >= g.humansAtLast + HUMANS_PER_STRIP)
    out.push(`人の国が最後に足したときから ${humans - g.humansAtLast} 増えた`);
  return out;
}

/**
 * 帯から持ち込む層 (地形・川・産地・人口・食料など)。国・町・道は keep のときだけ (帯の国を作るとき。持ち主は付け替えたあとの番号)。
 * 建物・防御物はここでは持ち込まない (worldgen の settleStrip が置く)
 */
const KEEP_FIELDS = [
  'terrain',
  'river',
  'zone',
  'riverSize',
  'flags',
  'deposit',
  'population',
  'food',
] as const;

const NATION_FIELDS = ['owner', 'controller', 'site', 'roads', 'rails', 'infra'] as const;

function clean(columns: NewColumn[], keep: boolean): NewColumn[] {
  return columns.map((c) => ({
    chunks: c.chunks.map((ch) => {
      const out: NewColumn['chunks'][number] = {};
      for (const f of KEEP_FIELDS) if (ch[f]) out[f] = ch[f];
      if (keep) for (const f of NATION_FIELDS) if (ch[f]) out[f] = ch[f];
      return out;
    }),
  }));
}

/**
 * 帯を 1 本足す。戻り値: 新しい区画の列の cx。
 * opts.keep = 帯の持ち主・町・道も持ち込む (国はこのあと worldgen の settleStrip が作る)。opts.nations = 帯の国の番号の付け替え (足していく)
 */
export function growMap(
  world: World,
  columns: NewColumn[],
  opts: { keep?: boolean; nations?: Record<string, number> } = {},
): number[] {
  const g = ((world.stage3 ??= { nations: {} }).growth ??= { ...growthOf(world) });
  const m = world.map;
  const at = m.columnOrder.indexOf(EAST_STORM_CX);
  const pos = at >= 0 ? at : m.columnOrder.length;
  const cap0 = m.capacity;
  const cx = insertChunkColumns(m, pos, clean(columns, !!opts.keep));
  if (opts.nations) g.nations = { ...(g.nations ?? {}), ...opts.nations };
  if (m.capacity !== cap0) {
    const s = new Uint8Array(m.capacity << 10);
    s.set(world.supply);
    world.supply = s;
  }
  world.mapVersion++;
  touchControl(world);
  g.strips++;
  g.humansAtLast = humanCount(world);
  g.lastTick = world.tick;
  const d = dateOf(world.tick);
  addLog(
    world,
    'mapGrown',
    [],
    -1,
    `協約暦 ${d.year} 年 ${d.month} 月 — 東方の嵐の帯の彼方に、未踏の大陸が確認された。`,
  );
  return cx;
}
