// 古い世界の記録を消す (11/19 ユーザー「世界の記憶を古いものを消していけばいい。崩壊だけとか」)
import { describe, expect, it } from 'vitest';
import { LOG_KEEP_DAYS, pruneLog, stateHash, step, TICKS_PER_DAY, type LogEntry } from '../src/index';
import { testWorld } from './helpers';

const e = (tick: number, kind: LogEntry['kind']): LogEntry => ({
  tick,
  kind,
  countries: [1],
  hex: -1,
  text: kind,
});

describe('古い世界の記録を消す', () => {
  it('直近 2 日は全部、それより古いものは崩壊・建国・合同・始まりだけ残る', () => {
    const w = testWorld();
    const day = TICKS_PER_DAY;
    w.tick = 100 * day;
    w.log = [
      e(0, 'start'),
      e(day, 'war'),
      e(2 * day, 'countryDefeated'),
      e(3 * day, 'built'),
      e(4 * day, 'founded'),
      e(5 * day, 'merge'),
      e(60 * day, 'wmd'),
      e(80 * day, 'war'),
      e(85 * day, 'wmd'),
      e(99 * day, 'built'),
    ];
    expect(pruneLog(w)).toBe(4); // 戦争 2 つ・建設・60 日前の灰燼弾 (85 日目の灰燼弾は 30 日のうち)
    expect(w.log.map((x) => x.kind)).toEqual([
      'start',
      'countryDefeated',
      'founded',
      'merge',
      'wmd',
      'built',
    ]);
    expect(pruneLog(w)).toBe(0); // 2 回目は何もしない
  });

  it('世界の 1 日 (0 時) の step で消える。同じ状態なら同じ結果', () => {
    const run = () => {
      const w = testWorld();
      w.tick = 200 * TICKS_PER_DAY - 1;
      w.log = [e(0, 'start'), e(10, 'war'), e(20, 'countryDefeated'), e(w.tick - 5, 'built')];
      step(w);
      step(w);
      return w;
    };
    const w = run();
    expect(w.log.some((x) => x.tick === 10)).toBe(false);
    expect(w.log.some((x) => x.kind === 'countryDefeated' && x.tick === 20)).toBe(true);
    expect(w.log.some((x) => x.tick === 200 * TICKS_PER_DAY - 6)).toBe(true);
    expect(
      w.log.every(
        (x) =>
          x.tick >= w.tick - LOG_KEEP_DAYS * TICKS_PER_DAY ||
          ['start', 'countryDefeated', 'founded', 'merge'].includes(x.kind),
      ),
    ).toBe(true);
    expect(stateHash(run())).toBe(stateHash(w));
  });
});

describe('終わった段階 2 の講和の条約は消える (11/19)', () => {
  it('1 年の不可侵が切れた講和の条約は世界の 1 日で消える。効いている間は残る', () => {
    const w = testWorld();
    const day = TICKS_PER_DAY;
    w.tick = 400 * day - 1;
    w.treaties.push(
      {
        id: 9001,
        parties: [1, 2],
        clauses: [{ kind: 'statusQuo' }, { kind: 'nonAggression', until: 10 * day }],
        start: 0,
        end: -1,
      },
      {
        id: 9002,
        parties: [1, 2],
        clauses: [{ kind: 'statusQuo' }, { kind: 'nonAggression', until: 600 * day }],
        start: 0,
        end: -1,
      },
    );
    step(w);
    step(w);
    expect(w.treaties.some((t) => t.id === 9001)).toBe(false);
    expect(w.treaties.some((t) => t.id === 9002)).toBe(true);
  });
});
