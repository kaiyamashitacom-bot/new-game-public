// 入り方 (Q11) の小さな決まり: #invite= の読み方とリンクの作り方
import { describe, expect, it } from 'vitest';
import { inviteFromText, inviteLink, readInvite } from './deviceKey';

const T = 'inv_' + 'a'.repeat(43);

describe('招待のリンク', () => {
  it('#invite= の inv_ / add_ だけ読む', () => {
    expect(readInvite(`#invite=${T}`)).toBe(T);
    expect(readInvite(`#x=1&invite=add_${'b'.repeat(43)}`)).toBe('add_' + 'b'.repeat(43));
    expect(readInvite('#invite=key_' + 'c'.repeat(43))).toBeUndefined();
    expect(readInvite('#invite=inv_<script>')).toBeUndefined();
    expect(readInvite('')).toBeUndefined();
  });

  it('リンクはサーバーの行き先を残し、開発用の name・debug を外す', () => {
    const u = inviteLink(T, 'http://localhost:4173/?server=ws%3A%2F%2F127.0.0.1%3A8788%2Fws&name=%E3%81%82&debug=1#old');
    expect(u).toBe(`http://localhost:4173/?server=ws%3A%2F%2F127.0.0.1%3A8788%2Fws#invite=${T}`);
    expect(readInvite(new URL(u).hash)).toBe(T);
  });
});

describe('貼ったリンク', () => {
  it('リンクを丸ごとでも、鍵の文字だけでも読む', () => {
    const A = 'add_' + 'd'.repeat(43);
    expect(inviteFromText(`  https://stormring.example/?server=1#invite=${T}\n`)).toBe(T);
    expect(inviteFromText(A)).toBe(A);
    expect(inviteFromText(`invite=${A}`)).toBe(A);
    expect(inviteFromText('key_' + 'e'.repeat(43))).toBeUndefined();
    expect(inviteFromText('こんにちは')).toBeUndefined();
    expect(inviteFromText('')).toBeUndefined();
  });
});
