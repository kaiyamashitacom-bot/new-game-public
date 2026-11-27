import { describe, expect, it } from 'vitest';
import { techTable } from '@game/data';
import { nodeChanges, variantBase } from './ResearchScreen';

const short = (k: string) => nodeChanges(k).map((c) => c.short);
const text = (k: string) => nodeChanges(k).map((c) => c.text);

describe('研究の節の「変わること」', () => {
  it('効き目は techTable の値を % で (新しい key も名前で出る)', () => {
    expect(short('agri3')).toEqual(['食料 +15%', '兵員の上限 +5%']);
    expect(short('medicine')).toEqual(['人口の増え +30%']);
    expect(short('tax1')).toEqual(['税 +10%']);
    expect(short('railNet')).toEqual(['補給の届く距離 +10%']);
    expect(short('hold')).toEqual(['陸の守り +10%']);
    expect(short('blitz')).toEqual(['機甲の攻め +10%', '歩兵の攻め +5%']);
  });
  it('数をそのまま足す効き目 (研究の枠・見つける力) は % にしない', () => {
    expect(short('labExp1')).toEqual(['研究の枠 +1']);
    expect(short('radar')).toEqual(['見つける力 +2']);
    expect(short('mines')).toEqual(['機雷を敷ける']);
  });
  it('減るほうがよい効き目は悪い色にしない、減る力は悪い色', () => {
    const fort = nodeChanges('fortress');
    expect(fort.find((c) => c.text.startsWith('大要塞の費用'))?.bad).toBe(false);
    const heavy = nodeChanges('heavy1');
    expect(heavy.find((c) => c.text.startsWith('お金'))).toMatchObject({ short: 'お金 −10%', bad: true });
  });
  it('型の節は もとの部隊からの差', () => {
    expect(short('inf4')).toEqual(['軽攻 +3', '防御 +6']);
    expect(text('inf4')[0]).toBe('軽攻 +3');
    expect(variantBase('inf4')).toBe('歩兵師団');
    expect(variantBase('agri1')).toBeUndefined();
    expect(short('mtn3')).toEqual(['山 +20%', '防御 +1']);
    expect(nodeChanges('hart2').find((c) => c.short.startsWith('速さ'))).toMatchObject({ short: '速さ −0.2', bad: true });
  });
  it('部隊・建物を開く節', () => {
    expect(short('orbit')).toEqual(expect.arrayContaining([expect.stringMatching(/を作れる$/), expect.stringMatching(/を建てられる$/)]));
    expect(short('power4').some((s) => s.endsWith('を建てられる'))).toBe(true);
  });
  it('効き目のない節は次に開く研究', () => {
    expect(short('fieldworks')[0]).toMatch(/^次: /);
  });
  it('どの節も 1 つは出る (名前のない key が残らない)', () => {
    for (const n of techTable.nodes) {
      const ch = nodeChanges(n.key);
      expect(ch.length, n.key).toBeGreaterThan(0);
      for (const c of ch) expect(c.text, n.key).not.toMatch(/^[a-zA-Z]+ /);
    }
  });
});
