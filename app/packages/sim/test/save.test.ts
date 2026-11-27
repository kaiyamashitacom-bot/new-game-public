import { describe, expect, it } from 'vitest';
import { SaveVersionError, deserialize, serialize, stateHash, step, saveSize } from '../src/index';
import { addUnit, hexAt, prepareWorld, setWar, testWorld } from './helpers';

describe('S1-14 セーブ・ロード', () => {
  it('保存 → 読み込みで指紋が同じ。読み込んだ後も同じように進む', () => {
    const w = testWorld();
    setWar(w, 1, 2);
    prepareWorld(w);
    const a = addUnit(w, 1, 'infantry', hexAt(w.map, 49, 20));
    addUnit(w, 2, 'infantry', hexAt(w.map, 50, 20));
    step(w, [{ country: 1, seq: 1, cmd: { kind: 'attack', unitIds: [a.id], target: hexAt(w.map, 50, 20) } }]);
    for (let t = 0; t < 30; t++) step(w);
    const data = serialize(w);
    // IndexedDB と同じ「構造化複製」を通しても同じ
    const copy = deserialize(structuredClone(data));
    expect(stateHash(copy)).toBe(stateHash(w));
    for (let t = 0; t < 100; t++) {
      step(w);
      step(copy);
    }
    expect(stateHash(copy)).toBe(stateHash(w));
    expect(saveSize(data)).toBeLessThan(10 * 1024 * 1024);
  });

  it('部隊の入れ物の順を逆にしても同じ結果 (検証部 DET-08)', () => {
    const make = (reverse: boolean) => {
      const w = testWorld();
      setWar(w, 1, 2);
      prepareWorld(w);
      for (let k = 0; k < 6; k++) addUnit(w, 1, 'infantry', hexAt(w.map, 49, 18 + k));
      for (let k = 0; k < 4; k++) addUnit(w, 2, 'infantry', hexAt(w.map, 50, 19 + k));
      if (reverse) w.units = new Map([...w.units.entries()].reverse());
      const ids = [...w.units.keys()].filter((id) => w.units.get(id)!.country === 1);
      step(w, [{ country: 1, seq: 1, cmd: { kind: 'attack', unitIds: ids, target: hexAt(w.map, 50, 20) } }]);
      for (let t = 0; t < 24 * 10; t++) step(w);
      return stateHash(w);
    };
    expect(make(true)).toBe(make(false));
  });

  it('違う版の保存は SaveVersionError (「この保存は前の版です」) で読まない (N14・P7)', () => {
    const data = { ...serialize(testWorld()), version: 0 };
    expect(() => deserialize(data)).toThrow(SaveVersionError);
    expect(() => deserialize(data)).toThrow('この保存は前の版です');
  });
});
