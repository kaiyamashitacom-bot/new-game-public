// チャットのパネルの中身 (画面の計算だけ。React なし、試験 chat.test.ts)。サーバー部 (11/16)
// サーバーの chat・chatError・chatReports を 1 つの形にまとめ、読んでいない数を数える。
import type { ChatLineView, ChatReportView, FromWorker } from '../worker/protocol';

/** パネルの欄: 全体 / 同盟 / 国どうし (相手の国ごと pair:<国>) */
export type ChatKey = 'all' | 'ally' | `pair:${number}`;

export type ChatState = {
  lines: ChatLineView[];
  /** 自分の番号 (history で届く) */
  you?: string;
  /** 管理する人だけ */
  reports: ChatReportView[];
  /** 最後に断られた理由 */
  error?: string;
};

export const EMPTY_CHAT: ChatState = { lines: [], reports: [] };

/** 画面に持っておく数 (サーバーの CHAT_KEEP と同じ) */
export const CHAT_KEEP = 200;
export const CHAT_MAX_LEN = 200;

/** サーバーからの 1 通を入れる。関係ない物は同じ state を返す */
export function chatReduce(s: ChatState, m: FromWorker): ChatState {
  switch (m.type) {
    case 'chat': {
      if (m.full) return { ...s, lines: m.lines.slice(-CHAT_KEEP), you: m.you ?? s.you, error: undefined };
      const have = new Set(s.lines.map((l) => l.id));
      const add = m.lines.filter((l) => !have.has(l.id));
      if (!add.length) return s;
      const lines = [...s.lines, ...add].sort((a, b) => a.id - b.id).slice(-CHAT_KEEP);
      const mine = add.some((l) => l.from === s.you);
      return { ...s, lines, ...(mine ? { error: undefined } : {}) };
    }
    case 'chatError':
      return { ...s, error: m.message };
    case 'chatReports':
      return { ...s, reports: m.reports };
    default:
      return s;
  }
}

/** 1 通がどの欄か (me = 自分の国) */
export function keyOf(l: ChatLineView, me: number): ChatKey {
  if (l.ch === 'all') return 'all';
  if (l.ch === 'ally') return 'ally';
  const to = l.to ?? [];
  const other = to.find((c) => c !== me) ?? to[0] ?? 0;
  return `pair:${other}`;
}

/** 欄ごとの読んでいない数 (自分の文は数えない)。read = 欄ごとに読んだ最後の番号 */
export function unreadCounts(s: ChatState, me: number, read: Partial<Record<ChatKey, number>>): Map<ChatKey, number> {
  const out = new Map<ChatKey, number>();
  for (const l of s.lines) {
    if (l.from === s.you) continue;
    const k = keyOf(l, me);
    if (l.id > (read[k] ?? 0)) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

export function totalUnread(u: Map<ChatKey, number>): number {
  let n = 0;
  for (const v of u.values()) n += v;
  return n;
}

/** 欄を読んだことにする (その欄の一番新しい番号) */
export function markRead(s: ChatState, me: number, read: Partial<Record<ChatKey, number>>, key: ChatKey): Partial<Record<ChatKey, number>> {
  let top = read[key] ?? 0;
  for (const l of s.lines) if (keyOf(l, me) === key && l.id > top) top = l.id;
  return top === (read[key] ?? 0) ? read : { ...read, [key]: top };
}

/** 国どうしの相手 (話したことのある国、新しい順) */
export function pairPartners(s: ChatState, me: number): number[] {
  const out: number[] = [];
  for (let k = s.lines.length - 1; k >= 0; k--) {
    const key = keyOf(s.lines[k], me);
    if (key.startsWith('pair:')) {
      const c = Number(key.slice(5));
      if (!out.includes(c)) out.push(c);
    }
  }
  return out;
}

/** 字数 (サーバーと同じ数え方: サロゲートの組は 1 字) */
export const charCount = (t: string) => [...t].length;

/** 読んだ番号の保存 (この端末だけ。使えないブラウザでも動く) */
export function loadRead(you: string | undefined): Partial<Record<ChatKey, number>> {
  if (!you) return {};
  try {
    return JSON.parse(localStorage.getItem(`chatRead:${you}`) ?? '{}') as Partial<Record<ChatKey, number>>;
  } catch {
    return {};
  }
}

export function saveRead(you: string | undefined, read: Partial<Record<ChatKey, number>>): void {
  if (!you) return;
  try {
    localStorage.setItem(`chatRead:${you}`, JSON.stringify(read));
  } catch {
    // 保存できなくても数えるのは続ける
  }
}

// ---------------------------------------------------------------- 管理する人の画面へ (通報の一覧)

let reportsNow: ChatReportView[] = [];
const reportListeners = new Set<() => void>();

/** ChatHost が受けた通報を、管理する人の画面 (AdminScreen の「チャット」のタブ) へ渡す */
export const chatReports = {
  get: () => reportsNow,
  set(r: ChatReportView[]) {
    reportsNow = r;
    for (const l of reportListeners) l();
  },
  subscribe(l: () => void) {
    reportListeners.add(l);
    return () => void reportListeners.delete(l);
  },
};
