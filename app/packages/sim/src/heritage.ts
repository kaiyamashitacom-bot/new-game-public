// 世界遺産 (11/16 STAGE5 S5-08、design/STAGE5_NEW_RULES.md 8 章)。地図の上の名所の印で、ゲームの数には何も効かない。
// 場所と名前は世界づくりの道具が決めた @game/data の worldHeritage (本物の地図 1000 × 500 のときだけ。試しの小さい地図にはない)。
// sim がするのは持ち主の移りの記録だけ: 毎日、遺産のマスの持ち主 (owner) を前の日と比べ、変わったら世界の記録へ (朝刊の欄外・国史)。
// 状態 world.heritage は本物の地図の世界で最初の日に作る (古い保存は「まだ何も覚えていない」で読み、最初の日は記録を出さない)。
import { heritageTable, worldHeritage, worldMeta, type WorldHeritage } from '@game/data';
import type { World } from './state';
import { hexAt } from './hex';
import { addLog, countryName } from './world';

/** この世界の地図に世界遺産があるか (本物の地図。帯で東へ広がっても行の数は同じ) */
export function hasHeritage(world: World): boolean {
  return world.map.height === worldMeta.height && world.map.width >= worldMeta.width;
}

/** 遺産のマスの番号 (地図ごとに 1 回数える) */
let cache: { map: World['map']; hexes: number[] } | undefined;
export function heritageHexes(world: World): number[] {
  if (!hasHeritage(world)) return [];
  if (!cache || cache.map !== world.map)
    cache = { map: world.map, hexes: worldHeritage.map((s) => hexAt(world.map, s.q, s.r)) };
  return cache.hexes;
}

/** いまの持ち主 (0 = どの国のものでもない) */
export function heritageOwner(world: World, site: WorldHeritage): number {
  const h = heritageHexes(world)[site.id - 1];
  return h === undefined || h < 0 ? 0 : world.map.hex.owner[h];
}

/** 国の世界遺産の数 (帳簿の「自国の世界遺産 n」) */
export function heritageCount(world: World, country: number): number {
  const hs = heritageHexes(world);
  let n = 0;
  for (const h of hs) if (h >= 0 && world.map.hex.owner[h] === country) n++;
  return n;
}

/** 1 日に 1 回 (daily から): 持ち主が変わった遺産を世界の記録へ */
export function heritageDay(world: World): void {
  const hs = heritageHexes(world);
  if (!hs.length) return;
  const now = hs.map((h) => (h >= 0 ? world.map.hex.owner[h] : 0));
  const before = world.heritage?.owner;
  world.heritage = { owner: now };
  if (!before) return; // 最初の日は覚えるだけ
  worldHeritage.forEach((s, k) => {
    const a = before[k] ?? 0;
    const b = now[k];
    if (a === b) return;
    const kind = heritageTable.kinds[s.kind]?.name ?? s.kind;
    const text = b
      ? `${kind}〈${s.name}〉、${countryName(world, b)}の土地に。`
      : `${kind}〈${s.name}〉、どの国のものでもなくなった。`;
    addLog(
      world,
      'heritage',
      [b, a].filter((x) => x > 0),
      hs[k],
      text,
    );
  });
}
