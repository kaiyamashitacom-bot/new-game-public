// 手元の Worker が受ける命令 (SIM_COMMANDS) が、サーバーの受ける命令 (room.ts SERVER_COMMANDS) をみな含む。
// 11/17: 植民地・共同演習・連盟の参戦の命令が手元の世界だけ「まだ使えない」になっていた
import { describe, expect, it } from 'vitest';
import { SERVER_COMMANDS } from '../../../server/src/room';
import { SIM_COMMANDS } from './protocol';

describe('手元の Worker の命令の一覧', () => {
  it('サーバーが受ける命令はみな手元でも受ける', () => {
    const missing = [...SERVER_COMMANDS].filter((k) => !SIM_COMMANDS.has(k)).sort();
    expect(missing).toEqual([]);
  });
  it('植民地・共同演習・連盟の参戦を受ける', () => {
    for (const k of ['setColony', 'setColonyRule', 'proposeExercise', 'answerExercise', 'joinLeagueWar'])
      expect(SIM_COMMANDS.has(k), k).toBe(true);
  });
});
