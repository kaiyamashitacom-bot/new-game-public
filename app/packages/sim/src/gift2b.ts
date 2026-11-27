// ギフトコード (S2-38、GAME_RULES 20 章) の 2b の中身。本体の命令 redeemGift (role の確かめ・管理の記録) は 2a (main) が作り、ここを呼ぶ。
// - 最強 ② 研究を全部済ませる: 全部の節 (選ばなかった枝も)・国の技術・隠しの時代・灰燼弾の原理。列は空、知らせは出さない
//   (灰燼弾そのものの節 'wmd' は済ませない。作る・持つ・使うは 8 章のふつうの決まり、中身 2b のおすすめ)
// - 配る用 ② 研究の後押し: (a) いまの研究 1 つを済ませる (隠しの時代・新時代の木・灰燼弾の原理なら列の次のふつうの研究) /
//   (b) 研究の速さ × 1.5 をゲーム 30 日 (重ねると日数がのびるだけ)
// - 最強 ③ 2b からの部隊: 主力戦車 4・装甲歩兵 4・砲兵 2・地対地誘導弾 1・防空誘導弾 1 (首都) + 噴進戦闘機 2 航空団 (空港)
import { unitTypeByKey } from '@game/data';
import type { World } from './state';
import { b2, type Wing } from './state2b';
import { TECH_BY_KEY, TECH_NODES, researchOf } from './research';
import { newestModelOf } from './automodel';
import { airportsOf, wingsAt } from './production2b';
import { modelStats } from './models';
import { distance } from './hex';
import { TICKS_PER_DAY } from './world';

const BOOST_DAYS = 30;
export const RESEARCH_BOOST = 1500;

/** 最強 ②: 研究を全部済ませる (知らせは出さない)。済ませた節の数を返す */
export function giftResearchAll(world: World, country: number): number {
  const c = world.countries[country];
  const r = researchOf(c);
  let n = 0;
  for (const node of TECH_NODES) {
    if (node.key === 'wmd' || r.done.includes(node.key)) continue;
    if (node.fork && !r.branch[node.fork]) r.branch[node.fork] = node.branch!;
    r.done.push(node.key);
    delete r.progress[node.key];
    n++;
  }
  r.queue = [];
  r.newEra = true;

  return n;
}

/** 配る用 ② (a): 研究の列の先頭のふつうの研究を 1 つ済ませる。済ませた節 (なければ null) */
export function giftFinishOne(world: World, country: number): string | null {
  const c = world.countries[country];
  const r = researchOf(c);
  const k = r.queue.find((q) => {
    const n = TECH_BY_KEY.get(q)!;
    return !n.hidden && n.tree !== 'newEra' && !n.wmd && n.req.every((x) => r.done.includes(x));
  });
  if (!k) return null;
  const n = TECH_BY_KEY.get(k)!;
  if (n.fork && !r.branch[n.fork]) r.branch[n.fork] = n.branch!;
  r.queue.splice(r.queue.indexOf(k), 1);
  delete r.progress[k];
  r.done.push(k);

  return k;
}

/** 配る用 ② (b): 研究の速さ × 1.5 を 30 日 (いま後押し中なら終わりを 30 日のばす) */
export function giftResearchBoost(world: World, country: number): number {
  const r = researchOf(world.countries[country]);
  r.boostUntil = Math.max(r.boostUntil ?? 0, world.tick) + BOOST_DAYS * TICKS_PER_DAY;
  return r.boostUntil;
}

/** 部隊の種類のいちばん新しい型 (研究し終えた型の節で段のいちばん上、分かれ道は国の道の枝。なければもとの種類) */
export function newestModel(world: World, country: number, unitKey: string): string | undefined {
  return newestModelOf(world, country, unitKey);
}

/** 最強 ③ の 2b の中身 (陸は首都に出す物の並び。型つき)。出す場所・精鋭・携行は redeemGift (2a) が陸の分と同じに */
export function giftForce2b(
  world: World,
  country: number,
): { land: { unit: string; model?: string }[]; wings: { unit: string; model?: string }[] } {
  const list: [string, number][] = [
    ['mbt', 4],
    ['armoredInfantry', 4],
    ['artillery', 2],
    ['missileBrigade', 1],
    ['samBrigade', 1],
  ];
  const land: { unit: string; model?: string }[] = [];
  for (const [k, n] of list)
    for (let i = 0; i < n; i++) land.push({ unit: k, model: newestModel(world, country, k) });
  return {
    land,
    wings: [0, 1].map(() => ({ unit: 'jetFighter', model: newestModel(world, country, 'jetFighter') })),
  };
}

/** 最強 ③ の航空団を、首都にいちばん近い空きのある自国の空港に出す (精鋭・兵力 100%)。出した航空団の番号 */
export function spawnGiftWings(
  world: World,
  country: number,
  wings: { unit: string; model?: string }[],
): number[] {
  const c = world.countries[country];
  const s = b2(world);
  const out: number[] = [];
  for (const g of wings) {
    const port = airportsOf(world, country)
      .filter((a) => wingsAt(world, a.hex) < a.cap)
      .sort(
        (a, b) =>
          distance(world.map, c.capital, a.hex) - distance(world.map, c.capital, b.hex) || a.hex - b.hex,
      )[0];
    if (!port) break; // 空港がなければ出さない
    const w: Wing = {
      id: s.nextId++,
      country,
      type: unitTypeByKey[g.unit].id,
      model: g.model,
      base: port.hex,
      carrier: -1,
      strength: 100000,
      mission: null,
      resting: false,
      exp: 1000,
    };
    s.wings.push(w);
    out.push(w.id);
  }
  return out;
}

/** 陸の部隊に型を写す (redeemGift が makeUnit のあとに呼ぶ) */
export function applyGiftModel(world: World, u: { model?: string; stats?: unknown }, model?: string): void {
  if (!model) return;
  u.model = model;
  u.stats = modelStats(world, model) ?? undefined;
}
