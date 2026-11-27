// つなぎ方の言葉 (STAGE3 S3-04)。くわしい説明は app/server/PROTOCOL.md。
// サーバー → ブラウザの多くは、段階 1・2 の Worker の FromWorker (web/src/worker/protocol.ts) と同じ名前・同じ形にした
// (画面は Worker の代わりにサーバーから同じ物を受けられる)。違うのは霧を通してあること (見えない敵は入らない)。
import type { Command, Edition, HistoryYear, NewsItem } from '@game/sim';
import type {
  depotsMsg,
  designPreviewMsg,
  marketMsg,
  policyMsg,
  navalMsg,
  refitOptionsMsg,
  researchMsg,
  wmdCheckMsg,
} from './views2b';
import type { LinkView, NewLink, PersonView } from './invite';
import type { ChatChannel, ChatLine, ChatReport } from './chat';

/** つなぎ方の版。形を変えたら上げる (古い画面は welcome の前に断る) */
export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------- ブラウザ → サーバー (JSON の文字)
export type ClientMsg =
  /** はじめに 1 回。lastTick = 前に受けた最後の刻み (はじめては -1)。devName = 開発用のログイン (localhost だけ) */
  /** token = 端末の鍵 (key_…)、invite = 招待か端末を足すリンクの鍵 (inv_… / add_…。1 回きり)。devName は開発用 (手元だけ) */
  | { type: 'hello'; version: number; lastTick: number; devName?: string; token?: string; invite?: string }
  /** 自分の端末 (招待で入った人だけ): addLink = 端末を足すリンクを作る (1 回きり・15 分)、list = 自分の端末の一覧 */
  | { type: 'device'; op: 'addLink' | 'list' }
  /**
   * ブラウザ通知 (Q9、Web Push): key = VAPID の公開の鍵を聞く、subscribe = PushSubscription.toJSON() の形を渡す
   * (kinds = attacked・proposal・notice のどれを受けるか、なし = 全部)、unsubscribe (endpoint なし = この人の全部)、test = 自分に試しの通知
   */
  | {
      type: 'push';
      op: 'key' | 'subscribe' | 'unsubscribe' | 'test';
      sub?: unknown;
      kinds?: string[];
      endpoint?: string;
    }
  /** 退会 (Q29): 国はコンピューターの国になる。confirm は 'leave' (画面は 2 回聞く) */
  | { type: 'leave'; confirm: string }
  /**
   * チャット (11/16、PROTOCOL 25 章)。send = 送る (ch: all 全体・pair 国どうし (to = 相手の国)・ally 同盟、text は 200 字まで)。
   * history = 見える分を全部 (つないだとき・国が変わったとき)。report = id の 1 通を通報
   */
  | {
      type: 'chat';
      op: 'send' | 'history' | 'report';
      ch?: ChatChannel;
      to?: number;
      text?: string;
      id?: number;
      reason?: string;
    }
  /** 見ている区画 (部隊・建物を送る範囲)。hexPx = 1 マスの幅 (小さいと部隊は送らずまとめの数だけ) */
  | { type: 'view'; chunkIds: number[]; hexPx?: number }
  /** 命令。id はブラウザが付ける番号 (ack・reject・commandResult で返す)。country は setPlayer (開発用) だけ */
  | { type: 'command'; id: number; cmd: Command; country?: number }
  | { type: 'ping'; t: number }
  /** 聞くだけ (時間は進めない) */
  | { type: 'foundCheck'; hex: number }
  | { type: 'foundColors' }
  | { type: 'takeOverCandidates' }
  | { type: 'warCheck'; target: number }
  | { type: 'countryStats'; country: number }
  | { type: 'battleInfo'; id: number }
  /** 段階 2b (Worker と同じ): 研究の画面を開いた・閉じた (開いているあいだ research を送る)・設計の見積もり・改装の先・灰燼弾を撃てるか */
  | { type: 'research'; open: boolean }
  /** 相場のパネル (S4-11): 開いているあいだ market を送る。dev = 指標も (管理する人だけ) */
  | { type: 'market'; open: boolean; dev?: boolean }
  /** 軍隊の欄 (11/13) */
  | { type: 'army'; open: boolean }
  /** 外交の画面 (S4-13): 開いているあいだ diplo を毎日。閉じていても届いた提案・参戦の呼びかけが変わったら送る */
  | { type: 'diplo'; open: boolean }
  /** 提案を出す前の確かめ (seq は画面の番号) */
  | { type: 'diploCheck'; seq: number; target: number; template: string; clauses: unknown[]; days: number }
  /** 援助の道を 1 国だけ (外交の画面の国の欄を開いたとき。11/19) */
  | { type: 'aidRoute'; seq: number; target: number }
  | { type: 'designPreview'; node: string; alloc: Record<string, number> }
  | { type: 'refitOptions'; unitIds: number[] }
  | { type: 'wmdCheck'; carrier: number; target: number; heavy?: boolean }
  /** なぞった並びの見積もり (Worker と同じ。建てるときは画面が buildEdge / buildMany / destroyEdge / repairEdge を送る) */
  | {
      type: 'tracePlan';
      mode: 'road' | 'rail' | 'railRaze' | 'railFix' | { fort: string };
      hexes: number[];
      line: boolean;
      pace: 'rush' | 'normal' | 'slow';
    }
  | { type: 'overlay'; kind: 'none' | 'supply' | 'found' }
  /** ギフトコードを使う (自分の国に。GAME_RULES 20 章)。答えは ack (受けた) か reject */
  | { type: 'redeem'; id: number; code: string }
  /** 管理する人だけ: 配る用のコードを作る / 一覧 / 取り消す (答えは gifts) */
  | { type: 'giftCreate'; name: string; pack: unknown; expiresAt?: number | null }
  | { type: 'giftList' }
  | { type: 'giftRevoke'; codeId: number }
  /**
   * 年表と早送り (S3-13)・古い朝刊 (S3-11)。world = 世界史 / nation = 自国の国史 / editions = 保存した自国の号 (from〜to の刻み) /
   * owners = 早送りの国境 (fromDay〜toDay) / headline = その日の見出し (day)
   */
  | {
      type: 'history';
      what: 'world' | 'nation' | 'editions' | 'owners' | 'headline';
      from?: number;
      to?: number;
      day?: number;
    }
  /** 管理する人の道具 (S3-12・S3-14)。status = いまの様子だけ。growMap = 帯を 1 本足す (更新の日にする) */
  | {
      type: 'admin';
      op:
        | 'status'
        | 'pause'
        | 'resume'
        | 'growMap'
        | 'growthHold'
        | 'growthResume'
        | 'announceUpdate'
        | 'cancelUpdate'
        | 'snapshots'
        | 'restore'
        | 'setSpeed'
        | 'invite'
        | 'cancelInvite'
        | 'people'
        | 'removeDevice'
        | 'removePerson'
        | 'renamePerson'
        | 'resetWorld'
        | 'chatReports'
        | 'chatDismiss'
        | 'bench';
      /** bench (11/18、重さを測る。管理する人だけ): 測る処理の名前と回数。結果は wrangler tail の cpuTime で見る */
      piece?: string;
      n?: number;
      /** 招待と遊ぶ人 (Q11): person = 人の番号 (u…)、device = 端末の番号 (d…)、link = リンクの番号 (l…)、label = 管理用の名前、days = 招待の期限 (1〜30 日、既定 7) */
      person?: string;
      device?: string;
      link?: string;
      label?: string;
      days?: number;
      /** setSpeed: 世界の速さ 0.5 | 1 | 2 | 4 (×1 = 現実 1 時間でゲーム 1 か月) */
      speed?: number;
      /** restore: 戻すまるごとの写しの番号と、確かめ (同じ番号をもう一度。画面は 2 回聞く)。chatDismiss: 通報の番号 */
      id?: number;
      confirm?: number | string;
      /** announceUpdate: 更新の日の時刻 (ミリ秒。いまから 24 時間より後) と、ひと言 */
      at?: number;
      note?: string;
    };

// ---------------------------------------------------------------- サーバー → ブラウザ (wire.ts の形)
export type ChunkRef = { id: number; cx: number; cy: number };

export type CountryView = {
  id: number;
  name: string;
  color: number;
  capital: number;
  capitalName: string;
  /** 人が遊んでいる国 (サーバーでは「遊ぶ人がいる国」。自分の国かは welcome の country で) */
  isPlayer: boolean;
  alive: boolean;
  atWarWith: number[];
  capitalHeldSince: number;
  protectedUntilTick: number;
  /** 持っている灰燼弾の数 (どの国のも見える) */
  wmd?: number;
  flag?: { shape: number; colors: number[]; emblem: number };
  leader?: { name: string; face: number[] };
};

/**
 * 部隊。自分の国の部隊はすべての欄。ほかの国の部隊は見えている物だけで、
 * strength・org は「自分と戦っている戦場の相手」のときだけ (GAME_RULES 10 章「見え方」)。ないときは欄がない
 */
export type UnitInfo = {
  id: number;
  country: number;
  type: number;
  hex: number;
  strength?: number;
  org?: number;
  order: 'idle' | 'move' | 'attack' | 'hold' | 'sea';
  target: number;
  next: number;
  progress: number;
  atSea: boolean;
  supply?: number;
  regrouping: boolean;
  path?: number[];
  supplyMul?: number;
  /** 義勇軍 (S5-03): 送った国 */
  volunteer?: number;
  rank: number;
  exp?: number;
  training?: boolean;
  // ---- 22:0x Worker と同じ自国の部隊の欄 (検証部 H4) ----
  /** 任せた任務と、いまの様子の 1 行 (sim の delegateStatus) */
  delegate?: Record<string, unknown> & { status: string };
  /** 糧食・燃料 (-1 = 使わない)・弾薬の足り具合 ‰ */
  parts?: { food: number; fuel: number; ammo: number };
  /** 積んでいる分で何日もつか (-1 = 使わない) */
  carryDays?: { food: number; fuel: number; ammo: number };
  /** 止まっている理由 (補給の何が尽きたか) */
  halted?: 'food' | 'fuel' | 'ammo';
  /** 補給が届かない (末端の外) */
  unreached?: boolean;
  /** 訓練できない理由 */
  trainBlock?: string | null;
  /** 1 日に進むマス ×1000 (次の 1 歩、なければとなりの最も遅い〜速い) */
  pace?: { min: number; max: number; via: 'rail' | 'road' | 'none' | 'sea' };
};

export type MapFields = {
  terrain: Uint8Array;
  river: Uint8Array;
  riverSize: Uint8Array;
  site: Uint8Array;
  roads: Uint8Array;
  rails: Uint8Array;
  owner: Uint16Array;
  controller: Uint16Array;
};

export type LogView = { tick: number; kind: string; text: string; hex: number; countries: number[] };
export type BattleView = {
  id: number;
  hex: number;
  attacker: number;
  defender: number;
  amphibious: boolean;
  startTick: number;
};

export type ServerMsg =
  /** hello を受けた。country = 自分の国 (0 = まだない)。resume = 差分だけ送る (つなぎ直し) / false なら次に map が来る */
  | {
      type: 'welcome';
      protocol: number;
      player: string;
      country: number;
      tick: number;
      /** 刻みの長さ (ms) と、次の刻みまでのおおよその ms */
      msPerTick: number;
      nextTickIn: number;
      simVersion: number;
      saveVersion: number;
      mapVersion: number;
      resume: boolean;
      /** 世界とゲームの名前 (11/12 23:10 ユーザーの決定)。WORLD_NAME */
      worldName: string;
    }
  /** 地図の全部 (はじめ・つなぎ直しで差分が足りないとき・地図が広がったとき)。fields はマスの番号で引く (区画 id × 1024 + 位置) */
  | {
      type: 'map';
      reason: 'new' | 'grow' | 'load';
      seed: number;
      columnOrder: number[];
      rows: number;
      chunks: ChunkRef[];
      fields: MapFields;
      countries: CountryView[];
      foundingSites: { key: string; hex: number }[];
      ms: number;
    }
  | { type: 'tick'; tick: number; speed: number; stepMs?: number; tension?: number }
  | {
      type: 'ownership';
      chunkIds: number[];
      owner: Uint16Array;
      controller: Uint16Array;
      /** 道路・鉄道 (6 辺のビット、区画ごとに 625)。建て終わった・壊した道を、開き直さずに描き直す (11/13) */
      roads?: Uint8Array;
      rails?: Uint8Array;
    }
  | { type: 'countries'; countries: CountryView[] }
  | { type: 'log'; entries: LogView[] }
  | { type: 'units'; chunkIds: number[]; units: UnitInfo[] }
  | { type: 'unitSummary'; triples: Int32Array }
  | {
      type: 'infra';
      chunkIds: number[];
      building: Uint8Array;
      buildingDamage: Uint8Array;
      fort: Uint8Array;
      fortHp: Uint16Array;
      deposit: Uint8Array;
      /** 防壁・城門のつながり (6 辺のビット。Worker の walls.ts と同じ) */
      wall: Uint8Array;
    }
  /** 大きな建物 (Worker と同じ形) */
  | { type: 'bigBuildings'; items: unknown[] }
  /** なぞった並びの見積もり (Worker の TracePlan と同じ形) */
  | ({ type: 'tracePlan' } & Record<string, unknown>)
  | { type: 'battles'; battles: BattleView[] }
  | { type: 'player'; country: number }
  | { type: 'ledger'; ledger: unknown }
  | { type: 'peaceOffers'; offers: { from: number; tick: number }[] }
  | { type: 'supply'; chunkIds: number[]; values: Uint8Array }
  | { type: 'foundMask'; chunkIds: number[]; values: Uint8Array }
  /** 命令を受けた。tick = 当てる刻み (その刻みの計算で sim が確かめる) */
  | { type: 'ack'; id: number; tick: number }
  /** 命令を断った (サーバーの確かめ、または sim が刻みの中で断った)。code は 5 章の表 */
  | { type: 'reject'; id: number; code: RejectCode; reason: string }
  /** Worker の commandResult と同じ (画面の今の作りのため。ok=false は reject と同じ時に出る) */
  | { type: 'commandResult'; id?: number; kind: string; ok: boolean; reason?: string }
  | { type: 'pong'; t: number; serverTime: number }
  /** 管理する人の道具 bench export (11/18): 世界のまるごとの写しを分けて送る (手元で重さを測るため) */
  | { type: 'worldExport'; part: number; parts: number; tick: number; data: Uint8Array }
  | {
      type: 'foundCheck';
      hex: number;
      ok: boolean;
      reason?: string;
      territory: number[];
      towns: number[];
      look?: unknown;
    }
  | { type: 'foundColors'; choices: { color: number; ok: boolean }[] }
  | { type: 'takeOverCandidates'; countries: number[] }
  | { type: 'warCheck'; target: number; reason: string | null }
  | { type: 'countryStats'; country: number; territory: number; units: number; cap: number }
  | { type: 'battleInfo'; info: unknown }
  /** サーバーの出来事 (通信途絶など。kind = outage / restoreMismatch / paused) */
  | { type: 'serverLog'; entries: { at: number; tick: number; kind: string; text: string }[] }
  /** 朝刊 (S3-11): 開いたとき、前に閉じた刻みより後の号 (古い順。まとめの号 + 1 日ごとの号) */
  | { type: 'newspaper'; editions: Edition[] }
  /**
   * history の答え。owners: base = その日の持ち主 (Uint16 をマスの番号の順に並べて gzip。ブラウザは DecompressionStream で解く)、
   * diffs = 日ごとの差分 (6 バイトずつ = マスの番号 u32 + 持ち主 u16)、days = 早送りで描く日 (replayDays)
   */
  | {
      type: 'history';
      what: 'world' | 'nation' | 'editions' | 'owners' | 'headline';
      years?: HistoryYear[];
      editions?: Edition[];
      owners?: {
        base: { day: number; data: Uint8Array } | null;
        diffs: { day: number; data: Uint8Array }[];
        days: number[];
      };
      headline?: NewsItem | null;
    }
  /** 段階 2b (Worker と同じ形、server/src/views2b.ts)。naval は自国の物と見えているマスの物だけ */
  | ReturnType<typeof researchMsg>
  | ReturnType<typeof designPreviewMsg>
  | ReturnType<typeof refitOptionsMsg>
  | ReturnType<typeof wmdCheckMsg>
  | NonNullable<ReturnType<typeof navalMsg>>
  | NonNullable<ReturnType<typeof depotsMsg>>
  | ReturnType<typeof marketMsg>
  | ReturnType<typeof policyMsg>
  /** 管理する人へ (admin の答え) */
  | {
      type: 'adminState';
      paused: boolean;
      /** 世界の速さ (×0.5・×1・×2・×4) と、1 刻みの現実の長さ (ミリ秒) */
      speed: number;
      msPerTick: number;
      /** 速さを変えた記録 (新しい 10 件、古い順) */
      speeds: SpeedChange[];
      growth: GrowthMeta;
      update: UpdateMeta | null;
      /** op: snapshots のとき: まるごとの写し (新しい順) */
      snapshots?: { id: number; tick: number; createdAt: number; date: string }[];
    }
  /** 招待か端末を足すリンクで入った: この端末の鍵 (端末に残し、次から hello の token で入る。サーバーは鍵を持たない) */
  | { type: 'deviceKey'; key: string; player: string; label: string; device: string }
  /** 端末を足すリンクを作った (token はこのときだけ。画面は #invite=token のリンクにする) */
  | { type: 'deviceLink'; link: NewLink }
  /** 自分の端末の一覧 (current = いまの端末) */
  | { type: 'devices'; devices: PersonView['devices']; current?: string }
  /** 管理する人へ: 招待を作った (token はこのときだけ) */
  | { type: 'invite'; link: NewLink }
  /** 管理する人へ: 遊ぶ人の一覧と、使われていないリンク (鍵は出さない) */
  | { type: 'people'; people: PersonRow[]; links: LinkView[] }
  /** ブラウザ通知: VAPID の公開の鍵 (applicationServerKey、base64url) */
  | { type: 'pushKey'; key: string }
  /** ブラウザ通知の様子 (購読している端末の数と、受ける種類) */
  | { type: 'pushState'; subscribed: number; kinds: string[] }
  /** 退会した (国 country はコンピューターの国になった) */
  | { type: 'left'; country: number }
  /** チャットの文 (full = 見える分を全部、you = 自分の番号。ほかは新しい 1 通) */
  | { type: 'chat'; lines: ChatLine[]; full?: boolean; you?: string }
  /** チャットで断った理由 (送った人だけ。error と分けてパネルに出す) */
  | { type: 'chatError'; message: string; op: string }
  /** 管理する人だけ: 片付いていない通報 (新しい通報が来たときも) */
  | { type: 'chatReports'; reports: ChatReport[] }
  /** 世界の速さが変わった (全員へ)。msPerTick = 新しい 1 刻みの長さ、nextTickIn = 次の刻みまで (welcome と同じ意味) */
  | { type: 'speed'; speed: number; msPerTick: number; tick: number; nextTickIn: number }
  /** 更新の日の予告・止めた (全員へ。hello でも送る)。state: announced = 予告中 / stopped = 止めて写しを取った (新しい版を待つ) */
  | { type: 'updateNotice'; update: UpdateMeta | null }
  | { type: 'error'; message: string }
  /** 管理する人だけ: 配る用のコードの一覧 (使った国・日時つき) */
  | { type: 'gifts'; codes: unknown[] }
  /** 自国の留守の指示・軍・交代中の印・留守の報告 (sim の NationAway そのまま。変わったときだけ) */
  | { type: 'awayState'; nation: number; state: unknown };

/** 断る理由の表 (段階 4 で条約の理由を足す。STAGE3 5 章) */
export const REJECT = {
  notLoggedIn: 'ログインしていない',
  badMessage: '読めない知らせ',
  oldVersion: '画面の版が古い',
  noCountry: '遊ぶ国がまだない',
  notYourUnit: '別の国の部隊',
  notYourCountry: '別の国の命令',
  unknownCommand: 'この命令はサーバーでは使えない',
  tooMany: '多すぎる',
  taken: 'ほかの人が遊んでいる国',
  notAdmin: '管理する人だけ',
  badCode: 'コードが違う',
  codeUsed: 'もう使われたコード',
  codeExpired: '期限の切れたコード',
  halted: '世界が止まっている (作り直しの確かめで止めた)',
  sim: 'sim が断った',
} as const;
export type RejectCode = keyof typeof REJECT;

/** 命令の数の上限 (1 人): 1 秒に 20・1 刻みに 40 */
export const RATE_PER_SEC = 20;
export const RATE_PER_TICK = 40;
/** つなぎ直しのとき、差分だけで済ませる刻みの長さ */
export const RESUME_TICKS = 120;

/** 地図の広がりのサーバーの側の様子 (store の meta `growth`) */
export type GrowthMeta = {
  /** 足した帯の数 (sim の stage3.growth.strips と同じ) */
  strips: number;
  /** 次の更新の日に 1 本足す */
  pending: boolean;
  reasons: string[];
  /** 管理する人が止めている */
  held: boolean;
  /** 最後に条件を見た刻み */
  checkedTick: number;
};

/** 管理の一覧の 1 人: 管理用の名前・国・指導者・端末・最後につないだ時刻 (online = いまつないでいる) */
export type PersonRow = PersonView & {
  country: number;
  countryName?: string;
  leader?: string;
  online: boolean;
};

/** 世界を作り直す (管理する人の resetWorld) の確かめの文字 */
export const RESET_CONFIRM = '世界を消す';

/** 世界とゲームの名前 (11/12 23:10 ユーザーの決定) */
export const WORLD_NAME = { ja: '嵐の環', en: 'Stormring' } as const;

/** 現実 14 日つながらない国は「眠った国」(守りだけ。Q29) */
export const DORMANT_AFTER_MS = 14 * 24 * 3600 * 1000;

/** 世界の速さを変えた記録 (store の meta `speeds`)。at = 現実の時刻 (ミリ秒)、tick = 変えた刻み、by = 管理する人 */
export type SpeedChange = { at: number; tick: number; speed: number; by: string };

/** 更新の日 (S3-14。store の meta `update`) */
export type UpdateMeta = {
  /** 更新の日の時刻 (ミリ秒) と刻み */
  at: number;
  atTick: number;
  note: string;
  state: 'announced' | 'stopped';
};

/** 予告は更新の日の 24 時間前まで (STAGE3 S3-14) */
export const UPDATE_NOTICE_MS = 24 * 3600 * 1000;
