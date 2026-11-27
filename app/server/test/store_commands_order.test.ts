// 11/16 命令の記録の読み方を刻みの索引に変えた (起動のたびに表をまるごと読まない)。答えの順は前と同じ seq の順
import { describe, expect, it } from 'vitest';
import { DoStore } from '../src/store.do';
import { fakeDoStorage } from './doSql';

describe('DoStore.commandsFrom', () => {
  it('刻みより後の命令だけを、seq の順で返す (seq と刻みの順がちがっても)', () => {
    const s = new DoStore(fakeDoStorage());
    const put = (seq: number, tick: number) =>
      s.putCommand({ seq, tick, country: 1, player: 'p', cmd: '{}', receivedAt: 0 });
    put(1, 10);
    put(2, 30);
    put(3, 20);
    put(4, 5);
    put(5, 25);
    expect(s.commandsFrom(20).map((r) => r.seq)).toEqual([2, 3, 5]);
    expect(s.commandsFrom(0).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
  });
});
