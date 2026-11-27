// S2-36 部隊を任せるの済んだ形 (小さな世界で)
import { describe, expect, it } from 'vitest';
import {
  Occupancy,
  SITE,
  estimateAttack,
  delegateStatus,
  nationAway,
  stateHash,
  step,
  type World,
} from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

/** 国 1 は列 < 50、国 2 は列 ≥ 50。戦争中 (猶予は過ぎた) */
function war(): World {
  const w = testWorld();
  setWar(w, 1, 2);
  for (const x of w.wars) x.startTick = -1_000_000;
  for (const c of [w.countries[1], w.countries[2]]) c.stock.money = 1_000_000_000;
  // 補給が届くように首都を前線の近くへ
  for (const [c, x] of [
    [1, 45],
    [2, 55],
  ] as const) {
    w.map.hex.site[w.countries[c].capital] = SITE.none;
    const h = hexAt(w.map, x, 20);
    w.map.hex.site[h] = SITE.capital;
    w.countries[c].capital = h;
  }
  prepareWorld(w);
  return w;
}
const delegate = (w: World, ids: number[], mission: string, extra: Record<string, unknown> = {}) =>
  step(w, [
    { country: 1, seq: 1, cmd: { kind: 'setDelegate', target: ids, on: true, mission, ...extra } as never },
  ]).rejected;
const tgt = (u: { order: unknown }) => (u.order as { target?: number }).target ?? -1;
const days = (w: World, n: number) => {
  for (let t = 0; t < 24 * n; t++) step(w);
};

describe('S2-36 部隊を任せる', () => {
  it('(3) push は比が攻めっ気に届かないマスを攻めず、届けば攻める', () => {
    const w = war();
    const me = [0, 1, 2, 3].map(() => addUnit(w, 1, 'infantry', hexAt(w.map, 49, 20)));
    const strong = hexAt(w.map, 50, 20);
    for (let i = 0; i < 6; i++) addUnit(w, 2, 'infantry', strong);
    expect(
      delegate(
        w,
        me.map((u) => u.id),
        'push',
        { boldness: 2000 },
      ),
    ).toEqual([]);
    days(w, 2);
    expect(me.every((u) => u.order.kind !== 'attack')).toBe(true);
    const w2 = war();
    const me2 = [0, 1, 2, 3].map(() => addUnit(w2, 1, 'mediumTank', hexAt(w2.map, 49, 20)));
    addUnit(w2, 2, 'infantry', hexAt(w2.map, 50, 20));
    delegate(
      w2,
      me2.map((u) => u.id),
      'push',
      { boldness: 1200 },
    );
    days(w2, 2);
    expect(w2.battles.length + (w2.map.hex.controller[hexAt(w2.map, 50, 20)] === 1 ? 1 : 0)).toBeGreaterThan(
      0,
    );
  });

  it('(4) 兵力 50% 未満で下がり、80%・結束 70 で任務に戻る', () => {
    const w = war();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 49, 20));
    addUnit(w, 2, 'infantry', hexAt(w.map, 51, 20));
    delegate(w, [u.id], 'hold');
    u.strength = 40000;
    step(w);
    expect(u.delegate!.state).toBe('falling');
    expect(delegateStatus(w, u)).toContain('後退');
    u.strength = 90000;
    u.org = 90000;
    step(w);
    expect(u.delegate!.state).toBe('task');
  });

  it('(5) advance は目標に着いて hold になる', () => {
    const w = war();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 30, 20));
    const goal = hexAt(w.map, 40, 20);
    delegate(w, [u.id], 'advance', { hex: goal });
    days(w, 25);
    expect(u.hex).toBe(goal);
    expect(u.delegate!.kind).toBe('hold');
    expect(u.delegate!.home).toBe(goal);
  });

  it('(8) 手で動かすと止まり、着いたマスから続く', () => {
    const w = war();
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 30, 20));
    delegate(w, [u.id], 'hold');
    const to = hexAt(w.map, 32, 20);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'move', unitIds: [u.id], target: to } }]);
    expect(u.delegate!.state).toBe('paused');
    days(w, 4);
    expect(u.hex).toBe(to);
    expect(u.delegate!.state).toBe('task');
    expect(u.delegate!.home).toBe(to);
  });

  it('(10) S9: 10 部隊を 1 マスへ手で動かすと、入りきれない部隊も 1 日待ったあと となりで任務に戻る', () => {
    const w = war();
    const me = Array.from({ length: 10 }, (_, i) => addUnit(w, 1, 'infantry', hexAt(w.map, 30, 16 + i)));
    delegate(
      w,
      me.map((u) => u.id),
      'hold',
    );
    const to = hexAt(w.map, 32, 20);
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'move', unitIds: me.map((u) => u.id), target: to } }]);
    expect(me.every((u) => u.delegate!.state === 'paused')).toBe(true);
    days(w, 6);
    expect(me.filter((u) => u.hex === to).length).toBe(6); // 幅 12 ÷ 歩兵 2
    for (const u of me) {
      expect(u.delegate!.state).toBe('task');
      expect(u.delegate!.home).toBe(u.hex);
      expect(delegateStatus(w, u)).toBe('守る: 待機');
    }
  });

  it('(9) ログアウトの印のあいだ push は攻めない', () => {
    const w = war();
    nationAway(w, 1).away = true;
    const me = [0, 1, 2, 3].map(() => addUnit(w, 1, 'mediumTank', hexAt(w.map, 49, 20)));
    addUnit(w, 2, 'infantry', hexAt(w.map, 50, 20));
    delegate(
      w,
      me.map((u) => u.id),
      'push',
      { boldness: 1200 },
    );
    days(w, 2);
    expect(w.battles).toEqual([]);
  });

  it('(1) 同じ命令で同じ指紋', () => {
    const run = () => {
      const w = war();
      const me = [0, 1, 2].map(() => addUnit(w, 1, 'mediumTank', hexAt(w.map, 49, 20)));
      addUnit(w, 2, 'infantry', hexAt(w.map, 50, 21));
      delegate(
        w,
        me.map((u) => u.id),
        'push',
        { boldness: 1200 },
      );
      days(w, 5);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  });

  it('(2) 攻め先は aiOperations と同じ式 (比 × 値打ち × (1 + 囲む方向)) でいちばん高いマス', () => {
    const w = war();
    const me = [0, 1, 2, 3].map(() => addUnit(w, 1, 'mediumTank', hexAt(w.map, 49, 20)));
    const town = hexAt(w.map, 50, 20);
    w.map.hex.site[town] = SITE.town;
    addUnit(w, 2, 'infantry', town);
    const plainHex = hexAt(w.map, 50, 21);
    addUnit(w, 2, 'infantry', plainHex);
    // aiOperations の式で点数を出す (同じ部隊・同じ見積もり)
    const occ = new Occupancy(w);
    const score = (n: number) => {
      const site = w.map.hex.site[n];
      const value = site === SITE.capital ? 20 : site === SITE.city ? 10 : site === SITE.town ? 3 : 1;
      return Math.min(estimateAttack(w, occ, me, n), 5000) * value * 2;
    };
    const want = [town, plainHex]
      .filter((n) => estimateAttack(w, occ, me, n) >= 1200)
      .sort((a, b) => score(b) - score(a) || a - b)[0];
    delegate(
      w,
      me.map((u) => u.id),
      'push',
      { boldness: 1200 },
    );
    for (let t = 0; t < 24 && !me.some((u) => u.order.kind === 'attack'); t++) step(w);
    expect(want).toBeDefined();
    expect(new Set(me.filter((u) => u.order.kind === 'attack').map((u) => tgt(u)))).toEqual(new Set([want]));
  });

  it('(6) 開拓の手伝いは国境のとなりの無主地へ歩き (11/13: 16 マスの制限はやめた)、自国になったら次へ', () => {
    const w = testWorld();
    for (let y = 0; y < w.map.height; y++)
      for (let x = 10; x < 45; x++) {
        const h = hexAt(w.map, x, y);
        w.map.hex.owner[h] = 0;
        w.map.hex.controller[h] = 0;
      }
    for (let x = 10; x < 20; x++) {
      const h = hexAt(w.map, x, 12);
      w.map.hex.owner[h] = 1;
      w.map.hex.controller[h] = 1;
    }
    const u = addUnit(w, 1, 'infantry', hexAt(w.map, 12, 12));
    delegate(w, [u.id], 'colonize');
    for (let t = 0; t < 24 && tgt(u) < 0; t++) step(w);
    expect(u.order.kind).toBe('move');
    const t1 = tgt(u);
    expect(w.map.hex.owner[t1]).toBe(0);
    // その所が自国になったら次の所へ
    w.map.hex.owner[t1] = 1;
    w.map.hex.controller[t1] = 1;
    u.order = { kind: 'idle' };
    u.path = [];
    for (let t = 0; t < 24 && !(tgt(u) >= 0 && tgt(u) !== t1); t++) step(w);
    expect(tgt(u)).not.toBe(t1);
  });

  it('(7) 戦争していない国のマスには入らない (攻めも歩きもしない)', () => {
    const w = testWorld();
    const me = [0, 1, 2, 3].map(() => addUnit(w, 1, 'mediumTank', hexAt(w.map, 49, 20)));
    addUnit(w, 2, 'infantry', hexAt(w.map, 50, 20));
    delegate(
      w,
      me.map((u) => u.id),
      'push',
      { boldness: 1200 },
    );
    days(w, 3);
    expect(w.battles).toEqual([]);
    for (const u of me) expect(w.map.hex.owner[u.hex]).toBe(1);
  });
});
