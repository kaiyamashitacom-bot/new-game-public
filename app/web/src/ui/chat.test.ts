// チャットのパネルの中身 (chatModel.ts): 受けた文のまとめ・欄・読んでいない数。サーバー部 (11/16)
import { describe, expect, it } from 'vitest';
import type { ChatLineView } from '../worker/protocol';
import { CHAT_KEEP, EMPTY_CHAT, chatReduce, keyOf, markRead, pairPartners, totalUnread, unreadCounts } from './chatModel';

const line = (id: number, o: Partial<ChatLineView> = {}): ChatLineView => ({
  id,
  at: 0,
  tick: 0,
  ch: 'all',
  from: 'b',
  name: 'B',
  fc: 2,
  cn: 'びー',
  text: `${id}`,
  ...o,
});

describe('チャットのパネルの中身', () => {
  it('全部 (full) で入れ替え、新しい 1 通は足す (同じ番号は 1 つ)。断りは error', () => {
    let s = chatReduce(EMPTY_CHAT, { type: 'chat', full: true, you: 'a', lines: [line(1), line(2)] });
    expect(s.you).toBe('a');
    s = chatReduce(s, { type: 'chat', lines: [line(3)] });
    s = chatReduce(s, { type: 'chat', lines: [line(3)] });
    expect(s.lines.map((l) => l.id)).toEqual([1, 2, 3]);
    s = chatReduce(s, { type: 'chatError', message: '速すぎる', op: 'send' });
    expect(s.error).toBe('速すぎる');
    s = chatReduce(s, { type: 'chat', lines: [line(4, { from: 'a' })] });
    expect(s.error).toBeUndefined(); // 自分の文が通ったら断りは消す
    expect(chatReduce(s, { type: 'tick', tick: 1, speed: 1 } as never)).toBe(s);
    const many = Array.from({ length: CHAT_KEEP + 3 }, (_, k) => line(k + 10));
    expect(chatReduce(s, { type: 'chat', lines: many }).lines).toHaveLength(CHAT_KEEP);
  });

  it('欄: 全体・同盟・国どうしは相手の国ごと', () => {
    expect(keyOf(line(1), 5)).toBe('all');
    expect(keyOf(line(1, { ch: 'ally', to: [2, 5, 7] }), 5)).toBe('ally');
    expect(keyOf(line(1, { ch: 'pair', to: [5, 9] }), 5)).toBe('pair:9');
    expect(keyOf(line(1, { ch: 'pair', to: [9, 5] }), 5)).toBe('pair:9');
  });

  it('読んでいない数: 自分の文は数えない。開いた欄は読んだことに', () => {
    const s = chatReduce(EMPTY_CHAT, {
      type: 'chat',
      full: true,
      you: 'a',
      lines: [
        line(1),
        line(2, { from: 'a' }),
        line(3, { ch: 'pair', to: [9, 5] }),
        line(4, { ch: 'pair', to: [5, 8], from: 'a' }),
        line(5, { ch: 'ally', to: [2, 5] }),
        line(6, { ch: 'pair', to: [8, 5], from: 'd' }),
      ],
    });
    const u = unreadCounts(s, 5, {});
    expect([...u]).toEqual([
      ['all', 1],
      ['pair:9', 1],
      ['ally', 1],
      ['pair:8', 1],
    ]);
    expect(totalUnread(u)).toBe(4);
    const r = markRead(s, 5, {}, 'pair:9');
    expect(r).toEqual({ 'pair:9': 3 });
    expect(markRead(s, 5, r, 'pair:9')).toBe(r); // 変わらなければ同じ物
    expect(totalUnread(unreadCounts(s, 5, r))).toBe(3);
    expect(pairPartners(s, 5)).toEqual([8, 9]);
  });
});
