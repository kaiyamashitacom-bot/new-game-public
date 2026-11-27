// S2-38 ギフトコード (GAME_RULES 20 章): 命令 redeemGift。role で効くかが決まる
import { describe, expect, it } from 'vitest';
import { stage2Tables } from '@game/data';
import { stateHash, step, type CommandEnvelope, type World } from '../src/index';
import { testWorld } from './helpers';

const admin = (pack: string, role?: 'admin' | 'server' | 'player'): CommandEnvelope => ({
  country: 1,
  seq: 1,
  role,
  cmd: { kind: 'redeemGift', gift: 'admin', nation: 1, pack },
});
const friend = (
  codeId: number,
  items: unknown[],
  role: 'admin' | 'server' | 'player' = 'server',
): CommandEnvelope => ({
  country: 1,
  seq: 2,
  role,
  cmd: {
    kind: 'redeemGift',
    gift: 'friend',
    nation: 1,
    codeId,
    pack: { items },
    name: '建国のお祝い',
  } as never,
});
const mine = (w: World) => [...w.units.values()].filter((u) => u.country === 1);
const fortId = (k: string) => stage2Tables.forts.find((f) => f.key === k)!.id;

describe('S2-38 ギフトコード', () => {
  it('最強のコードは role が admin でなければ何も変えずに捨てる', () => {
    for (const role of [undefined, 'player', 'server'] as const) {
      const a = testWorld();
      const b = testWorld();
      const r = step(a, [admin('saikyo', role)]);
      step(b);
      expect(r.rejected[0]?.reason).toMatch(/管理する人/);
      expect(stateHash(a)).toBe(stateHash(b));
    }
  });

  it('SAIKYO: 資源 (上限を超えて)・精鋭の部隊・保護の延び・首都に大要塞とまわりのトーチカ。記録は管理の記録だけ', () => {
    const w = testWorld();
    const c = w.countries[1];
    const log0 = w.log.length;
    const r = step(w, [admin('saikyo', 'admin')]);
    expect(r.rejected).toEqual([]);
    expect(c.stock.money).toBeGreaterThanOrEqual(200_000_000);
    expect(c.stock.food).toBeGreaterThanOrEqual(50_000_000);
    expect(mine(w).length).toBeGreaterThanOrEqual(12);
    expect(mine(w).every((u) => u.exp === 1000 && u.strength === 100_000)).toBe(true);
    expect(c.protectedUntilTick).toBeGreaterThanOrEqual(2160 * 24);
    expect(w.map.hex.fort[c.capital]).toBe(fortId('fortress'));
    expect(w.bigBuildings.some((b) => b.key === 'fortress')).toBe(true);
    expect([...w.map.hex.fort].filter((f) => f === fortId('pillbox')).length).toBeGreaterThan(0);
    expect(w.adminLog).toHaveLength(1);
    expect(w.log.slice(log0).filter((e) => e.kind === 'gift' || e.kind === 'produced')).toHaveLength(0);
    // 同じ刻みに同じ国へ同じコードは 1 回
    const w2 = testWorld();
    const r2 = step(w2, [admin('shigen', 'admin'), { ...admin('shigen', 'admin'), seq: 5 }]);
    expect(r2.rejected).toHaveLength(1);
    expect(w2.countries[1].stock.money).toBe(200_000_000 + 0);
  });

  it('配る用: role は server か admin、同じ codeId の 2 回目と入れられない品は捨てる。世界の記録に名前', () => {
    const w = testWorld();
    expect(step(w, [friend(7, [{ item: 'support', days: 30 }], 'player')]).rejected[0].reason).toMatch(
      /サーバー/,
    );
    const m0 = w.countries[1].stock.money;
    expect(
      step(w, [
        friend(7, [
          { item: 'support', days: 30 },
          { item: 'units', unit: 'infantry', count: 2 },
        ]),
      ]).rejected,
    ).toEqual([]);
    expect(w.countries[1].stock.money - m0).toBeGreaterThanOrEqual(1_500_000);
    expect(mine(w).filter((u) => u.exp === 200)).toHaveLength(2);
    expect(w.log.at(-1)?.text).toMatch(/建国のお祝い/);
    expect(step(w, [friend(7, [{ item: 'support' }])]).rejected[0].reason).toMatch(/もう使われた/);
    expect(step(w, [friend(8, [{ item: 'saikyo' }])]).rejected[0].reason).toMatch(/入れられない/);
    expect(w.giftsUsed).toEqual([7]);
  });

  it('配る用の守り: 首都にトーチカ、保護の中の国だけ +24 か月 (残りは 72 か月まで)。同じ命令で同じ指紋', () => {
    const run = () => {
      const w = testWorld();
      w.countries[1].protectedUntilTick = 24 * 100;
      step(w, [friend(1, [{ item: 'defense', protect: true }])]);
      return w;
    };
    const w = run();
    expect(w.map.hex.fort[w.countries[1].capital]).toBe(fortId('pillbox'));
    expect(w.countries[1].protectedUntilTick).toBe(24 * 100 + 720 * 24);
    expect(stateHash(run())).toBe(stateHash(w));
  });
});
