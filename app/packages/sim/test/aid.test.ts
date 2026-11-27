// 段階 5: 物資の援助 (レンドリース、S5-02) と義勇軍 (S5-03)。design/STAGE5_NEW_RULES.md 2・3 章の「済んだ形」
import { describe, expect, it } from 'vitest';
import { TERRAIN, aidTable as AT, unitTypeByKey } from '@game/data';
import {
  SITE,
  b2,
  buildingId,
  deserialize,
  serialize,
  stateHash,
  step,
  TICKS_PER_DAY,
  type CommandEnvelope,
  type Ship,
  type World,
} from '../src/index';
import { aidRoute, aiLoanScore, shipAidUnit, volunteerCap, volunteerBlock } from '../src/aid';
import { addRelation, relationOf } from '../src/diplomacy';
import { addUnit, country, hexAt, road, setWar, testWorld } from './helpers';

let seq = 1;
const cmd = (c: number, x: CommandEnvelope['cmd']): CommandEnvelope => ({ country: c, seq: seq++, cmd: x });
/** n 日進める (0 時から)。はじめの刻みに命令。捨てた理由を返す */
function days(w: World, n: number, first: CommandEnvelope[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < n * TICKS_PER_DAY; i++) out.push(...step(w, i === 0 ? first : []).rejected.map((r) => r.reason));
  return out;
}

/** 国 1 (列 0〜49)・国 2 (50〜99)・国 3 (100〜149)。1 と 2、2 と 3 が陸でとなり。倉庫の上限は大きめ */
function world3(): World {
  const w = testWorld({ cols: 6, split: 50 });
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 100; x < 150; x++) {
      const h = hexAt(w.map, x, y);
      hx.owner[h] = 3;
      hx.controller[h] = 3;
    }
  const c2 = hexAt(w.map, 75, 12);
  hx.site[w.countries[2].capital] = SITE.none;
  hx.site[c2] = SITE.capital;
  w.countries[2].capital = c2;
  const c3 = hexAt(w.map, 147, 12);
  hx.site[c3] = SITE.capital;
  w.countries.push(country(3, c3));
  for (const c of w.countries.slice(1)) {
    c.stock.money = 1_000_000_000;
    c.stock.iron = 1_000_000_000;
    c.stock.manpower = 1_000_000_000;
  }
  return w;
}
/** 毎日の帳簿が倉庫の上限を書き直しても、試験では大きいまま (援助の 1 日の上限 = 倉庫の 10%) */
function bigStore(w: World): void {
  for (const c of w.countries.slice(1)) c.ledger.storeCap = 10_000_000_000;
}
function friends(w: World, a: number, b: number, v = 60): void {
  addRelation(w, a, b, v * 1000);
}

describe('S5-02 物資の援助', () => {
  it('陸の道で鉄 100/日: 相手 +100・送る国 −100・運ぶ費用 お金 −15 (値打ち 300 の 5%)', () => {
    const w = world3();
    friends(w, 1, 2);
    road(w, w.countries[1].capital, 0, 73, 2); // 首都と首都を鉄道で (道なしは 1 日 30 まで)
    expect(aidRoute(w, 1, 2)).toMatchObject({ kind: 'land', cap: 240_000 });
    days(w, 1, [cmd(1, { kind: 'sendAid', to: 2, res: 'iron', amount: 100, days: 30 })]);
    bigStore(w);
    const a = { iron: w.countries[1].stock.iron, money: w.countries[1].stock.money };
    const b = w.countries[2].stock.iron;
    // 次の 0 時に 1 日分 (国の 1 日の帳簿は援助と別の刻みに動くので、0 時の前後だけ比べる)
    for (let i = 0; i < TICKS_PER_DAY; i++) {
      bigStore(w);
      step(w);
    }
    expect(w.countries[2].stock.iron - b).toBe(100_000);
    expect(a.iron - w.countries[1].stock.iron).toBe(100_000);
    expect(w.aid!.day!.out[1].fee).toBe(15_000);
    expect(w.aid!.day!.in[2].iron).toBe(100_000);
    // 受けた国 → 送った国の関係が上がる (値打ち 300 は 100 以上なので +0.2/日)
    expect(relationOf(w, 1, 2)).toBeGreaterThan(60_000);
  });

  it('お金は道なしで届く (1 日の入りの 50% まで)・関係が 0 未満・受けない設定・戦争中は送れない', () => {
    const w = world3();
    friends(w, 1, 2);
    w.countries[1].ledger.in.money = 1_000_000; // 1 日の入り 1000
    const rej = days(w, 1, [cmd(1, { kind: 'sendAid', to: 2, res: 'money', amount: 2000, days: 0 })]);
    expect(rej).toEqual([]);
    // 上限 500 / 日 → 1 回の 2000 は 4 日で届ききる
    expect(w.aid!.flows.length).toBe(1);
    expect(days(w, 1, [cmd(1, { kind: 'sendAid', to: 3, res: 'iron', amount: 10, days: 0 })])).toContain('相手は関係 50 以上と同盟国からだけ受ける');
    days(w, 1, [cmd(2, { kind: 'setAidAccept', mode: 'none' })]);
    expect(days(w, 1, [cmd(1, { kind: 'sendAid', to: 2, res: 'iron', amount: 10, days: 0 })])).toContain('相手は援助を受けない設定');
    expect(days(w, 1, [cmd(1, { kind: 'sendAid', to: 2, res: 'lumen', amount: 10, days: 0 })])[0]).toMatch(/送れない/);
    setWar(w, 1, 3);
    w.countries[2].stock.iron = 0;
    days(w, 1, [cmd(3, { kind: 'setAidAccept', mode: 'all' })]);
    expect(days(w, 1, [cmd(1, { kind: 'sendAid', to: 3, res: 'iron', amount: 10, days: 0 })])).toContain('戦争している相手には送れない');
  });

  it('海の線: 相手の敵の潜水艦で細り、切れると止まって送る国に残る', () => {
    const w = seaWorld();
    friends(w, 1, 2);
    const r0 = aidRoute(w, 1, 2);
    expect(r0.kind).toBe('sea');
    expect(r0.strength).toBe(1000);
    // 国 2 と戦争している国 3 の潜水艦 1 隻で半分 (送る国 1 は国 3 と戦争していない)
    setWar(w, 2, 3);
    const mid = hexAt(w.map, 50, 12);
    // 制海 (S6-01) を保つ: 線から離れた同じ区画の海に国 2 の戦艦 2 (線の太さを艦 1 隻ごとの決まりだけで見る。制海権のまとめのとき足した)
    ship(w, 2, 'battleship', hexAt(w.map, 55, 22));
    ship(w, 2, 'battleship', hexAt(w.map, 55, 22));
    const sub = ship(w, 3, 'submarine', mid);
    w.tick += TICKS_PER_DAY; // 道は 1 日ごとに作り直す
    const r1 = aidRoute(w, 1, 2);
    expect(r1.strength).toBe(500);
    expect(r1.cap).toBe(Math.floor((AT.seaPerDay * 1000 * 500) / 1000));
    ship(w, 3, 'submarine', sub.hex);
    w.tick += TICKS_PER_DAY;
    expect(aidRoute(w, 1, 2).cap).toBe(0);
    // 切れている間は送らない
    while (w.tick % TICKS_PER_DAY) w.tick++;
    const before = w.countries[1].stock.iron;
    days(w, 2, [cmd(1, { kind: 'sendAid', to: 2, res: 'iron', amount: 10, days: 30 })]);
    expect(w.countries[1].stock.iron).toBe(before);
  });

  it('貸す: 期限のあと 1.1 倍を 30 日で返す (賠償の条項)。コンピューターは点で答える', () => {
    const w = world3();
    friends(w, 1, 2);
    w.countries[2].isPlayer = false; // コンピューターが答える
    days(w, 1, [cmd(1, { kind: 'offerLoan', to: 2, res: 'money', amount: 600, days: 90, repay: 'money' })]);
    // 点 = 関係 60 + 0 − 660 ÷ 1000 = 60 > 0 → 受ける
    const loan = w.aid!.loans[0];
    expect(loan.state).toBe('active');
    expect(loan.repay).toBe(660_000);
    expect(aiLoanScore(w, loan)).toBe(60);
    const lender0 = w.countries[1].stock.money;
    days(w, 91);
    const t = w.treaties.find((x) => x.template === 'loan');
    expect(t).toBeDefined();
    expect(t!.clauses[0]).toMatchObject({ kind: 'reparation', payer: 2, payee: 1, res: 'money', perDay: 22_000 });
    days(w, 31);
    // 貸した 600 を送り、30 日で 660 戻る
    expect(w.countries[1].stock.money - lender0).toBeGreaterThanOrEqual(660_000 - 600_000 - 1000);
    expect(w.treaties.some((x) => x.template === 'loan')).toBe(false);
  });

  it('部隊の援助: 相手の首都に相手の部隊で出る (兵員は相手)。30 日兵員が足りなければ送る国の部隊で戻る', () => {
    const w = world3();
    friends(w, 1, 2);
    expect(days(w, 1, [cmd(1, { kind: 'queueProduction', unitType: 'infantry', count: 5, deliverTo: 2 })])).toContain(`部隊の援助は 1 か月に ${AT.unitsPerMonth} つまで (相手ごと)`);
    expect(days(w, 1, [cmd(1, { kind: 'queueProduction', unitType: 'destroyer', count: 1, deliverTo: 2 })])).toContain('援助で送れる部隊は陸の師団・旅団だけ');
    expect(days(w, 1, [cmd(1, { kind: 'queueProduction', unitType: 'infantry', count: 2, deliverTo: 2 })])).toEqual([]);
    expect(w.prodJobs[0].deliverTo).toBe(2);
    const inf = unitTypeByKey.infantry;
    const mp1 = w.countries[1].stock.manpower, mp2 = w.countries[2].stock.manpower;
    shipAidUnit(w, 1, 2, inf.id, undefined);
    expect([...w.units.values()].length).toBe(0); // 着くまで地図に出ない
    days(w, AT.landDays + 1);
    const u = [...w.units.values()].find((x) => x.type === inf.id)!;
    expect(u.country).toBe(2);
    expect(u.hex).toBe(w.countries[2].capital);
    // 兵員は相手が払う (毎日の人口の動きがあるので、1 部隊分だけ減ったのを幅で見る)
    expect(mp2 - w.countries[2].stock.manpower).toBeGreaterThan(inf.manpower * 900);
    expect(Math.abs(mp1 - w.countries[1].stock.manpower)).toBeLessThan(inf.manpower * 500);
    // 兵員が足りない
    w.countries[2].stock.manpower = 0;
    shipAidUnit(w, 1, 2, inf.id, undefined);
    days(w, AT.landDays + 5);
    expect([...w.units.values()].filter((x) => x.country === 1).length).toBe(0);
    days(w, AT.unitWaitDays);
    const back = [...w.units.values()].find((x) => x.country === 1)!;
    expect(back.hex).toBe(w.countries[1].capital);
  });
});

describe('S5-03 義勇軍', () => {
  it('上限: 陸 45 の国は 4 まで (最低 1・最大 8)', () => {
    const w = world3();
    for (let k = 0; k < 45; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 5 + (k % 20), 2 + Math.floor(k / 20)));
    expect(volunteerCap(w, 1)).toBe(4);
    const w2 = world3();
    expect(volunteerCap(w2, 1)).toBe(1);
  });

  it('送って 10 日で B の首都に B の部隊として出る。A は動かせず B が動かす。A と C は戦争にならない。B の講和で戻る', () => {
    const w = world3();
    setWar(w, 2, 3);
    friends(w, 1, 2, 40);
    w.tension = 10_000; // 立憲君主制の義勇の線 20 に届かない
    const a1 = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    expect(volunteerBlock(w, 1, 2)).toMatch(/緊張度/);
    w.tension = 25_000;
    expect(volunteerBlock(w, 1, 2)).toBeNull();
    const t0 = w.tension;
    expect(days(w, 1, [cmd(1, { kind: 'sendVolunteers', to: 2, units: [a1.id] })])).toEqual([]);
    expect(w.units.has(a1.id)).toBe(false);
    expect(w.tension).toBeGreaterThanOrEqual(t0 + 500 - 100); // +0.5 (平和の毎日の上げ下げは小さい)
    days(w, AT.volunteer.landDays);
    const u = w.units.get(a1.id)!;
    expect(u.country).toBe(2);
    expect(u.volunteer).toEqual({ owner: 1, host: 2 });
    expect(u.hex).toBe(w.countries[2].capital);
    expect(w.countries[1].atWarWith).toEqual([]);
    const target = hexAt(w.map, 80, 12);
    expect(days(w, 1, [cmd(1, { kind: 'move', unitIds: [u.id], target })]).length).toBe(1);
    expect(days(w, 1, [cmd(2, { kind: 'move', unitIds: [u.id], target })])).toEqual([]);
    // 講和 (B に戦争がなくなる) で自動で戻る → 10 日で A の首都に A の部隊
    w.countries[2].atWarWith = [];
    w.countries[3].atWarWith = [];
    w.wars = [];
    days(w, 1);
    expect(w.units.has(a1.id)).toBe(false);
    days(w, AT.volunteer.landDays);
    const back = w.units.get(a1.id)!;
    expect(back.country).toBe(1);
    expect(back.volunteer).toBeUndefined();
  });

  it('A が C に宣戦すると、その場で A のふつうの部隊になる。A の維持のお金に入る', () => {
    const w = world3();
    setWar(w, 2, 3);
    friends(w, 1, 2, 40);
    w.tension = 50_000;
    const a1 = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    days(w, 1 + AT.volunteer.landDays, [cmd(1, { kind: 'sendVolunteers', to: 2, units: [a1.id] })]);
    expect(w.units.get(a1.id)!.volunteer?.owner).toBe(1);
    w.countries[1].atWarWith = [3];
    w.countries[3].atWarWith = [1, 2];
    days(w, 1);
    const u = w.units.get(a1.id)!;
    expect(u.country).toBe(1);
    expect(u.volunteer).toBeUndefined();
  });

  it('指紋: 同じ命令で同じ。援助を使わない世界には aid がない。保存の前後で同じ', () => {
    const run = (use: boolean) => {
      const w = world3();
      friends(w, 1, 2);
      days(w, 3, use ? [cmd(1, { kind: 'sendAid', to: 2, res: 'iron', amount: 5, days: 30 })] : []);
      return w;
    };
    expect(stateHash(run(true))).toBe(stateHash(run(true)));
    const plain = run(false);
    expect(plain.aid).toBeUndefined();
    const used = run(true);
    const back = deserialize(serialize(used));
    expect(stateHash(back)).toBe(stateHash(used));
    expect(back.aid!.flows.length).toBe(1);
  });
});

describe('S5-02・S5-03 コンピューターの国', () => {
  it('同盟好き 6 以上の国は、関係 50 以上の戦争中の国へ余った資源をあげ、週に 1 回 義勇軍を上限の半分送る', () => {
    const w = world3();
    const me = w.countries[1];
    me.key = 'dravets'; // 同盟好き 8・攻めっ気 3・経済好き 3 (世界づくり部の nation_profiles)
    me.isPlayer = false;
    me.noWarUntil = { 2: 1e9, 3: 1e9 }; // 試験の間はコンピューターが自分から宣戦しない
    setWar(w, 2, 3);
    friends(w, 1, 2, 60);
    addRelation(w, 1, 3, -30_000);
    w.tension = 40_000;
    me.stock.iron = 9_000_000;
    for (let k = 0; k < 30; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 5 + (k % 20), 2 + Math.floor(k / 20)));
    const iron2 = w.countries[2].stock.iron;
    for (let i = 0; i < 8 * TICKS_PER_DAY; i++) {
      bigStore(w);
      w.countries[1].ledger.storeCap = 10_000_000; // 倉庫の 60% = 6000 を超えた 3000 が余り
      step(w);
    }
    expect(w.countries[2].stock.iron).toBeGreaterThan(iron2);
    // 義勇軍: 陸 30 → 上限 3、その半分 (切り上げ) = 2 まで (待機している部隊から。コンピューターの作戦で動いている部隊は送らない)
    const out = [...w.units.values()].filter((u) => u.volunteer?.owner === 1).length + (w.aid?.vols.filter((v) => v.owner === 1).length ?? 0);
    expect(out).toBeGreaterThanOrEqual(1);
    expect(out).toBeLessThanOrEqual(2);
    expect(w.countries[1].atWarWith).toEqual([]);
  });
});

/** 国 1 (列 0〜29) と国 2 (列 70〜94) のあいだが海 (列 30〜69 と 95〜99)。港 (29, 12) と (70, 12) */
function seaWorld(): World {
  const w = world3();
  const hx = w.map.hex;
  for (let y = 0; y < w.map.height; y++)
    for (let x = 0; x < 150; x++) {
      const h = hexAt(w.map, x, y);
      if ((x >= 30 && x < 70) || (x >= 95 && x < 100) || x >= 145) {
        hx.terrain[h] = TERRAIN.deepSea;
        hx.owner[h] = 0;
        hx.controller[h] = 0;
      } else if (x >= 70 && x < 100) {
        hx.owner[h] = 2;
        hx.controller[h] = 2;
      }
    }
  for (const [x, y] of [
    [29, 12],
    [70, 12],
  ]) {
    hx.site[hexAt(w.map, x, y)] = SITE.town;
    hx.building[hexAt(w.map, x, y)] = buildingId('port');
  }
  return w;
}
function ship(w: World, c: number, key: string, hex: number): Ship {
  const s = b2(w);
  const x: Ship = {
    id: s.nextId++,
    country: c,
    type: unitTypeByKey[key].id,
    hex,
    strength: 100000,
    order: { kind: 'idle' },
    path: [],
    moveProgress: 0,
    retreating: false,
    chasedUntil: -1,
    cargo: [],
    exp: 100,
  };
  s.ships.push(x);
  return x;
}
