// 手元の保存 (SQLite) の確かめ: 同じ保存を 2 つで開かない (検証部 V4)・命令の role が残る
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteStore } from '../src/store.sqlite';

describe('SqliteStore', () => {
  it('同じ保存を 2 つ目で開くと断る・閉じたら開ける', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'srv-')), 'w.sqlite');
    const a = new SqliteStore(path);
    a.setMeta('x', '1');
    expect(() => new SqliteStore(path)).toThrow(/ほかのサーバー/);
    a.close();
    const b = new SqliteStore(path);
    expect(b.getMeta('x')).toBe('1');
    b.putCommand({
      seq: 1,
      tick: 5,
      country: 2,
      player: '#server',
      cmd: '{}',
      receivedAt: 0,
      role: 'server',
    });
    b.putCommand({ seq: 2, tick: 5, country: 2, player: 'p', cmd: '{}', receivedAt: 0 });
    expect(b.commandsFrom(0).map((c) => c.role)).toEqual(['server', undefined]);
    b.close();
  });
});
