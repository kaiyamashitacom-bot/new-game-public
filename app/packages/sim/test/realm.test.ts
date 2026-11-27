// 国と軍の小さな機能 (11/16 総合受付、ユーザーの一覧): 国名・首都名・都市の名前・自分で遷都・部隊の解散・生産の型の自動の切り替え
import { describe, expect, it } from 'vitest';
import { found, politicsTable, unitTypeByKey } from '@game/data';
import {
  SITE,
  TICKS_PER_DAY,
  b2,
  deserialize,
  govChangeMul,
  labMulOf,
  placeNameOf,
  researchDay,
  researchOf,
  serialize,
  stateHash,
  step,
  type World,
} from '../src/index';
import { addUnit, hexAt, setWar, testWorld } from './helpers';

const send = (w: World, cmd: Record<string, unknown>, country = 1) =>
  step(w, [{ country, seq: 1, cmd: cmd as never }]).rejected;

describe('国名・首都名・都市の名前', () => {
  it('国名の変更 (renameCountry): 字数の外・空白だけは断る', () => {
    const w = testWorld();
    w.countries[2].color = 0x2050c0; // 試験の国は 2 つとも同じ灰色なので変えておく
    const color = w.countries[1].color;
    expect(send(w, { kind: 'renameCountry', name: '   ', color })[0]?.reason).toMatch(/国名は/);
    expect(send(w, { kind: 'renameCountry', name: '新しい国', color })).toEqual([]);
    expect(w.countries[1].name).toBe('新しい国');
  });

  it('首都名の変更: 字数は建国の首都名と同じ。空白だけ・改行はだめ。前後の空白は除く', () => {
    const w = testWorld();
    const long = 'あ'.repeat(found.capitalNameMax + 1);
    expect(send(w, { kind: 'renameCapital', name: '  ' })[0]?.reason).toMatch(/空/);
    expect(send(w, { kind: 'renameCapital', name: 'あ' })[0]?.reason).toMatch(/2〜12 字/);
    expect(send(w, { kind: 'renameCapital', name: long })[0]?.reason).toMatch(/字/);
    expect(send(w, { kind: 'renameCapital', name: '北の\n都' })[0]?.reason).toMatch(/使えない文字/);
    expect(send(w, { kind: 'renameCapital', name: ' 新しい都 ' })).toEqual([]);
    expect(w.countries[1].capitalName).toBe('新しい都');
    expect(placeNameOf(w, w.countries[1].capital)).toBe('新しい都');
  });

  it('都市・町の名前: 自国の都市・町だけ。首都は首都名の変更で。保存して読んでも残る', () => {
    const w = testWorld();
    const town = hexAt(w.map, 5, 5);
    const plain = hexAt(w.map, 6, 5);
    const theirs = hexAt(w.map, w.map.width - 5, 5);
    w.map.hex.site[town] = SITE.town;
    w.map.hex.site[theirs] = SITE.town;
    expect(send(w, { kind: 'namePlace', hex: plain, name: '川べり' })[0]?.reason).toMatch(
      /都市・町のマスではない/,
    );
    expect(send(w, { kind: 'namePlace', hex: theirs, name: '川べり' })[0]?.reason).toMatch(/自国/);
    expect(send(w, { kind: 'namePlace', hex: w.countries[1].capital, name: '川べり' })[0]?.reason).toMatch(
      /首都/,
    );
    expect(send(w, { kind: 'namePlace', hex: town, name: ' ' })[0]?.reason).toMatch(/空/);
    expect(send(w, { kind: 'namePlace', hex: town, name: '川べり' })).toEqual([]);
    expect(placeNameOf(w, town)).toBe('川べり');
    const w2 = deserialize(serialize(w));
    expect(placeNameOf(w2, town)).toBe('川べり');
    expect(stateHash(w2)).toBe(stateHash(w));
  });
});

describe('自分で遷都', () => {
  const setup = () => {
    const w = testWorld();
    const city = hexAt(w.map, 8, 4);
    w.map.hex.site[city] = SITE.city;
    w.countries[1].stability = 70;
    return { w, city, old: w.countries[1].capital };
  };

  it('自国の都市へ: 安定度 −10、30 日 生産 −10%。前の首都は都市になり、首都名がその都市の名前に残る', () => {
    const { w, city, old } = setup();
    const c = w.countries[1];
    c.capitalName = '古都';
    expect(send(w, { kind: 'moveCapital', hex: city, capitalName: '新都' })).toEqual([]);
    expect(c.capital).toBe(city);
    expect(c.capitalName).toBe('新都');
    expect(w.map.hex.site[city]).toBe(SITE.capital);
    expect(w.map.hex.site[old]).toBe(SITE.city);
    expect(placeNameOf(w, old)).toBe('古都');
    expect(c.stability).toBe(70 + politicsTable.capitalMove.stability);
    expect(c.stability).toBe(60);
    expect(govChangeMul(c, w.tick)).toBe(900);
    expect(govChangeMul(c, w.tick + 30 * TICKS_PER_DAY)).toBe(1000);
    expect(w.log.at(-1)?.kind).toBe('capitalMoved');
  });

  it('首都名を省くと、その都市の名前 (付けた名前) が首都名になる', () => {
    const { w, city } = setup();
    expect(send(w, { kind: 'namePlace', hex: city, name: '港町' })).toEqual([]);
    expect(send(w, { kind: 'moveCapital', hex: city })).toEqual([]);
    expect(w.countries[1].capitalName).toBe('港町');
    expect(w.placeNames?.[city]).toBeUndefined();
  });

  it('戦争中・ほかの国の都市・敵に支配された都市・都市でないマス・365 日以内の 2 回目は断る', () => {
    const { w, city } = setup();
    const theirs = hexAt(w.map, w.map.width - 6, 4);
    w.map.hex.site[theirs] = SITE.city;
    expect(send(w, { kind: 'moveCapital', hex: theirs })[0]?.reason).toMatch(/自国/);
    expect(send(w, { kind: 'moveCapital', hex: hexAt(w.map, 9, 4) })[0]?.reason).toMatch(
      /都市・町のマスではない/,
    );
    w.map.hex.controller[city] = 2;
    expect(send(w, { kind: 'moveCapital', hex: city })[0]?.reason).toMatch(/支配/);
    w.map.hex.controller[city] = 1;
    setWar(w, 1, 2);
    expect(send(w, { kind: 'moveCapital', hex: city })[0]?.reason).toMatch(/戦争中/);
    w.wars = [];
    w.countries[1].atWarWith = [];
    w.countries[2].atWarWith = [];
    expect(send(w, { kind: 'moveCapital', hex: city })).toEqual([]);
    const back = hexAt(w.map, 2, 12);
    expect(send(w, { kind: 'moveCapital', hex: back })[0]?.reason).toMatch(/365 日/);
  });

  it('首都陥落の混乱 (−30%) の途中なら重い方のまま', () => {
    const { w, city } = setup();
    const c = w.countries[1];
    c.chaosUntil = w.tick + 10 * TICKS_PER_DAY;
    expect(send(w, { kind: 'moveCapital', hex: city })).toEqual([]);
    expect(govChangeMul(c, w.tick)).toBe(700);
    expect(c.chaosUntil).toBeGreaterThanOrEqual(w.tick + 29 * TICKS_PER_DAY);
  });
});

describe('部隊の解散', () => {
  it('陸: 兵員の半分が戻る。戦っている部隊・ほかの国の部隊は断る', () => {
    const w = testWorld();
    const c = w.countries[1];
    c.stock.manpower = 0;
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 6, 6));
    const theirs = addUnit(w, 2, 'infantry', hexAt(w.map, 80, 6));
    const r = send(w, { kind: 'disbandUnits', unitIds: [u.id, theirs.id] });
    expect(r).toEqual([expect.objectContaining({ unitId: theirs.id, reason: '自国の部隊ではない' })]);
    expect(w.units.has(u.id)).toBe(false);
    expect(c.stock.manpower).toBe(Math.floor(unitTypeByKey.infantry.manpower * 0.5 * 1000));
    // 戦っている部隊
    setWar(w, 1, 2);
    const split = Math.floor((w.map.width * 1) / 2);
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, split - 1, 12));
    const d = addUnit(w, 2, 'infantry', hexAt(w.map, split, 12));
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'attack', unitIds: [a.id], target: d.hex } }]);
    for (let i = 0; i < 6 && !w.battles.length; i++) step(w, []);
    expect(w.battles.length).toBeGreaterThan(0);
    expect(send(w, { kind: 'disbandUnits', unitIds: [a.id] })[0]?.reason).toMatch(/戦っている/);
    expect(w.units.has(a.id)).toBe(true);
  });

  it('艦・航空団: 部隊を積んだ艦・任務中の航空団は断る。ほかは消えて兵員が戻る', () => {
    const w = testWorld();
    const s = b2(w);
    const h = hexAt(w.map, 6, 6);
    const ship = (cargo: number[]) => {
      const x = {
        id: s.nextId++,
        country: 1,
        type: unitTypeByKey.destroyer.id,
        hex: h,
        strength: 100000,
        order: { kind: 'idle' as const },
        path: [],
        moveProgress: 0,
        retreating: false,
        chasedUntil: -1,
        cargo,
        exp: 0,
      };
      s.ships.push(x);
      return x;
    };
    const wing = (mission: boolean) => {
      const x = {
        id: s.nextId++,
        country: 1,
        type: unitTypeByKey.fighter.id,
        base: h,
        carrier: -1,
        strength: 100000,
        mission: mission ? { kind: 'superiority' as const, zone: 0, hex: h } : null,
        resting: false,
        exp: 0,
      };
      s.wings.push(x);
      return x;
    };
    const free = ship([]);
    const loaded = ship([12345]);
    const idle = wing(false);
    const busy = wing(true);
    const before = w.countries[1].stock.manpower ?? 0;
    const r = send(w, { kind: 'disbandUnits', shipIds: [free.id, loaded.id], wingIds: [idle.id, busy.id] });
    expect(r.map((x) => [x.unitId, x.reason])).toEqual([
      [loaded.id, '部隊を積んでいる艦は解散できない (降ろしてから)'],
      [busy.id, '任務中の航空団は解散できない (任務をやめてから)'],
    ]);
    expect(s.ships.map((x) => x.id)).toEqual([loaded.id]);
    expect(s.wings.map((x) => x.id)).toEqual([busy.id]);
    const back =
      Math.floor(unitTypeByKey.destroyer.manpower * 0.5 * 1000) +
      Math.floor(unitTypeByKey.fighter.manpower * 0.5 * 1000);
    expect((w.countries[1].stock.manpower ?? 0) - before).toBe(back);
  });

  it('空の命令は断る', () => {
    const w = testWorld();
    expect(send(w, { kind: 'disbandUnits' })[0]?.reason).toBe('解散する部隊がない');
  });
});

describe('生産の型の自動の切り替え', () => {
  const setup = () => {
    const w = testWorld();
    const c = w.countries[1];
    c.gov = 'council';
    c.ledger.people = 44_000_000;
    c.ledger.labs = 5;
    c.ledger.labCount = 5;
    c.ledger.labMul = labMulOf(5);
    const r = researchOf(c);
    r.done.push('inf1');
    c.boost = { research: 100_000_000 };
    // 生産の列: 歩兵 (もとの型) 2 つ・中戦車 1 つ
    expect(send(w, { kind: 'queueProduction', unitType: 'infantry', count: 3 })).toEqual([]);
    expect(send(w, { kind: 'queueProduction', unitType: 'infantry', count: 2 })).toEqual([]);
    return { w, c, r };
  };
  const models = (w: World) => w.prodJobs.map((j) => w.b2?.jobModels[j.id]);

  it('歩兵 2 型ができたら、列の歩兵の仕事が歩兵 2 型に。3 型ができたら 3 型に', () => {
    const { w, r } = setup();
    r.queue.push('inf2');
    researchDay(w, 1);
    expect(r.done).toContain('inf2');
    expect(models(w)).toEqual(['inf2', 'inf2']);
    r.queue.push('inf3');
    researchDay(w, 1);
    expect(models(w)).toEqual(['inf3', 'inf3']);
  });

  it('切り替えない設定 (setAutoModel off) なら そのまま。on に戻すと次の型から切り替える', () => {
    const { w, c, r } = setup();
    expect(send(w, { kind: 'setAutoModel', on: false })).toEqual([]);
    expect(c.autoModel).toBe(false);
    r.queue.push('inf2');
    researchDay(w, 1);
    expect(models(w)).toEqual([undefined, undefined]);
    expect(send(w, { kind: 'setAutoModel', on: true })).toEqual([]);
    expect(c.autoModel).toBeUndefined();
    r.queue.push('inf3');
    researchDay(w, 1);
    expect(models(w)).toEqual(['inf3', 'inf3']);
  });

  it('同じ命令で同じ指紋', () => {
    const run = () => {
      const { w, r } = setup();
      r.queue.push('inf2');
      researchDay(w, 1);
      send(w, { kind: 'renameCapital', name: '新しい都' });
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });
});
