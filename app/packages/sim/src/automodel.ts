// 生産の型の自動の切り替え (11/16 総合受付、ユーザーの一覧)。research.ts の finishNode から呼ぶので、重い物 (戦い・海・空) を import しない
import { unitDefs, unitTypeByKey } from '@game/data';
import type { World } from './state';
import { b2 } from './state2b';
import { TECH_BY_KEY, researchOf } from './research';
import { productionLock } from './models';
import { addLog } from './world';

/** 部隊の種類のいちばん新しい型 (研究し終えた型の節で段のいちばん上、分かれ道は国の道の枝。なければ undefined)。gift2b の newestModel もこれ */
export function newestModelOf(world: World, country: number, unitKey: string): string | undefined {
  const r = researchOf(world.countries[country]);
  let best: { k: string; tier: number } | undefined;
  for (const k of r.done) {
    const n = TECH_BY_KEY.get(k);
    if (n?.variant?.base !== unitKey) continue;
    if (n.fork && r.branch[n.fork] && r.branch[n.fork] !== n.branch) continue; // 国の道の型を先に
    if (!best || n.tier > best.tier) best = { k, tier: n.tier };
  }
  return best?.k;
}

/** 型の段 (もとの種類 = 1。自分の設計 'd…' は切り替えない = undefined) */
function modelTier(model: string | undefined): number | undefined {
  if (!model) return 1;
  if (model.startsWith('d')) return undefined;
  return TECH_BY_KEY.get(model)?.tier;
}

/**
 * 研究で型 key ができたとき (research.ts の finishNode から): 自動の切り替えが on なら、生産の列の同じ種類で段の低い型の仕事を
 * いちばん新しい型 (newestModelOf、分かれ道は国の道の枝) に切り替える。切り替えた仕事の数を返す
 */
export function autoSwitchModels(world: World, country: number, key: string): number {
  const c = world.countries[country];
  if (!c || c.autoModel === false) return 0;
  const node = TECH_BY_KEY.get(key);
  const base = node?.variant?.base;
  if (!base) return 0;
  const newest = newestModelOf(world, country, base);
  if (newest !== key) return 0; // 今できた型が国のいちばん新しい型のときだけ
  const tier = node.tier;
  const typeId = unitTypeByKey[base]?.id ?? -1;
  if (typeId < 0 || productionLock(world, country, base, newest)) return 0;
  const models = b2(world).jobModels;
  let n = 0;
  for (const j of world.prodJobs) {
    if (j.country !== country || j.unitType !== typeId) continue;
    const t = modelTier(models[j.id]);
    if (t === undefined || t >= tier) continue;
    models[j.id] = newest;
    n++;
  }
  if (n && c.isPlayer)
    addLog(
      world,
      'research',
      [country],
      c.capital,
      `${c.name}、生産の列の${unitDefs[typeId].name}を${node.name}に切り替え。`,
    );
  return n;
}
