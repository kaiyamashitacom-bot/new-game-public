// 世界の部屋 (STAGE3 S3-01〜S3-06)。中身は sim の step(world, commands) を呼ぶだけ。
// 外とのつながりは差し口 (ports.ts) の 4 つ: clock・alarm・store・つないでいる人 (Conn)。置き場所に左右されない。
import {
  alliesOf,
  SAVE_VERSION,
  SIM_VERSION,
  SHAPE_ROTS,
  TICKS_PER_DAY,
  Occupancy,
  battleNumbers,
  buildOptions,
  buildQueue,
  cannotMoveCapital,
  placeNameOf,
  watchtowerRadius,
  canBuildAt,
  canBuildFort,
  canFoundAt,
  cannotDeclareWar,
  chunkOf,
  foundColors,
  foundableMask,
  foundingPlan,
  fortOptions,
  growthOf,
  growthReasons,
  COMMANDS_2B,
  STAGE3_COMMANDS,
  STAGE4_COMMANDS,
  emptyNationAway,
  dateText,
  buildEditions,
  diffOwners,
  encodeDiff,
  headlineAt,
  nationHistory,
  ownersOf,
  replayDays,
  worldHistory,
  RULES_VERSION,
  finishUpdate,
  WORLD_SPEEDS,
  ledger,
  productionEstimate,
  productionQueue,
  STAGE6_COMMANDS,
  REALM_COMMANDS,
  AID_COMMANDS,
  STAGE6B_COMMANDS,
  STAGE5D_COMMANDS,
  shapeCells,
  shapeOf,
  stateHash,
  step,
  benchPhase,
  takeOverCandidates,
  unitCapOf,
  type Command,
  type CommandEnvelope,
  type Edition,
  type World,
} from '@game/sim';
import { resourcesTable, stage2Tables, unitDefs } from '@game/data';
import {
  MAX_TICKS_PER_WAKE,
  MS_PER_TICK,
  absorbOutage,
  msOf,
  nextWake,
  rebaseSpeed,
  speedOf,
  targetTick,
  tickTime,
  type ClockState,
} from './clock';
import { bigBuildingsMsg, foundLook, hexLine, tracePlan } from './plan';
import { ADMIN_PACKS, cannotRedeem, checkFriendPack, newCode, normalizeCode, type GiftCode } from './gift';
import { Fog } from './fog';
import { nextEventTick } from './events';
import { peekLedgerExtra } from './ledgerExtra';
import { playerOf, type InviteAuth } from './invite';
import { pushKindFor, type WebPush } from './push';
import { Chat, canSee, type ChatLine } from './chat';
import {
  depotsMsg,
  seaLanesMsg,
  airLanesMsg,
  stage5Msg,
  policyMsg,
  designPreviewMsg,
  marketMsg,
  diploMsg,
  diploKey,
  diploCheckMsg,
  aidRouteMsg,
  navalMsg,
  refitOptionsMsg,
  resetMarketMemory,
  researchMsg,
  trackMarket,
  wmdCheckMsg,
} from './views2b';
import { armyList } from '../../web/src/worker/armyList';
import type { Alarm, Auth, Clock, Codec, CommandRow, Conn, ConnInfo, PlayerRow, Store } from './ports';
import {
  PROTOCOL_VERSION,
  RATE_PER_SEC,
  RATE_PER_TICK,
  REJECT,
  RESUME_TICKS,
  type ClientMsg,
  type GrowthMeta,
  type SpeedChange,
  DORMANT_AFTER_MS,
  RESET_CONFIRM,
  WORLD_NAME,
  type UpdateMeta,
  UPDATE_NOTICE_MS,
  type RejectCode,
  type ServerMsg,
} from './protocol';
import { packFrame } from './wire';
import {
  UNIT_HEX_PX,
  battlesMsg,
  countryViews,
  infraMsg,
  mapMsg,
  ownershipMsg,
  unitSummaryMsg,
  unitsMsg,
  visibleLog,
} from './views';

/** まるごとの写し: 現実 6 時間 (4,320 刻み) ごと、直近 8 つ + 毎日 0 時 (17,280 刻みごと) を 7 つ */
export const FULL_EVERY = 6 * 720;
export const FULL_KEEP = 8;
/** 世界を作り直しても残す meta (招待の入り方の人・VAPID の鍵・Cloudflare の作り直しの番号) */
export const RESET_KEEP_META = ['accounts', 'vapid', 'worldReset'];
export const DAILY_EVERY = 24 * 720;
export const DAILY_KEEP = 7;
/** 命令の記録: 直近のまるごとの写しより後 + 現実 7 日 */
/** 通ったら外交の画面を作り直す命令 (Worker の DIPLO_KINDS と同じ) */
const DIPLO_KINDS = new Set<string>([...STAGE4_COMMANDS, ...AID_COMMANDS, ...STAGE6B_COMMANDS, 'declareWar', 'answerPeace', 'proposePeace', 'designWeapon']);

export const COMMAND_KEEP_TICKS = 7 * DAILY_EVERY;
/** つないでいない国を交代中にするまで (現実 5 分) */
export const AWAY_AFTER_MS = 5 * 60 * 1000;
/** サーバーが出す命令の「遊ぶ人」の欄 */
const SERVER_PLAYER = '#server';
/** これより大きい 1 通は gzip して送る */
const GZIP_OVER = 2048;

/** サーバーで受ける命令 (sim の Command の種類)。setPlayer は開発用 (allowClaim のときだけ) */
/** 段階 1・2 の命令 (sim の commands.ts の applyOne)。段階 2b と 3 の命令は sim の一覧 (COMMANDS_2B・STAGE3_COMMANDS) から自動で受ける */
const BASE_COMMANDS = [
  'move',
  'attack',
  'hold',
  'declareWar',
  'renameCountry',
  'foundCountry',
  'takeOverCountry',
  'proposePeace',
  'answerPeace',
  'build',
  'buildEdge',
  'repair',
  'buildMany',
  'rushBuild',
  'demolish',
  'buildFort',
  'convertGate',
  'convertWall',
  'colonize',
  'train',
  'changeGov',
  'stopTrain',
  'cancelBuild',
  'queueProduction',
  'editProduction',
  'setSpawn',
  'setAmmoShare',
  'prioritizeDepot',
  'destroyEdge',
  'repairEdge',
];
/** サーバー (と管理する人) だけが出す命令。遊ぶ人からは受けない (setPlayer は開発用で別に受ける、redeemGift は redeem から) */
export const SERVER_ONLY = new Set<string>([
  'setAway',
  'announceUpdate',
  'announceSpeed',
  'redeemGift',
  'setPlayer',
]);
/** 遊ぶ人から受ける命令 (sim に命令が増えたら、2b・3 の分はここに自動で入る) */
export const SERVER_COMMANDS = new Set<string>(
  [...BASE_COMMANDS, ...COMMANDS_2B, ...STAGE3_COMMANDS, ...STAGE4_COMMANDS, ...REALM_COMMANDS, ...AID_COMMANDS, ...STAGE6B_COMMANDS, ...STAGE6_COMMANDS, ...STAGE5D_COMMANDS].filter(
    (k) => !SERVER_ONLY.has(k),
  ),
);

export type RoomOptions = {
  clock: Clock;
  alarm: Alarm;
  store: Store;
  /** 写しと送る物の形 (手元は codec.ts の nodeCodec) */
  codec: Codec;
  /** ログインの差し口。なければ hello をすべて断る (公開の組み立てで開発用のログインが入らないように) */
  auth?: Auth;
  /**
   * 起動のときの作り直しで、まるごとの写しからやり直す刻みの上限 (Cloudflare の起動の 30 秒の中に収める。Q10)。
   * これより離れていれば、いまの写しを指紋で確かめて使う (やり直しの確かめは省く)。なし = いつもやり直して確かめる (手元)
   */
  replayLimit?: number;
  /** ブラウザ通知 (Q9、Web Push)。留守の国の「攻められた・提案が来た」を送る */
  push?: WebPush;
  /** 招待リンク + 端末の鍵 (Q11)。あれば auth より先に見る (token・invite の hello)。管理する人の招待の道具もここ */
  accounts?: InviteAuth;
  /** 新しい世界を作る (保存がないときだけ呼ぶ) */
  makeWorld: (seed: number) => World;
  seed?: number;
  /** 開発用: もとからある国を選んで遊べる (setPlayer)。手元だけ */
  allowClaim?: boolean;
  /** 管理する人 (遊ぶ人の名前)。手元は --admin で。本番の決め方は Q29 のあと */
  admins?: string[];
  /**
   * S3-07: どの端末もつないでいない国に、現実 5 分で `setAway { nation, on: true }`、戻ったら on: false を
   * サーバーの命令として記録する。sim に setAway が入るまでは切っておく (TO_DEV_SIM「server:」頼み 2)
   */
  away?: boolean;
  /** サーバーの出来事を外へ (手元は console) */
  log?: (text: string) => void;
  /**
   * S3-12: n 本目の帯を世界に足す (sim の growMap と、帯の国を作る所まで)。だめなら理由。
   * 手元は strips.local.ts の localGrow (世界づくり部の暁の大陸 → なければ worldgen の種から)
   */
  grow?: (n: number, world: World) => string | null;
};

/** 世界の拡張をなくした (ユーザーの決定 11/16 22:2x)。grow がないとき、条件も見ず帯も足さない */
export const NO_GROWTH = '世界の拡張はなくした (地図に帯は足さない)';

/** いまの写し (day) を取る間 (120 刻み = 現実 10 分。HOSTING_ESTIMATE_A の書き込みの見積もり) */
const DAY_SNAPSHOT_TICKS = 120;
/** bench dump の 1 回の記録の大きさ (gzip のバイト) */
const DUMP_PART = 64 * 1024;
/** 予定の時刻を書く間 */
const DUE_WRITE_MS = 60_000;
/** 命令の通し番号を先に取る数 */
const SEQ_RESERVE = 256;

/** 地図を広げる条件を見る間 (ゲーム 7 日。建国できる場所の数えが重いため) */
const GROWTH_CHECK_TICKS = 7 * 24;

type Session = {
  conn: Conn;
  info: ConnInfo;
  player?: string;
  /** 入った端末 (招待で入った人だけ。外したら切る) */
  device?: string;
  view: Set<number>;
  hexPx: number;
  overlay: 'none' | 'supply' | 'found';
  /** 研究の画面が開いている (段階 2b) */
  researchOpen?: boolean;
  rateWindow: number;
  rateCount: number;
  last: {
    ledger?: string;
    build?: string;
    prod?: string;
    peace?: string;
    battles?: string;
    big?: string;
    away?: string;
    research?: string;
    naval?: string;
    depots?: string;
    lanes?: string;
    airLanes?: string;
    stage5?: string;
    policy?: string;
    market?: string;
    army?: string;
  };
  /** 相場のパネルが開いている (段階 4、S4-11)。marketDev = 指標も (管理する人だけ) */
  marketOpen?: boolean;
  /** 軍隊の欄 (11/13) を開いている */
  armyOpen?: boolean;
  marketDev?: boolean;
  /** 外交の画面が開いている (S4-13) */
  diploOpen?: boolean;
  /** 外交の知らせを最後に送った日と鍵 (1 日 1 回・変わったときだけ) */
  diploDay?: number;
  diploKey?: string;
  diploGen?: number;
};

type Pending = { env: CommandEnvelope; row: CommandRow; reqId?: number };

/** 刻みをまたいで送る物をためる */
type Batch = {
  ownChunks: Set<number>;
  unitChunks: Set<number>;
  log: World['log'];
  countries: boolean;
  steps: number;
  stepMsMax: number;
  /** この間に命令が通った人 (その人には国の中身をすぐ送る) */
  cmdPlayers: Set<string>;
};

/**
 * 国の中身 (帳簿・列・海と空の道・戦場ほか、sendOwn) を作り直す間 (刻み)。命令が通った人にはその刻みに送る。
 * 11/18「ラグい」: 毎刻み・1 台ごとに作っていて、本番では 1 台つなぐと 1 刻み 200 ms ほど増えていた
 */
const OWN_EVERY_TICKS = 3;

export class WorldRoom {
  world!: World;
  clockState!: ClockState;
  /** 作り直しの確かめで違った (止まって待つ)。理由 */
  halted: string | null = null;
  private readonly sessions = new Set<Session>();
  private readonly pending = new Map<number, Pending[]>();
  private players = new Map<string, PlayerRow>();
  private nextSeq = 1;
  private dueAt: number | undefined;
  private dueWritten: number | undefined;
  /** 命令の通し番号は 256 ずつ先に取って書く (毎回は書かない。落ちても番号は戻らない) */
  private seqReserved = 0;
  private lastDayTick = 0;
  /** 直近 RESUME_TICKS 刻みの、持ち主が変わった区画 (つなぎ直しで差分だけ送る) */
  private ring: { tick: number; chunks: number[] }[] = [];
  private batch: Batch = WorldRoom.newBatch();
  /** 外交の命令が通るたびに増える (Session.diploGen と比べて外交の画面を作り直す) */
  private diploGen = 0;
  private fogs = new Map<number, Fog>();
  /** 1 人 1 刻みの命令の数 (`${player}:${tick}`) */
  private perTick = new Map<string, number>();
  private closed = false;
  /** 国 → 最後の端末が閉じた時刻 (留守の数え始め) */
  private leftAt = new Map<number, number>();
  /** 交代中にした国 */
  private awaySet = new Set<number>();

  constructor(private readonly o: RoomOptions) {}

  /** チャット (11/16。世界の外、保存は meta) */
  private chatHub?: Chat;
  private get chat(): Chat {
    return (this.chatHub ??= new Chat({ store: this.o.store, clock: this.o.clock }));
  }

  private static newBatch(): Batch {
    return {
      ownChunks: new Set(),
      unitChunks: new Set(),
      log: [],
      countries: false,
      steps: 0,
      stepMsMax: 0,
      cmdPlayers: new Set(),
    };
  }

  /** 前の日の持ち主 (国境の差分を取る元。S3-13) */
  private owners?: Uint16Array;

  /** 更新の日のあと、新しい版で読み直したら動かす */
  private resumeAfterOpen = false;

  /** 新しく参加した人が建国できる場所を選べなかった (建国の印が空だった)。地図を広げる条件 2 */
  private noSite = false;

  private say(text: string, kind = 'info'): void {
    this.o.log?.(`[room] ${text}`);
    if (kind !== 'info') {
      const e = { at: this.o.clock.now(), tick: this.world?.tick ?? 0, kind, text };
      this.o.store.putServerLog(e);
      this.broadcast({ type: 'serverLog', entries: [e] });
    }
  }

  // ---------------------------------------------------------------- 起動・作り直し (S3-03)

  /** 保存から作り直す (なければ新しい世界)。起きる予約もする */
  open(fresh: { seed?: number; msPerTick?: number } = {}): void {
    const s = this.o.store;
    const now = this.o.clock.now();
    const clockJson = s.getMeta('clock');
    if (!clockJson) {
      const seed = fresh.seed ?? this.o.seed ?? 1;
      this.world = this.o.makeWorld(seed);
      this.clockState = { startedAt: now, pausedMs: 0, pausedSince: null };
      if (fresh.msPerTick) this.clockState.msPerTick = fresh.msPerTick;
      s.transaction(() => {
        s.setMeta('clock', JSON.stringify(this.clockState));
        s.setMeta('seed', String(seed));
        s.setMeta('simVersion', String(SIM_VERSION));
        s.setMeta('saveVersion', String(SAVE_VERSION));
        s.setMeta('rulesVersion', String(RULES_VERSION));
        this.writeSnapshot('full');
        this.writeSnapshot('day');
      });
      this.say(`新しい世界 (種 ${seed}) を作った`);
    } else {
      this.clockState = JSON.parse(clockJson) as ClockState;
      const was = `${s.getMeta('rulesVersion') ?? '1'}/${s.getMeta('saveVersion') ?? SAVE_VERSION}`;
      if (was !== `${RULES_VERSION}/${SAVE_VERSION}`) this.restoreAcrossVersion(was);
      else this.restore();
      const due = s.getMeta('dueAt');
      const late = absorbOutage(this.clockState, due === undefined ? undefined : Number(due), now);
      if (late > 0) {
        s.setMeta('clock', JSON.stringify(this.clockState));
        const min = Math.round(late / 60000);
        const text =
          min >= 120
            ? `通信途絶 ${Math.round(min / 60)} 時間。世界の時は止まっていた`
            : `通信途絶 ${min} 分。世界の時は止まっていた`;
        this.say(text, 'outage');
      }
    }
    for (const p of s.getPlayers()) this.players.set(p.name, p);
    for (const c of JSON.parse(s.getMeta('away') ?? '[]') as number[]) this.awaySet.add(c);
    // 起動したときはだれもつないでいない: 遊ぶ人の国はみな、いまから留守を数える
    for (const c of this.playerCountries()) if (!this.awaySet.has(c)) this.leftAt.set(c, now);
    this.nextSeq = Number(s.getMeta('nextSeq') ?? '1');
    this.seqReserved = this.nextSeq;
    this.lastDayTick = this.world.tick;
    this.owners = ownersOf(this.world);
    const day0 = Math.floor(this.world.tick / TICKS_PER_DAY);
    // 30 日ごとの持ち主の写しが近くにあるか (11/16: 0 日目からだと起動のたびに 259 行を読むので、近い 30 日だけ見る)
    if (!s.listArchive('ownersBase', 0, Math.max(0, day0 - 30), day0).length) this.putOwnersBase(day0);
    if (this.resumeAfterOpen) {
      this.resumeAfterOpen = false;
      this.setPaused(false);
    }
    this.schedule();
  }

  /**
   * 更新の日のあと (S3-14): ルールか保存の版が変わった。命令の記録からは作り直さず (版をまたぐと結果が変わりうる)、
   * いちばん新しい写しを新しい版で読む (deserialize が版を読み替える)。更新の日の記録を出し、写しを取り直して動かす
   */
  private restoreAcrossVersion(was: string): void {
    const s = this.o.store;
    const snaps = [...s.listSnapshots('day'), ...s.listSnapshots('full')].sort((a, b) => b.tick - a.tick);
    if (!snaps[0]) throw new Error('保存に写しがない');
    const world = this.o.codec.decodeWorld(s.getSnapshot(snaps[0].id)!.data);
    const later = s.commandsFrom(world.tick).length;
    this.world = world;
    finishUpdate(world, Number(was.split('/')[0]) || 1);
    s.transaction(() => {
      s.setMeta('simVersion', String(SIM_VERSION));
      s.setMeta('saveVersion', String(SAVE_VERSION));
      s.setMeta('rulesVersion', String(RULES_VERSION));
      this.writeSnapshot('full');
      this.writeSnapshot('day');
    });
    const u = this.updateMeta();
    if (u?.state === 'stopped') {
      s.setMeta('update', '');
      this.resumeAfterOpen = true; // 遅れの計算 (absorbOutage) のあとで動かす (止めていた長さを二重に数えない)
    }
    this.say(
      `更新の日: 版 ${was} → ${RULES_VERSION}/${SAVE_VERSION} で読み直した (刻み ${world.tick}${later ? `、写しより後の命令 ${later} 件は新しい版で当てる` : ''})`,
      'updateDay',
    );
  }

  /** まるごとの写し + 命令の記録 → いまの写しと同じかを確かめて使う */
  private restore(): void {
    const s = this.o.store;
    const fulls = s.listSnapshots('full');
    const days = s.listSnapshots('day');
    const day = days[0];
    const full = fulls.find((f) => !day || f.tick <= day.tick) ?? fulls[0];
    if (!full) throw new Error('保存に写しがない');
    if (day && day.tick - full.tick > (this.o.replayLimit ?? Infinity)) {
      // 速い作り直し: いまの写しをそのまま使う (指紋が合えば)。そのあとの命令だけ当てる
      const w = this.o.codec.decodeWorld(s.getSnapshot(day.id)!.data);
      if (stateHash(w) === day.hash) {
        this.world = w;
        for (const r of s.commandsFrom(w.tick)) this.queue(r);
        this.say(
          `作り直した: 刻み ${w.tick} (いまの写しから。まるごとの写し ${full.tick} からのやり直しは省いた)`,
        );
        return;
      }
    }
    const world = this.o.codec.decodeWorld(s.getSnapshot(full.id)!.data);
    const cmds = s.commandsFrom(full.tick);
    const byTick = groupByTick(cmds);
    if (day && day.tick > full.tick) {
      while (world.tick < day.tick) step(world, byTick.get(world.tick) ?? []);
      const h = stateHash(world);
      if (h !== day.hash) {
        // 違う: 作り直したほうは使わず、いまの写しで止まって待つ (壊れたまま進めない)
        this.world = this.o.codec.decodeWorld(s.getSnapshot(day.id)!.data);
        this.halted = `作り直しの指紋 ${h} がいまの写し ${day.hash} (刻み ${day.tick}) と違う`;
        this.say(this.halted, 'restoreMismatch');
        return;
      }
    }
    this.world = world;
    // まだ計算していない刻みの命令 (落ちる前に受けた物)
    for (const r of cmds) if (r.tick >= world.tick) this.queue(r);
    this.say(`作り直した: 刻み ${world.tick} (写し ${full.tick} から)`);
  }

  private queue(row: CommandRow, reqId?: number): void {
    const env = envOf(row);
    let list = this.pending.get(row.tick);
    if (!list) this.pending.set(row.tick, (list = []));
    list.push({ env, row, reqId });
  }

  private writeSnapshot(kind: 'day' | 'full'): void {
    const s = this.o.store;
    const w = this.world;
    const row = {
      id: 0,
      kind,
      tick: w.tick,
      hash: stateHash(w),
      createdAt: this.o.clock.now(),
      data: this.o.codec.encodeWorld(w),
    };
    s.transaction(() => {
      if (kind === 'day') for (const d of s.listSnapshots('day')) s.deleteSnapshot(d.id);
      s.putSnapshot(row);
      if (kind === 'full') this.prune();
    });
  }

  /** 残す長さを過ぎた写し・命令を消す (ゲームの保存場所の中だけ) */
  private prune(): void {
    const s = this.o.store;
    const fulls = s.listSnapshots('full');
    const keep = new Set(fulls.slice(0, FULL_KEEP).map((f) => f.id));
    const daily = fulls.filter((f) => f.tick % DAILY_EVERY === 0).slice(0, DAILY_KEEP);
    for (const f of daily) keep.add(f.id);
    for (const f of fulls) if (!keep.has(f.id)) s.deleteSnapshot(f.id);
    const latest = fulls[0];
    if (latest) s.deleteCommandsBefore(Math.min(latest.tick, this.world.tick - COMMAND_KEEP_TICKS));
  }

  // ---------------------------------------------------------------- 時計 (S3-02)

  get connected(): boolean {
    for (const x of this.sessions) if (x.player) return true;
    return false;
  }

  private schedule(): void {
    if (this.closed) return;
    const now = this.o.clock.now();
    let at = this.halted
      ? now + 600_000
      : nextWake(this.clockState, this.world.tick, now, this.connected, nextEventTick(this.world));
    // 留守の交代の時刻にも起きる
    if (this.o.away && !this.halted)
      for (const [c, t] of this.leftAt)
        if (!this.awaySet.has(c)) at = Math.min(at, Math.max(now + 50, t + AWAY_AFTER_MS));
    const u = this.updateMeta();
    if (u?.state === 'announced' && !this.halted) at = Math.min(at, Math.max(now + 50, u.at));
    this.dueAt = at;
    // 予定の時刻は 1 分に 1 回まで書く (通信途絶の見積もりに使うだけ。毎刻み書くと書き込みが多い。HOSTING_ESTIMATE_A)
    if (this.dueWritten === undefined || Math.abs(at - this.dueWritten) >= DUE_WRITE_MS || !this.connected) {
      this.o.store.setMeta('dueAt', String(at));
      this.dueWritten = at;
    }
    this.o.alarm.set(at, () => this.wake());
  }

  /** アラームで起きた: 遅れを見て、今の刻みまで (最大 MAX_TICKS_PER_WAKE 刻み) 進める */
  wake(): void {
    if (this.closed) return;
    const now = this.o.clock.now();
    const late = absorbOutage(this.clockState, this.dueAt, now);
    if (late > 0) {
      this.o.store.setMeta('clock', JSON.stringify(this.clockState));
      this.say(`通信途絶 ${Math.round(late / 60000)} 分。世界の時は止まっていた`, 'outage');
    }
    if (!this.halted) {
      this.checkAway(now);
      this.checkDormant(now);
      const u = this.updateMeta();
      if (u?.state === 'announced' && now >= u.at) {
        // その時刻の刻みまで追いついてから止める。1 回は MAX_TICKS_PER_WAKE まで (残りはすぐ次の起き上がりで。
        // 1 回で全部回すと DO の計算時間の上限 30 秒を越え、起きるたびに同じ計算をして止まり続ける 11/16)
        this.catchUp(u.at);
        if (this.halted || this.world.tick >= targetTick(this.clockState, u.at)) this.beginUpdate(u);
      } else this.catchUp(now);
    }
    this.schedule();
  }

  /**
   * 管理する人の道具: まるごとの写し id から戻す (STAGE3「管理する人の道具」)。戻した刻みより後の命令・写しは消える。
   * 世界の時計は戻した刻みに合わせる (戻した分は止まっていた長さに入れる)。確かめに同じ番号を 2 回 (id と confirm)
   */
  restoreSnapshot(id: number, confirm: number): string | null {
    const s = this.o.store;
    const head = s.listSnapshots('full').find((f) => f.id === id);
    if (!head) return 'その写しはない';
    if (confirm !== id) return '確かめの番号が違う (戻すと、その刻みより後の命令は消える)';
    const world = this.o.codec.decodeWorld(s.getSnapshot(id)!.data);
    const now = this.o.clock.now();
    this.catchUp(now);
    const from = this.world.tick;
    s.transaction(() => {
      s.deleteCommandsFrom(head.tick);
      for (const k of ['day', 'full'] as const)
        for (const x of s.listSnapshots(k))
          if (x.tick > head.tick || x.kind === 'day') s.deleteSnapshot(x.id);
    });
    this.world = world;
    this.pending.clear();
    this.halted = null;
    // 時計: いまの刻みが戻した刻みになるよう、差を止まっていた長さに入れる
    const c = this.clockState;
    const ahead = targetTick(c, now) - world.tick;
    if (ahead > 0) c.pausedMs += ahead * msOf(c);
    s.setMeta('clock', JSON.stringify(c));
    this.writeSnapshot('day');
    this.lastDayTick = world.tick;
    this.owners = ownersOf(world);
    this.ring = [];
    this.fogs.clear();
    this.say(`管理する人が写しから戻した: 刻み ${from} → ${world.tick}`, 'restored');
    for (const x of this.sessions) if (x.player) this.sendWorld(x, -1);
    this.schedule();
    return null;
  }

  /**
   * 世界を作り直す (管理する人、ユーザーの決定 11/13 00:4x)。置き直さずにその場で: 世界・命令・写し・遊ぶ人・記録を消し、
   * 新しい種 (前の種 + 1) で新しい世界を作る。管理する人 (端末の鍵ごと) と VAPID の鍵とサーバーの出来事は残し、
   * ほかの人と招待は消す。世界の速さはそのまま。つないでいる人はみな切る (つなぎ直してもらう)。元には戻せない
   */
  resetWorld(player: string, confirm: string): string | null {
    if (confirm !== RESET_CONFIRM)
      return `確かめの文字が違う (「${RESET_CONFIRM}」と打つ。消した世界は戻せない)`;
    const s = this.o.store;
    const from = this.world.tick;
    const seed = Number(s.getMeta('seed') ?? this.o.seed ?? 1) + 1;
    const msPerTick = this.clockState.msPerTick;
    for (const x of [...this.sessions]) {
      this.send(x, { type: 'error', message: '管理する人が世界を作り直した。つなぎ直して' });
      x.conn.close(4002, 'reset');
    }
    this.sessions.clear();
    this.o.alarm.clear();
    s.resetAll(RESET_KEEP_META);
    this.o.accounts?.keepAdminsOnly();
    this.pending.clear();
    this.players.clear();
    this.nextSeq = 1;
    this.seqReserved = 0;
    this.dueAt = undefined;
    this.dueWritten = undefined;
    this.ring = [];
    this.batch = WorldRoom.newBatch();
    this.fogs.clear();
    this.perTick.clear();
    this.leftAt.clear();
    this.awaySet.clear();
    this.owners = undefined;
    this.resumeAfterOpen = false;
    this.noSite = false;
    this.halted = null;
    resetMarketMemory();
    this.chat.reset();
    this.open({ seed, msPerTick });
    this.say(
      `管理する人 ${player} が世界を作り直した (刻み ${from} の世界を消し、種 ${seed} の新しい世界)`,
      'resetWorld',
    );
    return null;
  }

  // ---------------------------------------------------------------- チャット (11/16、PROTOCOL 25 章)

  /** 人の名前 (招待の名前、なければ番号) */
  private nameOf(player: string): string {
    return this.o.accounts?.labelOf(player) ?? this.players.get(player)?.name ?? player;
  }

  private chatHistory(x: Session, me: number): void {
    const p = x.player!;
    this.send(x, {
      type: 'chat',
      full: true,
      you: p,
      lines: this.chat.visible(me),
    });
  }

  private chatMsg(x: Session, me: number, m: Extract<ClientMsg, { type: 'chat' }>): void {
    const p = x.player!;
    const fail = (message: string) => this.send(x, { type: 'chatError', message, op: String(m.op) });
    const w = this.world;
    if (m.op === 'history') return this.chatHistory(x, me);
    if (m.op === 'report') {
      const r = this.chat.report(p, this.nameOf(p), me, Number(m.id), m.reason);
      if (typeof r === 'string') return fail(r);
      // 中身はみなに配らない (サーバーの記録と管理する人だけ)
      this.o.log?.(`[room] チャットの通報 #${r.id} (${p} → ${r.line.from}、文 #${r.line.id})`);
      this.toAdmins({ type: 'chatReports', reports: this.chat.reports() });
      return;
    }
    if (m.op !== 'send') return fail('知らない op');
    const ch = m.ch ?? 'all';
    let to: number[] | undefined;
    if (ch === 'pair') {
      const t = Number(m.to);
      if (!me) return fail('国がないと国どうしには送れない');
      if (t === me) return fail('相手の国を選んで');
      if (!w.countries[t]?.alive) return fail('相手の国がない');
      if (!this.playerCountries().has(t)) return fail('相手の国に遊ぶ人がいない');
      to = [me, t];
    } else if (ch === 'ally') {
      if (!me) return fail('国がないと同盟には送れない');
      const allies = alliesOf(w, me);
      if (!allies.length) return fail('同盟の国がない');
      to = [me, ...allies];
    } else if (ch !== 'all') return fail('知らない送り先');
    const line = this.chat.post({
      player: p,
      name: this.nameOf(p),
      country: me,
      countryName: me ? (w.countries[me]?.name ?? '') : '',
      ch,
      to,
      text: m.text,
      tick: w.tick,
    });
    if (typeof line === 'string') return fail(line);
    this.chatDeliver(line);
  }

  /** 1 通を見られる人へ */
  private chatDeliver(line: ChatLine): void {
    for (const y of this.sessions)
      if (y.player && canSee(line, this.countryOf(y.player))) this.send(y, { type: 'chat', lines: [line] });
  }

  private toAdmins(m: ServerMsg): void {
    for (const y of this.sessions) if (this.isAdmin(y.player)) this.send(y, m);
  }

  private chatAdmin(x: Session, m: Extract<ClientMsg, { type: 'admin' }>): void {
    if (m.op === 'chatDismiss') this.chat.dismiss(Number(m.id));
    if (m.op === 'chatReports') this.send(x, { type: 'chatReports', reports: this.chat.reports() });
    else this.toAdmins({ type: 'chatReports', reports: this.chat.reports() });
  }

  // ---------------------------------------------------------------- 更新の日 (S3-14)

  private updateMeta(): UpdateMeta | null {
    const raw = this.o.store.getMeta('update');
    return raw ? (JSON.parse(raw) as UpdateMeta) : null;
  }

  private saveUpdate(u: UpdateMeta | null): void {
    this.o.store.setMeta('update', u ? JSON.stringify(u) : '');
    this.broadcast({ type: 'updateNotice', update: u });
  }

  /** 予告 (管理する人。24 時間より前に)。sim の命令 announceUpdate を role admin で記録する (世界の記録と朝刊に出る) */
  announceUpdate(player: string, at: number, note = ''): string | null {
    const now = this.o.clock.now();
    if (!(Number.isFinite(at) && at >= now + UPDATE_NOTICE_MS)) return '更新の日は 24 時間より先の時刻にする';
    if (this.updateMeta()) return 'もう予告してある (取り消してから)';
    this.catchUp(now);
    const atTick = targetTick(this.clockState, at);
    const me = this.countryOf(player);
    const by = this.world.countries[me]?.alive
      ? me
      : (this.world.countries.find((c) => c && c.alive)?.id ?? 0);
    const text = String(note).slice(0, 80);
    this.record(
      player,
      by,
      { kind: 'announceUpdate', at: atTick, note: text } as Command,
      this.world.tick,
      -1,
      'admin',
    );
    this.saveUpdate({ at, atTick, note: text, state: 'announced' });
    this.say(
      `更新の日の予告: ${new Date(at).toISOString()} (刻み ${atTick})${text ? ` ${text}` : ''}`,
      'updateNotice',
    );
    this.schedule();
    return null;
  }

  /**
   * 世界の速さを変える (管理する人)。×1 = 現実 1 時間でゲーム 1 か月。刻みの数で進むので、同じ命令なら同じ結果のまま。
   * いまの刻みまで進めてから、そこから先を新しい長さで数える。記録 (meta speeds) と世界の記録 (announceSpeed → 朝刊 1 面) に残し、
   * 全員に新しい刻みの長さを送る。予告中の更新の日は現実の時刻のままなので、刻みを数え直して予告し直す
   */
  setSpeed(player: string, speed: number): string | null {
    if (!(WORLD_SPEEDS as readonly number[]).includes(speed)) return '世界の速さは ×0.5・×1・×2・×4 のどれか';
    const c = this.clockState;
    const was = speedOf(c);
    if (was === speed) return null;
    const now = this.o.clock.now();
    // 追いつくのは 1 回ぶん (MAX_TICKS_PER_WAKE) だけ。遅れが残っても、rebaseSpeed は今の位置 (刻みの数) を保つので、
    // 残りの遅れはそのまま次の起き上がりで計算する (全部ここで回すと 30 秒の上限を越える 11/16)
    this.catchUp(now);
    rebaseSpeed(c, now, MS_PER_TICK / speed, this.world.tick);
    const s = this.o.store;
    const log = this.speedLog();
    log.push({ at: now, tick: this.world.tick, speed, by: player });
    s.transaction(() => {
      s.setMeta('clock', JSON.stringify(c));
      s.setMeta('speeds', JSON.stringify(log.slice(-50)));
    });
    const me = this.countryOf(player);
    const by = this.world.countries[me]?.alive
      ? me
      : (this.world.countries.find((k) => k && k.alive)?.id ?? 0);
    this.record(player, by, { kind: 'announceSpeed', speed } as Command, this.world.tick, -1, 'admin');
    this.say(`世界の速さ: ×${was} → ×${speed} (刻み ${this.world.tick})`, 'speed');
    const u = this.updateMeta();
    if (u?.state === 'announced') {
      const atTick = Math.max(this.world.tick + 1, targetTick(c, u.at));
      if (atTick !== u.atTick) {
        this.record(
          player,
          by,
          { kind: 'announceUpdate', at: atTick, note: u.note } as Command,
          this.world.tick,
          -1,
          'admin',
        );
        this.saveUpdate({ ...u, atTick });
      }
    }
    this.broadcast({
      type: 'speed',
      speed,
      msPerTick: msOf(c),
      tick: this.world.tick,
      nextTickIn: Math.max(0, tickTime(c, this.world.tick + 1) - now),
    });
    this.schedule();
    return null;
  }

  /** 速さを変えた記録 (古い順、最大 50) */
  private speedLog(): SpeedChange[] {
    return JSON.parse(this.o.store.getMeta('speeds') || '[]') as SpeedChange[];
  }

  /** その時刻: 帯を足す印があれば足し、世界を止めてまるごとの写しを取る。あとは新しい版で立ち上げ直す */
  private beginUpdate(u: UpdateMeta): void {
    const g = this.growthMeta();
    if (g.pending && !g.held && this.o.grow) this.growMap();
    this.setPaused(true);
    this.writeSnapshot('day');
    this.writeSnapshot('full');
    this.saveUpdate({ ...u, state: 'stopped' });
    this.say('更新の日: 世界を止めて写しを取った。新しい版で立ち上げ直す', 'update');
  }

  /** 今の刻みまで進める (1 回 MAX_TICKS_PER_WAKE まで)。進めた刻みの数 */
  catchUp(now = this.o.clock.now()): number {
    if (this.halted) return 0;
    const target = Math.min(targetTick(this.clockState, now), this.world.tick + MAX_TICKS_PER_WAKE);
    let n = 0;
    while (this.world.tick < target) {
      this.advanceOne();
      trackMarket(this.world);
      n++;
    }
    if (n > 0) {
      if (this.world.tick - this.lastDayTick >= DAY_SNAPSHOT_TICKS) {
        this.writeSnapshot('day');
        this.lastDayTick = this.world.tick;
      }
      this.flush();
    }
    return n;
  }

  /** 1 刻み (その刻みに当てた命令を通し番号の順で) */
  private advanceOne(): void {
    const w = this.world;
    const t = w.tick;
    const list = this.pending.get(t) ?? [];
    this.pending.delete(t);
    for (const k of this.perTick.keys())
      if (Number(k.slice(k.lastIndexOf(':') + 1)) <= t) this.perTick.delete(k);
    const t0 = performance.now();
    const r = step(
      w,
      list.map((p) => p.env),
    );
    this.batch.stepMsMax = Math.max(this.batch.stepMsMax, performance.now() - t0);
    this.batch.steps++;
    // 命令の答え
    const rejected = new Map(r.rejected.map((x) => [x.seq, x]));
    for (const p of list) {
      const x = rejected.get(p.row.seq);
      if (x) {
        this.toPlayer(p.row.player, [
          { type: 'reject', id: p.reqId ?? -1, code: 'sim', reason: x.reason },
          { type: 'commandResult', id: p.reqId, kind: x.kind, ok: false, reason: x.reason },
        ]);
        if (x.kind === 'redeemGift') this.unuseGift(p.env.cmd);
      } else {
        this.batch.cmdPlayers.add(p.row.player);
        this.afterAccepted(p, t);
      }
    }
    // 外交の命令が通ったら、次に送るときに外交の画面を作り直す (両方の国の札が変わる)
    if (list.some((p) => DIPLO_KINDS.has(p.env.cmd.kind) && !rejected.has(p.row.seq))) this.diploGen++;
    // 送る物をためる
    const own = new Set<number>();
    for (const h of r.changedHexes) own.add(chunkOf(h));
    for (const c of own) this.batch.ownChunks.add(c);
    for (const c of r.changedChunks) this.batch.unitChunks.add(c);
    this.batch.log.push(...r.log);
    if (
      r.defeated.length ||
      r.log.some(
        (e) => e.kind === 'war' || e.kind === 'peace' || e.kind === 'founded' || e.kind === 'takeOver',
      )
    )
      this.batch.countries = true;
    this.ring.push({ tick: t, chunks: [...own] });
    while (this.ring.length && this.ring[0].tick < w.tick - RESUME_TICKS) this.ring.shift();
    if (w.tick % FULL_EVERY === 0) this.writeSnapshot('full');
    if (w.tick % GROWTH_CHECK_TICKS === 0) this.checkGrowth();
    if (w.tick % TICKS_PER_DAY === 0) this.archiveDay();
  }

  // ---------------------------------------------------------------- 朝刊と年表 (S3-11・S3-13)

  /** ゲーム 1 日ごと: 持ち主が変わったマスを保存。30 日ごとに持ち主の写しも (早送りの起点) */
  private archiveDay(): void {
    const w = this.world;
    const day = w.tick / TICKS_PER_DAY;
    const d = diffOwners(w, this.owners ?? ownersOf(w));
    this.owners = d.prev;
    if (d.changes.length)
      this.o.store.putArchive({ kind: 'owners', nation: 0, key: day, data: encodeDiff(d.changes) });
    if (day % 30 === 0) this.putOwnersBase(day);
  }

  private putOwnersBase(day: number): void {
    const o = ownersOf(this.world);
    const raw = new Uint8Array(o.buffer, o.byteOffset, o.byteLength);
    const put = (z: Uint8Array) =>
      this.o.store.putArchive({
        kind: 'ownersBase',
        nation: 0,
        key: day,
        // Node の Buffer は JSON にすると toJSON で崩れるので、ふつうの Uint8Array に写す
        data: Uint8Array.from(z),
      });
    const { gzip, gzipAsync } = this.o.codec;
    if (gzip) put(gzip(raw));
    else if (gzipAsync)
      // Cloudflare: 圧縮は非同期 (書くのは少しあと。そのあいだに閉じても、次の 30 日目か起動のときに作り直す)
      void gzipAsync(Uint8Array.from(raw)).then((z) => {
        if (!this.closed) put(z);
      });
  }

  /** 開いたときの朝刊: 前に閉じた刻み from から いままでの号を作って保存し、送る。霧の外の敵の動きは入れない */
  private sendNewspaper(x: Session, me: number, from: number): void {
    const w = this.world;
    if (!me || !(from >= 0) || w.tick - from <= RESUME_TICKS) return;
    const fog = this.fogFor(me);
    fog?.recompute();
    const editions = buildEditions(w, me, from, w.tick, fog ? { visible: (h) => fog.isVisible(h) } : {});
    const enc = new TextEncoder();
    this.o.store.transaction(() => {
      for (const e of editions)
        this.o.store.putArchive({
          kind: 'edition',
          nation: me,
          key: e.to,
          data: enc.encode(JSON.stringify(e)),
        });
    });
    this.send(x, { type: 'newspaper', editions });
  }

  private history(x: Session, me: number, m: Extract<ClientMsg, { type: 'history' }>): void {
    const w = this.world;
    const today = Math.floor(w.tick / TICKS_PER_DAY);
    const s = this.o.store;
    switch (m.what) {
      case 'world':
        return this.send(x, { type: 'history', what: 'world', years: worldHistory(w) });
      case 'nation':
        return this.send(x, { type: 'history', what: 'nation', years: me ? nationHistory(w, me) : [] });
      case 'editions': {
        const dec = new TextDecoder();
        const rows = me ? s.listArchive('edition', me, Number(m.from ?? 0), Number(m.to ?? w.tick)) : [];
        const editions = rows.slice(-50).map((r) => JSON.parse(dec.decode(r.data)) as Edition);
        return this.send(x, { type: 'history', what: 'editions', editions });
      }
      case 'owners': {
        const to = Math.min(today, Number(m.to ?? today));
        const from = Math.max(0, Math.min(to, Number(m.from ?? 0)));
        const base =
          s.listArchive('ownersBase', 0, 0, from).at(-1) ?? s.listArchive('ownersBase', 0, 0, to)[0];
        const start = base ? base.key : from;
        const diffs = s.listArchive('owners', 0, start + 1, to).map((r) => ({ day: r.key, data: r.data }));
        return this.send(x, {
          type: 'history',
          what: 'owners',
          owners: {
            base: base ? { day: base.key, data: base.data } : null,
            diffs,
            days: replayDays(start, to),
          },
        });
      }
      case 'headline':
        return this.send(x, {
          type: 'history',
          what: 'headline',
          headline: headlineAt(w, Number(m.day ?? today)),
        });
    }
  }

  // ---------------------------------------------------------------- 地図の広がり (S3-12)

  private growthMeta(): GrowthMeta {
    const raw = this.o.store.getMeta('growth');
    const g = raw ? (JSON.parse(raw) as GrowthMeta) : null;
    const m = g ?? {
      strips: growthOf(this.world).strips,
      pending: false,
      reasons: [],
      held: false,
      checkedTick: -1,
    };
    // 拡張をなくした世界: 前に立てた「次の更新の日に足す」の印は見せない (足さない)
    return this.o.grow ? m : { ...m, pending: false, reasons: [], held: true };
  }

  private saveGrowth(g: GrowthMeta): void {
    this.o.store.setMeta('growth', JSON.stringify(g));
  }

  /** 7 日ごとに 3 つの条件を見て、あてはまれば「次の更新の日に 1 本」の印 (sim の状態は変えない) */
  private checkGrowth(): void {
    if (!this.o.grow) return;
    const g = this.growthMeta();
    g.checkedTick = this.world.tick;
    if (!g.held && !g.pending) {
      const reasons = growthReasons(this.world, { noSite: this.noSite });
      if (reasons.length) {
        g.pending = true;
        g.reasons = reasons;
        this.say(`地図を広げる条件: ${reasons.join(' / ')} (次の更新の日に帯を 1 本足す)`, 'growth');
      }
    }
    this.noSite = false;
    this.saveGrowth(g);
  }

  /**
   * 帯を 1 本足す (更新の日に。step の外で地図を変えるので、足した直後にまるごとの写しを取る = 作り直しは帯をまたがない)。
   * つないでいる人にはみな地図を送り直す
   */
  growMap(): string | null {
    const grow = this.o.grow;
    if (!grow) return NO_GROWTH;
    this.catchUp();
    const w = this.world;
    const n = growthOf(w).strips + 1;
    const why = grow(n, w);
    if (why) return why;
    this.writeSnapshot('day');
    this.writeSnapshot('full');
    const g = this.growthMeta();
    g.strips = growthOf(w).strips;
    g.pending = false;
    g.reasons = [];
    this.saveGrowth(g);
    this.ring = [];
    this.fogs.clear();
    this.say(`地図に帯 ${n} 本目を足した (横 ${w.map.width} 列)`, 'mapGrown');
    for (const x of this.sessions) if (x.player) this.sendWorld(x, -1, 'grow');
    return null;
  }

  /** 自分の端末 (招待で入った人だけ) */
  private device(x: Session, m: Extract<ClientMsg, { type: 'device' }>): void {
    const acc = this.o.accounts;
    if (!acc?.has(x.player)) return this.send(x, { type: 'error', message: 'この入り方では端末を足せない' });
    if (m.op === 'addLink') {
      const r = acc.addDeviceLink(x.player!);
      if (typeof r === 'string') return this.send(x, { type: 'error', message: r });
      return this.send(x, { type: 'deviceLink', link: r });
    }
    const me = acc.people().find((p) => p.player === x.player);
    this.send(x, { type: 'devices', devices: me?.devices ?? [], current: x.device });
  }

  /** 招待と遊ぶ人 (管理する人、Q11)。済んだら一覧を返す */
  private accountsOp(x: Session, m: Extract<ClientMsg, { type: 'admin' }>): void {
    const acc = this.o.accounts;
    if (!acc) return this.send(x, { type: 'error', message: '招待の入り方がない' });
    let why: string | null = null;
    if (m.op === 'invite') {
      const r = acc.createInvite(x.player!, { label: m.label, person: m.person, days: m.days });
      if (typeof r === 'string') why = r;
      else this.send(x, { type: 'invite', link: r });
    } else if (m.op === 'cancelInvite') why = acc.cancelLink(m.link);
    else if (m.op === 'renamePerson') why = acc.rename(m.person, m.label);
    else if (m.op === 'removeDevice') {
      why = acc.removeDevice(m.person, m.device);
      if (!why) this.kick(playerOf(String(m.person)), String(m.device), 'この端末は外された');
    } else if (m.op === 'removePerson') {
      why = acc.removePerson(m.person, x.player!);
      if (!why) {
        const player = playerOf(String(m.person));
        this.leave(player);
        this.kick(player, undefined, '管理する人が外した');
        this.say(`遊ぶ人を外した: ${player}`, 'account');
      }
    }
    if (why) this.send(x, { type: 'error', message: why });
    this.send(x, { type: 'people', people: this.peopleRows(), links: acc.links() });
  }

  /** ブラウザ通知の購読 (Q9) */
  private pushMsg(x: Session, m: Extract<ClientMsg, { type: 'push' }>): void {
    const p = this.o.push;
    if (!p) return this.send(x, { type: 'error', message: 'このサーバーは通知を送らない' });
    const player = x.player!;
    if (m.op === 'key') {
      void p.publicKey().then((key) => this.send(x, { type: 'pushKey', key }));
      return;
    }
    if (m.op === 'subscribe') {
      const why = p.subscribe(player, m.sub, m.kinds);
      if (why) this.send(x, { type: 'error', message: why });
    } else if (m.op === 'unsubscribe') p.unsubscribe(player, m.endpoint);
    else if (m.op === 'test') {
      const why = p.notify(player, 'test', WORLD_NAME.ja, '通知の試し', this.world.tick);
      if (why && why !== '送る道具がない (手元)') this.send(x, { type: 'error', message: why });
    }
    this.send(x, { type: 'pushState', ...p.state(player) });
  }

  /** 世界の記録のうち、留守の国への知らせ (攻められた・提案が来た・更新の日の予告) */
  private pushLog(entries: { kind: string; countries: number[]; text: string; tick: number }[]): void {
    const p = this.o.push;
    if (!p || !entries.length) return;
    const online = new Set([...this.sessions].filter((s) => s.player).map((s) => this.countryOf(s.player)));
    for (const [player, row] of this.players) {
      const c = row.country;
      if (!c || online.has(c)) continue;
      for (const e of entries) {
        const kind = pushKindFor(e.kind, e.countries, c);
        if (kind) p.notify(player, kind, WORLD_NAME.ja, e.text, e.tick);
      }
    }
  }

  /** 退会 (Q29): 国はコンピューターの国になり、その人は国のない人に戻る。通知の購読も消す */
  private leave(player: string): void {
    const c = this.countryOf(player);
    if (c) {
      if (this.awaySet.has(c)) this.setAwayCmd(c, false);
      this.leftAt.delete(c);
      this.setDormant(c, false);
      this.record(
        SERVER_PLAYER,
        c,
        { kind: 'setPlayer', isPlayer: false } as Command,
        this.world.tick,
        -1,
        'server',
      );
      this.setCountry(player, 0);
      this.batch.countries = true;
      // 外交の画面の「退会」の札 (11/13)。また人の国になれば札は出さない (diploMsg が isPlayer を見る)
      const left = this.leftSet();
      left.add(c);
      this.o.store.setMeta('leftCountries', JSON.stringify([...left].sort((a, b) => a - b)));
      this.say(`退会: ${this.world.countries[c]?.name ?? c} はコンピューターの国になった`, 'leave');
    }
    this.o.push?.unsubscribe(player);
  }

  /** 眠った国 (Q29): 現実 14 日つながらない国。守りだけ (留守の方針を守りにし、作戦の矢印をやめる) */
  private checkDormant(now: number): void {
    const online = new Set([...this.sessions].filter((s) => s.player).map((s) => this.countryOf(s.player)));
    const dormant = this.dormantSet();
    for (const p of this.players.values()) {
      const c = p.country;
      if (!c || online.has(c) || dormant.has(c) || !this.world.countries[c]?.alive) continue;
      if (now - p.lastSeenAt < DORMANT_AFTER_MS) continue;
      this.setDormant(c, true);
      const t = this.world.tick;
      this.record(SERVER_PLAYER, c, { kind: 'setAwayPolicy', policy: 'defend' } as Command, t, -1, 'server');
      for (const a of this.world.stage3?.nations[c]?.armies ?? [])
        if (a.arrows?.stages.length)
          this.record(
            SERVER_PLAYER,
            c,
            { kind: 'setArrows', army: a.id, stages: [] } as Command,
            t,
            -1,
            'server',
          );
      this.say(`眠った国: ${this.world.countries[c].name} (現実 14 日つながっていない。守りだけ)`, 'dormant');
    }
  }
  private leftSet(): Set<number> {
    return new Set(JSON.parse(this.o.store.getMeta('leftCountries') || '[]') as number[]);
  }
  /** 外交の画面の札 (眠った国・退会) */
  private diploMarks(): { dormant: Set<number>; left: Set<number> } {
    return { dormant: this.dormantSet(), left: this.leftSet() };
  }
  private dormantSet(): Set<number> {
    return new Set(JSON.parse(this.o.store.getMeta('dormant') || '[]') as number[]);
  }
  private setDormant(c: number, on: boolean): void {
    const s = this.dormantSet();
    if (s.has(c) === on) return;
    if (on) s.add(c);
    else s.delete(c);
    this.o.store.setMeta('dormant', JSON.stringify([...s].sort((a, b) => a - b)));
  }

  /** 外した人・端末のつなぎを切る (device なし = その人の全部) */
  private kick(player: string, device: string | undefined, why: string): void {
    for (const s of [...this.sessions])
      if (s.player === player && (device === undefined || s.device === device)) {
        this.send(s, { type: 'error', message: why });
        s.conn.close(4001, 'removed');
      }
  }

  private peopleRows() {
    const w = this.world;
    const online = new Set([...this.sessions].map((s) => s.player));
    return (this.o.accounts?.people() ?? []).map((p) => {
      const country = this.countryOf(p.player);
      const c = country ? w.countries[country] : undefined;
      return {
        ...p,
        country,
        ...(c ? { countryName: c.name } : {}),
        ...(c?.leader ? { leader: c.leader.name } : {}),
        online: online.has(p.player),
      };
    });
  }

  private admin(x: Session, m: Extract<ClientMsg, { type: 'admin' }>): void {
    if (!this.isAdmin(x.player)) return this.send(x, { type: 'error', message: REJECT.notAdmin });
    if (['invite', 'cancelInvite', 'people', 'removeDevice', 'removePerson', 'renamePerson'].includes(m.op))
      return this.accountsOp(x, m);
    if (m.op === 'chatReports' || m.op === 'chatDismiss') return this.chatAdmin(x, m);
    const g = this.growthMeta();
    if (m.op === 'pause') this.setPaused(true);
    else if (m.op === 'resume') {
      if (this.updateMeta()?.state === 'stopped') this.saveUpdate(null); // 版を上げずに戻す
      this.setPaused(false);
    } else if (m.op === 'announceUpdate') {
      const why = this.announceUpdate(x.player!, Number(m.at), m.note);
      if (why) this.send(x, { type: 'error', message: why });
    } else if (m.op === 'setSpeed') {
      const why = this.setSpeed(x.player!, Number(m.speed));
      if (why) this.send(x, { type: 'error', message: why });
    } else if (m.op === 'resetWorld') {
      const why = this.resetWorld(x.player!, String(m.confirm ?? ''));
      if (why) this.send(x, { type: 'error', message: why });
      return; // 済んだら、つないでいた人はみな切れている
    } else if (m.op === 'restore') {
      const why = this.restoreSnapshot(Number(m.id), Number(m.confirm));
      if (why) this.send(x, { type: 'error', message: why });
    } else if (m.op === 'cancelUpdate') {
      if (this.updateMeta()?.state === 'announced') {
        this.saveUpdate(null);
        this.say('更新の日の予告を取り消した', 'updateNotice');
        this.schedule();
      }
    } else if (m.op === 'growthHold' || m.op === 'growthResume') {
      g.held = m.op === 'growthHold';
      this.saveGrowth(g);
    } else if (m.op === 'bench') {
      return this.bench(x, String(m.piece ?? ''), Math.max(1, Math.min(20, Number(m.n) || 1)));
    } else if (m.op === 'growMap') {
      const why = this.growMap();
      if (why) this.send(x, { type: 'error', message: why });
    }
    this.send(x, {
      type: 'adminState',
      paused: this.clockState.pausedSince !== null,
      speed: speedOf(this.clockState),
      msPerTick: msOf(this.clockState),
      speeds: this.speedLog().slice(-10),
      growth: this.growthMeta(),
      update: this.updateMeta(),
      ...(m.op === 'snapshots'
        ? {
            snapshots: this.o.store
              .listSnapshots('full')
              .map((f) => ({ id: f.id, tick: f.tick, createdAt: f.createdAt, date: dateText(f.tick) })),
          }
        : {}),
    });
  }

  /** 建国・引き継ぎが通ったら、その人の国にする */
  private afterAccepted(p: Pending, tick: number): void {
    const cmd = p.env.cmd;
    const w = this.world;
    let country = 0;
    if (cmd.kind === 'foundCountry') {
      const taken = new Set([...this.players.values()].map((x) => x.country));
      country =
        w.countries.find(
          (c) => c && c.alive && c.capital === cmd.capitalHex && c.foundedTick === tick && !taken.has(c.id),
        )?.id ?? 0;
    } else if (cmd.kind === 'takeOverCountry') {
      const c = w.countries[cmd.country];
      if (c && c.alive && c.isPlayer) country = c.id;
    } else return;
    if (!country) return;
    this.setCountry(p.row.player, country);
    this.batch.countries = true;
  }

  private setCountry(player: string, country: number, notify = true): void {
    const now = this.o.clock.now();
    const row = this.players.get(player) ?? { name: player, country: 0, createdAt: now, lastSeenAt: now };
    row.country = country;
    this.players.set(player, row);
    this.o.store.putPlayer(row);
    if (notify) this.toPlayer(player, [{ type: 'player', country }]);
    this.fogs.delete(country);
  }

  private countryOf(player: string | undefined): number {
    return player ? (this.players.get(player)?.country ?? 0) : 0;
  }

  private playerCountries(): Set<number> {
    return new Set([...this.players.values()].map((p) => p.country).filter((c) => c > 0));
  }

  // ---------------------------------------------------------------- 送る (S3-04・S3-06)

  private fogFor(country: number): Fog | undefined {
    if (!country) return undefined;
    let f = this.fogs.get(country);
    if (!f || f.seen.length < this.world.map.capacity * 1024) {
      f = new Fog(this.world, country);
      this.fogs.set(country, f);
    }
    return f;
  }

  private send(x: Session, m: ServerMsg): void {
    let frame = packFrame(m);
    if (frame.length > GZIP_OVER && this.o.codec.gzip) {
      const z = this.o.codec.gzip(frame);
      frame = new Uint8Array(z.length + 1);
      frame[0] = 1;
      frame.set(z, 1);
    }
    x.conn.send(frame);
  }

  private broadcast(m: ServerMsg): void {
    for (const x of this.sessions) if (x.player) this.send(x, m);
  }

  private toPlayer(player: string, ms: ServerMsg[]): void {
    for (const x of this.sessions) if (x.player === player) for (const m of ms) this.send(x, m);
  }

  /** ためた差分を、つないでいる人それぞれに (霧を通して) 送る */
  private flush(): void {
    const b = this.batch;
    this.batch = WorldRoom.newBatch();
    const w = this.world;
    this.pushLog(b.log);
    if (!this.connected) return;
    // 霧は部隊が動いたあとの形で作り直す (つないでいる国だけ)
    const live = new Set<number>();
    for (const x of this.sessions) if (x.player) live.add(this.countryOf(x.player));
    for (const c of live) this.fogFor(c)?.recompute();
    const own = ownershipMsg(w, b.ownChunks);
    const players = this.playerCountries();
    // 首都が敵に押さえられた国があるあいだ、前は毎刻み国の一覧と国の中身 (sendOwn) を作り直していた (11/19 ラグの直し)。
    // 陥落までの残りは画面が刻みから数えるので、押さえられた・取り返した (capitalHeldSince が変わった) ときだけ送る
    let held = '';
    for (const c of w.countries) if (c && c.alive && c.capitalHeldSince >= 0) held += `${c.id}:${c.capitalHeldSince},`;
    const countries = b.countries || held !== this.heldSig;
    this.heldSig = held;
    const cv = countries ? countryViews(w, players) : null;
    const ownNow = countries || w.tick - this.lastOwnTick >= OWN_EVERY_TICKS || w.tick < this.lastOwnTick;
    if (ownNow) this.lastOwnTick = w.tick;
    this.ownMemo = new Map();
    for (const x of this.sessions) {
      if (!x.player) continue;
      const me = this.countryOf(x.player);
      const fog = this.fogFor(me);
      this.send(x, {
        type: 'tick',
        tick: w.tick,
        speed: speedOf(this.clockState),
        stepMs: b.stepMsMax,
        tension: w.tension,
      });
      if (own) this.send(x, own);
      if (cv) this.send(x, { type: 'countries', countries: cv });
      const infraChunks = [...b.ownChunks].filter((c) => x.view.has(c));
      const inf = infraMsg(w, infraChunks, me, fog);
      if (inf) this.send(x, inf);
      this.sendView(x, me, fog);
      const lg = visibleLog(b.log, me, fog);
      if (lg) this.send(x, lg);
      if (ownNow || b.cmdPlayers.has(x.player)) this.sendOwn(x, me, fog);
    }
    this.ownMemo = null;
  }

  /** 見ている区画の部隊とまとめの数 */
  private sendView(x: Session, me: number, fog: Fog | undefined): void {
    if (x.view.size && x.hexPx >= UNIT_HEX_PX)
      this.send(x, unitsMsg(this.world, x.view, me, fog ?? emptyFog(this.world)));
    this.send(x, unitSummaryMsg(this.world, fog ?? emptyFog(this.world)));
  }

  /**
   * 重さを測る (11/18「ラグい」)。Cloudflare の中は計算の間 時計が進まないので、処理を n 回まわすだけにして、
   * その ws の出来事の cpuTime (wrangler tail) で重さを見る。世界は変えない (step は写しの上で)
   */
  private bench(x: Session, piece: string, n: number): void {
    const w = this.world;
    const me = this.countryOf(x.player);
    const dummy: Session = { ...x, conn: { send() {}, close() {} } as unknown as Conn, last: {} };
    for (let i = 0; i < n; i++) {
      if (piece === 'clone') this.o.codec.decodeWorld(this.o.codec.encodeWorld(w));
      else if (piece === 'fog') this.fogFor(me)?.recompute();
      else if (piece === 'own') this.sendOwn(dummy, me, this.fogFor(me), true);
      else if (piece === 'view') this.sendView(dummy, me, this.fogFor(me));
      else if (piece === 'countries') countryViews(w, this.playerCountries());
      else if (piece === 'ownership') ownershipMsg(w, new Set(w.map.chunks.keys()));
    }
    if (piece === 'export') {
      const bytes = this.o.codec.encodeWorld(w);
      const size = 256 * 1024;
      const parts = Math.ceil(bytes.length / size);
      for (let i = 0; i < parts; i++)
        this.send(x, { type: 'worldExport', part: i, parts, tick: w.tick, data: bytes.subarray(i * size, (i + 1) * size) });
    }
    if (piece === 'dump') {
      // 世界の写しを wrangler tail の記録で手元へ (11/19「重さの原因探して」。ブラウザから手元へは渡せないので)。
      // まず gzip して覚え、dump:番号 で 64KB ずつ base64 で記録に出す
      const raw = this.o.codec.encodeWorld(w);
      const tick = w.tick;
      void this.o.codec.gzipAsync?.(raw).then((z) => {
        this.dumpBytes = z;
        this.dumpTick = tick;
        this.o.log?.(`[dump] ready tick ${tick} bytes ${z.length} parts ${Math.ceil(z.length / DUMP_PART)}`);
      });
    }
    if (piece.startsWith('dump:') && this.dumpBytes) {
      const i = Number(piece.slice(5));
      const part = this.dumpBytes.subarray(i * DUMP_PART, (i + 1) * DUMP_PART);
      let bin = '';
      for (let k = 0; k < part.length; k++) bin += String.fromCharCode(part[k]);
      this.o.log?.(`[dump] part ${this.dumpTick} ${i} ${btoa(bin)}`);
    }
    if (piece === 'census') {
      // 世界の中に何がどれだけたまっているか (11/19「軽くして」。配列・Map の要素の数を 4 段の深さまで足す)
      const count = (v: unknown, d: number): number => {
        if (v === null || typeof v !== 'object') return 0;
        if (ArrayBuffer.isView(v)) return (v as unknown as { length: number }).length;
        let n = 0;
        if (Array.isArray(v)) {
          n = v.length;
          if (d < 4) for (const e of v) n += count(e, d + 1);
        } else if (v instanceof Map || v instanceof Set) {
          n = v.size;
          if (d < 4) for (const e of v.values()) n += count(e, d + 1);
        } else if (d < 4) for (const e of Object.values(v)) n += count(e, d + 1);
        return n;
      };
      const top: Record<string, number> = {};
      for (const [k, v] of Object.entries(w)) if (k !== 'countries') top[k] = count(v, 0);
      const per: Record<string, number> = {};
      for (const c of w.countries)
        if (c) for (const [k, v] of Object.entries(c)) per[k] = (per[k] ?? 0) + count(v, 1);
      const sub: Record<string, number> = {};
      for (const k of ['b2', 'diplo', 'stage3', 'map'] as const) {
        const o = (w as unknown as Record<string, Record<string, unknown> | undefined>)[k];
        if (o) for (const [kk, v] of Object.entries(o)) sub[`${k}.${kk}`] = count(v, 1);
      }
      const big = (r: Record<string, number>) =>
        Object.fromEntries(Object.entries(r).filter(([, n]) => n >= 1000).sort((a, b) => b[1] - a[1]));
      this.send(x, { type: 'pong', t: -1, serverTime: 0, census: { tick: w.tick, top: big(top), per: big(per), sub: big(sub) } } as unknown as ServerMsg);
    }
    if (piece.startsWith('phase:')) benchPhase(this.o.codec.decodeWorld(this.o.codec.encodeWorld(w)), piece.slice(6), n);
    if (piece === 'step') {
      const c = this.o.codec.decodeWorld(this.o.codec.encodeWorld(w));
      for (let i = 0; i < n; i++) step(c, []);
    }
    this.o.log?.(`[bench] ${piece} ×${n} 刻み ${w.tick} 部隊 ${w.units.size}`);
  }

  /** bench dump の世界の写し (gzip) */
  private dumpBytes: Uint8Array | undefined;
  private dumpTick = 0;

  /** 国の中身を最後に作った刻み (OWN_EVERY_TICKS) */
  private lastOwnTick = -1;
  /** 首都が押さえられている国と、その刻み (変わったときだけ国の一覧を送る) */
  private heldSig = '';
  /** flush の間だけの、国ごとに 1 回作った中身 (sendOwn) */
  private ownMemo: Map<string, unknown> | null = null;
  private ownOnce<T>(memo: Map<string, unknown> | null, key: string, make: () => T): T {
    if (!memo) return make();
    if (memo.has(key)) return memo.get(key) as T;
    const v = make();
    memo.set(key, v);
    return v;
  }

  /** 自国だけの物 (帳簿・列・講和の申し入れ・戦場・補給の色)。変わったときだけ */
  private sendOwn(x: Session, me: number, fog: Fog | undefined, force = false): void {
    const w = this.world;
    // 同じ国の人が何人つないでいても、1 回の送りでは中身を 1 回だけ作る (11/18「ラグい」: 1 台つなぐたびに
    // 毎刻みの計算が国の大きさぶん増えていた)。memo は flush の間だけ
    const memo = this.ownMemo;
    const once = (key: keyof Session['last'], make: () => ServerMsg, variant = '') => {
      const mk = `${me}:${key}:${variant}`;
      let e = memo?.get(mk) as { k: string; m: ServerMsg } | undefined;
      if (!e) {
        const m = make();
        e = { k: JSON.stringify(m), m };
        memo?.set(mk, e);
      }
      if (!force && x.last[key] === e.k) return;
      x.last[key] = e.k;
      this.send(x, e.m);
    };
    once('battles', () => battlesMsg(w, me, fog ?? emptyFog(w)));
    once('big', () => bigBuildingsMsg(w) as ServerMsg);
    if (!me || !w.countries[me]?.alive) return;
    once('ledger', () => ({
      type: 'ledger',
      ledger: {
        ...ledger(w, me),
        ...peekLedgerExtra(w, me),
        country: me,
        tick: Math.floor(w.tick / TICKS_PER_DAY) * TICKS_PER_DAY,
      },
    }));
    once('build', () => ({ type: 'buildQueue', jobs: buildQueue(w, me) }) as unknown as ServerMsg);
    once('prod', () => ({ type: 'prodQueue', jobs: productionQueue(w, me) }) as unknown as ServerMsg);
    // 段階 2b: 艦と航空団 (霧)・補給の拠点・研究 (画面が開いているときだけ)。中身がないときは送らない
    const nav = this.ownOnce(memo, `${me}:navalRaw`, () =>
      navalMsg(w, me, (h) => fog?.isVisible(h) ?? true, (h) => fog?.seesSub(h) ?? true),
    );
    if (nav) once('naval', () => nav);
    const dep = this.ownOnce(memo, `${me}:depotsRaw`, () => depotsMsg(w, me));
    if (dep) once('depots', () => dep);
    // 海の道 (11/16): 自国の線と、見えている所を通るほかの国の線
    once('lanes', () => seaLanesMsg(w, me, fog ? (h) => fog.isVisible(h) : undefined) as unknown as ServerMsg);
    // 空の道 (11/16): 自国の空港どうしの線と、端の空港が見えているほかの国の線
    once('airLanes', () => airLanesMsg(w, me, fog ? (h) => fog.isVisible(h) : undefined) as unknown as ServerMsg);
    once('stage5', () => stage5Msg(w, me) as unknown as ServerMsg); // 段階 5: 景気・世界の出来事・海峡
    once('policy', () => policyMsg(w, me) as unknown as ServerMsg); // 国の歩み (S5-01。小さいので毎日)
    if (x.researchOpen) once('research', () => researchMsg(w, me));
    if (x.marketOpen) once('market', () => marketMsg(w, me, !!x.marketDev), x.marketDev ? 'dev' : '');
    if (x.armyOpen) once('army', () => ({ type: 'armyList', units: armyList(w, me) }) as unknown as ServerMsg);
    // 外交 (S4-13): 1 ゲーム日に 1 回作り、開いているときは中身が、閉じているときは届いた提案の札が変わったら送る
    const dday = Math.floor(w.tick / TICKS_PER_DAY);
    if (x.diploDay !== dday || x.diploGen !== this.diploGen || force) {
      x.diploDay = dday;
      x.diploGen = this.diploGen;
      const dm = diploMsg(w, me, this.diploMarks());
      const k = diploKey(dm, !!x.diploOpen);
      if (force || k !== x.diploKey) {
        x.diploKey = k;
        this.send(x, dm as unknown as ServerMsg);
      }
    }
    // まだ留守の命令を出していない国にも送る (画面が「留守」の欄を出すため。世界には入れない。検証部 H1)
    const na = w.stage3?.nations[me] ?? emptyNationAway();
    once('away', () => ({ type: 'awayState', nation: me, state: na }) as unknown as ServerMsg);
    once('peace', () => ({
      type: 'peaceOffers',
      offers: w.peaceOffers.filter((p) => p.to === me).map((p) => ({ from: p.from, tick: p.tick })),
    }));
    if (x.overlay === 'supply' && (force || w.tick % TICKS_PER_DAY === 0)) this.send(x, this.supplyMsg(me));
  }

  /** 補給の強さ: 自国の支配するマスだけ (ほかの国の分は 0) */
  private supplyMsg(me: number): ServerMsg {
    const w = this.world;
    const ids = [...w.map.chunks.keys()].sort((a, b) => a - b);
    const values = new Uint8Array(ids.length * 625);
    ids.forEach((id, k) => {
      for (let i = 0; i < 625; i++) {
        const h = id * 1024 + i;
        if (w.map.hex.controller[h] === me) values[k * 625 + i] = w.supply[h];
      }
    });
    return { type: 'supply', chunkIds: ids, values };
  }

  // ---------------------------------------------------------------- つなぐ (S3-04・S3-05)

  /** 1 本つないだ。返す物の onMessage・onClose を ws から呼ぶ */
  connect(conn: Conn, info: ConnInfo): { onMessage(text: string): void; onClose(): void } {
    const x: Session = {
      conn,
      info,
      view: new Set(),
      hexPx: 0,
      overlay: 'none',
      rateWindow: 0,
      rateCount: 0,
      last: {},
    };
    this.sessions.add(x);
    return {
      onMessage: (text) => {
        let m: ClientMsg;
        try {
          m = JSON.parse(text) as ClientMsg;
        } catch {
          this.send(x, { type: 'error', message: REJECT.badMessage });
          return;
        }
        try {
          this.onMessage(x, m);
        } catch (e) {
          this.send(x, { type: 'error', message: e instanceof Error ? e.message : String(e) });
        }
      },
      onClose: () => {
        const was = this.connected;
        this.sessions.delete(x);
        if (x.player) {
          this.touchPlayer(x.player);
          const c = this.countryOf(x.player);
          if (c && ![...this.sessions].some((y) => y.player && this.countryOf(y.player) === c))
            this.leftAt.set(c, this.o.clock.now());
        }
        if (was !== this.connected) this.schedule();
      },
    };
  }

  private touchPlayer(player: string): void {
    const p = this.players.get(player);
    if (!p) return;
    p.lastSeenAt = this.o.clock.now();
    this.o.store.putPlayer(p);
    if (this.world) this.o.store.setMeta(`seen:${player}`, String(this.world.tick)); // 朝刊の起点 (前に閉じた刻み)
  }

  private onMessage(x: Session, m: ClientMsg): void {
    if (m.type === 'hello') return this.hello(x, m);
    if (m.type === 'ping') return this.send(x, { type: 'pong', t: m.t, serverTime: this.o.clock.now() });
    if (!x.player) {
      this.send(x, { type: 'error', message: REJECT.notLoggedIn });
      return;
    }
    const me = this.countryOf(x.player);
    const w = this.world;
    switch (m.type) {
      case 'view': {
        const ids = (Array.isArray(m.chunkIds) ? m.chunkIds : [])
          .filter((id) => w.map.chunks.has(id))
          .slice(0, 64);
        const added = ids.filter((id) => !x.view.has(id));
        x.view = new Set(ids);
        x.hexPx = Number(m.hexPx ?? UNIT_HEX_PX);
        const fog = this.fogFor(me);
        const inf = infraMsg(w, added, me, fog);
        if (inf) this.send(x, inf);
        if (x.view.size && x.hexPx >= UNIT_HEX_PX) this.send(x, unitsMsg(w, x.view, me, fog ?? emptyFog(w)));
        return;
      }
      case 'command':
        return this.command(x, m);
      case 'overlay':
        x.overlay = m.kind;
        if (m.kind === 'supply' && me) this.send(x, this.supplyMsg(me));
        if (m.kind === 'found') {
          const ids = [...w.map.chunks.keys()].sort((a, b) => a - b);
          const mask = foundableMask(w);
          if (!me && !mask.some((v) => v)) this.noSite = true; // 地図を広げる条件 2
          const values = new Uint8Array(ids.length * 625);
          ids.forEach((id, k) => values.set(mask.subarray(id * 1024, id * 1024 + 625), k * 625));
          this.send(x, { type: 'foundMask', chunkIds: ids, values });
        }
        return;
      case 'foundCheck': {
        const r = canFoundAt(w, m.hex);
        const plan = r.ok ? foundingPlan(w, m.hex) : { territory: [], towns: [] };
        this.send(x, {
          type: 'foundCheck',
          hex: m.hex,
          ok: r.ok,
          reason: r.ok ? undefined : r.reason,
          territory: plan.territory,
          towns: plan.towns,
          ...(r.ok ? { look: foundLook(w, m.hex, plan.territory) } : {}),
        });
        return;
      }
      case 'foundColors':
        return this.send(x, { type: 'foundColors', choices: foundColors(w, me) });
      case 'takeOverCandidates': {
        const taken = this.playerCountries();
        return this.send(x, {
          type: 'takeOverCandidates',
          countries: takeOverCandidates(w).filter((c) => !taken.has(c)),
        });
      }
      case 'warCheck':
        return this.send(x, {
          type: 'warCheck',
          target: m.target,
          reason: me ? cannotDeclareWar(w, me, m.target) : REJECT.noCountry,
        });
      case 'redeem':
        return this.redeem(x, m);
      case 'giftCreate':
      case 'giftList':
      case 'giftRevoke':
        return this.giftAdmin(x, m);
      case 'device':
        return this.device(x, m);
      case 'push':
        return this.pushMsg(x, m);
      case 'leave':
        if (m.confirm !== 'leave')
          return this.send(x, { type: 'error', message: '退会は confirm: leave で' });
        if (!me) return this.send(x, { type: 'error', message: REJECT.noCountry });
        this.leave(x.player);
        return this.send(x, { type: 'left', country: me });
      case 'admin':
        return this.admin(x, m);
      case 'chat':
        return this.chatMsg(x, me, m);
      case 'history':
        return this.history(x, me, m);
      case 'research':
        x.researchOpen = !!m.open;
        if (x.researchOpen && me) this.send(x, researchMsg(w, me));
        return;
      case 'market':
        x.marketOpen = !!m.open;
        x.marketDev = !!m.dev && this.isAdmin(x.player);
        delete x.last.market;
        if (x.marketOpen && me && w.countries[me]?.alive) {
          const mk = marketMsg(w, me, x.marketDev);
          x.last.market = JSON.stringify(mk);
          this.send(x, mk);
        }
        return;
      case 'army':
        x.armyOpen = !!m.open;
        delete x.last.army;
        if (x.armyOpen && me && w.countries[me]?.alive) {
          const msg = { type: 'armyList', units: armyList(w, me) };
          x.last.army = JSON.stringify(msg);
          this.send(x, msg as unknown as ServerMsg);
        }
        return;
      case 'diplo':
        x.diploOpen = !!m.open;
        if (me && w.countries[me]?.alive) {
          const dm = diploMsg(w, me, this.diploMarks());
          x.diploKey = diploKey(dm, x.diploOpen);
          x.diploDay = Math.floor(w.tick / TICKS_PER_DAY);
          x.diploGen = this.diploGen;
          this.send(x, dm as unknown as ServerMsg);
        }
        return;
      case 'diploCheck':
        if (me && w.countries[me]?.alive)
          this.send(
            x,
            diploCheckMsg(w, me, Number(m.seq), Number(m.target), String(m.template), Array.isArray(m.clauses) ? m.clauses.slice(0, 40) : [], Number(m.days)) as unknown as ServerMsg,
          );
        return;
      case 'aidRoute':
        if (me && w.countries[me]?.alive) this.send(x, aidRouteMsg(w, me, Number(m.seq), Math.floor(Number(m.target))) as unknown as ServerMsg);
        return;
      case 'designPreview':
        if (me) this.send(x, designPreviewMsg(w, me, String(m.node), m.alloc ?? {}));
        return;
      case 'refitOptions':
        if (me)
          this.send(
            x,
            refitOptionsMsg(w, me, Array.isArray(m.unitIds) ? m.unitIds.slice(0, 400).map(Number) : []),
          );
        return;
      case 'wmdCheck':
        if (me) this.send(x, wmdCheckMsg(w, me, Number(m.carrier), Number(m.target), m.heavy === true));
        return;
      case 'battleInfo':
        return this.send(x, { type: 'battleInfo', info: this.battleInfo(m.id, me) });
      case 'countryStats': {
        const s = unitCapOf(w, m.country);
        // 部隊の数は自国だけ (ほかの国は霧の中の数を出さない)
        return this.send(x, {
          type: 'countryStats',
          country: m.country,
          territory: s.territory,
          units: m.country === me ? s.units : -1,
          cap: m.country === me ? s.cap : -1,
        });
      }
      default:
        return this.query(
          x,
          me,
          m as unknown as { type: string; hex: number; key: string; what: 'building' | 'fort'; rot: number },
        );
    }
  }

  /** 段階 2 の画面の聞くだけの物 (建てられる物・生産の見積もり・形の影)。Worker と同じ答え */
  private query(
    x: Session,
    me: number,
    m: { type: string; hex: number; key: string; what: 'building' | 'fort'; rot: number },
  ): void {
    const w = this.world;
    if (!me) return;
    const rots = (key: string) => SHAPE_ROTS[shapeOf(key)] ?? 1;
    if (m.type === 'buildCheck') {
      const b = buildOptions(w, me, m.hex).map((o) => ({
        key: o.building,
        ok: o.ok,
        reason: o.reason,
        cost: o.cost,
        days: o.days,
        rot: 'rot' in o ? (o.rot as number) : undefined,
        rots: rots(o.building),
      }));
      const f = fortOptions(w, me, m.hex).map((o) => ({
        key: o.fort,
        ok: o.ok,
        reason: o.reason,
        cost: o.cost,
        days: o.days,
        rot: 'rot' in o ? (o.rot as number) : undefined,
        rots: rots(o.fort),
      }));
      // 一人で遊ぶ Worker (sendBuildOptions) と同じ物を付ける: 軍需工場の弾薬の割合・監視塔の範囲・自国の都市・町の地名と遷都
      // (11/16 ユーザー「まず欄がないらしい」: サーバーでは place を送っておらず、都市の名前の欄が出なかった)
      const hx = w.map.hex;
      const arms = stage2Tables.buildings.find((o) => o.key === 'armsFactory')?.id;
      const ammoShare =
        hx.building[m.hex] === arms && hx.controller[m.hex] === me
          ? (w.countries[me].ammoShare[m.hex] ?? Math.round(resourcesTable.ammoShareStart * 1000))
          : undefined;
      const tw = stage2Tables.buildings.find((o) => o.key === 'watchtower')?.id;
      const built = tw !== undefined && hx.building[m.hex] === tw;
      const tower = built || b.some((o) => o.key === 'watchtower' && o.ok) ? { radius: watchtowerRadius(w, m.hex), built } : undefined;
      const site = hx.site[m.hex];
      const place =
        site && hx.owner[m.hex] === me
          ? { name: placeNameOf(w, m.hex), site, isCapital: w.countries[me].capital === m.hex, moveBlock: cannotMoveCapital(w, me, m.hex) }
          : undefined;
      this.send(x, { type: 'buildOptions', hex: m.hex, buildings: b, forts: f, ammoShare, tower, place } as unknown as ServerMsg);
    } else if (m.type === 'prodCheck') {
      const items = unitDefs.map((d) => {
        const e = productionEstimate(w, me, d.key);
        return {
          key: d.key,
          days: e.days,
          cost: e.cost as Record<string, number>,
          manpower: e.manpower as number,
        };
      });
      this.send(x, { type: 'prodEstimates', items } as unknown as ServerMsg);
    } else if (m.type === 'buildPreview') {
      const cells = shapeCells(w.map, m.hex, shapeOf(m.key), m.rot).filter((h) => h >= 0);
      const r =
        m.what === 'fort' ? canBuildFort(w, me, m.hex, m.key, m.rot) : canBuildAt(w, me, m.hex, m.key, m.rot);
      this.send(x, {
        type: 'buildPreview',
        hex: m.hex,
        key: m.key,
        rot: m.rot,
        cells,
        ok: r.ok,
        reason: r.reason,
      } as unknown as ServerMsg);
    } else if (m.type === 'tracePlan') {
      const t = m as unknown as Extract<ClientMsg, { type: 'tracePlan' }>;
      const raw = (Array.isArray(t.hexes) ? t.hexes : []).slice(0, 400).map(Number);
      const hexes = t.line && raw.length ? hexLine(w, raw[0], raw[raw.length - 1]) : raw;
      this.send(x, { type: 'tracePlan', ...tracePlan(w, me, t.mode, hexes, t.pace ?? 'normal') });
    } else this.send(x, { type: 'error', message: `${REJECT.badMessage}: ${m.type}` });
  }

  private hello(x: Session, m: Extract<ClientMsg, { type: 'hello' }>): void {
    if (m.version !== PROTOCOL_VERSION) {
      this.send(x, { type: 'error', message: REJECT.oldVersion });
      x.conn.close(4000, 'version');
      return;
    }
    const h = { devName: m.devName, token: m.token, invite: m.invite };
    const a = this.o.accounts?.authenticate(h, x.info) ??
      this.o.auth?.authenticate(h, x.info) ?? { reject: REJECT.notLoggedIn };
    if ('reject' in a) {
      this.send(x, { type: 'error', message: a.reject });
      x.conn.close(4001, 'auth');
      return;
    }
    const was = this.connected;
    x.player = a.player;
    x.device = a.device;
    if (a.deviceKey)
      this.send(x, {
        type: 'deviceKey',
        key: a.deviceKey,
        player: a.player,
        label: this.o.accounts?.labelOf(a.player) ?? a.player,
        device: a.device ?? '',
      });
    if (!this.players.has(a.player)) this.setCountry(a.player, 0, false);
    const seen = Number(this.o.store.getMeta(`seen:${a.player}`) ?? -1);
    this.touchPlayer(a.player);
    // 留守のあいだに遅れた分を先に進める (送るのは welcome のあと)
    this.batch = WorldRoom.newBatch();
    this.catchUp();
    this.sendWorld(x, Number(m.lastTick));
    const me = this.countryOf(a.player);
    this.sendNewspaper(x, me, seen);
    if (me) {
      this.leftAt.delete(me);
      if (this.awaySet.has(me)) this.setAwayCmd(me, false);
      if (this.dormantSet().has(me)) {
        this.setDormant(me, false);
        this.say(`眠った国が目を覚ました: ${this.world.countries[me]?.name ?? me}`, 'dormant');
      }
    }
    if (!was) this.schedule();
  }

  /** welcome から自国の物まで (hello と、地図を広げたあとの送り直し)。lastTick = つなぎ直しの差分の起点 (-1 = 全部) */
  private sendWorld(x: Session, lastTick: number, reason: 'load' | 'grow' = 'load'): void {
    const w = this.world;
    const me = this.countryOf(x.player);
    const resume =
      lastTick >= 0 &&
      lastTick <= w.tick &&
      w.tick - lastTick <= RESUME_TICKS &&
      (this.ring[0]?.tick ?? w.tick) <= lastTick;
    const now = this.o.clock.now();
    this.send(x, {
      type: 'welcome',
      protocol: PROTOCOL_VERSION,
      player: x.player!,
      country: me,
      tick: w.tick,
      msPerTick: msOf(this.clockState),
      nextTickIn: Math.max(0, tickTime(this.clockState, w.tick + 1) - now),
      simVersion: SIM_VERSION,
      saveVersion: SAVE_VERSION,
      mapVersion: w.mapVersion,
      resume,
      worldName: WORLD_NAME.ja,
    });
    const players = this.playerCountries();
    if (resume) {
      const chunks = new Set<number>();
      for (const r of this.ring) if (r.tick >= lastTick) for (const c of r.chunks) chunks.add(c);
      const own = ownershipMsg(w, chunks);
      if (own) this.send(x, own);
    } else this.send(x, mapMsg(w, reason, players));
    this.send(x, { type: 'countries', countries: countryViews(w, players) });
    if (me) this.send(x, { type: 'player', country: me });
    this.send(x, { type: 'tick', tick: w.tick, speed: 1, tension: w.tension });
    const fog = this.fogFor(me);
    fog?.recompute();
    const lg = visibleLog(w.log.slice(-200), me, fog);
    if (lg) this.send(x, lg);
    const sl = this.o.store.serverLog().slice(-20);
    if (sl.length) this.send(x, { type: 'serverLog', entries: sl });
    const up = this.updateMeta();
    if (up) this.send(x, { type: 'updateNotice', update: up });
    this.sendOwn(x, me, fog, true);
    this.send(x, unitSummaryMsg(w, fog ?? emptyFog(w)));
  }

  private reject(x: Session, id: number, code: RejectCode, kind: string, detail?: string): void {
    const reason = detail ?? REJECT[code];
    this.send(x, { type: 'reject', id, code, reason });
    this.send(x, { type: 'commandResult', id, kind, ok: false, reason });
  }

  /** 命令を受ける: サーバーで確かめ → 記録 → 次の刻みに当てる */
  private command(x: Session, m: Extract<ClientMsg, { type: 'command' }>): void {
    const id = Number(m.id ?? -1);
    const cmd = m.cmd;
    const kind = String(cmd?.kind ?? '');
    const player = x.player!;
    if (this.halted) return this.reject(x, id, 'halted', kind);
    const now = this.o.clock.now();
    // 数の上限 (1 人 1 秒 20)
    if (now - x.rateWindow >= 1000) {
      x.rateWindow = now;
      x.rateCount = 0;
    }
    if (++x.rateCount > RATE_PER_SEC) return this.reject(x, id, 'tooMany', kind);
    // 遅れていれば先に進める (命令は「今」の次の刻みに当てる)
    this.catchUp(now);
    const w = this.world;
    const tick = w.tick;
    const key = `${player}:${tick}`;
    const nTick = (this.perTick.get(key) ?? 0) + 1;
    if (nTick > RATE_PER_TICK) return this.reject(x, id, 'tooMany', kind);
    let country = this.countryOf(player);
    if (kind === 'setPlayer') {
      // 開発用: もとからある国を選んで遊ぶ
      const target = Number(m.country);
      const c = w.countries[target];
      if (!this.o.allowClaim) return this.reject(x, id, 'unknownCommand', kind);
      if (!c || !c.alive) return this.reject(x, id, 'notYourCountry', kind, '選べない国');
      const owner = [...this.players.values()].find((p) => p.country === target && p.name !== player);
      if (owner) return this.reject(x, id, 'taken', kind);
      if (country && country !== target)
        this.record(player, country, { kind: 'setPlayer', isPlayer: false }, tick, -1);
      this.record(player, target, { kind: 'setPlayer', isPlayer: true }, tick, id);
      this.setCountry(player, target);
      this.perTick.set(key, nTick);
      this.send(x, { type: 'ack', id, tick });
      this.send(x, { type: 'commandResult', id, kind, ok: true });
      this.batch.countries = true;
      return;
    }
    if (!SERVER_COMMANDS.has(kind)) return this.reject(x, id, 'unknownCommand', kind);
    const newCountry = kind === 'foundCountry' || kind === 'takeOverCountry';
    if (!newCountry && !country) return this.reject(x, id, 'noCountry', kind);
    if (newCountry && country && w.countries[country]?.alive)
      return this.reject(x, id, 'sim', kind, 'すでに国がある');
    if (newCountry && !w.countries[country]?.alive) country = country && w.countries[country] ? country : 0;
    if (kind === 'takeOverCountry') {
      const t = Number((cmd as { country: number }).country);
      if (this.playerCountries().has(t)) return this.reject(x, id, 'taken', kind);
    }
    // 部隊の命令: 全部自分の国の部隊か
    const ids = (cmd as { unitIds?: unknown }).unitIds;
    if (ids !== undefined) {
      if (!Array.isArray(ids) || ids.length > 400) return this.reject(x, id, 'badMessage', kind);
      for (const uid of ids) {
        const u = w.units.get(Number(uid));
        if (!u || u.country !== country) return this.reject(x, id, 'notYourUnit', kind);
      }
    }
    this.perTick.set(key, nTick);
    this.record(player, country, cmd, tick, id);
    this.send(x, { type: 'ack', id, tick });
    this.send(x, { type: 'commandResult', id, kind, ok: true });
  }

  private record(
    player: string,
    country: number,
    cmd: Command,
    tick: number,
    reqId: number,
    role?: 'server' | 'admin',
  ): void {
    const row: CommandRow = {
      seq: this.nextSeq++,
      tick,
      country,
      player,
      cmd: JSON.stringify(cmd),
      receivedAt: this.o.clock.now(),
      ...(role ? { role } : {}),
    };
    this.o.store.transaction(() => {
      this.o.store.putCommand(row);
      if (this.nextSeq > this.seqReserved) {
        this.seqReserved = this.nextSeq + SEQ_RESERVE;
        this.o.store.setMeta('nextSeq', String(this.seqReserved));
      }
    });
    this.queue(row, reqId);
  }

  /** 戦場の数字 (Worker と同じ形)。自分の戦場と、見えるマスの戦場だけ (GAME_RULES 10 章、qa Q6 = A) */
  private battleInfo(id: number, me: number): unknown {
    const w = this.world;
    const b = w.battles.find((x) => x.id === id);
    if (!b) return undefined;
    if (b.attacker !== me && b.defender !== me && !this.fogFor(me)?.isVisible(b.hex)) return undefined;
    const n = battleNumbers(w, new Occupancy(w), b);
    const avgOrg = (us: { org: number }[]) =>
      us.length ? Math.round(us.reduce((a, u) => a + u.org, 0) / us.length) : 0;
    return {
      id: b.id,
      hex: b.hex,
      attacker: b.attacker,
      defender: b.defender,
      attackS: n.attackS,
      defendT: n.defendT,
      defRatio: n.defRatio,
      defendS: n.defendS,
      attackT: n.attackT,
      attRatio: n.attRatio,
      directions: n.directions,
      defTicksLeft: n.defTicksLeft,
      attTicksLeft: n.attTicksLeft,
      attUnits: n.attacker.front.length + n.attacker.reserve.length,
      defUnits: n.defender.front.length + n.defender.reserve.length,
      attFront: n.attacker.front.length,
      defFront: n.defender.front.length,
      attOrg: avgOrg(n.attacker.front),
      defOrg: avgOrg(n.defender.front),
    };
  }

  // ---------------------------------------------------------------- ギフトコード (S3-05、GAME_RULES 20 章)

  private isAdmin(player: string | undefined): boolean {
    return !!player && ((this.o.admins ?? []).includes(player) || !!this.o.accounts?.isAdmin(player));
  }

  private gifts(): GiftCode[] {
    return JSON.parse(this.o.store.getMeta('gifts') ?? '[]') as GiftCode[];
  }

  private saveGifts(g: GiftCode[]): void {
    this.o.store.setMeta('gifts', JSON.stringify(g));
  }

  /** コードを使う。sim の命令は redeemGift { gift: 'admin' | 'friend', nation, pack, codeId? } (TO_DEV_SIM「server:」) */
  private redeem(x: Session, m: Extract<ClientMsg, { type: 'redeem' }>): void {
    const id = Number(m.id ?? -1);
    const player = x.player!;
    const me = this.countryOf(player);
    if (this.halted) return this.reject(x, id, 'halted', 'redeemGift');
    if (!me || !this.world.countries[me]?.alive) return this.reject(x, id, 'noCountry', 'redeemGift');
    const code = normalizeCode(m.code);
    const now = this.o.clock.now();
    const tick = this.world.tick;
    const adminPack = ADMIN_PACKS[code];
    if (adminPack) {
      // 最強のコード: 管理する人でなければ断る (sim にも渡さない)
      if (!this.isAdmin(player)) return this.reject(x, id, 'notAdmin', 'redeemGift');
      const cmd = { kind: 'redeemGift', gift: 'admin', nation: me, pack: adminPack };
      this.record(player, me, cmd as unknown as Command, tick, id, 'admin');
    } else {
      const all = this.gifts();
      const g = all.find((c) => c.code === code);
      const why = cannotRedeem(g, now);
      if (why) {
        this.say(`ギフトコードを断った (${REJECT[why]}): ${player}`);
        return this.reject(x, id, why, 'redeemGift');
      }
      // 使用済みにしてから命令の記録へ (同じコードは 1 回きり)
      g!.used = { player, country: me, at: now, tick };
      this.saveGifts(all);
      const cmd = {
        kind: 'redeemGift',
        gift: 'friend',
        nation: me,
        codeId: g!.codeId,
        pack: g!.pack,
        name: g!.name, // 世界の記録に贈り物の名前 (sim)
      };
      this.record(player, me, cmd as unknown as Command, tick, id, 'server');
    }
    this.send(x, { type: 'ack', id, tick });
    this.send(x, { type: 'commandResult', id, kind: 'redeemGift', ok: true });
  }

  /** sim が配る用のコードを断った: 使用済みを戻す (使えなかったコードを無駄にしない) */
  private unuseGift(cmd: Command): void {
    const c = cmd as unknown as { gift?: string; codeId?: number };
    if (c.gift !== 'friend') return;
    const all = this.gifts();
    const g = all.find((x) => x.codeId === c.codeId);
    if (!g?.used) return;
    delete g.used;
    this.saveGifts(all);
  }

  private giftAdmin(
    x: Session,
    m: Extract<ClientMsg, { type: 'giftCreate' | 'giftList' | 'giftRevoke' }>,
  ): void {
    if (!this.isAdmin(x.player)) return this.send(x, { type: 'error', message: REJECT.notAdmin });
    const all = this.gifts();
    if (m.type === 'giftCreate') {
      const bad = checkFriendPack(m.pack);
      if (bad) return this.send(x, { type: 'error', message: bad });
      const name =
        String(m.name ?? '')
          .trim()
          .slice(0, 40) || '贈り物';
      let code = newCode();
      while (all.some((c) => c.code === code) || ADMIN_PACKS[code]) code = newCode();
      const codeId = all.reduce((a, c) => Math.max(a, c.codeId), 0) + 1;
      const pack = m.pack as GiftCode['pack'];
      all.push({
        codeId,
        code,
        name,
        pack,
        expiresAt: m.expiresAt ?? null,
        createdAt: this.o.clock.now(),
        revoked: false,
      });
      this.saveGifts(all);
    } else if (m.type === 'giftRevoke') {
      const g = all.find((c) => c.codeId === Number(m.codeId));
      if (g && !g.used) g.revoked = true;
      this.saveGifts(all);
    }
    this.send(x, { type: 'gifts', codes: all });
  }

  // ---------------------------------------------------------------- 留守の交代 (S3-07)

  /** 現実 5 分つないでいない国を交代中に */
  private checkAway(now: number): void {
    if (!this.o.away) return;
    for (const [c, at] of [...this.leftAt].sort((a, b) => a[0] - b[0]))
      if (now - at >= AWAY_AFTER_MS && !this.awaySet.has(c)) this.setAwayCmd(c, true);
  }

  private setAwayCmd(country: number, on: boolean): void {
    if (!this.o.away) return;
    if (on) this.awaySet.add(country);
    else this.awaySet.delete(country);
    this.o.store.setMeta('away', JSON.stringify([...this.awaySet].sort((a, b) => a - b)));
    this.record(
      SERVER_PLAYER,
      country,
      { kind: 'setAway', nation: country, on } as unknown as Command,
      this.world.tick,
      -1,
      'server',
    );
  }

  // ---------------------------------------------------------------- 管理 (開発用・試験用)

  /** 世界を止める / 動かす (止めた間は「止まっていた長さ」に入る) */
  setPaused(on: boolean): void {
    const now = this.o.clock.now();
    const c = this.clockState;
    if (on && c.pausedSince === null) {
      this.catchUp(now);
      c.pausedSince = now;
    } else if (!on && c.pausedSince !== null) {
      c.pausedMs += now - c.pausedSince;
      c.pausedSince = null;
    }
    this.o.store.setMeta('clock', JSON.stringify(c));
    this.schedule();
  }

  /** いまの写しを書いてから閉じる (ふつうの止め方) */
  close(): void {
    if (this.closed) return;
    this.writeSnapshot('day');
    this.closed = true;
    this.o.alarm.clear();
    for (const x of this.sessions) x.conn.close(1001, 'server');
  }

  /** 試験用: 落ちたのと同じ (何も書かずに止める) */
  crash(): void {
    this.closed = true;
    this.o.alarm.clear();
  }

  get sessionCount(): number {
    return this.sessions.size;
  }
}

/** 記録の 1 行 → sim の命令の封 (role はサーバー・管理する人の命令だけ) */
function envOf(r: CommandRow): CommandEnvelope {
  const env = { country: r.country, seq: r.seq, cmd: JSON.parse(r.cmd) as Command };
  return (r.role ? { ...env, role: r.role } : env) as CommandEnvelope;
}

function groupByTick(rows: CommandRow[]): Map<number, CommandEnvelope[]> {
  const m = new Map<number, CommandEnvelope[]>();
  for (const r of rows) {
    let l = m.get(r.tick);
    if (!l) m.set(r.tick, (l = []));
    l.push(envOf(r));
  }
  return m;
}

/** 国のない人 (建国の前) の霧: 部隊は何も見えない */
const emptyFogs = new WeakMap<World, Fog>();
function emptyFog(w: World): Fog {
  let f = emptyFogs.get(w);
  if (!f || f.seen.length < w.map.capacity * 1024) emptyFogs.set(w, (f = new Fog(w, 0)));
  return f;
}
