// 国の歩み (S5-01) の毎刻みの進みと、コンピューターの国の選び方 (STAGE5_NEW_RULES 1-4)。運は使わない。
// - 済むとすぐ次を選ぶ。幹の点 (高い順。同じなら幹の並びの順): 土地 = 攻めっ気 + 3 (世界のはじめの 1 年は さらに +5)・
//   工場 = 経済好き + 2・学び = 慎重さ・海 = 海好き・まじわり = 同盟好き・政治の幹 = 5。選んだ幹の、次に選べるいちばん段の低い節
// - 葉: 土地 = 攻めっ気 ≥ 6 → 広い国 / 固い国。工場 = 攻めっ気 ≥ 6 → 戦時の生産 / 民の暮らし。学び = 経済好き ≥ 6 → 実用 / 基礎。
//   海 = 海好き ≥ 7 → 外洋 / 沿岸。まじわり = 同盟好き ≥ 6 → 陣営の盟主 / 慎重さ ≥ 7 で選べれば 中立の誓い / ほか 陣営の盟主
import { plain } from '@game/data';
import type { Country, World } from './state';
import { TICKS_PER_DAY } from './world';
import { isAI } from './ai/index';
import { personaOf } from './ai2b';
import { addRelation } from './diplomacy';
import {
  POLICY_NODES,
  POLICY_TRUNKS,
  cannotPolicy,
  orderStartPolicy,
  policyAdvance,
  type PolicyHooks,
} from './policy';

const YEAR_TICKS = plain.calendar.monthDays.reduce((a: number, b: number) => a + b, 0) * TICKS_PER_DAY;

/** 幹の点 (コンピューターの国) */
export function aiTrunkScore(world: World, c: Country, trunk: string): number {
  const p = personaOf(c);
  switch (trunk) {
    case 'land':
      return p.aggression + 3 + (world.tick < YEAR_TICKS ? 5 : 0);
    case 'industry':
      return p.economy + 2;
    case 'learning':
      return p.caution;
    case 'sea':
      return p.navy;
    case 'relations':
      return p.alliance;
    default:
      return 5; // 政治の幹
  }
}
/** その幹で選びたい葉 (1 つ目が先。だめなら 2 つ目) */
function aiLeaves(c: Country, trunk: string): string[] {
  const p = personaOf(c);
  switch (trunk) {
    case 'land':
      return p.aggression >= 6 ? ['wideRealm', 'firmRealm'] : ['firmRealm', 'wideRealm'];
    case 'industry':
      return p.aggression >= 6 ? ['warOutput', 'civicLife'] : ['civicLife', 'warOutput'];
    case 'learning':
      return p.economy >= 6 ? ['appliedStudy', 'basicStudy'] : ['basicStudy', 'appliedStudy'];
    case 'sea':
      return p.navy >= 7 ? ['oceanNavy', 'coastNavy'] : ['coastNavy', 'oceanNavy'];
    case 'relations':
      return p.alliance < 6 && p.caution >= 7 ? ['neutralOath', 'blocLeader'] : ['blocLeader'];
    default:
      return [];
  }
}

/** コンピューターの国が次に進める節 (なければ undefined)。状態は変えない */
export function aiNextPolicy(world: World, country: number): string | undefined {
  const c = world.countries[country];
  const order = POLICY_TRUNKS.map((t, i) => ({ key: t.key, i, s: aiTrunkScore(world, c, t.key) })).sort(
    (a, b) => b.s - a.s || a.i - b.i,
  );
  // 1 回目は選びたい葉だけ、2 回目は選べる方の葉でもよい (緊張度の条件で止まり続けないように)
  for (const pass of [0, 1])
    for (const t of order) {
      const open = POLICY_NODES.filter((n) => n.trunk === t.key && !cannotPolicy(world, c, n.key));
      const stem = open.filter((n) => !n.fork).sort((a, b) => a.tier - b.tier)[0];
      if (stem) return stem.key;
      const want = aiLeaves(c, t.key);
      const leaf = (pass === 0 ? want.slice(0, 1) : want).find((k) => open.some((n) => n.key === k));
      if (leaf) return leaf;
    }
  return undefined;
}
/** コンピューターの国が次の節を選んで始める */
export function aiPickPolicy(world: World, country: number): void {
  const c = world.countries[country];
  if (c.policy?.doing) return;
  const k = aiNextPolicy(world, country);
  if (k) orderStartPolicy(world, country, k);
}

const HOOKS: PolicyHooks = {
  relationAll: (world, country, delta) => {
    for (const o of world.countries) if (o && o.alive && !o.rebel && o.id !== country) addRelation(world, country, o.id, delta);
  },
};

/** 毎刻み (tick2b から): 進めている節を 1 刻み進める。コンピューターの国は、済んだときと 1 日の区切りに次を選ぶ */
export function policyTick(world: World): void {
  const dayStart = world.tick % TICKS_PER_DAY === 0;
  for (const c of world.countries) {
    if (!c || !c.alive || c.rebel) continue;
    if (c.policy?.doing) {
      if (policyAdvance(world, c, HOOKS) && isAI(world, c.id)) aiPickPolicy(world, c.id);
    } else if (dayStart && isAI(world, c.id)) aiPickPolicy(world, c.id);
  }
}
