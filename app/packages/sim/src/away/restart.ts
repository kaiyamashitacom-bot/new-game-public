// 段階 3a: 滅んだあとの再開 (S3-12、GAME_RULES 12 章) と人どうしの建国 (S3-09)。サーバー部。
// commands.ts の applyNewCountry (建国・引き継ぎ) から呼ぶ。
// - 再開の待ち: 滅んでからゲーム 12 か月 (1 年 = 365 日。現実 約 12 時間)
// - 持ち越し: 研究済みの節の半分 (段の低い順。★ と隠しの時代の節は数えない、11/17) と、設計した兵器の図面は全部
// - 追いつきの手当て: 世界が始まって 5 年以上なら、建国の時に「世界のふつうの研究」
//   (コンピューターの国を研究の数で並べた下から 4 分の 1 の国が終えている節) の半分をもらう (引き継ぎにはない)
// - 建国の保護中の人の国の国境から 10 マス以上。同じ刻みに近くで先に建国されたら「近くに新しい国ができました」
import { TECH_NODES, newResearch } from '../research';
import type { Country, World } from '../state';
import { TICKS_PER_DAY } from '../world';
import { distance } from '../hex';
import { hexesWithin } from '../found';

export const RESTART_WAIT_TICKS = 365 * TICKS_PER_DAY;
export const CATCH_UP_FROM_TICKS = 5 * 365 * TICKS_PER_DAY;
/** 建国の保護中の人の国の国境から (マス) */
export const PROTECTED_BORDER = 10;
/** 同じ刻みに建国された国の首都からこの距離までは「近くに新しい国ができました」 */
const NEAR_NEW = 40;

const START = new Set(TECH_NODES.filter((n) => n.start).map((n) => n.key));
const NODE = new Map(TECH_NODES.map((n) => [n.key, n]));

/** 滅んだ国 old から再開できるか (だめなら理由) */
export function restartBlock(world: World, old: number): string | null {
  const c = old ? world.countries[old] : undefined;
  if (!c || c.alive) return null;
  for (let i = world.log.length - 1; i >= 0; i--) {
    const e = world.log[i];
    if (e.kind !== 'countryDefeated' || e.countries[0] !== old) continue;
    const left = e.tick + RESTART_WAIT_TICKS - world.tick;
    return left > 0 ? `再開まで あと ${Math.ceil(left / TICKS_PER_DAY)} 日 (滅んでからゲーム 12 か月)` : null;
  }
  return null;
}

/** 建国の場所の人どうしの決まり (canFoundAt のあとに見る。だめなら理由) */
export function foundBlock(world: World, hex: number): string | null {
  const hx = world.map.hex;
  const prot = new Set<number>();
  for (const c of world.countries)
    if (c && c.alive && c.isPlayer && c.protectedUntilTick > world.tick) prot.add(c.id);
  if (!prot.size) return null;
  for (const h of hexesWithin(world, hex, PROTECTED_BORDER - 1))
    if (prot.has(hx.owner[h]) || prot.has(hx.controller[h]))
      return nearNew(world, hex) ?? '建国の保護中の国の国境に近すぎる (10 マス以上離す)';
  return null;
}

/** 同じ刻みに近くで建国された国があれば、その理由 (canFoundAt が断ったときに理由を差し替える) */
export function nearNew(world: World, hex: number): string | null {
  for (const c of world.countries)
    if (c && c.alive && c.foundedTick === world.tick && distance(world.map, c.capital, hex) <= NEAR_NEW)
      return '近くに新しい国ができました (場所を選び直してください。名前と旗はそのまま)';
  return null;
}

function giveNodes(c: Country, keys: string[]): void {
  const r = (c.research ??= newResearch());
  const have = new Set(r.done);
  for (const k of keys) {
    if (have.has(k)) continue;
    r.done.push(k);
    have.add(k);
    delete r.progress[k];
    const n = NODE.get(k);
    if (n?.fork && n.branch && !r.branch[n.fork]) r.branch[n.fork] = n.branch;
  }
  r.queue = r.queue.filter((k) => !have.has(k));
}

/**
 * 半分 (★ と隠しの時代の節を除き、段の低い順 → 済んだ順)。
 * 11/17: 前は済んだ順の前から半分だった。コンピューターの国は本筋を全部終えてから 11/16 に足した節を研究したので、
 * 前半がほぼ本筋の全部 + 隠しの時代になり、建国したての国がすぐ「新時代の兵器に到達」した (ベトナム社会主義共和国)
 */
function half(keys: string[]): string[] {
  const xs = keys
    .map((k, i) => ({ k, i, n: NODE.get(k) }))
    .filter((x) => !START.has(x.k) && !x.n?.hidden)
    .sort((a, b) => (a.n?.tier ?? 0) - (b.n?.tier ?? 0) || a.i - b.i);
  return xs.slice(0, Math.floor(xs.length / 2)).map((x) => x.k);
}

/** 建国・引き継ぎが通ったあと: 滅んだ国 old からの持ち越しと、建国の追いつきの手当て */
export function afterNewCountry(world: World, old: number, now: number, founded: boolean): void {
  const n = world.countries[now];
  if (!n) return;
  const o = old && old !== now ? world.countries[old] : undefined;
  if (o && !o.alive) {
    if (o.research) giveNodes(n, half(o.research.done));
    for (const d of world.b2?.designs ?? []) if (d.country === old) d.country = now;
  }
  if (founded && world.tick >= CATCH_UP_FROM_TICKS) {
    const ai = world.countries
      .filter((c): c is Country => !!c && c.alive && !c.isPlayer && c.id !== now)
      .map((c) => ({ c, k: c.research?.done.length ?? 0 }))
      .sort((a, b) => a.k - b.k || a.c.id - b.c.id);
    const pick = ai[Math.floor(ai.length / 4)]?.c;
    if (pick?.research) giveNodes(n, half(pick.research.done));
  }
}

/**
 * 11/17 の直し (版 28 の更新の日に 1 度): 建国したてなのに「新時代」に届いていた人の国の研究を、直した追いつきの形に戻す。
 * 建国から 60 日以内で newEra の国だけ。研究は ★ + いまの「世界のふつうの研究」の半分 (afterNewCountry と同じ選び方) に。
 * 間違いで出た「新時代の兵器に到達」の記録も消す。戻したことは記録に出さない (ユーザー 11/17)。戻した国の番号を返す
 */
export function fixFreshNewEra(world: World): number[] {
  const out: number[] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || !c.isPlayer || c.foundedTick == null) continue;
    if (world.tick - c.foundedTick > 60 * TICKS_PER_DAY || !c.research?.newEra) continue;
    const r = newResearch();
    c.research = r;
    const ai = world.countries
      .filter((x): x is Country => !!x && x.alive && !x.isPlayer && x.id !== c.id)
      .map((x) => ({ x, k: x.research?.done.length ?? 0 }))
      .sort((a, b) => a.k - b.k || a.x.id - b.x.id);
    const pick = ai[Math.floor(ai.length / 4)]?.x;
    if (world.tick >= CATCH_UP_FROM_TICKS && pick?.research) giveNodes(c, half(pick.research.done));
    world.log = world.log.filter((e) => !(e.kind === 'newEra' && e.countries[0] === c.id));
    out.push(c.id);
  }
  return out;
}
