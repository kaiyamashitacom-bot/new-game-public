// STAGE6 S6-04 共同軍事演習。design/STAGE6_DIPLO_MILITARY.md 4 章の済んだ形
import { describe, expect, it } from 'vitest';
import { exerciseTable as K } from '@game/data';
import {
  TICKS_PER_DAY,
  addRelation,
  canEnter,
  exerciseLinkMul,
  exerciseView,
  exercisesOf,
  hexAt,
  relationOf,
  stateHash,
  step,
  SITE,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { addUnit, country, testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd']): CommandEnvelope => ({ country: c, seq: seq++, cmd: x });
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
/** 国 1 (0〜49 列) と国 2 (50〜) は関係 60。演習の場所は国 1 の (10,10) の区画 */
function pairWorld(withThird = false): { w: World; zone: number; spot: number } {
  const w = testWorld({ cols: withThird ? 6 : 4, split: 50 });
  if (withThird) {
    // 国 3: 30〜34 列 (場所の区画から 10 マス以内)
    for (let y = 0; y < w.map.height; y++)
      for (let x = 30; x < 35; x++) {
        const h = hexAt(w.map, x, y);
        w.map.hex.owner[h] = 3;
        w.map.hex.controller[h] = 3;
      }
    const c3 = hexAt(w.map, 32, 40);
    w.map.hex.site[c3] = SITE.capital;
    w.countries.push(country(3, c3));
  }
  for (const c of [1, 2]) w.countries[c].stock.money = 100_000_000;
  addRelation(w, 1, 2, 60_000);
  const spot = hexAt(w.map, 10, 10);
  return { w, zone: spot >> 10, spot };
}
/** 演習を呼びかけて、国 2 が受け、部隊が区画にいる形で 7 + 14 日回す */
function runExercise(w: World, zone: number, spot: number, exp = 100) {
  const a = [addUnit(w, 1, 'infantry', spot, { exp }), addUnit(w, 1, 'infantry', spot + 1, { exp })];
  const b = [addUnit(w, 2, 'infantry', spot + 2, { exp }), addUnit(w, 2, 'infantry', spot + 3, { exp })];
  const r1 = days(w, 1, [
    cmd(1, { kind: 'proposeExercise', zone, partners: [2], units: a.map((u) => u.id) }),
  ]);
  const id = exercisesOf(w).list[0]?.id ?? -1;
  const r2 = days(w, 1, [cmd(2, { kind: 'answerExercise', id, accept: true, units: b.map((u) => u.id) })]);
  for (const u of [...a, ...b]) u.org = 50_000;
  days(w, K.gatherDays + K.days);
  return { a, b, rej: [...r1, ...r2] };
}

describe('S6-04 共同軍事演習', () => {
  it('14 日を終えると、区画にいた部隊は経験 +40 (599 で止まる)・結束 +10。2 国の関係 +10、連携 365 日。同じ状態なら同じ結果', () => {
    const run = () => {
      const { w, zone, spot } = pairWorld();
      const rel = relationOf(w, 1, 2);
      const t = w.tension;
      const r = runExercise(w, zone, spot, 580);
      return { w, rel, t, ...r };
    };
    const { w, rel, t, a, b, rej } = run();
    expect(rej).toEqual([]);
    for (const u of [...a, ...b]) expect(u.exp).toBe(K.expCap);
    // 結束は場所の国の部隊で見る (相手の部隊は場所の国の土地で補給が届かず、結束が戻らない。7-2 のまま)
    for (const u of a) expect(u.org).toBeGreaterThan(50_000);
    // 関係 +10 (国境の −0.1/日 × 23 日のぶんを引いても上がる)
    expect(relationOf(w, 1, 2)).toBeGreaterThan(rel + K.relation * 1000 - 3000);
    expect(w.tension).toBeGreaterThan(t);
    expect(exerciseView(w, 1).links).toEqual([expect.objectContaining({ with: 2 })]);
    // 連携: 同じ戦場の前の列に 2 国の部隊がいると打撃 +5%
    expect(exerciseLinkMul(w, [a[0], b[0]])).toBe(1000 + K.linkMul * 1000);
    expect(exerciseLinkMul(w, [a[0], a[1]])).toBe(1000);
    expect(stateHash(run().w)).toBe(stateHash(run().w));
  });

  it('同じ組は 180 日しないと関係が上がらない。経験は 599 より上には足さない', () => {
    const { w, zone, spot } = pairWorld();
    runExercise(w, zone, spot);
    const rel = relationOf(w, 1, 2);
    const { a } = runExercise(w, zone, spot, 700);
    expect(relationOf(w, 1, 2)).toBeLessThan(rel + 5000);
    expect(a[0].exp).toBe(700);
  });

  it('場所の区画が加わっていない国の国境から 10 マス以内なら、緊張度 +1.5 とその国の関係 −10 (見せつけ)', () => {
    const { w, zone, spot } = pairWorld(true);
    const r13 = relationOf(w, 3, 1);
    const t = w.tension;
    runExercise(w, zone, spot);
    expect(relationOf(w, 3, 1)).toBeLessThan(r13);
    expect(w.tension - t).toBeGreaterThanOrEqual(K.tensionNear * 1000 - 100);
  });

  it('呼びかけの条件 (2〜4 国・関係 50 以上か同盟・部隊 2〜12・自国の土地の区画) は理由つきで断る。演習のあいだ相手は場所の国の土地を通れる', () => {
    const { w, zone, spot } = pairWorld();
    const u = [addUnit(w, 1, 'infantry', spot), addUnit(w, 1, 'infantry', spot)];
    const far = hexAt(w.map, 80, 10) >> 10; // 国 2 の区画
    const rej = days(w, 1, [
      cmd(1, { kind: 'proposeExercise', zone, partners: [], units: u.map((x) => x.id) }),
      cmd(1, { kind: 'proposeExercise', zone, partners: [2], units: [u[0].id] }),
      cmd(1, { kind: 'proposeExercise', zone: far, partners: [2], units: u.map((x) => x.id) }),
    ]);
    expect(rej.map((r) => r.reason)).toEqual([
      expect.stringContaining('2〜4 国'),
      expect.stringContaining('部隊は 2〜12'),
      expect.stringContaining('自国の土地'),
    ]);
    addRelation(w, 1, 2, -100_000);
    expect(
      days(w, 1, [cmd(1, { kind: 'proposeExercise', zone, partners: [2], units: u.map((x) => x.id) })])[0]
        .reason,
    ).toContain('関係 50');
    addRelation(w, 1, 2, 160_000);
    expect(canEnter(w, 2, spot, false)).toBe(false);
    days(w, 1, [cmd(1, { kind: 'proposeExercise', zone, partners: [2], units: u.map((x) => x.id) })]);
    const id = exercisesOf(w).list[0].id;
    days(w, 1, [
      cmd(2, {
        kind: 'answerExercise',
        id,
        accept: true,
        units: [
          addUnit(w, 2, 'infantry', hexAt(w.map, 60, 10)).id,
          addUnit(w, 2, 'infantry', hexAt(w.map, 60, 11)).id,
        ],
      }),
    ]);
    expect(canEnter(w, 2, spot, false)).toBe(true);
  });
});
