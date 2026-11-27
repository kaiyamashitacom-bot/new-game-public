// 資源の場所 (11/13 00:4x ユーザーの頼み「資源の場所を表示するためのタブ」)。地図の重ね表示 (ResourceLayer) と一覧 (ResourcePanel) の数える関数。
// 産地は sim の deposit (bit0-2 種類 1 鉄 2 石炭 3 石油 4 ゴム 5 アルミ 6 光鉱 / bit3-4 量 1〜3 / bit5 隠れた資源)。
// 画面に届いている分 (InfraLayer が受け取った区画) だけを使い、霧の中 (いま見えていないマス) の産地は出さない。
// 光鉱は隠れた資源の印が付いていても出す (世界に 15〜20 か所。鉱山は原子の研究のあと)。ほかの隠れた資源は出さない。

/** 産地の種類 (deposit の bit0-2)。色は引いた地図で見分けやすいように濃いめ (InfraLayer の灰色のひし形とは別) */
export const DEPOSIT_KINDS = [
  { kind: 1, key: 'iron', name: '鉄', color: 0xe07b53 },
  { kind: 2, key: 'coal', name: '石炭', color: 0xa892ff },
  { kind: 3, key: 'oil', name: '石油', color: 0x2fc4c4 },
  { kind: 4, key: 'rubber', name: 'ゴム', color: 0x7ccf5a },
  { kind: 5, key: 'aluminium', name: 'アルミ', color: 0xf0d04a },
  { kind: 6, key: 'lumen', name: '光鉱', color: 0xff5fd2 },
] as const;
export const KIND_NAME: Record<number, string> = Object.fromEntries(DEPOSIT_KINDS.map((k) => [k.kind, k.name]));
export const KIND_COLOR: Record<number, number> = Object.fromEntries(DEPOSIT_KINDS.map((k) => [k.kind, k.color]));
export const AMOUNT_NAME = ['', '少', '中', '多'];
export const HIDDEN = 0x20;
export const LUMEN = 6;

/** 地図に出してよい産地か (種類が分かり、隠れた資源は光鉱だけ) */
export function depositKind(dep: number): number {
  const k = dep & 7;
  if (!k) return 0;
  if (dep & HIDDEN && k !== LUMEN) return 0;
  return k;
}

export type Owner = 'self' | 'free' | 'other';

/** 産地 1 つ (地図の表示の列・行つき) */
export type DepositCell = {
  /** sim のマスの番号 (区画 × 1024 + 区画の中の位置) */
  hex: number;
  col: number;
  row: number;
  kind: number;
  /** 量 1〜3 (0 は 1 と同じに扱う) */
  amount: number;
  /** 持ち主 (0 = 無主) */
  owner: number;
  /** 支配する国 (占領されていれば持ち主と違う) */
  controller: number;
  /** 鉱山・油井・採取場が建っている */
  mined: boolean;
};

export function ownerOf(c: { owner: number }, player: number): Owner {
  if (!c.owner) return 'free';
  return c.owner === player ? 'self' : 'other';
}

/** odd-r の 2 マスの距離 (列は cols で 1 周する。cols 0 なら回らない) */
export function hexDistance(c1: number, r1: number, c2: number, r2: number, cols: number): number {
  const cube = (c: number, r: number) => {
    const x = c - (r - (r & 1)) / 2;
    return [x, r, -x - r] as const;
  };
  const [ax, ay, az] = cube(c1, r1);
  let best = Infinity;
  for (const k of cols > 0 ? [-1, 0, 1] : [0]) {
    const [bx, by, bz] = cube(c2 + k * cols, r2);
    best = Math.min(best, Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz)));
  }
  return best;
}

export type ResourceFilter = {
  /** 出す種類 (空なら全部) */
  kinds: ReadonlySet<number>;
  /** 出す持ち主 (空なら全部) */
  owners: ReadonlySet<Owner>;
};

export function passes(c: DepositCell, f: ResourceFilter, player: number): boolean {
  if (f.kinds.size && !f.kinds.has(c.kind)) return false;
  if (f.owners.size && !f.owners.has(ownerOf(c, player))) return false;
  return true;
}

export type ResourceRow = DepositCell & { dist: number; who: Owner };

/** 一覧: 見えている産地を、首都 (なければ ref) から近い順。同じなら量の多い順 → 種類 → マスの番号 */
export function listDeposits(
  cells: readonly DepositCell[],
  f: ResourceFilter,
  player: number,
  from: readonly [number, number] | undefined,
  cols: number,
): ResourceRow[] {
  const rows: ResourceRow[] = [];
  for (const c of cells) {
    if (!passes(c, f, player)) continue;
    rows.push({ ...c, who: ownerOf(c, player), dist: from ? hexDistance(from[0], from[1], c.col, c.row, cols) : 0 });
  }
  rows.sort((a, b) => a.dist - b.dist || b.amount - a.amount || a.kind - b.kind || a.hex - b.hex);
  return rows;
}

/** 種類ごとの数 (持ち主の 3 つに分けて)。持ち主の絞りは使わない (種類のボタンに数を出すため) */
export function countByKind(cells: readonly DepositCell[], player: number): Record<number, Record<Owner, number>> {
  const out: Record<number, Record<Owner, number>> = {};
  for (const k of DEPOSIT_KINDS) out[k.kind] = { self: 0, free: 0, other: 0 };
  for (const c of cells) {
    const o = out[c.kind];
    if (o) o[ownerOf(c, player)]++;
  }
  return out;
}

/** 誰の土地かの字 (空き地は「部隊で取れる」と一言) */
export function ownerText(r: ResourceRow, nameOf: (id: number) => string): string {
  if (r.who === 'self') return r.controller && r.controller !== r.owner ? `自国 (${nameOf(r.controller)}が占領中)` : '自国';
  if (r.who === 'free') return '空き地 — 部隊で取れる';
  const occ = r.controller && r.controller !== r.owner ? `、${nameOf(r.controller)}が占領中` : '';
  return `${nameOf(r.owner)}${occ}`;
}

/** 24 ビットの色 → CSS */
export const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
