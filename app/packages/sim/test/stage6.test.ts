// 段階 6 の外交と軍事 (design/STAGE6_DIPLO_MILITARY.md の「済んだ形」): 最後通牒・奇襲・最後の総動員・従属国 (傀儡・保護国)・平和の合同
import { describe, expect, it } from 'vitest';
import { mobilizeTable, surpriseTable, ultimatumTable, vassalTable } from '@game/data';
import {
  SITE,
  TICKS_PER_DAY,
  cannotDeclareWar,
  cannotResist,
  declareWar,
  deserialize,
  govChangeMul,
  inGrace,
  makePeace,
  mobilizeDay,
  protectorateRegion,
  relationOf,
  resistDefenseAdd,
  serialize,
  signTreaty,
  stage6Day,
  startResistance,
  stateHash,
  step,
  surpriseAttackAdd,
  vassalsOf,
  warWithoutGrace,
  S6_HOOKS,
  type World,
} from '../src/index';
import { addUnit, country, hexAt, testWorld } from './helpers';

const DAY = TICKS_PER_DAY;
const send = (w: World, cmd: Record<string, unknown>, from = 1) =>
  step(w, [{ country: from, seq: 1, cmd: cmd as never }]).rejected;

/** 国 1・2 に、右下に国 3 (コンピューター) を足した世界。宣戦できる緊張度 */
function world3(): World {
  const w = testWorld();
  w.tension = 60_000 - 1; // 立憲君主制の線 30 は超え、奇襲の「備え」の 60 には届かない
  const hx = w.map.hex;
  for (let y = 40; y < w.map.height; y++)
    for (let x = 60; x < w.map.width; x++) {
      const h = hexAt(w.map, x, y);
      hx.owner[h] = 3;
      hx.controller[h] = 3;
    }
  const c3 = hexAt(w.map, 80, 45);
  hx.site[c3] = SITE.capital;
  w.countries.push(country(3, c3));
  for (const c of w.countries) if (c) c.color = [0, 0x204080, 0x802020, 0x208020][c.id];
  w.countries[2].isPlayer = false;
  w.countries[3].isPlayer = false;
  return w;
}
/** 国 2 の首都のとなり 3 マス (国 2 の土地) */
const strip = (w: World) => [1, 2, 3].map((d) => hexAt(w.map, w.map.width - 3 - d, 12));

describe('S6-06 最後通牒', () => {
  it('重さ 121 の要求は断る。120 までなら突きつけられ、関係 −20・緊張度 +1', () => {
    const w = world3();
    const heavy = [{ kind: 'reparation', payer: 2, res: 'money', perDay: 1_000_000, days: 122 }];
    expect(send(w, { kind: 'ultimatum', to: 2, clauses: heavy, days: 7 })[0]?.reason).toMatch(
      /重さは 120 まで/,
    );
    const t0 = w.tension;
    expect(
      send(w, {
        kind: 'ultimatum',
        to: 2,
        clauses: [{ kind: 'territory', from: 2, hexes: strip(w) }],
        days: 7,
      }),
    ).toEqual([]);
    expect(relationOf(w, 1, 2)).toBe(ultimatumTable.relation * 1000);
    expect(w.tension).toBeGreaterThanOrEqual(t0 + 1000);
    // 同時に 1 つ
    expect(
      send(w, {
        kind: 'ultimatum',
        to: 3,
        clauses: [{ kind: 'payment', payer: 3, res: 'money', amount: 1000 }],
        days: 7,
      })[0]?.reason,
    ).toMatch(/1 つ/);
  });

  it('飲むと領土が移り、1 年宣戦できない', () => {
    const w = world3();
    w.countries[2].isPlayer = true;
    expect(
      send(w, { kind: 'ultimatum', to: 2, clauses: [{ kind: 'territory', from: 2, hexes: strip(w) }] }),
    ).toEqual([]);
    const u = w.s6!.ultimatums[0];
    expect(u.expires - u.tick).toBe(ultimatumTable.humanDays * DAY); // 人の国へは 60 日
    expect(send(w, { kind: 'answerUltimatum', id: u.id, accept: true }, 2)).toEqual([]);
    for (const h of strip(w)) expect(w.map.hex.owner[h]).toBe(1);
    expect(cannotDeclareWar(w, 1, 2)).toBeTruthy();
    expect(w.s6!.ultimatums.length).toBe(0);
  });

  it('期限切れで猶予なしの戦争になる', () => {
    const w = world3();
    w.countries[2].isPlayer = true;
    send(w, {
      kind: 'ultimatum',
      to: 2,
      clauses: [{ kind: 'payment', payer: 2, res: 'money', amount: 1000 }],
    });
    w.tick += ultimatumTable.humanDays * DAY;
    stage6Day(w, S6_HOOKS, null, null);
    const war = w.wars.find((x) => x.a === 1 && x.b === 2)!;
    expect(war).toBeTruthy();
    expect(warWithoutGrace(w, 1, 2, war.startTick)).toBe(true);
    expect(inGrace(w, 1, 2)).toBe(false);
  });

  it('コンピューターは力の差が大きいと飲み、小さいと断る (断れば戦争)', () => {
    const strong = world3();
    for (let i = 0; i < 30; i++) addUnit(strong, 1, 'mediumTank', hexAt(strong.map, 5, 5));
    addUnit(strong, 2, 'infantry', hexAt(strong.map, 90, 12));
    send(strong, {
      kind: 'ultimatum',
      to: 2,
      clauses: [{ kind: 'payment', payer: 2, res: 'money', amount: 1000 }],
      days: 7,
    });
    strong.tick += DAY;
    stage6Day(strong, S6_HOOKS, null, null);
    expect(strong.wars.length).toBe(0);
    expect(strong.countries[2].noWarUntil[1]).toBeGreaterThan(strong.tick);

    const weak = world3();
    for (let i = 0; i < 10; i++) addUnit(weak, 2, 'infantry', hexAt(weak.map, 90, 12));
    addUnit(weak, 1, 'infantry', hexAt(weak.map, 5, 5));
    send(weak, {
      kind: 'ultimatum',
      to: 2,
      clauses: [{ kind: 'payment', payer: 2, res: 'money', amount: 1000 }],
      days: 7,
    });
    weak.tick += DAY;
    stage6Day(weak, S6_HOOKS, null, null);
    expect(weak.wars.some((x) => x.a === 1 && x.b === 2)).toBe(true);
  });
});

describe('S6-08 奇襲攻撃', () => {
  it('3 日 攻め +20%・守る側の国境の結束 −20・人の国へは 3 日の猶予・罰', () => {
    const w = world3();
    w.countries[2].isPlayer = true;
    const border = addUnit(w, 2, 'infantry', hexAt(w.map, 51, 12)); // 国 1 の土地から 1 マス
    const deep = addUnit(w, 2, 'infantry', hexAt(w.map, 95, 5)); // 国境から遠い
    const stab1 = w.countries[1].stability;
    expect(send(w, { kind: 'declareWar', target: 2, surprise: true })).toEqual([]);
    // 刻みの結束の戻り (+0.25) のぶんだけ上
    expect(border.org).toBeGreaterThanOrEqual(100000 - surpriseTable.orgHit * 1000);
    expect(border.org).toBeLessThan(100000 - surpriseTable.orgHit * 1000 + 1000);
    expect(deep.org).toBeGreaterThanOrEqual(100000); // 国境から遠い部隊は減らない
    expect(relationOf(w, 1, 3)).toBe(surpriseTable.relationAll * 1000); // 全部の国と −20
    expect(w.countries[1].stability).toBe(stab1 + surpriseTable.stab.constitutional);
    expect(w.countries[2].stability).toBe(70 + surpriseTable.defenderStab);
    // 人の国へは 3 日の猶予 (ふつうは 60 日)
    const start = w.wars[0].startTick;
    expect(inGrace(w, 1, 2)).toBe(true);
    w.tick = start + 3 * DAY;
    expect(inGrace(w, 1, 2)).toBe(false);
    // 攻め +20% は猶予が終わってから 3 日
    expect(surpriseAttackAdd(w, 1, 2)).toBe(200);
    w.tick = start + 6 * DAY;
    expect(surpriseAttackAdd(w, 1, 2)).toBe(0);
    // 2 年に 1 回
    makePeace(w, 1, 2);
    w.countries[1].noWarUntil = {};
    w.countries[3].isPlayer = false;
    expect(send(w, { kind: 'declareWar', target: 3, surprise: true })[0]?.reason).toMatch(/年に 1 回/);
  });

  it('コンピューターの国へは猶予なし。備えていた国 (緊張度 60 以上) には効き目が半分', () => {
    const w = world3();
    w.tension = 70_000;
    const border = addUnit(w, 2, 'infantry', hexAt(w.map, 51, 12));
    send(w, { kind: 'declareWar', target: 2, surprise: true });
    expect(warWithoutGrace(w, 1, 2, w.wars[0].startTick)).toBe(true);
    expect(border.org).toBeGreaterThanOrEqual(100000 - (surpriseTable.orgHit * 1000) / 2);
    expect(border.org).toBeLessThan(100000 - (surpriseTable.orgHit * 1000) / 2 + 1000);
    expect(surpriseAttackAdd(w, 1, 2)).toBe(100);
  });
});

describe('S6-10 最後の総動員 (総抵抗)', () => {
  const setup = () => {
    const w = world3();
    w.countries[2].isPlayer = true;
    const hx = w.map.hex;
    const city = hexAt(w.map, 70, 20);
    hx.site[city] = SITE.city;
    declareWar(w, 1, 2);
    w.countries[2].ledger.manpowerCap = 100_000;
    return { w, city };
  };

  it('戦争中でも敵が遠ければ使えない。首都の 10 マス以内に敵が来ると使え、守り +20%・旅団が出る', () => {
    const { w, city } = setup();
    expect(cannotResist(w, 2)).toMatch(/首都から 10 マス/);
    addUnit(w, 1, 'infantry', hexAt(w.map, w.map.width - 8, 12));
    expect(send(w, { kind: 'totalResistance', on: true }, 2)).toEqual([]);
    const guards = [...w.units.values()].filter((u) => u.homeGuard && u.country === 2);
    expect(guards.map((u) => u.hex)).toContain(city);
    expect(guards[0].strength).toBe(50000);
    expect(resistDefenseAdd(w, 2, city)).toBe(200);
    expect(resistDefenseAdd(w, 2, hexAt(w.map, 5, 5))).toBe(0); // 自国の土地だけ
    expect(w.countries[2].stock.manpower).toBe(Math.floor(150_000 * mobilizeTable.manpowerNow * 1000));
    // 郷土守備旅団は自国の土地から出られない
    const r = send(w, { kind: 'move', unitIds: [guards[0].id], target: hexAt(w.map, 10, 10) }, 2);
    expect(r[0]?.reason).toMatch(/郷土守備旅団/);
  });

  it('180 日で終わり、安定度 −36・人口が減る。終わったあと 180 日 生産 −20%。同じ戦争で 2 回目は断る', () => {
    const { w } = setup();
    addUnit(w, 1, 'infantry', hexAt(w.map, w.map.width - 8, 12));
    const c = w.countries[2];
    expect(startResistance(w, 2)).toBeNull();
    expect(govChangeMul(c, w.tick)).toBe(1200); // 軍需 +20%
    for (let d = 0; d < 180; d++) {
      w.tick += DAY;
      mobilizeDay(w, 2);
    }
    expect(c.s6?.mob).toBeUndefined();
    expect(c.stability).toBe(70 - 36);
    expect(c.popGrowth).toBe(-180 * 500);
    expect([...w.units.values()].some((u) => u.homeGuard)).toBe(false);
    expect(govChangeMul(c, w.tick)).toBeLessThan(1000);
    expect(cannotResist(w, 2)).toMatch(/1 回/);
  });
});

describe('従属国: S6-07 傀儡化', () => {
  /** 国 1 が国 2 の首都を占領して、講和で傀儡にする */
  const puppetWorld = () => {
    const w = world3();
    declareWar(w, 1, 2);
    w.map.hex.controller[w.countries[2].capital] = 1;
    signTreaty(w, 1, 2, 'peace', [{ kind: 'puppet', country: 2 }], -1, null, null, makePeace);
    w.map.hex.controller[w.countries[2].capital] = 2;
    return w;
  };

  it('首都を取らないと傀儡の条項は出せない', () => {
    const w = world3();
    declareWar(w, 1, 2);
    const r = send(w, {
      kind: 'propose',
      target: 2,
      template: 'peace',
      clauses: [{ kind: 'puppet', country: 2 }],
    });
    expect(r[0]?.reason).toMatch(/首都か、都市・町の半分/);
  });

  it('講和で傀儡にでき、毎日お金 20%・資源 10% が届く。自分で宣戦できず、本国の戦争に入る', () => {
    const w = puppetWorld();
    expect(vassalsOf(w, 1)).toEqual([2]);
    expect(w.countries[2].s6?.overlord?.kind).toBe('puppet');
    const v = w.countries[2];
    v.stock.money = 100_000;
    v.stock.iron = 10_000;
    v.ledger.in.money = 10_000;
    v.ledger.in.iron = 5_000;
    const m0 = w.countries[1].stock.money;
    stage6Day(w, S6_HOOKS, null, null);
    expect(w.countries[1].stock.money - m0).toBe(2_000);
    expect(w.countries[1].stock.iron).toBe(500);
    expect(cannotDeclareWar(w, 2, 3)).toMatch(/従属国は自分で宣戦できない/);
    declareWar(w, 1, 3);
    expect(w.countries[2].atWarWith).toContain(3);
    // 本国が講和すると従属国も
    makePeace(w, 1, 3);
    stage6Day(w, S6_HOOKS, null, null);
    expect(w.countries[2].atWarWith).not.toContain(3);
  });

  it('従属国が攻められると本国が参戦する (2 か国に数えない)', () => {
    const w = puppetWorld();
    w.countries[1].noWarUntil = {};
    w.countries[3].noWarUntil = {};
    w.countries[2].noWarUntil = {};
    declareWar(w, 3, 2);
    expect(w.countries[1].atWarWith).toContain(3);
  });

  it('気運 100 で、力があれば独立の戦争 (猶予なし)。解放で関係 +20', () => {
    const w = puppetWorld();
    for (let i = 0; i < 5; i++) addUnit(w, 2, 'infantry', hexAt(w.map, 90, 12));
    w.countries[2].s6!.overlord!.unrest = 99_990;
    stage6Day(w, S6_HOOKS, null, null);
    expect(w.countries[2].s6?.overlord).toBeUndefined();
    const war = w.wars.find((x) => x.a === 2 && x.b === 1)!;
    expect(warWithoutGrace(w, 2, 1, war.startTick)).toBe(true);

    const w2 = puppetWorld();
    const r0 = relationOf(w2, 1, 2);
    expect(send(w2, { kind: 'releaseVassal', vassal: 2 })).toEqual([]);
    expect(relationOf(w2, 1, 2)).toBe(r0 + vassalTable.puppet.releaseRel * 1000);
    expect(vassalsOf(w2, 1)).toEqual([]);
  });
});

describe('従属国: S6-03 保護国', () => {
  const protWorld = () => {
    const w = world3();
    w.countries[1].stock.money = 10_000_000;
    const town = hexAt(w.map, 20, 40);
    w.map.hex.site[town] = SITE.town;
    const hexes = protectorateRegion(w, 1, town, 40);
    return { w, town, hexes };
  };

  it('条件を満たさないまとまりは理由つきで断る', () => {
    const { w, town } = protWorld();
    const few = protectorateRegion(w, 1, town, 10);
    expect(send(w, { kind: 'makeProtectorate', hexes: few, name: '南方' })[0]?.reason).toMatch(/30 マス以上/);
    const noSite = protectorateRegion(w, 1, hexAt(w.map, 30, 5), 40);
    expect(send(w, { kind: 'makeProtectorate', hexes: noSite, name: '南方' })[0]?.reason).toMatch(/都市か町/);
    w.countries[1].stability = 30;
    const { hexes } = protWorld();
    expect(send(w, { kind: 'makeProtectorate', hexes, name: '南方' })[0]?.reason).toMatch(/安定度/);
  });

  it('30 日後に新しい国ができ、本国の宣戦で保護国も戦争になる。関係 20 未満が 90 日で外れる', () => {
    const { w, town, hexes } = protWorld();
    expect(send(w, { kind: 'makeProtectorate', hexes, name: '南方公国', gov: 'council' })).toEqual([]);
    const n0 = w.countries.length;
    w.tick += vassalTable.protectorate.days * DAY;
    stage6Day(w, S6_HOOKS, null, null);
    expect(w.countries.length).toBe(n0 + 1);
    const p = w.countries[n0];
    expect(p.name).toBe('南方公国');
    expect(p.capital).toBe(town);
    expect(p.isPlayer).toBe(false);
    expect(w.map.hex.owner[hexes[5]]).toBe(p.id);
    expect(p.s6?.overlord).toMatchObject({ of: 1, kind: 'protectorate' });
    expect(relationOf(w, 1, p.id)).toBeGreaterThanOrEqual(60_000); // はじめ 60 (生まれた日の平和の +0.05 を含む)
    expect(relationOf(w, 1, p.id)).toBeLessThan(61_000);
    expect([...w.units.values()].filter((u) => u.country === p.id).length).toBe(2);
    declareWar(w, 1, 3);
    expect(p.atWarWith).toContain(3);
    makePeace(w, 1, 3);
    stage6Day(w, S6_HOOKS, null, null);
    // 関係 20 未満が 90 日
    w.diplo!.rel[`1,${p.id}`] = 10_000;
    for (let d = 0; d < 90; d++) {
      w.diplo!.rel[`1,${p.id}`] = 10_000;
      stage6Day(w, S6_HOOKS, null, null);
    }
    expect(p.s6?.overlord).toBeUndefined();
  });

  it('同じ命令で同じ指紋。保存して読んでも同じ', () => {
    const run = () => {
      const { w, hexes } = protWorld();
      send(w, { kind: 'makeProtectorate', hexes, name: '南方公国' });
      send(w, {
        kind: 'ultimatum',
        to: 2,
        clauses: [{ kind: 'payment', payer: 2, res: 'money', amount: 1000 }],
        days: 7,
      });
      return w;
    };
    const a = run();
    expect(stateHash(a)).toBe(stateHash(run()));
    expect(stateHash(deserialize(serialize(a)))).toBe(stateHash(a));
  });
});

describe('S6-09 平和の合同', () => {
  it('保護国は 1 年たって関係 50 で合同でき、90 日後に全部が移る。準備中に戦争が始まると止まる', () => {
    const w = world3();
    w.countries[1].stock.money = 10_000_000;
    const town = hexAt(w.map, 20, 40);
    w.map.hex.site[town] = SITE.town;
    const hexes = protectorateRegion(w, 1, town, 40);
    send(w, { kind: 'makeProtectorate', hexes, name: '南方公国' });
    w.tick += vassalTable.protectorate.days * DAY;
    stage6Day(w, S6_HOOKS, null, null);
    const p = w.countries.at(-1)!;
    expect(send(w, { kind: 'proposeMerge', target: p.id })[0]?.reason).toMatch(/1 年/);
    w.tick += 360 * DAY;
    expect(send(w, { kind: 'proposeMerge', target: p.id })).toEqual([]);
    const mg = w.s6!.merges[0];
    expect(mg.state).toBe('preparing'); // コンピューターの保護国はその場で答える
    expect(cannotDeclareWar(w, p.id, 1)).toBeTruthy();
    // 準備中に戦争 → 止まる (日がのびる)
    declareWar(w, 1, 3);
    const ready = mg.ready;
    stage6Day(w, S6_HOOKS, null, null);
    expect(mg.ready).toBe(ready + DAY);
    makePeace(w, 1, 3);
    w.tick = mg.ready;
    stage6Day(w, S6_HOOKS, null, null);
    expect(p.alive).toBe(false);
    expect(w.map.hex.owner[hexes[5]]).toBe(1);
    expect(w.map.hex.site[town]).toBe(SITE.city);
    expect([...w.units.values()].filter((u) => u.country === p.id).length).toBe(0);
  });

  it('関係 79 の仲の良い国とは申し入れられない', () => {
    const w = world3();
    w.diplo = { rel: { '1,3': 79_000 }, proposals: [], nextProposal: 1, refused: {} };
    expect(send(w, { kind: 'proposeMerge', target: 3 })[0]?.reason).toMatch(/関係 80/);
  });
});
