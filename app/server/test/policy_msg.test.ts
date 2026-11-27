// 国の歩み (S5-01): サーバーの世界でも画面へ届く (Worker と同じ形)。命令は遊ぶ人から受ける
import { describe, expect, it } from 'vitest';
import { orderStartPolicy, policyTick, stateHash } from '@game/sim';
import { testWorld } from '../../packages/sim/test/helpers';
import { policyMsg } from '../src/views2b';
import { SERVER_COMMANDS } from '../src/room';

describe('国の歩みの知らせ (サーバー)', () => {
  it('使っていない国でも一覧が届き、送っても指紋は変わらない (状態を作らない)', () => {
    const w = testWorld();
    const before = stateHash(w);
    const m = policyMsg(w, 1);
    expect(m.type).toBe('policy');
    expect(m.view).toMatchObject({ doing: null, idle: true, doneCount: 0 });
    expect(m.view.nodes.length).toBe(28);
    expect(w.countries[1].policy).toBeUndefined();
    expect(stateHash(w)).toBe(before);
  });
  it('進みは 1 日の区切りに丸めて送る (毎刻み送り直さない)', () => {
    const w = testWorld();
    orderStartPolicy(w, 1, 'landSurvey');
    const at = (n: number) => {
      for (let k = 0; k < n; k++) {
        w.tick++;
        policyTick(w);
      }
      return JSON.stringify(policyMsg(w, 1));
    };
    const a = at(1);
    expect(at(22)).toBe(a); // 同じ日のうちは同じ中身
    const b = at(1); // 24 刻み目で 1 日ぶん進む
    expect(b).not.toBe(a);
    expect(policyMsg(w, 1).view).toMatchObject({ doing: 'landSurvey', progress: 24, daysLeft: 19 });
  });
  it('遊ぶ人から startPolicy・cancelPolicy・repickPolicy を受ける', () => {
    for (const k of ['startPolicy', 'cancelPolicy', 'repickPolicy']) expect(SERVER_COMMANDS.has(k)).toBe(true);
  });
});
