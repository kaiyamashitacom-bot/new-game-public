// S3-14 更新の日の済んだ形: 古い版の写しを新しい版で読み込み、続けて 1,000 刻み動く。版をまたいだ作り直しはしない
import { describe, expect, it } from 'vitest';
import {
  RULES_VERSION,
  SAVE_VERSION,
  SaveVersionError,
  buildEdition,
  canReplay,
  deserialize,
  finishUpdate,
  oldestReadableVersion,
  researchOf,
  serialize,
  stateHash,
  step,
  type SaveData,
} from '../src/index';
import { addUnit, testWorld } from './helpers';

/** 版 3 (段階 2a まで) の写しを作る: b2・光鉱・研究・型がない */
function v3Save(): SaveData {
  const w = testWorld();
  addUnit(w, 1, 'infantry', w.countries[1].capital);
  for (let t = 0; t < 30; t++) step(w);
  const d = serialize(w) as SaveData & Record<string, unknown>;
  d.version = 3;
  delete d.b2;
  delete d.rules;
  for (const c of d.countries) {
    if (!c) continue;
    delete (c.stock as Record<string, number>).lumen;
    delete c.research;
  }
  return d;
}

describe('S3-14 更新の日', () => {
  it('古い版 (3) の写しを新しい版で読み込み、続けて 1,000 刻み動く', () => {
    const w = deserialize(v3Save());
    expect(w.countries[1].stock.lumen).toBe(0);
    expect(w.b2).toBeUndefined();
    finishUpdate(w, 1);
    expect(w.log.at(-1)?.kind).toBe('updateDay');
    for (let t = 0; t < 1000; t++) step(w);
    expect(researchOf(w.countries[1]).done.length).toBeGreaterThan(0);
    expect(serialize(w).version).toBe(SAVE_VERSION);
    // 同じ写しから 2 回読み替えて動かすと同じ指紋
    const again = deserialize(v3Save());
    finishUpdate(again, 1);
    for (let t = 0; t < 1000; t++) step(again);
    expect(stateHash(again)).toBe(stateHash(w));
  });

  it('読み替えのない古い版は断る。読める最も古い版は 3', () => {
    const d = v3Save();
    d.version = 2;
    expect(() => deserialize(d)).toThrow(SaveVersionError);
    expect(oldestReadableVersion(SAVE_VERSION)).toBe(3);
  });

  it('作り直しは同じルールの版の中だけ (写しにルールの版が入る)', () => {
    const w = testWorld();
    const d = serialize(w);
    expect(d.rules).toBe(RULES_VERSION);
    expect(canReplay(d)).toBe(true);
    expect(canReplay({ rules: RULES_VERSION + 1 })).toBe(false);
  });

  it('予告は管理する人かサーバーだけ。世界の記録に出て、朝刊の 1 面に載る', () => {
    const w = testWorld();
    const cmd = { kind: 'announceUpdate' as const, at: w.tick + 17280 };
    expect(step(w, [{ country: 1, seq: 1, cmd }]).rejected[0]?.reason).toContain('管理する人');
    expect(
      step(w, [{ country: 1, seq: 1, cmd: { ...cmd, at: 0 }, role: 'admin' }]).rejected[0]?.reason,
    ).toContain('後の刻み');
    expect(step(w, [{ country: 1, seq: 1, cmd, role: 'admin' }]).rejected).toEqual([]);
    expect(w.log.at(-1)?.kind).toBe('updateNotice');
    expect(buildEdition(w, 2, -1, w.tick).front[0]?.kind).toBe('updateNotice');
  });
});
