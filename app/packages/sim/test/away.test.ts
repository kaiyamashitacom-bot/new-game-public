// 段階 3a: 留守の指示 (S3-08)・ログアウト中の交代 (S3-07)。サーバー部
import { describe, expect, it } from 'vitest';
import {
  deserialize,
  hexAt,
  serialize,
  stateHash,
  step,
  type CommandEnvelope,
  type World,
} from '../src/index';
import { addUnit, setWar, testWorld } from './helpers';

let seq = 1;
const cmd = (country: number, c: unknown, role?: 'server'): CommandEnvelope =>
  ({ country, seq: seq++, cmd: c, ...(role ? { role } : {}) }) as CommandEnvelope;

function run(w: World, ticks: number, cmds: CommandEnvelope[] = []) {
  const r = step(w, cmds);
  for (let i = 1; i < ticks; i++) step(w);
  return r;
}

describe('留守の指示と軍 (S3-08)', () => {
  it('軍を作る・断る (別の国の部隊・線を守るのは軍だけ・10 まで)', () => {
    const w = testWorld();
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const b = addUnit(w, 2, 'infantry', hexAt(w.map, 80, 10));
    const r1 = step(w, [cmd(1, { kind: 'setArmy', name: '北方軍', units: [a.id, b.id] })]);
    expect(r1.rejected[0]?.reason).toBe('別の国の部隊');
    step(w, [cmd(1, { kind: 'setArmy', name: '北方軍', units: [a.id] })]);
    expect(w.stage3!.nations[1].armies).toEqual([{ id: 1, name: '北方軍', units: [a.id] }]);
    const r2 = step(w, [cmd(1, { kind: 'setAwayOrder', unit: a.id, order: { kind: 'hold' } })]);
    expect(r2.rejected[0]?.reason).toMatch(/軍に入っている/);
    const r3 = step(w, [cmd(1, { kind: 'setAwayOrder', army: 1, order: { kind: 'holdLine', line: [] } })]);
    expect(r3.rejected[0]?.reason).toMatch(/線は/);
    const many = Array.from({ length: 10 }, () => cmd(1, { kind: 'setArmy', units: [] }));
    const r4 = step(w, many);
    expect(w.stage3!.nations[1].armies).toHaveLength(10);
    expect(r4.rejected).toHaveLength(1);
  });

  it('交代中の印はサーバーか自分の国だけ', () => {
    const w = testWorld();
    expect(step(w, [cmd(2, { kind: 'setAway', nation: 1, on: true })]).rejected).toHaveLength(1);
    step(w, [cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server')]);
    expect(w.stage3!.nations[1].away).toBe(true);
    expect(w.stage3!.nations[1].report.at(-1)!.text).toMatch(/交代/);
  });

  it('目標へ進む: 交代中だけ動き、着いたら止まる', () => {
    const w = testWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10));
    const goal = hexAt(w.map, 20, 10);
    step(w, [cmd(1, { kind: 'setAwayOrder', unit: u.id, order: { kind: 'advance', hex: goal } })]);
    run(w, 48);
    expect(u.hex).toBe(hexAt(w.map, 10, 10)); // 交代中でなければ動かない
    step(w, [cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server')]);
    run(w, 24 * 8);
    expect(u.hex).toBe(goal);
    expect(u.order.kind).toBe('hold');
  });

  it('退く線: 兵力が 50% を切ったら線へ下がる', () => {
    const w = testWorld();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 30, 10));
    const line = [hexAt(w.map, 20, 9), hexAt(w.map, 20, 10), hexAt(w.map, 20, 11)];
    step(w, [
      cmd(1, { kind: 'setAwayOrder', unit: u.id, order: { kind: 'fallback', line } }),
      cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server'),
    ]);
    run(w, 5);
    expect(u.order.kind).not.toBe('move');
    u.strength = 40_000;
    run(w, 2);
    expect(u.order.kind).toBe('move');
    expect(line).toContain((u.order as { target: number }).target); // いちばん近い線のマス (同じなら番号の小さい方)
    expect(w.stage3!.nations[1].fellBack).toContain(u.id);
  });
});

describe('ログアウト中の交代 — 守りだけ (S3-07)', () => {
  it('取られた自国のマスは取り返し、敵国のマスへは攻め込まない・宣戦しない', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    // 国境 (x = 50) の西の自国のマス 3 つを国 2 が占領している
    const lost = [hexAt(w.map, 49, 10), hexAt(w.map, 49, 11), hexAt(w.map, 49, 12)];
    for (const h of lost) w.map.hex.controller[h] = 2;
    const us = [
      addUnit(w, 1, 'infantry', hexAt(w.map, 48, 10)),
      addUnit(w, 1, 'infantry', hexAt(w.map, 48, 10)),
      addUnit(w, 1, 'infantry', hexAt(w.map, 48, 12)),
      addUnit(w, 1, 'infantry', hexAt(w.map, 48, 12)),
    ];
    for (let k = 0; k < 6; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 10, 10 + k));
    const wars0 = w.wars.length;
    step(w, [cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server')]);
    let attackedOwn = false;
    for (let t = 0; t < 24 * 5; t++) {
      step(w);
      for (const u of w.units.values()) {
        if (u.country !== 1 || u.order.kind !== 'attack') continue;
        expect(w.map.hex.owner[u.order.target]).toBe(1); // 敵国の正式な領土へは攻めない
        attackedOwn = true;
      }
    }
    expect(attackedOwn).toBe(true);
    expect(w.wars.length).toBe(wars0);
    expect(lost.some((h) => w.map.hex.controller[h] === 1)).toBe(true);
    void us;
  });

  it('講和の申し入れ: 規則がなければ保留、受ける規則があれば受ける', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    w.peaceOffers.push({ from: 2, to: 1, tick: 0 });
    step(w, [cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server')]);
    run(w, 30);
    expect(w.peaceOffers).toHaveLength(1);
    step(w, [cmd(1, { kind: 'setAutoReply', rules: [{ kind: 'peace', answer: 'accept' }] })]);
    run(w, 30);
    expect(w.peaceOffers).toHaveLength(0);
    expect(w.countries[1].atWarWith).toEqual([]);
  });
});

describe('保存と指紋', () => {
  it('留守の指示・軍・交代中を保存から戻しても同じ指紋で進む', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 30, 10));
    addUnit(w, 2, 'infantry', hexAt(w.map, 60, 10));
    step(w, [
      cmd(1, { kind: 'setArmy', units: [u.id] }),
      cmd(1, { kind: 'setAwayOrder', army: 1, order: { kind: 'holdLine', line: [hexAt(w.map, 45, 10)] } }),
      cmd(1, { kind: 'setAway', nation: 1, on: true }, 'server'),
    ]);
    run(w, 30);
    const b = deserialize(serialize(w));
    expect(stateHash(b)).toBe(stateHash(w));
    run(w, 60);
    run(b, 60);
    expect(stateHash(b)).toBe(stateHash(w));
    expect(u.hex).not.toBe(hexAt(w.map, 30, 10));
  });
});
