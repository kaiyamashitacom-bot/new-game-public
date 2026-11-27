// S3-11 朝刊と留守の報告・S3-13 年表と国境の早送りの済んだ形 (sim の側)
import { describe, expect, it } from 'vitest';
import {
  addLog,
  applyDiff,
  buildEdition,
  buildEditions,
  decodeDiff,
  diffOwners,
  encodeDiff,
  headlineAt,
  nationAway,
  nationHistory,
  ownersOf,
  replayDays,
  worldHistory,
  type World,
} from '../src/index';
import { hexAt, testWorld } from './helpers';

const HOUR = 720; // 現実 1 時間の刻み
function events(w: World): void {
  w.tick = 100;
  addLog(w, 'war', [2, 1], -1, '国2、国1に宣戦を布告。');
  w.tick = 500;
  addLog(w, 'battleWon', [2, 1], hexAt(w.map, 80, 20), '国2の部隊、勝利。');
  w.tick = 900;
  addLog(w, 'capitalFallen', [2, 3], hexAt(w.map, 90, 30), '国3の首都、陥落。');
  w.tick = 1200;
  addLog(w, 'built', [1], hexAt(w.map, 5, 5), '軍需工場が完成。');
  addLog(w, 'built', [2], hexAt(w.map, 80, 5), '軍需工場が完成。');
  nationAway(w, 1).report.push({ tick: 1300, text: '第 1 軍、線まで退く。' });
  w.tick = 3 * HOUR;
}

describe('S3-11 朝刊', () => {
  it('現実 3 時間閉じて開くと、宣戦・首都の陥落・自国の留守の報告が点数の順に並ぶ', () => {
    const w = testWorld();
    events(w);
    const e = buildEdition(w, 1, 0, w.tick);
    expect(e.masthead).toBe('協約日報');
    expect(e.front.map((x) => x.kind)).toEqual(['capitalFallen', 'war', 'battleWon']);
    expect(e.front[1].headline).toBe('国2、国1に宣戦');
    expect(e.home.map((x) => x.kind)).toEqual(['war', 'away', 'battleWon', 'built']); // 留守の報告と勝利は同じ 15 点なので新しい順
    expect(e.home.some((x) => x.text.includes('第 1 軍'))).toBe(true);
    // ほかの国の建設 (own) は出ない
    expect([...e.front, ...e.home].filter((x) => x.kind === 'built')).toHaveLength(1);
  });

  it('霧の外の敵の動き (見えている国だけの出来事) は出ず、公開の出来事は出る', () => {
    const w = testWorld();
    events(w);
    const e = buildEdition(w, 3, 0, w.tick, { visible: () => false });
    expect(e.front.map((x) => x.kind)).toEqual(['capitalFallen', 'war']);
    const seen = buildEdition(w, 3, 0, w.tick, { visible: (h) => h === hexAt(w.map, 80, 20) });
    expect(seen.front.map((x) => x.kind)).toContain('battleWon');
  });

  it('留守が現実 1 日を超えたら、1 日ごとの号 (最大 7) とその前のまとめの号', () => {
    const w = testWorld();
    events(w);
    const day = 24 * HOUR;
    expect(buildEditions(w, 1, 0, 3 * day).map((x) => x.kind)).toEqual(['daily', 'daily', 'daily']);
    const ten = buildEditions(w, 1, 0, 10 * day);
    expect(ten.map((x) => x.kind)).toEqual(['summary', ...Array(7).fill('daily')]);
    expect(ten[0].front.map((x) => x.kind)).toContain('capitalFallen');
    expect(ten[1].from).toBe(3 * day);
  });
});

describe('S3-13 年表と国境の早送り', () => {
  it('持ち主の差分は 6 バイト、基の写しに重ねるといまの持ち主になる', () => {
    const w = testWorld();
    const base = ownersOf(w);
    let prev = ownersOf(w);
    const days: Uint8Array[] = [];
    for (let d = 0; d < 5; d++) {
      for (let k = 0; k < 10; k++) w.map.hex.owner[hexAt(w.map, 50 + d, k)] = 1;
      const r = diffOwners(w, prev);
      prev = r.prev;
      days.push(encodeDiff(r.changes));
    }
    expect(days[0].byteLength).toBe(60);
    let o: Uint16Array = base.slice();
    for (const b of days) o = applyDiff(o, decodeDiff(b));
    expect(o).toEqual(w.map.hex.owner);
    expect(diffOwners(w, prev).changes).toEqual([]);
  });

  it('世界史は点数 30 以上、国史は自国の出来事。止めた所の見出し', () => {
    const w = testWorld();
    events(w);
    const wh = worldHistory(w);
    expect(wh[0].items.map((x) => x.kind)).toEqual(['war', 'capitalFallen']);
    expect(nationHistory(w, 1)[0].items.map((x) => x.kind)).toEqual(['war', 'battleWon', 'built']);
    expect(headlineAt(w, 10)?.kind).toBe('war');
    expect(headlineAt(w, 100)?.kind).toBe('capitalFallen');
  });

  it('早送り: 現実 2 日の世界 (ゲーム 4 年) も 30〜60 秒に収まる日の並び', () => {
    const d = replayDays(0, 4 * 365);
    expect(d.length).toBeLessThanOrEqual(60 * 30);
    expect(d.length / 30).toBeGreaterThanOrEqual(30);
    expect(d[0]).toBe(0);
    expect(d.at(-1)).toBe(4 * 365);
    expect(replayDays(0, 9)).toHaveLength(10);
  });
});
