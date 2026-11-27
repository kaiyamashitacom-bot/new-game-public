// 奇襲攻撃 (S6-08、design/STAGE6_DIPLO_MILITARY.md 8 章)。宣戦の命令に surprise: true を付ける。
// - 猶予: コンピューターの国へはなし、人の国へは 3 日 (ユーザー 11/16 の答え A。留守の守りが動き出す時間だけ残す)
// - 3 日のあいだ攻める側の陸の打撃 +20%。始まった刻みに守る側の国境から 3 マス以内の部隊の結束 −20、守る側の航空団はその日飛べない
// - 備えていた国 (世界の緊張度 60 以上・攻める国との関係 −50 以下) には効き目が半分
// - 罰: 全部の国との関係 −20、相手の同盟国とさらに −30、緊張度 +5、攻めた国の安定度 (民主制 −15・立憲君主制 −10・ほか −5)。
//   守る側は安定度 +10・兵員 + 上限の 5%
// - 同じ国が奇襲できるのは 2 年に 1 回。不可侵・講和のあとの不戦の期間の相手には選べない (cannotDeclareWar がもう断る)
import { surpriseTable as S } from '@game/data';
import type { World } from './state';
import { b2 } from './state2b';
import { s6Of } from './stage6state';
import { addRelation, alliesOf, relationOf } from './diplomacy';
import { neighbors } from './hex';
import { TICKS_PER_DAY, addLog, countryName } from './world';
import { markNoGrace } from './ultimatum';
export { surpriseAttackAdd, surpriseGraceDays } from './stage6mul';

const K = 1000;
type Declare = (world: World, a: number, b: number) => void;

/** 奇襲を選べないなら理由 (ふつうの宣戦の決まりは cannotDeclareWar が先に見る) */
export function cannotSurprise(world: World, from: number): string | null {
  const last = world.s6?.lastSurprise[from];
  if (last !== undefined && world.tick < last + S.cooldownDays * TICKS_PER_DAY)
    return `奇襲は ${Math.round(S.cooldownDays / 360)} 年に 1 回 (あと ${Math.ceil((last + S.cooldownDays * TICKS_PER_DAY - world.tick) / TICKS_PER_DAY)} 日)`;
  return null;
}

/** 相手が備えていたか (効き目は半分) */
function prepared(world: World, a: number, b: number): boolean {
  return world.tension >= S.preparedTension * K || relationOf(world, a, b) <= S.preparedRelation * K;
}

const nb = new Int32Array(6);
/** h から r マス以内に country の支配するマスがあるか */
function nearControl(world: World, h: number, country: number, r: number): boolean {
  const hx = world.map.hex;
  let front = [h];
  const seen = new Set(front);
  for (let d = 0; d <= r; d++) {
    const next: number[] = [];
    for (const x of front) {
      if (hx.controller[x] === country) return true;
      if (d === r) continue;
      neighbors(world.map, x, nb);
      for (const y of nb)
        if (y >= 0 && !seen.has(y)) {
          seen.add(y);
          next.push(y);
        }
    }
    front = next;
  }
  return false;
}

/** 奇襲の宣戦 (commands.ts の declareWar の命令から)。宣戦そのものは declare が行う */
export function surpriseWar(world: World, a: number, b: number, declare: Declare): void {
  const half = prepared(world, a, b); // 宣戦の −50 の前に測る
  const human = !!world.countries[b].isPlayer;
  declare(world, a, b);
  const s = s6Of(world);
  s.lastSurprise[a] = world.tick;
  s.surprises.push({ a, b, start: world.tick, half, human });
  if (!human) markNoGrace(world, a, b); // コンピューターの国へは猶予なし
  const k = (v: number) => (half ? Math.round(v * S.preparedMul) : v);
  // 守る側の国境の部隊の結束 −20 (一度だけ)
  for (const u of [...world.units.values()].sort((x, y) => x.id - y.id))
    if (u.country === b && !u.atSea && nearControl(world, u.hex, a, S.borderRange))
      u.org = Math.max(0, u.org - k(S.orgHit) * K);
  // 守る側の航空団はその日飛べない
  if (world.b2) {
    const day = Math.floor(world.tick / TICKS_PER_DAY);
    for (const w of b2(world).wings) if (w.country === b) w.grounded = day;
  }
  // 罰
  const allies = new Set(alliesOf(world, b));
  for (const c of world.countries) {
    if (!c || !c.alive || c.rebel || c.id === a || c.id === b) continue;
    addRelation(world, a, c.id, S.relationAll * K + (allies.has(c.id) ? S.relationAllies * K : 0));
  }
  world.tension = Math.min(100 * K, world.tension + S.tension * K);
  const A = world.countries[a];
  const B = world.countries[b];
  A.stability = Math.max(0, A.stability + (S.stab[A.gov] ?? S.stab.other));
  B.stability = Math.min(100, B.stability + S.defenderStab);
  B.stock.manpower = (B.stock.manpower ?? 0) + Math.floor(B.ledger.manpowerCap * S.defenderManpower * K);
  addLog(
    world,
    'surprise',
    [a, b],
    -1,
    `${A.name}、${countryName(world, b)}を奇襲。宣戦の布告と同時に攻撃を開始。`,
  );
}

/** 世界の 1 日: 終わった戦争の奇襲の記録を外す */
export function surpriseDay(world: World): void {
  const s = world.s6;
  if (!s?.surprises.length) return;
  // 猶予の日数は inGrace が奇襲の記録で見るので、戦争が続くあいだは残す
  s.surprises = s.surprises.filter((x) =>
    world.wars.some((w) => w.a === x.a && w.b === x.b && w.startTick === x.start),
  );
}
