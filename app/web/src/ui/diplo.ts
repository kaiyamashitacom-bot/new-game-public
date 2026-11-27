// 外交の画面 (S4-13) の形と字。Worker (worker/diplo.ts) とサーバーが同じ DiploView を送り、画面はこれを読むだけ。
// 量は sim と同じ × 1000 の整数 (お金 100/日 → 100000)。字にするときだけ ÷ 1000。
// 関係の値は 整数 (−100〜+100) にして送る。期限・期間は刻み (画面が「ゲーム ○ 日 (現実 あと 約 ○ 分)」にする)。
import type { AidView } from '@game/sim';
import type { Stage6View } from '@game/sim';
import { diplomacyTable as D, councilTable, resourcesTable, unitTypeByKey, techTable, plain } from '@game/data';
import { realSpan } from './timeText';
import { bigNum } from './numText';

export type RelState = 'war' | 'alliance' | 'nonAggression' | 'peace';

/** 条項 (提案の入力 ClauseInput と、結んだ条約の条項 TreatyClause のどちらも) */
export type ClauseLike = { kind: string } & Record<string, unknown>;

/** 国の一覧の 1 行 (自分の国は入らない) */
export type DiploRow = {
  id: number;
  /** 関係の値 (−100〜+100) */
  rel: number;
  state: RelState;
  /** 人の国 */
  human: boolean;
  /** 結んでいる条約の数 */
  treaties: number;
  /** 自分 → この国の提案の数 (同時に 3 つまで) */
  myOpen: number;
  /** この国 → 自分の提案の数 */
  theirOpen: number;
  /** 眠った国 (サーバーだけが知る。現実 14 日つながらない) */
  dormant?: boolean;
  /** 退会した国 (サーバーだけが知る。コンピューターの国になった) */
  left?: boolean;
  /** 戦争中: 自分の戦勝の点 (整数。自分 − 相手、負もある) と占領中のこの国のマス (講和の領土のはじめの選び、200 まで) */
  vp?: number;
  held?: number[];
  /** 30 日 猶予なしで宣戦できる (この国が条約を破った) */
  freeWar?: boolean;
};

export type DiploDebt = { idx: number; payer: number; payee: number; res: string; perDay: number; owed: number; unpaidDays: number; seizing: boolean; royalty: boolean };

export type DiploTreaty = {
  id: number;
  parties: number[];
  /** ひな形の key (段階 2 の講和はなし) */
  template?: string;
  name: string;
  clauses: ClauseLike[];
  start: number;
  /** -1 = 期限なし */
  end: number;
  filed: boolean;
  alliance: boolean;
  /** 同盟を解く予告ずみ (end が来ると解ける) */
  leaving: boolean;
  /** 賠償・使用料の未払い (自分が払う / 受け取る物だけ) */
  debts: DiploDebt[];
};

export type DiploProposal = {
  id: number;
  from: number;
  to: number;
  template: string;
  clauses: ClauseLike[];
  days: number;
  tick: number;
  expires: number;
  filed?: boolean;
  council?: boolean;
};

export type DiploCall = { ally: number; enemy: number; until: number };

export type VoteChoice = 'yes' | 'no' | 'abstain';
export type DiploMotion = { id: number; kind: string; name: string; text: string; by: number; support: number[]; myVote: VoteChoice | null };
export type DiploCouncil = {
  /** 次の総会の刻み */
  next: number;
  member: boolean;
  rejoining: boolean;
  /** 票の重さ × 1000 */
  myWeight: number;
  totalWeight: number;
  motions: DiploMotion[];
  resolutions: { id: number; kind: string; name: string; text: string; until: number }[];
  record: { tick: number; kind: string; target?: number; pair?: [number, number]; yes: number; no: number; total: number; passed: boolean }[];
  // ---- STAGE6 協約連盟 (S6-02)
  /** 脱退の予告で抜ける刻み (予告していなければ null) */
  leavingAt: number | null;
  /** 抜けている */
  left: boolean;
  /** 除名で申請できない刻み (なければ null) */
  bannedUntil: number | null;
  /** 連盟の基金 (お金 × 1000) */
  fund: number;
  /** 自国への制裁の段 (0〜3) */
  sanctionLevel: number;
  /** 臨時の総会の予定 */
  emergency: { aggressor: number; victim: number; at: number; text: string }[];
  /** いま被害国の側で参戦できる侵略の認定 */
  joinable: { aggressor: number; victim: number; until: number }[];
};

/** 共同軍事演習 (STAGE6 S6-04) */
export type DiploExercise = {
  id: number;
  host: number;
  zone: number;
  sea: boolean;
  start: number;
  end: number;
  running: boolean;
  members: { country: number; name: string; accepted: boolean | null; out: boolean; units: number; inZone: number }[];
  /** 自分が答える番 */
  mine: boolean;
};
export type DiploExercises = {
  list: DiploExercise[];
  links: { with: number; until: number }[];
  /** 場所の候補 (自国の首都・都市・町のある区画) */
  zones: { zone: number; hex: number; name: string }[];
};

/** 植民地 (STAGE6 S6-05) */
export type DiploColony = {
  id: number;
  seat: number;
  seatName: string;
  hexes: number;
  rule: 'light' | 'normal' | 'heavy';
  ruleName: string;
  ruleWait: number;
  /** 満足 × 1000 */
  sat: number;
  satDelta: number;
  linked: boolean;
  store: Record<string, number>;
  sent: Record<string, number>;
  kept: Record<string, number>;
  soldMoney: number;
  lowDays: number;
};
export type DiploColonies = { colonies: DiploColony[]; candidates: { seat: number; name: string }[] };

export type DesignSample = { soft: number; hard: number; defOrBreak: number; kind: 'defense' | 'breakthrough'; speed: number };
export type DiploDesign = {
  id: number;
  country: number;
  name: string;
  unit: string;
  /** 試作が済んでいる */
  ready: boolean;
  /** 買った・借りた図面 (設計した国) */
  origin?: number;
  /** 借りた図面が使えなくなる刻み */
  leaseUntil?: number;
  /** ほかの国の設計: 見本の試験 (済んだら 4 つの数、頼んで待っている、頼んでいない) */
  sample?: DesignSample | 'waiting';
  /** 自分の設計: 図面を渡した国の数 */
  sold?: number;
};

/** 物資の援助・義勇軍の欄 (S5-02・S5-03、sim の aidView + 国ごとの送れるか) */
export type DiploAid = AidView & {
  rows: { id: number; block: string | null; volunteer: string | null; route?: 'land' | 'sea' | 'none'; cap?: number; strength?: number }[];
};

export type DiploView = {
  country: number;
  tick: number;
  rows: DiploRow[];
  treaties: DiploTreaty[];
  /** 自分あての提案 (古い順) */
  incoming: DiploProposal[];
  /** 自分が出した提案 */
  outgoing: DiploProposal[];
  /** 同盟国が攻められた: 参戦を選ぶ */
  calls: DiploCall[];
  /** 効いている非武装の帯 (地図の斜線。条約はどれも世界の記録に出るので全部) */
  dmz: { treaty: number; country: number; hexes: number[] }[];
  marks: { voteHalved: boolean; noNewTreatyUntil: number };
  /** 自分の済んだ研究 (技術の譲り渡しの候補) */
  techs: string[];
  /** 資源の相場 (× 1000、取り決めの目安)。相場がまだなければ空 */
  prices: Record<string, number>;
  council?: DiploCouncil;
  designs: { mine: DiploDesign[]; others: DiploDesign[] };
  /** S5-02・S5-03 物資の援助・義勇軍 (古い版のサーバーは送らない) */
  aid?: DiploAid;
  /** STAGE6: 共同軍事演習・植民地 */
  exercises?: DiploExercises;
  colonies?: DiploColonies;
  /** 段階 6: 最後通牒・従属国・合同・奇襲・総抵抗 (sim の stage6View) */
  s6?: Stage6View;
};

/** 提案を出す前に確かめた答え (Worker / サーバーの diploCheck) */
export type DiploCheck = { reason: string | null; weight: number; vp: number };

/** 援助の道 (Worker / サーバーの aidRoute、国の欄を開いたときに 1 国だけ)。block があれば道は聞かない */
export type AidRouteCheck = { target: number; block: string | null; route?: 'land' | 'sea' | 'none'; cap?: number; strength?: number };

// ------------------------------------------------------------------ 字

export const STATE_NAME: Record<RelState, string> = { war: '戦争', alliance: '同盟', nonAggression: '不可侵', peace: '平和' };
const STATE_ORDER: Record<RelState, number> = { war: 0, alliance: 1, nonAggression: 2, peace: 3 };

/** 並び: 戦争 → 同盟 → 不可侵 → 平和、同じ中は関係の高い順 → 番号 */
export function sortRows(rows: DiploRow[]): DiploRow[] {
  return [...rows].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.rel - a.rel || a.id - b.id);
}

/** 関係の色の段 (見本: +30 以上 良い / −30 以下 悪い) */
export function relTone(rel: number): 'good' | 'mid' | 'bad' {
  return rel >= 30 ? 'good' : rel <= -30 ? 'bad' : 'mid';
}

export const TEMPLATE_KEYS = ['alliance', 'nonAggression', 'passage', 'trade', 'tech', 'peace', 'blueprint'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];
type Tpl = { name: string; days: number; war: boolean; clauses: ClauseLike[] };
const TPL = D.templates as unknown as Record<string, Tpl>;
export function templateName(key: string): string {
  return TPL[key]?.name ?? key;
}
export function templateDays(key: string): number {
  return TPL[key]?.days ?? 365;
}
export function templateWar(key: string): boolean {
  return !!TPL[key]?.war;
}
export const CLAUSE_NAME = D.clauseNames as Record<string, string>;
export const MAX_CLAUSES = D.proposal.maxClauses;
export const MAX_HEXES = D.proposal.maxHexes;
export const MAX_OPEN = D.proposal.maxOpenPerPair;

const RES_NAME: Record<string, string> = Object.fromEntries(resourcesTable.resources.map((r) => [r.key, r.name]));
/** 取り決め・賠償に使える資源 (diplomacy.json prices の key) */
export const TRADE_RES = Object.keys(D.prices).filter((k) => !k.startsWith('_'));
export const resName = (k: string) => RES_NAME[k] ?? k;
const TECH_NAME = new Map(techTable.nodes.map((n) => [n.key, n.name]));
export const techName = (k: string) => TECH_NAME.get(k) ?? k;
export const ARMY_WHAT: Record<string, string> = { land: '陸軍', sea: '艦', air: '航空団' };
export const armyWhatName = (w: string) => ARMY_WHAT[w] ?? unitTypeByKey[w]?.name ?? w;

/** × 1000 の量 → 字 (1,234 / 0.5) */
export function amt(x: number): string {
  const v = x / 1000;
  return v >= 10_000 ? bigNum(v) : Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

/**
 * 条項の 1 行の中身。pair = 提案 (条約) の 2 国 (入力の条項は相手が書かれていないので、ここから決める)。
 * name = 国の名前 (自分は「自国」にしてよい)
 */
export function clauseText(c: ClauseLike, pair: [number, number], name: (id: number) => string): string {
  const n = (k: string) => Number(c[k]);
  const other = (x: number) => (x === pair[0] ? pair[1] : pair[0]);
  const to = (k: string) => (c.to !== undefined ? n('to') : c.payee !== undefined ? n('payee') : c.grantee !== undefined ? n('grantee') : other(n(k)));
  switch (c.kind) {
    case 'statusQuo':
      return 'いまの支配のままで戦争を終える';
    case 'nonAggression':
      return 'おたがいに宣戦できない';
    case 'alliance':
      return '攻められたら参戦を選ぶ・視界を分ける';
    case 'passage':
      if (c.grantor === undefined) return 'おたがいの部隊が土地と鉄道を通れる';
      return `${name(to('grantor'))}の部隊が${name(n('grantor'))}の土地と鉄道を通れる`;
    case 'trade':
      return `${name(n('from'))}が${resName(String(c.give))} ${amt(n('giveAmt'))}/日、${name(to('from'))}が${resName(String(c.get))} ${amt(n('getAmt'))}/日`;
    case 'reparation':
    case 'royalty': {
      const days = c.days !== undefined ? ` を ${n('days')} 日` : '';
      return `${name(n('payer'))}が${resName(String(c.res))} ${amt(n('perDay'))}/日${days}`;
    }
    case 'territory': {
      const hx = (c.hexes as number[]) ?? [];
      return `${name(n('from'))}から${name(to('from'))}へ ${hx.length} マス`;
    }
    case 'demilitarized':
      return `${name(n('country'))}の部隊・防御物を置かない帯 ${((c.hexes as number[]) ?? []).length} マス`;
    case 'armyCap':
      return `${name(n('country'))}の${armyWhatName(String(c.what))}を ${n('max')} まで`;
    case 'tech':
      return `${name(n('from'))}の研究「${techName(String(c.node))}」を${name(to('from'))}へ`;
    case 'blueprint': {
      const lease = c.lease !== undefined ? `貸す (${n('lease')} 日)` : c.until !== undefined && n('until') !== -1 ? '貸す' : '売る';
      return `${name(n('from'))}の設計の図面を${name(to('from'))}へ${lease}`;
    }
    case 'payment':
      return `${name(n('payer'))}が${resName(String(c.res))} ${amt(n('amount'))} を 1 回`;
    case 'puppet':
      return `${name(n('country'))}を${name(other(n('country')))}の傀儡国にする (お金 20%・資源 10% を毎日。独立の気運がある)`;
    default:
      return CLAUSE_NAME[c.kind] ?? c.kind;
  }
}

export function clauseName(kind: string): string {
  return CLAUSE_NAME[kind] ?? kind;
}

/** 条約の長さ (日) の字 */
export function daysName(days: number): string {
  if (days === -1) return '期限なし';
  if (days === 0) return '結んだ日に済む';
  return days % 365 === 0 ? `${days / 365} 年` : `${days} 日`;
}

/** 残りの刻み → 「ゲーム 12 日 (現実 あと 約 24 分)」 */
export function leftText(ticksLeft: number, msPerTick: number): string {
  const t = Math.max(0, ticksLeft);
  const tpd = plain.ticksPerDay;
  const game = t < tpd ? `ゲーム ${t} 時間` : `ゲーム ${Math.floor(t / tpd)} 日`;
  return `${game} (現実 あと ${realSpan(t * msPerTick)})`;
}

/** 条約の残り: 期限なし / 「残り ゲーム 300 日 (現実 あと …)」 */
export function treatyLeft(end: number, tick: number, msPerTick: number): string {
  if (end === -1) return '期限なし';
  if (end <= tick) return '終わった';
  return `残り ${leftText(end - tick, msPerTick)}`;
}

/** 議案の種類の名前 */
export const MOTION_NAME: Record<string, string> = Object.fromEntries(Object.entries(councilTable.kinds).map(([k, v]) => [k, (v as { name: string }).name]));
/** 出せる議案 (加盟の申請・侵略の認定は自動で議題になる) */
export const MOTION_KINDS = Object.keys(MOTION_NAME).filter((k) => k !== 'join' && k !== 'aggression');

/**
 * 提案のボタンを押せるか (押せなければ理由)。最後の答えは sim (命令を送ったときの commandResult)。
 * 画面で前もって薄くするだけ
 */
export function templateBlock(key: string, row: DiploRow, view: Pick<DiploView, 'marks' | 'tick'>): string | null {
  const war = row.state === 'war';
  if (templateWar(key) && !war) return '講和は戦争中の相手だけ';
  if (!templateWar(key) && war) return '戦争中の相手には講和だけ';
  if (row.myOpen >= MAX_OPEN) return `同じ相手に出せる提案は同時に ${MAX_OPEN} つまで`;
  if (view.marks.noNewTreatyUntil > view.tick) return '条約を破って 30 日たっていない (新しい条約を結べない)';
  if (key === 'alliance' && row.state === 'alliance') return 'もう同盟している';
  return null;
}

/** ひな形のはじめの条項 (me = 自分、them = 相手) */
export function templateClauses(key: string, me: number, them: number, row?: DiploRow): ClauseLike[] {
  switch (key) {
    case 'trade':
      return [{ kind: 'trade', from: me, give: 'money', giveAmt: 10000, get: 'iron', getAmt: 5000 }];
    case 'peace': {
      const out: ClauseLike[] = [{ kind: 'statusQuo' }];
      if (row?.held?.length) out.push({ kind: 'territory', from: them, hexes: [...row.held] });
      return out;
    }
    default:
      return (TPL[key]?.clauses ?? []).map((c) => ({ ...c }));
  }
}

/** 地図で選ぶ条項 (領土・非武装の帯) のマスの合計 */
export function mapHexes(clauses: ClauseLike[]): number {
  let n = 0;
  for (const c of clauses) if (c.kind === 'territory' || c.kind === 'demilitarized') n += ((c.hexes as number[]) ?? []).length;
  return n;
}

/** 賠償・使用料の未払いの 1 行 */
export function debtText(d: DiploDebt, name: (id: number) => string): string {
  if (!d.owed) return `${name(d.payer)} → ${name(d.payee)}: 払っている`;
  return `${name(d.payer)}の未払い ${resName(d.res)} ${amt(d.owed)} (${d.unpaidDays} 日分)${d.seizing ? '・差し押さえ中' : ''}`;
}

/** 差し押さえできるか (受け取る側、未払いが 30 日分から) */
export function canSeize(d: DiploDebt, me: number): boolean {
  return d.payee === me && !d.seizing && d.unpaidDays >= D.break.seizeDays;
}

/** 資源の取り決めの目安の 1 行 (自分から見て): 「相場で 1 日 渡す お金 50 分 / 受け取る 45 分 (+11.1%)」 */
export function tradeHint(c: ClauseLike, me: number, prices: Record<string, number>): string | null {
  // 相場の値段は 1 つあたりのお金 × 1000 (sim の market.res。まだなければ目安の値打ち)
  const P = D.prices as unknown as Record<string, number>;
  const price = (k: string) => prices[k] ?? (P[k] ?? 0) * 1000;
  const a = (Number(c.giveAmt) * price(String(c.give))) / 1e6; // from が渡す値打ち
  const b = (Number(c.getAmt) * price(String(c.get))) / 1e6; // from が受け取る値打ち
  const [give, get] = Number(c.from) === me ? [a, b] : [b, a];
  if (!give || !get) return null;
  const diff = Math.round(((give - get) / get) * 1000) / 10;
  const far = Math.abs(diff) > 30;
  return `相場で 1 日 渡す お金 ${bigNum(give)} 分 / 受け取る ${bigNum(get)} 分 (${diff >= 0 ? '+' : ''}${diff}%)${far ? '・相場から大きく離れている' : ''}`;
}
