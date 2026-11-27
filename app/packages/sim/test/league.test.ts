// STAGE6 S6-02 協約連盟 (協約会議を広げた。11/16 ユーザー「協約連盟に」)。design/STAGE6_DIPLO_MILITARY.md 2 章の済んだ形
import { describe, expect, it } from 'vitest';
import { councilTable as K } from '@game/data';
import {
  TICKS_PER_DAY,
  atWar,
  checkClauses,
  councilOf,
  councilView,
  declareWar,
  hexAt,
  relationOf,
  sanctionLevel,
  stateHash,
  step,
  warsCount,
  SITE,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { country, testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd']): CommandEnvelope => ({ country: c, seq: seq++, cmd: x });
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
/** 国 1・2・3 (どれも遊ぶ人の国。票は留守の指示で決める) */
function threeWorld(): World {
  const w = testWorld({ cols: 6 });
  for (let y = 0; y < w.map.height; y++)
    for (let x = 100; x < w.map.width; x++) {
      const h = hexAt(w.map, x, y);
      w.map.hex.owner[h] = 3;
      w.map.hex.controller[h] = 3;
    }
  const c2 = hexAt(w.map, 75, 12);
  w.map.hex.site[w.countries[2].capital] = SITE.none;
  w.countries[2].capital = c2;
  w.map.hex.site[c2] = SITE.capital;
  const c3 = hexAt(w.map, w.map.width - 3, 12);
  w.map.hex.site[c3] = SITE.capital;
  w.countries.push(country(3, c3));
  for (const c of [1, 2, 3]) w.countries[c].stock.money = 1_000_000;
  return w;
}
const autoYes = (c: number) =>
  cmd(c, { kind: 'setAutoReply', rules: [{ kind: 'council', answer: 'accept' }] });

describe('S6-02 協約連盟', () => {
  it('加盟国が加盟国に宣戦すると 30 日後に臨時の総会で侵略の認定、可決で全面の制裁。参戦は猶予なしで 2 か国の数に入らず、基金から被害国へ援助。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = threeWorld();
      days(w, 1, [autoYes(3)]);
      declareWar(w, 1, 2);
      days(w, 1);
      expect(councilOf(w).emergency?.[0]).toMatchObject({ aggressor: 1, victim: 2 });
      days(w, K.emergencyDays);
      return w;
    };
    const w = run();
    expect(councilOf(w).record.some((r) => r.kind === 'aggression' && r.passed)).toBe(true);
    expect(sanctionLevel(w, 1)).toBe(3);
    expect(councilView(w, 3).joinable).toEqual([expect.objectContaining({ aggressor: 1, victim: 2 })]);
    // 全面の制裁: 加盟国と技術は渡せない
    expect(checkClauses(w, 3, 1, 'trade', [{ kind: 'tech', from: 3, node: 'x' } as never])).toContain(
      '全面の制裁',
    );
    // 参戦 (猶予なし・2 か国の数に入らない)。被害国と関係 +10
    const rel = relationOf(w, 3, 2);
    const rej = days(w, 1, [cmd(3, { kind: 'joinLeagueWar', aggressor: 1 })]);
    expect(rej).toEqual([]);
    expect(atWar(w, 3, 1)).toBe(true);
    expect(warsCount(w, w.countries[3])).toBe(0);
    expect(relationOf(w, 3, 2)).toBeGreaterThan(rel);
    // 基金から被害国へ (分担金がたまり、援助で減る)
    const fund = councilOf(w).fund!;
    const money2 = w.countries[2].stock.money;
    days(w, 1);
    expect(councilOf(w).fund!).toBeLessThan(fund + 3 * K.duesMin * 1000 + 1);
    expect(w.countries[2].ledger.in.money ?? 0).toBeGreaterThan(0);
    void money2;
    // 全面の制裁の国は 安定度が下がる
    const st = w.countries[1].stability;
    days(w, 40);
    expect(w.countries[1].stability).toBeLessThan(st);
    expect(stateHash(run())).toBe(stateHash(run()));
  });

  it('脱退は予告から 180 日、抜けた日に加盟国と関係 −5。予告は取り消せる。戻るのは次の総会の票 (50% 超)', () => {
    const w = threeWorld();
    days(w, 1, [cmd(3, { kind: 'leaveCouncil', leave: true }), autoYes(1), autoYes(2)]);
    expect(councilView(w, 3).member).toBe(true);
    // 取り消してもう一度
    days(w, 1, [cmd(3, { kind: 'leaveCouncil', leave: false })]);
    expect(councilView(w, 3).leavingAt).toBeNull();
    days(w, 1, [cmd(3, { kind: 'leaveCouncil', leave: true })]);
    // 抜ける前の日の関係と比べる (段階 5 の世界の出来事で、予告のあいだに関係が動くことがある)
    days(w, K.leaveNoticeDays - 1);
    expect(councilView(w, 3).member).toBe(true);
    const r = relationOf(w, 3, 1);
    days(w, 1);
    expect(councilView(w, 3).member).toBe(false);
    expect(relationOf(w, 3, 1)).toBeLessThan(r);
    // 申請 → 総会で戻る
    days(w, 1, [cmd(3, { kind: 'leaveCouncil', leave: false })]);
    expect(councilView(w, 3).member).toBe(false);
    w.tick = councilOf(w).next - TICKS_PER_DAY;
    days(w, 2);
    expect(councilOf(w).record.some((x) => x.kind === 'join' && x.passed)).toBe(true);
    expect(councilView(w, 3).member).toBe(true);
  });

  it('除名は侵略を認定された国だけ、票の 2/3。除名された国は 2 年申請できない。制裁の段 2・3 は議案で出せる', () => {
    const w = threeWorld();
    const rej = days(w, 1, [
      cmd(2, { kind: 'submitMotion', motion: { kind: 'expel', target: 1 } }),
      cmd(2, { kind: 'submitMotion', motion: { kind: 'aggression', target: 1, pair: [1, 2] } }),
      cmd(2, { kind: 'submitMotion', motion: { kind: 'sanction2', target: 1 } }),
      autoYes(2),
      autoYes(3),
    ]);
    expect(rej.map((x) => x.reason)).toEqual([
      expect.stringContaining('侵略を認定された国だけ'),
      expect.stringContaining('自動で出る'),
    ]);
    // 票の重さ: 国 2・3 を人口で重くする (国 1 の 1 票に対して 2/3 を確かに超える)
    for (let y = 0; y < 20; y++)
      for (const x of [80, 81, 120, 121]) w.map.hex.population[hexAt(w.map, x, y)] = 250;
    days(w, 1);
    // 侵略の認定がある形にして、除名を出す
    councilOf(w).resolutions.push({
      kind: 'aggression',
      target: 1,
      pair: [1, 2],
      id: 99,
      tick: w.tick,
      until: w.tick + 365 * TICKS_PER_DAY,
      yes: 1,
      total: 1,
    });
    expect(days(w, 1, [cmd(2, { kind: 'submitMotion', motion: { kind: 'expel', target: 1 } })])).toEqual([]);
    w.tick = councilOf(w).next - TICKS_PER_DAY;
    days(w, 2);
    expect(councilOf(w).record.some((x) => x.kind === 'expel' && x.passed)).toBe(true);
    expect(councilView(w, 1).member).toBe(false);
    expect(days(w, 1, [cmd(1, { kind: 'leaveCouncil', leave: false })])[0].reason).toContain('申請できない');
    expect(sanctionLevel(w, 1)).toBe(3);
  });

  it('分担金: 加盟国は毎日 お金の入りの 1% (最低 1) を基金へ', () => {
    const w = threeWorld();
    days(w, 3);
    const k = councilOf(w);
    expect(k.fund).toBeGreaterThan(0);
    expect(w.countries[1].ledger.leagueDues).toBeGreaterThanOrEqual(K.duesMin * 1000);
  });
});
