// 外交の画面へ送る形 (worker/diplo.ts。サーバーの views2b.diploMsg も同じ関数) と画面の字 (ui/diplo.ts)。
// 手元の世界では緊張度 30 まで宣戦できないので、戦争・講和・未払いは sim の試験の世界で作って確かめる
import { describe, expect, it } from 'vitest';
import { SITE, diploOf, propose, signTreaty, type World } from '@game/sim';
import { setWar, testWorld } from '../../../packages/sim/test/helpers';
import { buildDiploView, diploCheck } from './diplo';
import { canSeize, clauseText, leftText, sortRows, templateBlock, templateClauses, tradeHint, type DiploRow } from '../ui/diplo';

/** 国 2 の土地の列 x の 1 マス (首都でない) を国 1 が支配する */
function occupyStrip(w: World, n: number): number[] {
  const hx = w.map.hex;
  const out: number[] = [];
  for (let h = 0; h < hx.owner.length && out.length < n; h++)
    if (hx.owner[h] === 2 && hx.site[h] !== SITE.capital && hx.terrain[h] !== 0) {
      hx.controller[h] = 1;
      out.push(h);
    }
  return out;
}

describe('外交の画面へ送る形 (buildDiploView)', () => {
  it('world を書きかえない (外交・会議・図面・研究の状態が無い世界でも作らない)', () => {
    const w = testWorld();
    expect(w.diplo).toBeUndefined();
    const v = buildDiploView(w, 1);
    expect(v.rows.map((r) => r.id)).toEqual([2]);
    expect(v.rows[0]).toMatchObject({ rel: 0, state: 'peace', human: true, treaties: 0, myOpen: 0 });
    expect(v.council).toBeUndefined();
    // 技術の条項の確かめも researchOf (無いと作る) を呼ぶが、作った物は消す
    diploCheck(w, 1, 2, 'tech', [{ kind: 'tech', from: 1, node: 'x' }], 0);
    expect(w.diplo).toBeUndefined();
    expect(w.council).toBeUndefined();
    expect(w.b2).toBeUndefined();
    expect(w.countries[1].research).toBeUndefined();
    expect(w.countries[2].research).toBeUndefined();
  });

  it('戦争の相手: 戦勝の点・占領中のマス・講和の確かめ (重さが点を超えると理由)', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const held = occupyStrip(w, 12);
    const v = buildDiploView(w, 1);
    const row = v.rows[0];
    expect(row.state).toBe('war');
    expect(row.vp).toBe(12); // 占領中のマス 1 つ 1 点
    expect(row.held).toEqual(held);
    // はじめの条項: いまの支配のまま + 占領中のマスの領土
    const cl = templateClauses('peace', 1, 2, row);
    expect(cl).toEqual([{ kind: 'statusQuo' }, { kind: 'territory', from: 2, hexes: held }]);
    expect(diploCheck(w, 1, 2, 'peace', cl, -1)).toEqual({ reason: null, weight: 12, vp: 12 });
    // 賠償を足すと重さが点を超える → 提案できない (sim の propose と同じ理由)
    const heavy = [...cl, { kind: 'reparation', payer: 2, res: 'money', perDay: 100_000, days: 365 }];
    const ck = diploCheck(w, 1, 2, 'peace', heavy, -1);
    expect(ck.reason).toContain('戦勝の点が足りない');
    expect(ck.weight).toBeGreaterThan(ck.vp);
    expect(propose(w, 1, { kind: 'propose', target: 2, template: 'peace', clauses: heavy as never, days: -1 })).toBe(ck.reason);
    // 戦争中に講和のほかは出せない
    expect(diploCheck(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1).reason).toBe('戦争中の相手には講和だけ');
    expect(templateBlock('alliance', row, v)).toBe('戦争中の相手には講和だけ');
    expect(templateBlock('peace', row, v)).toBeNull();
  });

  it('届いた提案・出した提案・条約と未払い (差し押さえは 30 日分から)', () => {
    const w = testWorld();
    expect(propose(w, 2, { kind: 'propose', target: 1, template: 'nonAggression' })).toBeNull();
    expect(propose(w, 1, { kind: 'propose', target: 2, template: 'passage' })).toBeNull();
    const t = signTreaty(w, 1, 2, 'trade', [{ kind: 'reparation', payer: 2, res: 'money', perDay: 1000, days: 365 }], 365, null, null);
    const rep = t.clauses.find((c) => c.kind === 'reparation')!;
    if (rep.kind === 'reparation') {
      rep.owed = 40_000;
      rep.unpaidDays = 40;
    }
    const v = buildDiploView(w, 1);
    expect(v.incoming.map((p) => [p.from, p.template])).toEqual([[2, 'nonAggression']]);
    expect(v.outgoing.map((p) => [p.to, p.template])).toEqual([[2, 'passage']]);
    expect(v.rows[0]).toMatchObject({ myOpen: 1, theirOpen: 1, treaties: 1 });
    const d = v.treaties[0].debts[0];
    expect(d).toMatchObject({ payer: 2, payee: 1, owed: 40_000, unpaidDays: 40, seizing: false });
    expect(canSeize(d, 1)).toBe(true);
    expect(canSeize(d, 2)).toBe(false);
    // 送る形は素の値 (構造化複製・JSON にできる)
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    expect(diploOf(w).proposals.length).toBe(2);
  });
});

describe('外交の画面の字 (ui/diplo.ts)', () => {
  const name = (id: number) => (id === 1 ? '自国' : `国${id}`);
  it('条項の 1 行は提案の 2 国から相手を決める', () => {
    expect(clauseText({ kind: 'trade', from: 1, give: 'money', giveAmt: 10_000, get: 'iron', getAmt: 5000 }, [1, 2], name)).toBe('自国がお金 10/日、国2が鉄 5/日');
    expect(clauseText({ kind: 'territory', from: 2, hexes: [1, 2, 3] }, [1, 2], name)).toBe('国2から自国へ 3 マス');
    expect(clauseText({ kind: 'passage', grantor: 2, grantee: 1 }, [1, 2], name)).toBe('自国の部隊が国2の土地と鉄道を通れる');
    expect(clauseText({ kind: 'passage', grantor: 1 }, [1, 2], name)).toBe('国2の部隊が自国の土地と鉄道を通れる');
  });
  it('並び: 戦争 → 同盟 → 不可侵 → 平和、同じ中は関係の高い順', () => {
    const r = (id: number, state: DiploRow['state'], rel: number): DiploRow => ({ id, state, rel, human: false, treaties: 0, myOpen: 0, theirOpen: 0 });
    expect(sortRows([r(1, 'peace', 50), r(2, 'war', -60), r(3, 'peace', 80), r(4, 'alliance', 70), r(5, 'nonAggression', 0)]).map((x) => x.id)).toEqual([2, 4, 5, 3, 1]);
  });
  it('残りの時間はゲームの日と現実の時間の 2 つ', () => {
    expect(leftText(24 * 60, 5000)).toBe('ゲーム 60 日 (現実 あと 約 2 時間)');
    expect(leftText(5, 5000)).toBe('ゲーム 5 時間 (現実 あと 約 25 秒)');
  });
  it('資源の取り決めの目安は自分から見て', () => {
    const c = { kind: 'trade', from: 2, give: 'iron', giveAmt: 10_000, get: 'money', getAmt: 30_000 };
    // 国 2 が鉄 10 (値打ち 30) を渡し、自国がお金 30 を渡す → 自国から見て 渡す 30 / 受け取る 30
    expect(tradeHint(c, 1, {})).toBe('相場で 1 日 渡す お金 30 分 / 受け取る 30 分 (+0%)');
    expect(tradeHint(c, 1, { iron: 6000 })).toContain('相場から大きく離れている');
  });
});
