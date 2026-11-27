// 国の歩み (方針の木、S5-01、STAGE5_NEW_RULES 1 章)。日数・順番・葉・政治の幹・効き目・コンピューターの国・指紋と保存
import { describe, expect, it } from 'vitest';
import { unitTypeByKey, worldNations, worldProfiles } from '@game/data';
import {
  POLICY_BY_KEY,
  POLICY_NODES,
  RULES_VERSION,
  TICKS_PER_DAY,
  aiNextPolicy,
  applyCommands,
  canColonize,
  cannotPolicy,
  deserialize,
  economyDay,
  govMul,
  govOrgCapBonus,
  jobDef,
  orderChangeGov,
  orderSellResource,
  orderStartPolicy,
  policyActive,
  policyBorderFort,
  policyDays,
  policyEffect,
  policyLandDefense,
  policyOf,
  policyOnDeclareWar,
  policyTick,
  policyView,
  relationOf,
  serialize,
  stateHash,
  techEffect,
  type Command,
  type Rejection,
  type World,
} from '../src/index';
import { country, hexAt, setWar, testWorld } from './helpers';

const DAY = TICKS_PER_DAY;
/** 刻みを n 進める (国の歩みだけ) */
const run = (w: World, n: number) => {
  for (let k = 0; k < n; k++) {
    w.tick++;
    policyTick(w);
  }
};
/** 命令を 1 つ出す。断られた理由 (通れば undefined) */
function cmd(w: World, c: number, command: Record<string, unknown>): string | undefined {
  const out: Rejection[] = [];
  applyCommands(w, [{ country: c, seq: 1, cmd: command as unknown as Command }], out);
  return out[0]?.reason;
}
/** 国 c に節を済みにする (効き目の試験用) */
const give = (w: World, c: number, ...keys: string[]) => {
  const p = policyOf(w.countries[c]);
  p.done.push(...keys);
};

describe('S5-01 国の歩み: 日数と順番', () => {
  it('表の節は 46 (幹 5 本 × 5 + 政治 7 つ × 3)。日数は 20・30・45・60', () => {
    expect(POLICY_NODES.length).toBe(46);
    const w = testWorld();
    const c = w.countries[1];
    expect(['landSurvey', 'frontierRoads', 'frontierGuard', 'wideRealm'].map((k) => policyDays(c, POLICY_BY_KEY.get(k)!))).toEqual([20, 30, 45, 60]);
  });
  it('段 1 は 20 日 = 480 刻みで済む (479 刻みではまだ)', () => {
    const w = testWorld();
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'landSurvey' })).toBeUndefined();
    run(w, 479);
    expect(w.countries[1].policy).toMatchObject({ doing: 'landSurvey', progress: 479, done: [] });
    run(w, 1);
    expect(w.countries[1].policy).toMatchObject({ doing: null, progress: 0, done: ['landSurvey'] });
    expect(w.log.at(-1)).toMatchObject({ kind: 'policy', countries: [1] });
  });
  it('政治で早い幹は × 0.75: 独裁制の工場の段 1 は 15 日 = 360 刻み (切り上げ: 30 → 23・45 → 34・60 → 45)', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.gov = 'dictatorship';
    expect(['workPlanning', 'stockSharing', 'mobilizePrep', 'civicLife'].map((k) => policyDays(c, POLICY_BY_KEY.get(k)!))).toEqual([15, 23, 34, 45]);
    orderStartPolicy(w, 1, 'workPlanning');
    run(w, 359);
    expect(c.policy!.done).toEqual([]);
    run(w, 1);
    expect(c.policy!.done).toEqual(['workPlanning']);
    // 早くない幹は 20 日のまま
    expect(policyDays(c, POLICY_BY_KEY.get('landSurvey')!)).toBe(20);
  });
  it('前の節が済まないと選べない。同時に進めるのは 1 つ。やめると進みは捨てる', () => {
    const w = testWorld();
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'frontierRoads' })).toContain('境の測量');
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'nope' })).toBe('方針の節がない');
    expect(cmd(w, 1, { kind: 'cancelPolicy' })).toBe('進めている方針がない');
    cmd(w, 1, { kind: 'startPolicy', key: 'landSurvey' });
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'schools' })).toContain('ほかの方針を進めている');
    run(w, 100);
    expect(cmd(w, 1, { kind: 'cancelPolicy' })).toBeUndefined();
    expect(w.countries[1].policy).toMatchObject({ doing: null, progress: 0, done: [] });
    cmd(w, 1, { kind: 'startPolicy', key: 'landSurvey' });
    expect(w.countries[1].policy!.progress).toBe(0);
    run(w, 20 * DAY);
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'landSurvey' })).toBe('もう済んでいる');
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'frontierRoads' })).toBeUndefined();
  });
});

describe('S5-01 葉 (2 つから 1 つ) と選び直し', () => {
  const withLeaf = () => {
    const w = testWorld();
    give(w, 1, 'landSurvey', 'frontierRoads', 'frontierGuard');
    orderStartPolicy(w, 1, 'wideRealm');
    run(w, 60 * DAY);
    return w;
  };
  it('葉を 1 つ選ぶと、もう片方は選べない。葉を選んだ記録は朝刊の種類 policyLeaf', () => {
    const w = withLeaf();
    expect(w.countries[1].policy!.done).toContain('wideRealm');
    expect(w.log.at(-1)).toMatchObject({ kind: 'policyLeaf' });
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'firmRealm' })).toContain('広い国');
    // 進めている途中の葉があるときも、もう片方は選べない
    const w2 = testWorld();
    give(w2, 1, 'landSurvey', 'frontierRoads', 'frontierGuard');
    orderStartPolicy(w2, 1, 'wideRealm');
    expect(cannotPolicy(w2, w2.countries[1], 'firmRealm')).toContain('広い国');
  });
  it('選び直せるのは政変のあいだだけ (ユーザー 11/16)。選び直すと前の葉の効き目と進みは捨て、60 日かけてまた進める', () => {
    const w = withLeaf();
    const c = w.countries[1];
    expect(policyEffect(c, 'colonizePerDay')).toBe(3000); // 境の測量 +1・広い国 +2
    expect(cmd(w, 1, { kind: 'repickPolicy', trunk: 'land' })).toBe('葉を選び直せるのは政変のあいだだけ');
    expect(orderChangeGov(w, 1, 'democracy')).toBeNull();
    expect(policyView(w, 1).canRepick).toBe(true);
    expect(cmd(w, 1, { kind: 'repickPolicy', trunk: 'sea' })).toBe('この幹の葉はまだ選んでいない');
    expect(cmd(w, 1, { kind: 'repickPolicy', trunk: 'land' })).toBeUndefined();
    expect(c.policy!.done).not.toContain('wideRealm');
    expect(policyEffect(c, 'colonizePerDay')).toBe(1000);
    expect(policyEffect(c, 'tax')).toBe(0);
    // どちらの葉もまた選べる。もう片方を選ぶ
    expect(cannotPolicy(w, c, 'wideRealm')).toBeNull();
    expect(cmd(w, 1, { kind: 'startPolicy', key: 'firmRealm' })).toBeUndefined();
    run(w, 60 * DAY - 1);
    expect(c.policy!.done).not.toContain('firmRealm');
    run(w, 1);
    expect(c.policy!.done).toContain('firmRealm');
    expect(policyEffect(c, 'stability')).toBe(5000);
  });
  it('中立の誓い: 独裁制は選べない。自分から宣戦すると効き目が消え、安定度 −20', () => {
    const w = testWorld();
    const c = w.countries[1];
    give(w, 1, 'envoys', 'pactFirst', 'aidDesk');
    c.gov = 'dictatorship';
    expect(cannotPolicy(w, c, 'neutralOath')).toContain('独裁制');
    c.gov = 'constitutional';
    orderStartPolicy(w, 1, 'neutralOath');
    run(w, 45 * DAY); // 立憲君主制は「まじわり」が早い (60 → 45 日)
    expect(c.policy!.done).toContain('neutralOath');
    expect(policyEffect(c, 'stability')).toBe(10000);
    expect(policyEffect(c, 'aiWarTarget')).toBe(-20000);
    c.stability = 70;
    policyOnDeclareWar(w, 1);
    expect(c.stability).toBe(50);
    expect(policyEffect(c, 'stability')).toBe(0);
    expect(policyEffect(c, 'aiWarTarget')).toBe(0);
    expect(policyView(w, 1).nodes.find((n) => n.key === 'neutralOath')!.state).toBe('stopped');
    policyOnDeclareWar(w, 1); // 2 回目は何も起きない
    expect(c.stability).toBe(50);
  });
  it('戦時の生産: 民主制は世界の緊張度 40 以上のときだけ始められる (ほかの政治はいつでも)', () => {
    const w = testWorld();
    const c = w.countries[1];
    give(w, 1, 'workPlanning', 'stockSharing', 'mobilizePrep');
    c.gov = 'democracy';
    w.tension = 39_999;
    expect(cannotPolicy(w, c, 'warOutput')).toContain('緊張度 40');
    w.tension = 40_000;
    expect(cannotPolicy(w, c, 'warOutput')).toBeNull();
    c.gov = 'council';
    w.tension = 0;
    expect(cannotPolicy(w, c, 'warOutput')).toBeNull();
  });
});

describe('S5-01 政治の幹', () => {
  it('その政治の国だけが進められる。日数は 30・45・60', () => {
    const w = testWorld();
    const c = w.countries[1]; // 立憲君主制
    expect(cannotPolicy(w, c, 'electionPledge')).toContain('民主制');
    expect(cannotPolicy(w, c, 'royalRites')).toBeNull();
    expect(['royalRites', 'guardTradition', 'royalDiplomacy'].map((k) => policyDays(c, POLICY_BY_KEY.get(k)!))).toEqual([30, 45, 60]);
    // 画面には、いまの政治の 3 節だけ出る
    expect(policyView(w, 1).nodes.filter((n) => n.trunk === 'gov').map((n) => n.key)).toEqual(['royalRites', 'guardTradition', 'royalDiplomacy']);
  });
  it('政変で政治の幹の効き目が止まり、同じ政治に戻すと戻る (済んだ記録は残る)', () => {
    const w = testWorld();
    const c = w.countries[1];
    orderStartPolicy(w, 1, 'royalRites');
    run(w, 30 * DAY);
    orderStartPolicy(w, 1, 'guardTradition');
    run(w, 45 * DAY);
    expect(c.policy!.done).toEqual(['royalRites', 'guardTradition']);
    expect(policyEffect(c, 'stability')).toBe(5000);
    expect(govOrgCapBonus(c)).toBe(5000 + 5000); // 立憲君主制 +5 と 近衛の伝統 +5
    c.gov = 'democracy';
    expect(policyEffect(c, 'stability')).toBe(0);
    expect(policyEffect(c, 'orgCap')).toBe(0);
    expect(policyActive(c, POLICY_BY_KEY.get('royalRites')!)).toBe(false);
    expect(c.policy!.done).toEqual(['royalRites', 'guardTradition']);
    expect(policyView(w, 1).nodes.find((n) => n.key === 'royalRites')!.state).toBe('stopped');
    c.gov = 'constitutional';
    expect(policyEffect(c, 'stability')).toBe(5000);
    expect(policyView(w, 1).nodes.find((n) => n.key === 'royalRites')!.state).toBe('done');
  });
  it('政変の命令で、進めている政治の幹の節は取りやめる。政変のあいだは政治の幹を始められない (ほかの幹は進む)', () => {
    const w = testWorld();
    const c = w.countries[1];
    orderStartPolicy(w, 1, 'royalRites');
    run(w, 100);
    orderChangeGov(w, 1, 'democracy');
    expect(c.policy).toMatchObject({ doing: null, progress: 0 });
    expect(cannotPolicy(w, c, 'royalRites')).toContain('政変のあいだ');
    expect(orderStartPolicy(w, 1, 'landSurvey')).toBeNull();
    run(w, 20 * DAY);
    expect(c.policy!.done).toEqual(['landSurvey']);
  });
});

describe('S5-01 効き目が sim に入る', () => {
  it('研究の効き目に足される (割合は足してからかける): 建設の速さ・研究・軍需・お金', () => {
    const w = testWorld();
    const c = w.countries[1];
    const before = { speed: govMul(c, 'buildSpeed'), research: govMul(c, 'research'), arms: govMul(c, 'arms') };
    give(w, 1, 'workPlanning', 'stockSharing', 'mobilizePrep', 'schools', 'labLinks');
    expect(techEffect(c, 'buildSpeed')).toBe(50);
    expect(govMul(c, 'buildSpeed')).toBe(before.speed + 50);
    expect(govMul(c, 'research')).toBe(before.research + 70);
    expect(govMul(c, 'arms')).toBe(before.arms + 50);
    c.gov = 'dictatorship';
    const money = govMul(c, 'money');
    give(w, 1, 'leaderCall', 'publicityBureau', 'fullMobilize');
    expect(govMul(c, 'money')).toBe(money - 50); // 総動員: お金 −5%
    expect(techEffect(c, 'manpower')).toBe(50 + 150);
  });
  it('倉庫の上限 +20% (資源の配分)・開拓の費用 −10% と 1 日の上限 +1 (境の測量)', () => {
    const w = testWorld();
    w.logistics = true;
    const c = w.countries[1];
    c.stock.money = 100_000_000;
    economyDay(w, 1);
    const cap = c.ledger.storeCap;
    const free = hexAt(w.map, 40, 10);
    const cost = canColonize(w, 1, free).cost.money;
    give(w, 1, 'workPlanning', 'stockSharing', 'landSurvey');
    economyDay(w, 1);
    expect(c.ledger.storeCap).toBe(Math.floor((cap * 1200) / 1000));
    expect(canColonize(w, 1, free).cost.money).toBe(Math.floor((cost * 900) / 1000));
    expect(policyEffect(c, 'colonizePerDay')).toBe(1000);
  });
  it('資源を売る値段 +15% (商人の組合。商業共和制の国だけ)', () => {
    const sell = (gov: string) => {
      const w = testWorld();
      w.logistics = true;
      const c = w.countries[1];
      economyDay(w, 1);
      c.gov = gov;
      give(w, 1, 'merchantGuild');
      c.stock.iron = 1_000_000;
      const m0 = c.stock.money ?? 0;
      expect(orderSellResource(w, 1, 'iron', 10)).toBeNull();
      return (c.stock.money ?? 0) - m0;
    };
    const base = sell('constitutional'); // ほかの政治では止まっている
    expect(base).toBeGreaterThan(0);
    // 商業共和制そのものの売値 +25% (S5-06、政治の表) に、商人の組合の +15% が重なる
    expect(sell('mercantile')).toBe(Math.floor((Math.floor((base * 1250) / 1000) * 1150) / 1000));
  });
  it('辺境の守備: 首都から 30 マス以上離れた自国のマスだけ守り +10%。市民の守り: 相手が先に宣戦した戦争のあいだだけ +5%', () => {
    const w = testWorld({ cols: 4, split: 60 });
    const c = w.countries[1];
    give(w, 1, 'landSurvey', 'frontierRoads', 'frontierGuard');
    const near = hexAt(w.map, 10, 12);
    const far = hexAt(w.map, 40, 12);
    expect(policyLandDefense(w, c, near)).toBe(0);
    expect(policyLandDefense(w, c, far)).toBe(100);
    expect(policyLandDefense(w, c, hexAt(w.map, 70, 12))).toBe(0); // 相手の国のマス
    c.gov = 'democracy';
    give(w, 1, 'electionPledge', 'openDebate', 'citizenGuard');
    expect(policyLandDefense(w, c, near)).toBe(0);
    setWar(w, 1, 2); // 国 1 から宣戦した戦争
    w.wars.push({ a: 1, b: 2, startTick: 0, checkTick: 0, aHexesAtCheck: 0, bHexesAtCheck: 0 });
    expect(policyLandDefense(w, c, near)).toBe(0);
    w.wars[w.wars.length - 1] = { ...w.wars.at(-1)!, a: 2, b: 1 }; // 相手が先に宣戦した
    expect(policyLandDefense(w, c, near)).toBe(50);
    expect(policyLandDefense(w, c, far)).toBe(150);
  });
  it('固い国: 国境から 3 マス以内の防御物だけ進み +50%', () => {
    const w = testWorld({ split: 40 });
    give(w, 1, 'landSurvey', 'frontierRoads', 'frontierGuard', 'firmRealm');
    expect(policyBorderFort(w, 1, hexAt(w.map, 37, 12))).toBe(500);
    expect(policyBorderFort(w, 1, hexAt(w.map, 30, 12))).toBe(0);
    expect(policyBorderFort(w, 2, hexAt(w.map, 41, 12))).toBe(0); // 持っていない国
  });
  it('沿岸の海軍: 駆逐艦の生産点 −15% (戦艦はそのまま)。外洋の海軍: 戦艦 −10%', () => {
    const w = testWorld();
    const job = (key: string) => ({ id: 900, country: 1, unitType: unitTypeByKey[key].id, progress: 0 }) as never;
    const d0 = jobDef(w, job('destroyer')).production;
    const b0 = jobDef(w, job('battleship')).production;
    give(w, 1, 'harborWorks', 'convoyGuard', 'yardPlanning', 'coastNavy');
    expect(jobDef(w, job('destroyer')).production).toBe(Math.floor((d0 * 850) / 1000));
    expect(jobDef(w, job('battleship')).production).toBe(b0);
    const c0 = jobDef(testWorld(), job('convoy')).production;
    expect(jobDef(w, job('convoy')).production).toBe(Math.floor((c0 * 800) / 1000));
  });
});

describe('S5-01 まじわりの幹とコンピューターの国の宣戦', () => {
  it('使節の派遣: 済んだ日に全部の国と関係 +5 (1 回)', () => {
    const w = testWorld();
    orderStartPolicy(w, 1, 'envoys');
    run(w, 15 * DAY); // 立憲君主制は「まじわり」が早い (20 → 15 日)
    expect(w.countries[1].policy!.done).toEqual(['envoys']);
    expect(relationOf(w, 1, 2)).toBe(5000);
    run(w, 10 * DAY);
    expect(relationOf(w, 1, 2)).toBe(5000); // 毎日の +0.02 は外交の 1 日 (diploDay) で入る
    expect(policyEffect(w.countries[1], 'relPeaceDaily')).toBe(20);
  });
  it('数だけ持っている効き目 (援助・義勇軍・艦の航続はまだ sim にない): 値は読める', () => {
    const w = testWorld();
    give(w, 1, 'envoys', 'pactFirst', 'aidDesk', 'blocLeader', 'harborWorks', 'convoyGuard', 'yardPlanning', 'oceanNavy');
    const c = w.countries[1];
    expect(policyEffect(c, 'aidFee')).toBe(-500);
    expect(policyEffect(c, 'volunteerCap')).toBe(2000);
    expect(policyEffect(c, 'aidAllyCap')).toBe(1000);
    expect(policyEffect(c, 'shipRange')).toBe(200);
    expect(policyEffect(c, 'allianceRelCap')).toBe(10000);
    expect(policyEffect(c, 'councilVote')).toBe(100);
  });
});

/** 世界づくり部の 24 か国をコンピューターの国として置く (性格は nation_profiles) */
function world24(): World {
  const w = testWorld();
  w.countries.length = 1;
  for (const n of worldNations) {
    const c = country(n.id, hexAt(w.map, 2 + (n.id % 40), 5 + (n.id % 30)));
    const p = worldProfiles.find((x) => x.key === n.key) as unknown as { persona: { aggression: number; caution: number } };
    w.countries[n.id] = { ...c, key: n.key, name: n.name, gov: n.gov, isPlayer: false, personality: { aggression: p.persona.aggression, caution: p.persona.caution } };
  }
  return w;
}

describe('S5-01 コンピューターの国', () => {
  it('はじめの 1 年は土地の幹から (攻めっ気 + 3 + 5)。済むとすぐ次を選ぶ', () => {
    const w = world24();
    expect(aiNextPolicy(w, 1)).toBe('landSurvey');
    run(w, DAY); // 1 日の区切りで選ぶ
    expect(w.countries[1].policy!.doing).toBe('landSurvey');
    const need = policyDays(w.countries[1], POLICY_BY_KEY.get('landSurvey')!) * DAY;
    run(w, need);
    expect(w.countries[1].policy!.done).toEqual(['landSurvey']);
    expect(w.countries[1].policy!.doing).toBe('frontierRoads'); // その刻みに次を選んでいる
  });
  it('同じ世界・同じ進め方で、24 か国の 1 年目の済んだ節と指紋が同じ。どの国も 5 節以上済む', () => {
    const once = () => {
      const w = world24();
      run(w, 365 * DAY);
      return w;
    };
    const a = once();
    const b = once();
    const doneOf = (w: World) => w.countries.slice(1).map((c) => c.policy?.done.join(',') ?? '');
    expect(doneOf(a)).toEqual(doneOf(b));
    expect(stateHash(a)).toBe(stateHash(b));
    expect(a.countries.length).toBe(25);
    for (const c of a.countries.slice(1)) expect(c.policy!.done.length, c.name).toBeGreaterThanOrEqual(5);
    // 性格で選ぶ葉が分かれる (全部の国が同じ葉ではない)
    const leaves = new Set(a.countries.slice(1).flatMap((c) => c.policy!.done.filter((k) => POLICY_BY_KEY.get(k)!.fork)));
    expect(leaves.size).toBeGreaterThanOrEqual(2);
  });
  it('遊ぶ人の国は自動では選ばない', () => {
    const w = testWorld();
    run(w, 30 * DAY);
    expect(w.countries[1].policy).toBeUndefined();
  });
});

describe('S5-01 指紋・保存・見るだけの関数', () => {
  it('使っていない世界の指紋は変わらない (見るだけでは状態を作らない)。使うと変わり、保存して読むと同じ', () => {
    const w = testWorld();
    const h0 = stateHash(w);
    const v = policyView(w, 1);
    expect(v).toMatchObject({ doing: null, idle: true, doneCount: 0, total: 28 });
    expect(w.countries[1].policy).toBeUndefined();
    expect(stateHash(w)).toBe(h0);
    orderStartPolicy(w, 1, 'landSurvey');
    const h1 = stateHash(w);
    expect(h1).not.toBe(h0);
    run(w, 5);
    const back = deserialize(serialize(w));
    expect(back.countries[1].policy).toEqual({ doing: 'landSurvey', progress: 5, done: [] });
    expect(stateHash(back)).toBe(stateHash(w));
    expect(policyView(back, 1)).toMatchObject({ doing: 'landSurvey', progress: 5, need: 480, daysLeft: 20, idle: false });
  });
  it('ルールの版は 13 以上', () => {
    expect(RULES_VERSION).toBeGreaterThanOrEqual(13);
  });
});
