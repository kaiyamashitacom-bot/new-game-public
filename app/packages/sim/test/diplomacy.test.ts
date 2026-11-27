// 段階 4 の外交 (S4-01 関係・S4-03 条約の条項・S4-02 提案)。GAME_RULES 9 章
import { describe, expect, it } from 'vitest';
import { diplomacyTable as D, stage2Tables } from '@game/data';
import {
  TICKS_PER_DAY,
  deserialize,
  diploOf,
  hexAt,
  SITE,
  TECH_NODES,
  atWar,
  b2,
  designSample,
  researchOf,
  colOf,
  inGrace,
  newChanges,
  occupy,
  victoryPoints,
  visibleHexes,
  warsCount,
  marketOf,
  relationOf,
  relationState,
  serialize,
  signTreaty,
  stateHash,
  step,
  type ClauseInput,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { addUnit, country, road, setWar, testWorld } from './helpers';

let seq = 1;
const cmd = (country: number, c: CommandEnvelope['cmd']): CommandEnvelope => ({
  country,
  seq: seq++,
  cmd: c,
});
/** n 日進める (0 時から 0 時まで) */
function days(w: World, n: number, first: CommandEnvelope[] = []) {
  const rej = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) rej.push(...step(w, i === 0 ? first : []).rejected);
  return rej;
}
function sign(w: World, template: string, clauses: ClauseInput[], d = D.templates[template].days) {
  return signTreaty(w, 1, 2, template, clauses, d, null, null);
}

describe('S4-01 関係の値と毎日の動き', () => {
  it('資源の取り決めで +0.2/日、同盟で +0.1/日 (+80 まで)。宣戦で −50', () => {
    const w = testWorld();
    // 鉄とゴムは試験の世界 (建物なし) では使わない
    w.countries[1].stock.iron = 1_000_000;
    w.countries[2].stock.rubber = 1_000_000;
    w.countries[1].stock.rubber = 0;
    w.countries[2].stock.iron = 0;
    sign(w, 'trade', [
      { kind: 'trade', from: 1, give: 'iron', giveAmt: 60_000, get: 'rubber', getAmt: 10_000 },
    ]);
    days(w, 10);
    expect(relationOf(w, 1, 2)).toBe(10 * D.relation.tradePerDay);
    expect(w.countries[2].stock.iron).toBe(10 * 60_000);
    expect(w.countries[1].stock.rubber).toBe(10 * 10_000);
    // 同盟の上限 80
    const v = testWorld();
    diploOf(v).rel['1,2'] = 79_950;
    sign(v, 'alliance', [{ kind: 'alliance' }]);
    expect(relationState(v, 1, 2)).toBe('alliance');
    days(v, 3);
    expect(relationOf(v, 1, 2)).toBe(D.relation.allianceCap);
    // 宣戦
    const x = testWorld();
    x.tension = 100_000;
    x.countries[1].gov = 'dictatorship';
    days(x, 1, [cmd(1, { kind: 'declareWar', target: 2 })]);
    expect(relationOf(x, 1, 2)).toBe(D.relation.declareWar);
  });

  it('国境から 3 マス以内に相手より多い打撃の部隊がいると −0.1/日。同じ状態から同じ値', () => {
    const run = () => {
      const w = testWorld();
      for (let i = 0; i < 3; i++)
        addUnit(w, 1, 'infantry', hexAt(w.map, 48, 10 + i), { order: { kind: 'hold' } });
      addUnit(w, 2, 'infantry', hexAt(w.map, 52, 10), { order: { kind: 'hold' } });
      days(w, 5);
      return w;
    };
    const a = run();
    expect(relationOf(a, 1, 2)).toBe(5 * D.relation.borderPerDay);
    expect(stateHash(run())).toBe(stateHash(a));
    // 国境から遠ければ動かない
    const w = testWorld();
    addUnit(w, 1, 'infantry', hexAt(w.map, 20, 10), { order: { kind: 'hold' } });
    days(w, 5);
    expect(relationOf(w, 1, 2)).toBe(0);
  });
});

describe('S4-03 条約の条項と効力', () => {
  it('非武装の帯: 入る・建てる命令を理由 (第 n 条約) つきで断る。中の部隊は 7 日で外へ、防御物は壊れる', () => {
    const w = testWorld();
    w.countries[1].stock.money = 10_000_000;
    const zone = [47, 48, 49].flatMap((x) => [9, 10, 11].map((y) => hexAt(w.map, x, y)));
    const inside = addUnit(w, 1, 'infantry', hexAt(w.map, 48, 10), { order: { kind: 'hold' } });
    const out = addUnit(w, 1, 'infantry', hexAt(w.map, 40, 10));
    w.map.hex.fort[hexAt(w.map, 47, 9)] = stage2Tables.forts.find((f) => f.key === 'trench')!.id;
    w.map.hex.fortHp[hexAt(w.map, 47, 9)] = 100;
    const t = sign(w, 'nonAggression', [
      { kind: 'nonAggression' },
      { kind: 'demilitarized', country: 1, hexes: zone },
    ]);
    expect(w.map.hex.fort[hexAt(w.map, 47, 9)]).toBe(0);
    const rej = days(w, 1, [
      cmd(1, { kind: 'move', unitIds: [out.id], target: hexAt(w.map, 49, 11) }),
      cmd(1, { kind: 'buildFort', hex: hexAt(w.map, 48, 9), fort: 'trench' }),
      cmd(2, { kind: 'move', unitIds: [], target: hexAt(w.map, 49, 11) }),
    ]);
    const mine = rej.filter((r) => r.country === 1);
    expect(mine).toHaveLength(2);
    for (const r of mine) {
      expect(r.treaty).toBe(t.id);
      expect(r.clause).toBe('demilitarized');
      expect(r.reason).toContain(`第 ${t.id} 条約`);
    }
    // 国 2 は帯に縛られない (この条約は国 1 の帯)
    expect(rej.filter((r) => r.country === 2 && r.clause)).toHaveLength(0);
    days(w, 7);
    expect(zone.includes(w.units.get(inside.id)!.hex)).toBe(false);
    // 帯を通る道は避ける
    days(w, 1, [cmd(1, { kind: 'move', unitIds: [out.id], target: hexAt(w.map, 49, 14) })]);
    days(w, 10);
    expect(w.units.get(out.id)!.hex).toBe(hexAt(w.map, 49, 14));
  });

  it('不可侵の期間: 宣戦の命令を断る (人も)。期限が来ると条約が消える', () => {
    const w = testWorld();
    w.tension = 100_000;
    w.countries[1].gov = 'dictatorship';
    const t = sign(w, 'nonAggression', [{ kind: 'nonAggression' }], 30);
    const rej = days(w, 1, [cmd(1, { kind: 'declareWar', target: 2 })]);
    expect(rej[0]).toMatchObject({ treaty: t.id, clause: 'nonAggression' });
    expect(w.wars).toHaveLength(0);
    days(w, 30);
    expect(w.treaties.find((x) => x.id === t.id)).toBeUndefined();
    expect(w.log.some((e) => e.kind === 'treatyEnded')).toBe(true);
    days(w, 1, [cmd(1, { kind: 'declareWar', target: 2 })]);
    expect(w.wars).toHaveLength(1);
  });

  it('軍の数の上限: 超える生産を断り、超えている分は毎月減らす', () => {
    const w = testWorld();
    for (let i = 0; i < 13; i++)
      addUnit(w, 1, 'infantry', hexAt(w.map, 10, 5 + i), { order: { kind: 'hold' } });
    const t = sign(
      w,
      'nonAggression',
      [{ kind: 'nonAggression' }, { kind: 'armyCap', country: 1, what: 'land', max: 1 }],
      400,
    );
    w.countries[1].stock.money += 50_000_000; // 段階 5 の世界の出来事 (博覧会を開く −2,000) で維持が払えなくならないように
    const rej = days(w, 1, [cmd(1, { kind: 'queueProduction', unitType: 'infantry', count: 1 })]);
    expect(rej[0]).toMatchObject({ treaty: t.id, clause: 'armyCap' });
    const n = () => [...w.units.values()].filter((u) => u.country === 1).length;
    expect(n()).toBe(13);
    days(w, 30);
    expect(n()).toBe(12);
    days(w, 30 * 11);
    expect(n()).toBe(1);
  });

  it('賠償: 毎日自動で引く。足りない日は未払いがたまる', () => {
    const w = testWorld();
    w.countries[1].stock.money = 250_000;
    w.countries[2].stock.money = 0;
    const t = sign(w, 'trade', [{ kind: 'reparation', payer: 1, res: 'money', perDay: 100_000, days: 730 }]);
    // 経済の毎日 (維持・税) と混ざらないよう、お金の動きは帳簿の外の差で見る
    const before2 = w.countries[2].stock.money;
    days(w, 1);
    const c = t.clauses[0] as Extract<(typeof t.clauses)[number], { kind: 'reparation' }>;
    expect(c.owed).toBe(0);
    expect(w.countries[2].stock.money - before2).toBeGreaterThanOrEqual(100_000);
    w.countries[1].stock.money = 0;
    days(w, 3);
    expect(c.unpaidDays).toBeGreaterThanOrEqual(2);
    expect(c.owed).toBeGreaterThan(0);
  });

  it('領土の受け渡し: 結んだ日に持ち主が変わり、中の部隊は近い自国のマスへ。保存しても同じ指紋', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const hexes = [hexAt(w.map, 49, 20), hexAt(w.map, 48, 20)];
    const u = addUnit(w, 1, 'infantry', hexes[0]);
    signTreaty(
      w,
      1,
      2,
      'peace',
      [{ kind: 'statusQuo' }, { kind: 'territory', from: 1, hexes }],
      -1,
      null,
      null,
      (ww, a, b) => {
        ww.wars = [];
        ww.countries[a].atWarWith = [];
        ww.countries[b].atWarWith = [];
        ww.treaties.push({
          id: ww.nextJobId++,
          parties: [1, 2],
          clauses: [{ kind: 'statusQuo' }],
          start: ww.tick,
          end: -1,
        });
      },
    );
    for (const h of hexes) expect(w.map.hex.owner[h]).toBe(2);
    expect(hexes.includes(u.hex)).toBe(false);
    expect(w.map.hex.controller[u.hex]).toBe(1);
    const back = deserialize(serialize(w));
    expect(stateHash(back)).toBe(stateHash(w));
  });
});

describe('S4-02 提案', () => {
  it('人どうし: 提案 → 受ける → 条約と世界の記録。同じ相手に 3 つまで', () => {
    const w = testWorld();
    const p = (c: ClauseInput[] = [{ kind: 'nonAggression' }]) =>
      cmd(1, { kind: 'propose', target: 2, template: 'nonAggression', clauses: c });
    const rej = days(w, 1, [
      p(),
      p([{ kind: 'nonAggression' }, { kind: 'passage', grantor: 1 }]),
      p([{ kind: 'passage' }]),
      p(),
    ]);
    expect(rej).toHaveLength(1);
    expect(rej[0].reason).toContain('3 つまで');
    const d = diploOf(w);
    expect(d.proposals).toHaveLength(3);
    const id = d.proposals[0].id;
    expect(days(w, 1, [cmd(1, { kind: 'answerProposal', id, accept: true })])[0].reason).toBe(
      'その提案はない',
    );
    days(w, 1, [cmd(2, { kind: 'answerProposal', id, accept: true })]);
    expect(relationState(w, 1, 2)).toBe('nonAggression');
    expect(w.log.some((e) => e.kind === 'treaty' && e.text.includes('不可侵条約'))).toBe(true);
  });

  it('断られた同じ中身は 30 日出し直せない', () => {
    const w = testWorld();
    const p = () => cmd(1, { kind: 'propose', target: 2, template: 'passage' });
    days(w, 1, [p()]);
    const id = diploOf(w).proposals[0].id;
    days(w, 1, [cmd(2, { kind: 'answerProposal', id, accept: false })]);
    expect(days(w, 1, [p()])[0].reason).toContain('30 日');
    days(w, 30);
    expect(days(w, 1, [p()])).toHaveLength(0);
  });

  it('期限 60 日: 留守の指示の自動の答えで決まる。なければ断る', () => {
    const run = (rule: boolean) => {
      const w = testWorld();
      if (rule)
        days(w, 1, [cmd(2, { kind: 'setAutoReply', rules: [{ kind: 'passage', answer: 'accept' }] })]);
      days(w, 1, [cmd(1, { kind: 'propose', target: 2, template: 'passage' })]);
      days(w, D.proposal.days + 1);
      return w;
    };
    const a = run(true);
    expect(diploOf(a).proposals).toHaveLength(0);
    expect(a.treaties.some((t) => t.template === 'passage')).toBe(true);
    const b = run(false);
    expect(diploOf(b).proposals).toHaveLength(0);
    expect(b.treaties.some((t) => t.template === 'passage')).toBe(false);
    expect(b.log.some((e) => e.kind === 'proposalRefused')).toBe(true);
  });

  it('コンピューターの国は次の 0 時に点数で答える (不可侵は受け、首都の近くの領土を渡すのは断る)', () => {
    const w = testWorld();
    w.countries[2].isPlayer = false;
    days(w, 2, [cmd(1, { kind: 'propose', target: 2, template: 'nonAggression' })]);
    expect(relationState(w, 1, 2)).toBe('nonAggression');
    const v = testWorld();
    v.countries[2].isPlayer = false;
    const r = days(v, 2, [
      cmd(1, {
        kind: 'propose',
        target: 2,
        template: 'passage',
        clauses: [{ kind: 'territory', from: 2, hexes: [hexAt(v.map, 60, 5), hexAt(v.map, 61, 5)] }],
      }),
    ]);
    expect(r).toHaveLength(0);
    expect(v.treaties).toHaveLength(0);
    expect(v.log.some((e) => e.kind === 'proposalRefused')).toBe(true);
  });

  it('講和は戦争中の相手にだけ、ほかのひな形は戦争していない相手にだけ', () => {
    const w = testWorld();
    const rej = days(w, 1, [cmd(1, { kind: 'propose', target: 2, template: 'peace' })]);
    expect(rej[0].reason).toContain('講和');
    setWar(w, 1, 2);
    const r2 = days(w, 1, [cmd(1, { kind: 'propose', target: 2, template: 'nonAggression' })]);
    expect(r2[0].reason).toContain('講和だけ');
  });
});

describe('S4-04 破棄・未払い・差し押さえ', () => {
  it('破棄: 安定度 −20・全部の国との関係 −30・緊張度 +5。相手は 30 日 猶予なしで宣戦でき、破った国は 30 日 条約を結べない', () => {
    const w = testWorld();
    w.tension = 60_000;
    w.countries[2].gov = 'dictatorship';
    const t = sign(w, 'nonAggression', [{ kind: 'nonAggression' }]);
    const st = w.countries[1].stability;
    expect(days(w, 1, [cmd(1, { kind: 'breakTreaty', id: t.id })])).toEqual([]);
    expect(w.countries[1].stability).toBe(st - 20);
    expect(relationOf(w, 1, 2)).toBe(-30_000);
    expect(w.treaties).toHaveLength(0);
    expect(w.log.some((e) => e.kind === 'treatyBroken')).toBe(true);
    expect(days(w, 1, [cmd(1, { kind: 'propose', target: 2, template: 'passage' })])[0].reason).toContain(
      '30 日',
    );
    days(w, 1, [cmd(2, { kind: 'declareWar', target: 1 })]);
    expect(w.wars).toHaveLength(1);
    expect(inGrace(w, 2, 1)).toBe(false);
    // 30 日を過ぎてからの宣戦は猶予あり
    const v = testWorld();
    v.tension = 60_000;
    v.countries[2].gov = 'dictatorship';
    const t2 = sign(v, 'nonAggression', [{ kind: 'nonAggression' }]);
    days(v, 31, [cmd(1, { kind: 'breakTreaty', id: t2.id })]);
    days(v, 1, [cmd(2, { kind: 'declareWar', target: 1 })]);
    expect(inGrace(v, 2, 1)).toBe(true);
  });

  it('賠償の未払いが 30 日分で差し押さえ (持ち株を相手のものに)、90 日分で破った扱い', () => {
    const w = testWorld();
    w.countries[1].stock.money = 0;
    w.countries[2].stock.money = 50_000_000;
    days(w, 2);
    // 国 1 が国 2 の重工業を 200 口持つ
    const s = marketOf(w).shares.find((x) => x.id === 8)!;
    s.holders[1] = 200;
    const t = sign(w, 'trade', [
      { kind: 'reparation', payer: 1, res: 'money', perDay: 1_000_000, days: 365 },
    ]);
    const c = t.clauses[0] as Extract<(typeof t.clauses)[number], { kind: 'reparation' }>;
    // 国 1 の収入 (税) を止める: 毎日お金を 0 に
    const drain = (n: number) => {
      for (let i = 0; i < n; i++) {
        w.countries[1].stock.money = 0;
        days(w, 1);
        // 古い記録は消える (11/19 logprune) ので、出た日に見ておく
        if (w.log.some((e) => e.kind === 'treatyBroken' && e.text.includes('未払い'))) broke = true;
      }
    };
    let broke = false;
    drain(10);
    expect(days(w, 1, [cmd(2, { kind: 'seize', id: t.id })])[0].reason).toContain('30 日分');
    drain(25);
    expect(days(w, 1, [cmd(2, { kind: 'seize', id: t.id })])).toEqual([]);
    expect(s.holders[1] ?? 0).toBeLessThan(200);
    expect(c.seizing).toBe(true);
    drain(120);
    expect(w.treaties.find((x) => x.id === t.id)).toBeUndefined();
    expect(broke).toBe(true);
  });
});

describe('S4-05 講和の条項と戦勝の点', () => {
  it('都市を取ると 20 点 + 占領中のマス 1。点を超える講和は理由つきで断られる。相手の首都は求められない', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const city = hexAt(w.map, 60, 20);
    w.map.hex.site[city] = SITE.city;
    occupy(w, city, 1, newChanges());
    expect(victoryPoints(w, 1, 2)).toBe(21_000);
    expect(victoryPoints(w, 2, 1)).toBe(-21_000);
    const two = [hexAt(w.map, 61, 20), hexAt(w.map, 62, 20)];
    const ok = days(w, 1, [
      cmd(1, {
        kind: 'propose',
        target: 2,
        template: 'peace',
        clauses: [{ kind: 'statusQuo' }, { kind: 'territory', from: 2, hexes: two }],
      }),
    ]);
    expect(ok).toEqual([]);
    const ng = days(w, 1, [
      cmd(1, {
        kind: 'propose',
        target: 2,
        template: 'peace',
        clauses: [
          { kind: 'statusQuo' },
          { kind: 'territory', from: 2, hexes: [...two, hexAt(w.map, 63, 20), city] },
        ],
      }),
      cmd(1, {
        kind: 'propose',
        target: 2,
        template: 'peace',
        clauses: [{ kind: 'statusQuo' }, { kind: 'territory', from: 2, hexes: [w.countries[2].capital] }],
      }),
    ]);
    expect(ng[0].reason).toContain('戦勝の点が足りない');
    expect(ng[1].reason).toContain('首都');
    // 受けると領土が渡る (いまの支配のまま + 条項)
    const id = diploOf(w).proposals[0].id;
    days(w, 1, [cmd(2, { kind: 'answerProposal', id, accept: true })]);
    expect(w.wars).toHaveLength(0);
    for (const h of two) expect(w.map.hex.owner[h]).toBe(1);
    expect(w.map.hex.owner[city]).toBe(1);
  });
});

/** 国 1 (列 0〜49)・国 2 (50〜99)・国 3 (100〜149) */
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
  for (const c of [1, 2, 3]) w.countries[c].gov = 'dictatorship';
  w.tension = 60_000;
  return w;
}

describe('S4-06 同盟', () => {
  it('同盟国が攻められると参戦を選べる。参戦は猶予なし・2 か国までに数えない', () => {
    const w = threeWorld();
    signTreaty(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    days(w, 1, [cmd(3, { kind: 'declareWar', target: 2 })]);
    expect(diploOf(w).calls).toEqual([expect.objectContaining({ member: 1, ally: 2, enemy: 3 })]);
    expect(days(w, 1, [cmd(1, { kind: 'answerAllyCall', enemy: 3, join: true })])).toEqual([]);
    expect(atWar(w, 1, 3)).toBe(true);
    expect(inGrace(w, 1, 3)).toBe(false);
    expect(warsCount(w, w.countries[1])).toBe(0);
    expect(warsCount(w, w.countries[3])).toBe(1);
  });

  it('期限 (1,440 刻み) までに選ばないと破った扱い (同盟国 −50・ほか −10)。留守の指示の自動の答えなら参戦', () => {
    const w = threeWorld();
    signTreaty(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    days(w, 1, [cmd(3, { kind: 'declareWar', target: 2 })]);
    const r12 = relationOf(w, 1, 2);
    days(w, 61);
    expect(diploOf(w).calls).toEqual([]);
    expect(atWar(w, 1, 3)).toBe(false);
    // 段階 5 の世界の出来事 (難民の波で全部の国と関係 +3 など) の分を 5 だけ見る
    expect(relationOf(w, 1, 2)).toBeLessThanOrEqual(r12 - 50_000 + 61 * 100 + 5_000);
    expect(w.log.some((e) => e.kind === 'allyCall' && e.text.includes('果たさず'))).toBe(true);
    const v = threeWorld();
    signTreaty(v, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    days(v, 1, [cmd(1, { kind: 'setAutoReply', rules: [{ kind: 'allyCall', answer: 'accept' }] })]);
    days(v, 1, [cmd(3, { kind: 'declareWar', target: 2 })]);
    days(v, 61);
    expect(atWar(v, 1, 3)).toBe(true);
  });

  it('同盟国の部隊のまわりは霧の中でも見える', () => {
    const w = threeWorld();
    const far = hexAt(w.map, 98, 30);
    addUnit(w, 2, 'infantry', hexAt(w.map, 97, 30));
    const enemy = addUnit(w, 3, 'infantry', far + 0);
    void enemy;
    expect(visibleHexes(w, 1)[far]).toBe(0);
    signTreaty(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    expect(visibleHexes(w, 1)[far]).toBeGreaterThan(0);
  });

  it('同盟を解く: 30 日前の予告なら罰なし、すぐ捨てると破棄の罰の半分', () => {
    const w = threeWorld();
    const t = signTreaty(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    const st = w.countries[1].stability;
    days(w, 1, [cmd(1, { kind: 'leaveAlliance', id: t.id })]);
    expect(w.countries[1].stability).toBe(st);
    days(w, 31);
    expect(relationState(w, 1, 2)).toBe('peace');
    const v = threeWorld();
    const t2 = signTreaty(v, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    const s2 = v.countries[1].stability;
    days(v, 1, [cmd(1, { kind: 'breakTreaty', id: t2.id })]);
    expect(v.countries[1].stability).toBe(s2 - 10);
  });
});

describe('S4-07 通行の許可と鉄道移動', () => {
  it('通行の許可をもらうと相手の土地に入れ、相手の鉄道を 1 日 60 マス進む', () => {
    const w = testWorld({ cols: 6 });
    const start = hexAt(w.map, 45, 10);
    road(w, start, 0, 100, 2); // 東へ鉄道 (国 1 → 国 2)
    const u = addUnit(w, 1, 'infantry', start);
    const goal = hexAt(w.map, 120, 10);
    expect(days(w, 1, [cmd(1, { kind: 'move', unitIds: [u.id], target: goal })])[0].reason).toContain(
      'よその国',
    );
    signTreaty(w, 1, 2, 'passage', [{ kind: 'passage', grantor: 2 }], 365, null, null);
    expect(days(w, 1, [cmd(1, { kind: 'move', unitIds: [u.id], target: goal })])).toEqual([]);
    expect(colOf(w.map, u.hex) - 45).toBeGreaterThanOrEqual(55);
    days(w, 1);
    expect(u.hex).toBe(goal);
  });

  it('許可が切れたら 7 日で外へ出る (出られなければ近い自国のマスへ)', () => {
    const w = testWorld();
    signTreaty(w, 1, 2, 'passage', [{ kind: 'passage', grantor: 2 }], 30, null, null);
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 70, 10));
    expect(w.map.hex.controller[u.hex]).toBe(2);
    days(w, 31);
    expect(diploOf(w).exits).toHaveLength(1);
    days(w, 8);
    expect(w.map.hex.controller[w.units.get(u.id)!.hex]).toBe(1);
    expect(diploOf(w).exits).toHaveLength(0);
  });
});

describe('S4-12 コンピューターの国の外交', () => {
  it('慎重さ 6 以上は、力が 1.5 倍以上のとなりの国に不可侵を出す (コンピューターどうしなら結ぶ)。人の国へは 1 週に 1 つ', () => {
    const w = testWorld();
    w.countries[1].isPlayer = false;
    w.countries[2].isPlayer = false;
    w.countries[1].personality.caution = 8;
    for (let i = 0; i < 4; i++)
      addUnit(w, 2, 'infantry', hexAt(w.map, 80, 5 + i), { order: { kind: 'hold' } });
    addUnit(w, 1, 'infantry', hexAt(w.map, 10, 5), { order: { kind: 'hold' } });
    days(w, 8);
    expect(relationState(w, 1, 2)).toBe('nonAggression');
    expect(w.treaties.some((t) => t.template === 'nonAggression')).toBe(true);
    // 人の国へ
    const v = testWorld();
    v.countries[1].isPlayer = false;
    v.countries[1].personality.caution = 8;
    for (let i = 0; i < 4; i++)
      addUnit(v, 2, 'infantry', hexAt(v.map, 80, 5 + i), { order: { kind: 'hold' } });
    days(v, 8);
    expect(diploOf(v).proposals.filter((p) => p.from === 1)).toHaveLength(1);
  });

  it('コンピューターの国は自分から条約を破棄しない (1 年動かしても条約が残る)', () => {
    const w = testWorld();
    w.countries[1].isPlayer = false;
    w.countries[2].isPlayer = false;
    w.tension = 100_000;
    const t = signTreaty(w, 1, 2, 'nonAggression', [{ kind: 'nonAggression' }], 730, null, null);
    days(w, 365);
    expect(w.treaties.includes(t)).toBe(true);
    expect(w.wars).toHaveLength(0);
    expect(w.log.some((e) => e.kind === 'treatyBroken')).toBe(false);
  });
});

describe('S4-10 兵器の輸出', () => {
  const node = TECH_NODES.find((n) => n.tree === 'infantry' && !n.start)!.key;
  function designWorld(): World {
    const w = testWorld();
    researchOf(w.countries[1]).done.push(node);
    b2(w).designs.push({
      id: 1,
      country: 1,
      name: 'ヴォルク 2 型',
      node,
      unit: 'infantry',
      alloc: {},
      readyTick: 0,
      stats: { soft: 9000 },
      weight: 0,
    });
    w.countries[2].stock.money = 10_000_000;
    return w;
  }

  it('図面を売る (1 回払い)。土台の研究がない国は作れない。買った図面は売れない', () => {
    const w = designWorld();
    days(w, 1, [
      cmd(2, {
        kind: 'propose',
        target: 1,
        template: 'blueprint',
        clauses: [
          { kind: 'blueprint', from: 1, design: 1 },
          { kind: 'payment', payer: 2, res: 'money', amount: 1_000_000 },
        ],
      }),
    ]);
    const id = diploOf(w).proposals[0].id;
    const m1 = w.countries[1].stock.money;
    expect(days(w, 1, [cmd(1, { kind: 'answerProposal', id, accept: true })])).toEqual([]);
    const copy = b2(w).designs.find((d) => d.country === 2)!;
    expect(copy.origin).toEqual({ country: 1, design: 1 });
    expect(copy.name).toContain('設計 国1');
    expect(w.countries[1].stock.money - m1).toBeGreaterThanOrEqual(1_000_000 - 500_000);
    const q = cmd(2, { kind: 'queueProduction', unitType: 'infantry', count: 1, model: `d${copy.id}` });
    expect(days(w, 1, [q])[0].reason).toContain('図面の土台');
    researchOf(w.countries[2]).done.push(node);
    expect(days(w, 1, [{ ...q, seq: seq++ }])).toEqual([]);
    const resell = days(w, 1, [
      cmd(2, {
        kind: 'propose',
        target: 1,
        template: 'blueprint',
        clauses: [{ kind: 'blueprint', from: 2, design: copy.id }],
      }),
    ]);
    expect(resell[0].reason).toContain('売ったり貸したりできない');
  });

  it('貸すのは同盟国だけ・期限つき。見本の試験は 7 日で 4 つの数', () => {
    const w = designWorld();
    const lease = cmd(2, {
      kind: 'propose',
      target: 1,
      template: 'blueprint',
      clauses: [{ kind: 'blueprint', from: 1, design: 1, lease: 30 }],
    });
    expect(days(w, 1, [lease])[0].reason).toContain('同盟国だけ');
    signTreaty(w, 1, 2, 'alliance', [{ kind: 'alliance' }], -1, null, null);
    days(w, 1, [{ ...lease, seq: seq++ }]);
    days(w, 1, [cmd(1, { kind: 'answerProposal', id: diploOf(w).proposals[0].id, accept: true })]);
    const copy = b2(w).designs.find((d) => d.country === 2)!;
    expect(copy.leaseUntil).toBeGreaterThan(w.tick);
    researchOf(w.countries[2]).done.push(node);
    days(w, 31);
    const r = days(w, 1, [
      cmd(2, { kind: 'queueProduction', unitType: 'infantry', count: 1, model: `d${copy.id}` }),
    ]);
    expect(r[0].reason).toContain('期限');
    // 見本
    const v = designWorld();
    expect(days(v, 1, [cmd(2, { kind: 'requestSample', design: 1 })])).toEqual([]);
    expect(designSample(v, 2, 1)).toBeNull();
    days(v, 7);
    expect(designSample(v, 2, 1)).toMatchObject({ soft: 9000 });
  });
});
