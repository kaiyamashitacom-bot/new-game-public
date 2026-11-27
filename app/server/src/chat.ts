// ゲームの中のチャット (ユーザーの決定 11/16「チャットは追加」)。サーバー部
// 部屋 (room.ts) から使う中身だけ: 受けた文を整える・連投を止める・残す数・通報 (ユーザー 11/16「通報のみで」。伏せ字・ミュート・消すは作らない)。
// 世界 (sim) には入れない (決まった計算の外。保存は Store の meta)。
//   全体 (all) = つないでいる人みな / 国どうし (pair) = 自国と相手の国 / 同盟 (ally) = 自国と同盟の国 (送った時の国)
import type { Clock, Store } from './ports';

/** 1 通の長さの上限 (字) */
export const CHAT_MAX_LEN = 200;
/** 1 通の行の上限 (それより多い改行は空白にする) */
export const CHAT_MAX_LINES = 4;
/** 残すのは最近の分だけ */
export const CHAT_KEEP = 200;
/** 連投を止める: 前に送ってから CHAT_GAP_MS は送れない。CHAT_BURST_MS の間に CHAT_BURST 通まで */
export const CHAT_GAP_MS = 2000;
export const CHAT_BURST = 5;
export const CHAT_BURST_MS = 30_000;
/** 通報を残す数 (古い方から消す)。1 人が出せる通報は CHAT_REPORTS_PER 件まで (片付くとまた出せる) */
export const CHAT_REPORTS_KEEP = 100;
export const CHAT_REPORTS_PER = 10;
/** 通報の理由の長さ */
export const CHAT_REASON_LEN = 100;

export type ChatChannel = 'all' | 'pair' | 'ally';

/** 1 通 (画面へもこの形で送る) */
export type ChatLine = {
  id: number;
  /** 送った時刻 (ミリ秒) と世界の刻み */
  at: number;
  tick: number;
  ch: ChatChannel;
  /** pair・ally: 見られる国 (送った国が先頭) */
  to?: number[];
  /** 送った人の番号と名前 */
  from: string;
  name: string;
  /** 送った人の国 (0 = 国なし) と、その時の国の名前 */
  fc: number;
  cn: string;
  text: string;
};

export type ChatReport = {
  id: number;
  at: number;
  /** 通報された 1 通 (古くなって消えたあとも中身は残る) */
  line: ChatLine;
  by: string;
  byName: string;
  reason: string;
};

/** 見えない字 (制御文字・幅のない字・向きを変える字) */
function hiddenChar(c: number): boolean {
  return (
    c < 0x20 ||
    (c >= 0x7f && c <= 0x9f) ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069) ||
    c === 0xfeff
  );
}

/** 受けた文を整える: NFKC・制御文字を消す・前後の空白・改行は CHAT_MAX_LINES 行まで。空なら null (長さは見ない) */
export function cleanText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.normalize('NFKC').replace(/\r\n?/g, '\n');
  // 制御文字 (改行のほか) と、向きを変える見えない文字を消す
  s = [...s].filter((ch) => ch === '\n' || !hiddenChar(ch.codePointAt(0)!)).join('');
  s = s
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const lines = s.split('\n');
  if (lines.length > CHAT_MAX_LINES)
    s = [...lines.slice(0, CHAT_MAX_LINES - 1), lines.slice(CHAT_MAX_LINES - 1).join(' ')].join('\n');
  return s || null;
}

/** 字数 (サロゲートの組は 1 字) */
export const charCount = (s: string) => [...s].length;

/** country (0 = 国なし) の人に見えるか */
export function canSee(line: ChatLine, country: number): boolean {
  return line.ch === 'all' || (!!country && !!line.to?.includes(country));
}

type ChatSave = { next: number; lines: ChatLine[] };
type ReportSave = { next: number; reports: ChatReport[] };

export type PostInput = {
  player: string;
  name: string;
  country: number;
  countryName: string;
  ch: ChatChannel;
  /** pair・ally の見られる国 (呼ぶ側が決める) */
  to?: number[];
  text: unknown;
  tick: number;
};

export class Chat {
  private save?: ChatSave;
  private rep?: ReportSave;
  /** 送った時刻 (連投を止める。保存しない) */
  private sent = new Map<string, number[]>();

  constructor(private o: { store: Store; clock: Clock }) {}

  private data(): ChatSave {
    return (this.save ??= JSON.parse(this.o.store.getMeta('chat') ?? '{"next":1,"lines":[]}') as ChatSave);
  }

  private reportsData(): ReportSave {
    return (this.rep ??= JSON.parse(
      this.o.store.getMeta('chatReports') ?? '{"next":1,"reports":[]}',
    ) as ReportSave);
  }

  private write(): void {
    this.o.store.setMeta('chat', JSON.stringify(this.data()));
  }

  private writeReports(): void {
    this.o.store.setMeta('chatReports', JSON.stringify(this.reportsData()));
  }

  /** 世界を作り直したとき (保存はもう消えている) */
  reset(): void {
    this.save = undefined;
    this.rep = undefined;
    this.sent.clear();
  }

  lines(): ChatLine[] {
    return this.data().lines;
  }

  line(id: number): ChatLine | undefined {
    return this.data().lines.find((l) => l.id === id);
  }

  /** country の人に見える分 (古い順) */
  visible(country: number): ChatLine[] {
    return this.data().lines.filter((l) => canSee(l, country));
  }

  /** 1 通を受ける。断るときは理由の文字 */
  post(p: PostInput): ChatLine | string {
    const clean = cleanText(p.text);
    if (clean === null) return '空の文は送れない';
    if (charCount(clean) > CHAT_MAX_LEN) return `長すぎる (${CHAT_MAX_LEN} 字まで)`;
    if ((p.ch === 'pair' || p.ch === 'ally') && !p.country) return '国がないと国どうし・同盟には送れない';
    const now = this.o.clock.now();
    const times = (this.sent.get(p.player) ?? []).filter((t) => now - t < CHAT_BURST_MS);
    const last = times.at(-1);
    if (last !== undefined && now - last < CHAT_GAP_MS) return '続けて送るのが速すぎる (少し待って)';
    if (times.length >= CHAT_BURST)
      return `送るのが多すぎる (${CHAT_BURST_MS / 1000} 秒に ${CHAT_BURST} 通まで。少し待って)`;
    times.push(now);
    this.sent.set(p.player, times);
    const d = this.data();
    const line: ChatLine = {
      id: d.next++,
      at: now,
      tick: p.tick,
      ch: p.ch,
      ...(p.ch !== 'all' ? { to: [...new Set(p.to ?? [])] } : {}),
      from: p.player,
      name: p.name,
      fc: p.country,
      cn: p.countryName,
      text: clean,
    };
    d.lines.push(line);
    if (d.lines.length > CHAT_KEEP) d.lines.splice(0, d.lines.length - CHAT_KEEP);
    this.write();
    return line;
  }

  // ---------------------------------------------------------------- 通報

  reports(): ChatReport[] {
    return this.reportsData().reports;
  }

  /** 通報する。見えている 1 通だけ・自分の文はできない・同じ文は 1 回 */
  report(player: string, name: string, country: number, id: number, reason: unknown): ChatReport | string {
    const line = this.line(id);
    if (!line || !canSee(line, country)) return 'その文はもうない';
    if (line.from === player) return '自分の文は通報できない';
    const r = this.reportsData();
    if (r.reports.some((x) => x.by === player && x.line.id === id)) return 'もう通報した';
    if (r.reports.filter((x) => x.by === player).length >= CHAT_REPORTS_PER)
      return `通報が多すぎる (片付くまで ${CHAT_REPORTS_PER} 件まで)`;
    const why = cleanText(reason) ?? '';
    if (charCount(why) > CHAT_REASON_LEN) return `理由が長すぎる (${CHAT_REASON_LEN} 字まで)`;
    const rep: ChatReport = {
      id: r.next++,
      at: this.o.clock.now(),
      line: { ...line },
      by: player,
      byName: name,
      reason: why,
    };
    r.reports.push(rep);
    if (r.reports.length > CHAT_REPORTS_KEEP) r.reports.splice(0, r.reports.length - CHAT_REPORTS_KEEP);
    this.writeReports();
    return rep;
  }

  /** 通報を片付ける (管理する人が読んだ。文はそのまま) */
  dismiss(reportId: number): boolean {
    const r = this.reportsData();
    const k = r.reports.findIndex((x) => x.id === reportId);
    if (k < 0) return false;
    r.reports.splice(k, 1);
    this.writeReports();
    return true;
  }
}
