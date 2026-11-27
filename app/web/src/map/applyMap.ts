// Worker から来た地図を地図の画面に載せる
import { worldSites } from '@game/data';
import type { MapView } from './MapView';
import type { CountryView, FromWorker } from '../worker/protocol';
import { CHUNK_STRIDE } from '../worker/protocol';
import { MAP_BG, terrainColors, terrainId, waterMask } from './colors';
import { countryCentroids, type LabelLayer } from './LabelLayer';
import { stage1 } from '@game/data';

type MapMsg = Extract<FromWorker, { type: 'map' }>;

export function applyMap(view: MapView, m: MapMsg, labels?: LabelLayer): void {
  const { atlas, renderer } = view;
  const cs = atlas.cs;
  atlas.terrainColors = terrainColors();
  atlas.iceId = terrainId('ice');
  atlas.stormId = terrainId('storm');
  atlas.shallowId = terrainId('shallowSea');
  renderer.waterMask = waterMask();
  atlas.waterMask = renderer.waterMask;
  renderer.bg = MAP_BG;
  const colors: number[] = [];
  for (const c of m.countries) colors[c.id] = c.color;
  atlas.setCountryColors(colors);
  atlas.setWars(m.countries);
  atlas.setLayout({ chunkSize: cs, columnOrder: m.columnOrder, rows: m.rows });
  const f = m.fields;
  const n = cs * cs;
  for (const c of m.chunks) {
    const a = c.id * CHUNK_STRIDE, b = a + n;
    atlas.putChunk(c.id, c.cx, c.cy, {
      terrain: f.terrain.subarray(a, b),
      river: f.river.subarray(a, b),
      riverSize: f.riverSize.subarray(a, b),
      site: f.site.subarray(a, b),
      roads: f.roads.subarray(a, b),
      rails: f.rails.subarray(a, b),
      owner: f.owner.subarray(a, b),
      controller: f.controller.subarray(a, b),
      shade: f.shade?.subarray(a, b),
    });
  }
  view.layoutChanged();
  if (labels) {
    applyPlaceNames(view, m.countries, labels);
    refreshLabels(view, m.countries, labels);
  }
}

let lastPlaceNames: Record<number, string> = {};
/**
 * 都市・町の名前の文字 (世界づくり部の sites.json の名前を、遊ぶ人が付けた名前 placeNames で上書き。11/16)。
 * 生きている国の首都は国の首都名で出すので除く (はじめの首都も、遷都で都市になれば付けた名前 = 前の首都名で出る)
 */
export function applyPlaceNames(view: MapView, countries: CountryView[], labels: LabelLayer, placeNames?: Record<number, string>): void {
  if (placeNames) lastPlaceNames = placeNames;
  const key = (col: number, row: number) => col * 1_000_000 + row;
  const caps = new Set<number>();
  for (const c of countries) {
    const p = c.alive ? hexToColRow(view, c.capital) : undefined;
    if (p) caps.add(key(p[0], p[1]));
  }
  const own = new Map<number, { name: string; col: number; row: number }>();
  for (const [h, name] of Object.entries(lastPlaceNames)) {
    const p = hexToColRow(view, Number(h));
    if (p) own.set(key(p[0], p[1]), { name, col: p[0], row: p[1] });
  }
  const out: { name: string; col: number; row: number; kind: 'city' | 'town' }[] = [];
  for (const x of worldSites) {
    const k = key(x.q, x.r);
    if (!x.name || caps.has(k) || (x.kind === 'capital' && !own.has(k))) continue;
    out.push({ name: own.get(k)?.name ?? x.name, col: x.q, row: x.r, kind: x.kind === 'town' ? 'town' : 'city' });
    own.delete(k);
  }
  for (const [k, p] of own) {
    if (caps.has(k)) continue;
    const at = view.atlas.cellAt(p.col, p.row);
    const site = at ? (view.atlas.valuesAt(at.chunkId, at.local)?.site ?? 1) : 1;
    out.push({ name: p.name, col: p.col, row: p.row, kind: site >= 2 ? 'city' : 'town' });
  }
  labels.setPlaces(out);
  view.requestDraw();
}

/** 首都が動いた国 (遷都) の首都の星を動かす: 前の首都は都市の印に、新しい首都は星に (11/16) */
export function applyCapitalMoves(view: MapView, prev: CountryView[], next: CountryView[]): void {
  const cs = view.atlas.cs;
  const set = (hex: number, site: number) => view.atlas.updateSite(Math.floor(hex / CHUNK_STRIDE), (hex % CHUNK_STRIDE) % (cs * cs), site);
  for (const c of next) {
    const was = prev.find((x) => x.id === c.id);
    if (!was || !c.alive || was.capital === c.capital) continue;
    set(was.capital, 2);
    set(c.capital, 3);
  }
  view.requestDraw();
}

/** マスの番号 → 世界の通しの列・行 */
export function hexToColRow(view: MapView, hex: number): [number, number] | undefined {
  const cs = view.atlas.cs;
  const o = view.atlas.chunkOrigin(Math.floor(hex / CHUNK_STRIDE));
  if (!o) return undefined;
  const local = hex % CHUNK_STRIDE;
  return [o[0] + (local % cs), o[1] + Math.floor(local / cs)];
}

/** 国名・首都の文字を作り直す (国が滅んだ・名前が変わったとき) */
export function refreshLabels(view: MapView, countries: CountryView[], labels: LabelLayer, tick = 0): void {
  const { atlas } = view;
  const { cols, rows } = atlas.width;
  const cent = countryCentroids(cols, (c, r) => {
    const at = atlas.cellAt(c, r);
    return at ? (atlas.valuesAt(at.chunkId, at.local)?.owner ?? 0) : 0;
  }, rows);
  const names = countries.flatMap((c) => {
    const p = cent.get(c.id);
    return p && c.alive ? [{ id: c.id, name: c.name, col: p.col, row: p.row, size: p.size, color: c.color }] : [];
  });
  const caps = countries.flatMap((c) => {
    const p = c.alive ? hexToColRow(view, c.capital) : undefined;
    // 首都が敵に支配されていれば陥落までの残り (刻み = 時間)
    const fallIn = c.capitalHeldSince >= 0 ? Math.max(0, stage1.capitalFallTicks - (tick - c.capitalHeldSince)) : undefined;
    return p ? [{ country: c.id, name: c.capitalName, col: p[0], row: p[1], fallIn, mine: c.isPlayer }] : [];
  });
  labels.setLabels(names, caps);
  view.requestDraw();
}

/** 持ち主・支配が変わった区画を書きかえる */
export function applyOwnership(view: MapView, chunkIds: number[], owner: Uint16Array, controller: Uint16Array, roads?: Uint8Array, rails?: Uint8Array): void {
  const n = view.atlas.cs * view.atlas.cs;
  chunkIds.forEach((id, k) => {
    view.atlas.updateOwnership(id, owner.subarray(k * n, k * n + n), controller.subarray(k * n, k * n + n));
    // 道路・鉄道 (あれば。建て終わった道を描き直す)
    if (roads && rails && roads.length >= (k + 1) * n) view.atlas.updateEdges(id, roads.subarray(k * n, k * n + n), rails.subarray(k * n, k * n + n));
  });
  view.requestDraw();
}

/** 国の色を書きかえる */
export function applyCountryColors(view: MapView, countries: CountryView[]): void {
  const colors: number[] = [];
  for (const c of countries) colors[c.id] = c.color;
  view.atlas.setCountryColors(colors);
  view.atlas.setWars(countries);
  view.requestDraw();
}

/** 補給の強さを区画ごとに書きかえる (625 マスずつ並べた配列) */
export function applySupply(view: MapView, chunkIds: number[], values: Uint8Array): void {
  const n = view.atlas.cs * view.atlas.cs;
  chunkIds.forEach((id, k) => view.atlas.updateSupply(id, values.subarray(k * n, k * n + n)));
  view.requestDraw();
}

/** 建国できる所を区画ごとに書きかえる */
export function applyFoundMask(view: MapView, chunkIds: number[], values: Uint8Array): void {
  const n = view.atlas.cs * view.atlas.cs;
  chunkIds.forEach((id, k) => view.atlas.updateFoundMask(id, values.subarray(k * n, k * n + n)));
  view.requestDraw();
}
