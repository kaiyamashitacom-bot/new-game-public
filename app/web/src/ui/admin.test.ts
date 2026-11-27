// 管理の画面 (S3-05) の小さな決まり: 見本の 5 つがサーバーの確かめを通る、品の文、コードの様子
import { describe, expect, it } from 'vitest';
import { RESET_WORD, SAMPLES, codeState, itemText, speedAsk } from './AdminScreen';
import type { GiftCodeView } from '../worker/protocol';

describe('管理の画面', () => {
  it('見本の 5 つは品 1〜4 つ・同じ品なし (サーバーの gift.ts checkFriendPack と同じ決まり)', () => {
    expect(SAMPLES.map((s) => s.name)).toEqual(['建国のお祝い', '立て直しの支え', '研究の後押し', '援軍', '戦車の贈り物']);
    for (const s of SAMPLES) {
      const kinds = s.pack.items.map((x) => x.item);
      expect(kinds.length).toBeGreaterThanOrEqual(1);
      expect(kinds.length).toBeLessThanOrEqual(4);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  it('品の文', () => {
    expect(itemText({ item: 'support', days: 60 })).toBe('はじめの支え 60 日');
    expect(itemText({ item: 'units', unit: 'mediumTank', count: 2 })).toBe('中戦車師団 2');
    expect(itemText({ item: 'defense', protect: true })).toBe('トーチカ・保護 +1 日');
  });

  it('コードの様子は 使用済み > 取り消し > 期限切れ > まだ', () => {
    const g: GiftCodeView = { codeId: 1, code: 'ABCDEFGHJK', name: 'x', pack: { items: [] }, expiresAt: 1000, createdAt: 0, revoked: false };
    expect(codeState(g, 500)).toBe('unused');
    expect(codeState(g, 2000)).toBe('expired');
    expect(codeState({ ...g, revoked: true }, 2000)).toBe('revoked');
    expect(codeState({ ...g, revoked: true, used: { player: 'dev:a', country: 3, at: 1, tick: 1 } }, 2000)).toBe('used');
  });

  it('世界の速さの確かめの一言', () => {
    expect(speedAsk(1, 2)).toContain('全員の世界が速くなります');
    expect(speedAsk(4, 0.5)).toContain('全員の世界が遅くなります');
    expect(speedAsk(1, 0.5)).toContain('ゲーム 半月');
  });

  it('世界をリセットの確かめの言葉はサーバーの resetWorld の confirm と同じ', () => {
    expect(RESET_WORD).toBe('世界を消す');
  });
});
