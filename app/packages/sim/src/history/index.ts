// 年表と国境の早送り (S3-13、GAME_RULES 19 章 ⑤)。
// - 残す差分: ゲーム 1 日ごとの「持ち主が変わったマス」[マスの番号 u32, 新しい持ち主 u16] (6 バイト)。部隊の動きは残さない。
//   サーバーが前の日の持ち主の写し (ownersOf) を持ち、diffOwners で差分を取って encodeDiff で保存する (30 日ごとの圧縮はサーバー)
// - 年表: 世界史 (点数 30 以上・全員が見てよい出来事) と、自国の国史 (自国が関わる出来事)。古い朝刊はサーバーの保存から
// - 早送り: 基の写し + 日ごとの差分を順に重ねる (applyDiff)。replayDays で 30〜60 秒に収まる日の並び、headlineAt で止めた所の見出し
// - 国境 (持ち主) は霧に関係なく全員に見える物 (10 章) なので、早送りは世界全体を見せてよい
import { newspaperTable } from '@game/data';
import type { World } from '../state';
import { CHUNK_HEXES, CHUNK_STRIDE } from '../hex';
import { canSeeEvent, eventScore, headlineOf, type NewsItem, newsKindOf } from '../news/index';
import { TICKS_PER_DAY, dateOf } from '../world';

/** 持ち主の写し (マスの番号で引ける。区画の空きは 0) */
export function ownersOf(world: World): Uint16Array {
  return world.map.hex.owner.slice();
}

export type OwnerChange = { hex: number; owner: number };

/** 前の写し prev からいまの持ち主までの差分 (区画の番号の小さい順 → 区画の中の順)。update なら prev をいまに書きかえる */
export function diffOwners(
  world: World,
  prev: Uint16Array,
  update = true,
): { prev: Uint16Array; changes: OwnerChange[] } {
  const own = world.map.hex.owner;
  let base = prev;
  if (base.length < own.length) {
    // 地図が広がった: 新しい区画は「まだない」(0) から
    const p = new Uint16Array(own.length);
    p.set(base);
    base = p;
  }
  const changes: OwnerChange[] = [];
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b)) {
    const a = cid * CHUNK_STRIDE;
    for (let i = 0; i < CHUNK_HEXES; i++) {
      const h = a + i;
      if (own[h] !== base[h]) {
        changes.push({ hex: h, owner: own[h] });
        if (update) base[h] = own[h];
      }
    }
  }
  return { prev: base, changes };
}

/** 差分を 6 バイトずつの列に (リトルエンディアン、マスの番号 u32 + 持ち主 u16) */
export function encodeDiff(changes: OwnerChange[]): Uint8Array {
  const out = new Uint8Array(changes.length * 6);
  const v = new DataView(out.buffer);
  changes.forEach((c, k) => {
    v.setUint32(k * 6, c.hex, true);
    v.setUint16(k * 6 + 4, c.owner, true);
  });
  return out;
}
export function decodeDiff(bytes: Uint8Array): OwnerChange[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: OwnerChange[] = [];
  for (let k = 0; k + 6 <= bytes.byteLength; k += 6)
    out.push({ hex: v.getUint32(k, true), owner: v.getUint16(k + 4, true) });
  return out;
}
/** 写しに差分を重ねる (早送りの 1 日)。写しが足りなければ広げて返す */
export function applyDiff(owners: Uint16Array, changes: OwnerChange[]): Uint16Array {
  let o = owners;
  const need = changes.reduce((m, c) => Math.max(m, c.hex + 1), 0);
  if (need > o.length) {
    const p = new Uint16Array(Math.ceil(need / CHUNK_STRIDE) * CHUNK_STRIDE);
    p.set(o);
    o = p;
  }
  for (const c of changes) o[c.hex] = c.owner;
  return o;
}

// ---------------------------------------------------------------- 年表
export type HistoryYear = { year: number; items: NewsItem[] };

function toItem(world: World, i: number): NewsItem {
  const e = world.log[i];
  return {
    index: i,
    tick: e.tick,
    kind: newsKindOf(e),
    score: eventScore(e),
    headline: headlineOf(world, e),
    text: e.text,
    hex: e.hex,
    countries: [...e.countries],
  };
}
function byYear(world: World, idx: number[]): HistoryYear[] {
  const out: HistoryYear[] = [];
  for (const i of idx) {
    const y = dateOf(world.log[i].tick).year;
    let g = out.at(-1);
    if (!g || g.year !== y) out.push((g = { year: y, items: [] }));
    g.items.push(toItem(world, i));
  }
  return out;
}
/** 世界史: 点数 30 以上で、全員が見てよい出来事 (年ごと、古い順) */
export function worldHistory(world: World): HistoryYear[] {
  const idx: number[] = [];
  world.log.forEach((e, i) => {
    if (eventScore(e) >= newspaperTable.historyMinScore && canSeeEvent(e, -1)) idx.push(i);
  });
  return byYear(world, idx);
}
/** 国史: nation が関わる出来事 (点数 10 以上。年ごと、古い順) */
export function nationHistory(world: World, nation: number, minScore = 10): HistoryYear[] {
  const idx: number[] = [];
  world.log.forEach((e, i) => {
    if (e.countries.includes(nation) && eventScore(e) >= minScore) idx.push(i);
  });
  return byYear(world, idx);
}

// ---------------------------------------------------------------- 早送り
/**
 * 早送りで描く日の並び (fromDay〜toDay)。seconds 秒・fps コマで最後まで流れるよう、日を間引く (最初と最後の日は必ず入る)。
 * 30〜60 秒の目安: 短い世界は 1 日 1 コマで 30 秒より短くてもよい
 */
export function replayDays(fromDay: number, toDay: number, seconds = 45, fps = 30): number[] {
  const total = toDay - fromDay + 1;
  const frames = Math.max(2, Math.min(total, seconds * fps));
  if (total <= frames) return Array.from({ length: total }, (_, k) => fromDay + k);
  const out: number[] = [];
  for (let k = 0; k < frames; k++) out.push(fromDay + Math.floor((k * (total - 1)) / (frames - 1)));
  return out;
}
/** 止めた所 (ゲームの日) の見出し: その日までで いちばん新しい世界史の出来事 */
export function headlineAt(world: World, day: number): NewsItem | null {
  const t = (day + 1) * TICKS_PER_DAY;
  for (let i = world.log.length - 1; i >= 0; i--) {
    const e = world.log[i];
    if (e.tick >= t) continue;
    if (eventScore(e) >= newspaperTable.historyMinScore && canSeeEvent(e, -1)) return toItem(world, i);
  }
  return null;
}
