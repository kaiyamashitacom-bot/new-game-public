// S4-09 協約会議 (GAME_RULES 19 章 ③)
import { describe, expect, it } from 'vitest';
import { councilTable as K } from '@game/data';
import {
  TICKS_PER_DAY,
  cannotBuy,
  councilOf,
  councilView,
  diploOf,
  hexAt,
  sanctionedBy,
  signTreaty,
  stateHash,
  step,
  SITE,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { country, setWar, testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd']): CommandEnvelope => ({ country: c, seq: seq++, cmd: x });
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
/** 会期の前の日の 0 時まで進める (時間を早送り: 刻みだけ動かす) */
function toEve(w: World) {
  w.tick = K.sessionTicks - TICKS_PER_DAY;
}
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
  return w;
}

describe('S4-09 協約会議', () => {
  it('会期 (8,640 刻み) に議案を投票し、50% 超で可決。制裁 1 年: 加盟国は株を買えず、資源の取り決めが止まる。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = threeWorld();
      w.countries[3].stock.iron = 1_000_000;
      signTreaty(
        w,
        1,
        3,
        'trade',
        [{ kind: 'trade', from: 3, give: 'iron', giveAmt: 1000, get: 'money', getAmt: 0 }],
        3000,
        null,
        null,
      );
      days(w, 2, [cmd(1, { kind: 'submitMotion', motion: { kind: 'sanction', target: 3 } })]);
      const id = councilOf(w).motions[0].id;
      days(w, 1, [
        cmd(1, { kind: 'setVote', id, vote: 'yes' }),
        cmd(2, { kind: 'setVote', id, vote: 'yes' }),
      ]);
      toEve(w);
      days(w, 2);
      return w;
    };
    const w = run();
    expect(stateHash(run())).toBe(stateHash(w));
    expect(sanctionedBy(w, 3)).toBe(true);
    expect(w.log.some((e) => e.kind === 'council' && e.text.includes('可決'))).toBe(true);
    expect(cannotBuy(w, 1, 3 * 4, 1)).toContain('制裁');
    const iron = w.countries[1].stock.iron ?? 0;
    days(w, 3);
    expect(w.countries[1].stock.iron ?? 0).toBe(iron);
    // 1 年で切れる
    w.tick += 366 * TICKS_PER_DAY - (w.tick % TICKS_PER_DAY);
    days(w, 1);
    expect(sanctionedBy(w, 3)).toBe(false);
  });

  it('票が足りなければ否決 (棄権は賛成に数えない)。コンピューターの国は点数で投票 (戦争の相手への制裁に賛成)', () => {
    const w = threeWorld();
    days(w, 1, [cmd(1, { kind: 'submitMotion', motion: { kind: 'sanction', target: 3 } })]);
    toEve(w);
    days(w, 2);
    expect(sanctionedBy(w, 3)).toBe(false);
    expect(councilOf(w).record[0]).toMatchObject({ kind: 'sanction', passed: false });
    const v = threeWorld();
    v.countries[2].isPlayer = false;
    setWar(v, 2, 3);
    days(v, 1, [cmd(1, { kind: 'submitMotion', motion: { kind: 'sanction', target: 3 } })]);
    const id = councilOf(v).motions[0].id;
    days(v, 1, [cmd(1, { kind: 'setVote', id, vote: 'yes' })]);
    toEve(v);
    days(v, 2);
    // 人 1 (1 票) + コンピューター 2 (0.5 票) = 1.5 / 2.5 > 50%
    expect(sanctionedBy(v, 3)).toBe(true);
  });

  it('届け出た条約を破った国には、次の会期に自動で制裁の議案', () => {
    const w = threeWorld();
    const t = signTreaty(w, 1, 3, 'nonAggression', [{ kind: 'nonAggression' }], 730, null, null);
    t.filed = true;
    days(w, 1, [cmd(3, { kind: 'breakTreaty', id: t.id })]);
    expect(diploOf(w).filedBreaches).toHaveLength(1);
    days(w, 1, [
      cmd(1, { kind: 'setAutoReply', rules: [{ kind: 'council', answer: 'accept' }] }),
      cmd(2, { kind: 'setAutoReply', rules: [{ kind: 'council', answer: 'accept' }] }),
    ]);
    toEve(w);
    days(w, 2);
    expect(councilOf(w).record.some((r) => r.kind === 'sanction' && r.target === 3)).toBe(true);
    expect(sanctionedBy(w, 3)).toBe(true);
  });

  it('軍縮の取り決めが通ると 2 国に軍の上限の条約。新しい国の承認で保護 +12 か月。抜けた国は票がない', () => {
    const w = threeWorld();
    w.countries[3].foundedTick = 0;
    w.countries[3].protectedUntilTick = 100;
    days(w, 1, [
      cmd(1, { kind: 'submitMotion', motion: { kind: 'disarm', pair: [1, 2], what: 'land', max: 50 } }),
      cmd(2, { kind: 'submitMotion', motion: { kind: 'recognize', target: 3 } }),
      cmd(3, { kind: 'leaveCouncil', leave: true }),
    ]);
    // STAGE6 協約連盟 (11/16): 脱退は予告から 180 日。ここでは 180 日たった形にして「抜けた国は票がない」を見る
    expect(councilView(w, 3).member).toBe(true);
    expect(councilView(w, 3).leavingAt).not.toBeNull();
    councilOf(w).left = [3];
    delete councilOf(w).leaving;
    expect(councilView(w, 3).member).toBe(false);
    days(w, 1, [
      cmd(1, { kind: 'setAutoReply', rules: [{ kind: 'council', answer: 'accept' }] }),
      cmd(2, { kind: 'setAutoReply', rules: [{ kind: 'council', answer: 'accept' }] }),
    ]);
    toEve(w);
    days(w, 2);
    expect(
      w.treaties.some(
        (t) => t.template === 'council' && t.clauses.filter((c) => c.kind === 'armyCap').length === 2,
      ),
    ).toBe(true);
    expect(w.countries[3].protectedUntilTick).toBeGreaterThanOrEqual(
      K.sessionTicks + K.recognizeProtectTicks,
    );
    expect(councilView(w, 1).totalWeight).toBe(2000);
  });
});
