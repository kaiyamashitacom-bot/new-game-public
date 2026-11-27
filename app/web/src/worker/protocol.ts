// 画面 ⇄ Worker のやりとりの形 (STAGE1 S1-07、dev-ui/RESEARCH.md 7 章)。
// 段階 3 では Worker の代わりにサーバーが同じ形で答える。画面はこの形だけに頼る。
import type { cycleView, eventsView, straitsView } from '@game/sim';
import type { AirLaneView, Command as SimCommand, DesignPreview, Edition, HistoryYear, PolicyView, ResearchView, SeaLaneView, SeaZoneView } from '@game/sim';
import { AID_COMMANDS, COMMANDS_2B, REALM_COMMANDS, STAGE3_COMMANDS, STAGE4_COMMANDS, STAGE5D_COMMANDS, STAGE6B_COMMANDS, STAGE6_COMMANDS } from '@game/sim';

/** 画面 → sim の命令 (STAGE1 3 章) */
export type UiCommand = SimCommand;
/** なぞって置く物 (道路・鉄道、または 1 マスの防御物の key) */
export type TraceMode = 'road' | 'rail' | 'railRaze' | 'railFix' | { fort: string } | { building: string } | { line: 'holdLine' | 'fallback' | 'front'; army?: number; unit?: number; units?: number[] };
/** 留守の指示 (段階 3a S3-08、sim の away/state.ts の AwayOrder と同じ形) */
export type AwayOrderView =
  | { kind: 'hold'; hex?: number }
  | { kind: 'holdLine'; line: number[] }
  | { kind: 'advance'; hex: number }
  | { kind: 'fallback'; line: number[]; strength?: number; cohesion?: number };
/** 自分の国の留守の状態 (sim の NationAway) */
export type AwayStateView = {
  away: boolean;
  /** front = 前線の線、arrows = 攻めの矢印 (stage = いまの段。段階 3a S3-10) */
  armies: { id: number; name: string; units: number[]; away?: AwayOrderView; front?: number[]; arrows?: { stages: { target: number; startAt?: number; stop?: { strength?: number; supply?: number } }[]; stage: number } }[];
  unitOrders: Record<number, AwayOrderView>;
  policy: 'defend' | 'expand' | 'economy';
  autoReply: { kind: string; when?: { minRelation?: number; fromAI?: boolean }[]; answer: 'accept' | 'reject' | 'hold' }[];
  fellBack: number[];
  report: { tick: number; text: string }[];
};
export type BuildPace = 'rush' | 'normal' | 'slow';
/** なぞった並びの見積もり (sim の答え)。hexes は一直線や辺のつなぎを足したあとの並び、bad はだめなマス */
export type TracePlan = { mode: TraceMode; hexes: number[]; ok: boolean; reason?: string; bad: number[]; cost: Record<string, number>; days: number; startNow?: number; count: number };

import type { MarketView } from '../ui/market';
import type { ArmyUnitView } from './armyList';
export type { ArmyUnitView } from './armyList';
import type { AidRouteCheck, ClauseLike, DiploCheck, DiploView } from '../ui/diplo';

/** いまの sim が受け付ける命令の種類 */
// 段階 2b の命令は sim の COMMANDS_2B からも自動で受ける (11/13: sellResource・編隊が手元の世界で「まだ使えない」になっていた)
// 11/17: 植民地・共同演習・連盟の参戦 (setColony など) が手元の世界で「まだ使えない」になっていた。サーバー (room.ts SERVER_COMMANDS) と同じ sim の一覧をみな足す
export const SIM_COMMANDS = new Set<string>([...COMMANDS_2B, ...STAGE3_COMMANDS, ...STAGE4_COMMANDS, ...REALM_COMMANDS, ...AID_COMMANDS, ...STAGE6B_COMMANDS, ...STAGE6_COMMANDS, ...STAGE5D_COMMANDS, 'move', 'attack', 'hold', 'declareWar', 'renameCountry', 'setPlayer', 'foundCountry', 'takeOverCountry', 'proposePeace', 'answerPeace', 'train', 'stopTrain', 'colonize', 'build', 'buildFort', 'buildEdge', 'repair', 'demolish', 'cancelBuild', 'queueProduction', 'editProduction', 'setAmmoShare', 'changeGov', 'buildMany', 'rushBuild', 'setSpawn', 'convertGate', 'convertWall', 'prioritizeDepot', 'destroyEdge', 'repairEdge', 'setAway', 'setArmy', 'disbandArmy', 'setAwayOrder', 'setAwayPolicy', 'setAutoReply', 'setFrontLine', 'setArrows', 'setAutoColonize', 'setDelegate', 'redeemGift', 'research', 'setResearchBudget', 'shutdownReactor', 'startReactor', 'designWeapon', 'deleteDesign', 'refit', 'shipMove', 'loadShip', 'landShip', 'airMission', 'airBase', 'paradrop', 'missileStrike', 'buildWmd', 'launchWmd', 'dismantleWmd', 'buyShares', 'sellShares', 'setCapitalBlock', 'propose', 'answerProposal', 'withdrawProposal', 'breakTreaty', 'seize', 'answerAllyCall', 'leaveAlliance', 'requestSample', 'submitMotion', 'supportMotion', 'setVote', 'leaveCouncil', 'renameCapital', 'namePlace', 'moveCapital', 'disbandUnits', 'setAutoModel', 'sendAid', 'stopAid', 'setAidAccept', 'offerLoan', 'answerLoan', 'sendVolunteers', 'recallVolunteers', 'ultimatum', 'answerUltimatum', 'withdrawUltimatum', 'totalResistance', 'makeProtectorate', 'vassalOrder', 'releaseVassal', 'declareIndependence', 'answerIndependence', 'proposeMerge', 'answerMerge', 'cancelMerge', 'answerEvent', 'setStraitMode', 'economyPolicy']);

/** マスごとの値のうち、画面が区画ごとに受け取るもの (sim の HexArrays の一部) */
export type MapFields = {
  terrain: Uint8Array;
  river: Uint8Array;
  /** 川の太さ (世界づくり部の地図。辺の太さは両側の大きい方) */
  riverSize: Uint8Array;
  site: Uint8Array;
  roads: Uint8Array;
  rails: Uint8Array;
  owner: Uint16Array;
  controller: Uint16Array;
  /** 見た目だけ: 陸 = 高さの陰 0〜15、海 = 岸からの距離 1〜4、湖 = 15 (worker/shade.ts) */
  shade: Uint8Array;
};

export type ChunkRef = { id: number; cx: number; cy: number };

/** 建てられる物 1 つ (sim の canBuildAt・canBuildFort の答え) */
/** rot = 大きな建物の置ける向きの最初、rots = 向きの数 (1 = 1 マスの物) */
export type BuildOpt = { key: string; ok: boolean; reason?: string; cost: Record<string, number>; days: number; rot?: number; rots: number };
/** 建設の列の 1 つ (sim の buildQueue。waiting = 建設力が足りず待っている) */
export type BuildJobView = {
  id: number; what: string; key: string; hex: number; hexB: number; daysLeft: number; daysTotal: number; waiting: boolean;
  /** S2-32: 進み ‰・工期・順番待ちのマスが敵に支配されている・一括の束 */
  progress?: number; pace?: BuildPace; blocked?: boolean; batch?: number;
  /** 急ぎに上げると払う差額 (null = 急げない) と、取りやめで戻る資源 (sim の rushExtra・cancelRefund。資源の単位) */
  rush?: Record<string, number> | null; refund?: Record<string, number> | null;
};
/** 研究所・作業所 (1 つごとに ×1.2、数で維持が重くなる)。count は数える数 (壊れ度と払えた割合のあと)。next は次の 1 つを建てたときの倍率と維持 */
export type DepotView = { hex: number; kind: string; food: number; fuel: number; ammo: number; max: number; priority: boolean };
export type FacilityView = { n: number; count: number; mul: number; nextMul: number; nextUpkeep: { money: number; power: number } };

/** 建国の場所の下見 (sim の答えそのまま。画面は数えるだけ) */
export type FoundSpotLook = {
  /** 危なさ 0 安全 / 1 普通 / 2 危ない / 3 とても危ない と、その言葉 */
  danger: { level: number; name: string };
  /** もらえる部隊 (units.json の key、並びのまま) と塹壕の数 */
  divisions: string[];
  trenches: number;
  /** 自動で建つ物 (buildings.json の key とマス) */
  buildings: { hex: number; key: string }[];
  /** 付く領土の中の資源の産地の数 (deposit の種類 1 鉄 2 石炭 3 石油 4 ゴム 5 アルミ → 数。隠れた資源は数えない) */
  deposits: Record<number, number>;
};

/** 資源 10 種 + 弾薬 (`@game/data` の resources.json の key) */
export type ResKey = 'money' | 'population' | 'manpower' | 'food' | 'iron' | 'coal' | 'oil' | 'rubber' | 'aluminium' | 'power' | 'ammo' | 'lumen';

/** 帳簿の 1 行 (整数。1 日の増減は前の日の計算の結果) */
export type LedgerLine = {
  stock: number;
  cap?: number;
  inPerDay: number;
  outPerDay: number;
  /** きのう倉庫からあふれた量 (捨てずに売った。11/13 Q34 = A) */
  wasted?: number;
  /** 資源を売る (sellResource): 1 あたりの値段 ×1000・きょう売れる残り。売れない資源にはない */
  sellPrice?: number;
  sellLeft?: number;
};

/**
 * 自分の国の帳簿 (STAGE2 S2-11、dev-sim/API_STAGE2.md 3 章の ledger)。Worker は自分の国の分だけ送る。
 * 割合は ‰。電力はためないので stock = その日に作った量、outPerDay = 使った量。
 */
export type LedgerView = {
  /** 自動の開拓 (S2-34・S2-35、sim の autoColonizeView)。next = 次に取るマス 5 つまで */
  auto?: AutoColonizeView;
  /** 灰燼弾 (S2-29): building = 作っている 1 発の進み ‰ (null = 作っていない)、reason = 作れない理由 */
  /** max = 持てる数 (研究「灰燼弾の貯蔵庫」で 2 倍。11/19。古いサーバーはなし) */
  wmd?: { theory: boolean; count: number; max?: number; building: number | null; reason: string | null; lastUse: number; /** 天焼弾 (11/20) */ heavy?: { tech: boolean; count: number; max: number; building: number | null; reason: string | null } };
  /** 部隊の維持 (PRD-06): upkeep お金/日・paid 払えた割合 ‰・lowDays 払えた割合 50% 未満の日の続き (30 で解散が始まる) */
  army?: { units: number; upkeep: number; paid: number; income: number; lowDays: number };
  /** 研究所・作業所 (Worker が sim の DayLedger から足す) */
  labs?: FacilityView;
  workshops?: FacilityView;
  country: number;
  tick: number;
  /** 飛び地 (sim の Country.exclave、本土とつながっていない自国のマス。人口・食料・建物の働きが半分) と、きょう部隊で取った数と上限 (sim の walkClaimToday) */
  exclave?: number[];
  walkClaim?: { count: number; cap: number };
  res: Record<ResKey, LedgerLine>;
  /** 借金 (0 以上) と上限 (30 日分の収入)。上限を超えると新しい生産・建設・研究が止まる */
  debt: number;
  debtCap: number;
  /** 電力の足り具合 ‰ (工場の働きにかかる) */
  powerRatio: number;
  /** 安定度 0〜100・厭戦 0〜100 */
  stability: number;
  warWeariness: number;
  /** 兵員の残りと上限 (人口 × 動員率) */
  manpowerCap: number;
  /** 政治の仕組み (data/found.json govs の key) */
  gov: string;
  /** 政変の途中なら、移る先と残りの日数 (S2-16。Worker が国の govChange から足す) */
  govChange?: { to: string; daysLeft: number };
  /** きのう倉庫からあふれた分を売って入ったお金 (11/13 Q34 = A) */
  soldMoney?: number;
  /** 自国の世界遺産の数 (S5-08、sim の ledger。数には効かない) */
  heritage?: number;
  /** 最後の総動員 (総抵抗、段階 6): active = 残りの日数、can = 始められないなら理由、after = 立て直しの残り */
  resist?: { active?: number; can: string | null; after?: number };
  /** 国名・色・首都名 (名前の変更の欄)、生産の型の自動の切り替え (false = 切り替えない。11/16) */
  name?: string;
  color?: number;
  capitalName?: string;
  autoModel?: boolean;
};

export type CountryView = {
  id: number;
  /** 灰燼弾の数 (どの国のも見える決まり、S2-29) */
  wmd?: number;
  /** 持っている天焼弾の数 (11/20。上限を超えた分は出さない) */
  wmdHeavy?: number;
  name: string;
  color: number;
  capital: number;
  capitalName: string;
  isPlayer: boolean;
  alive: boolean;
  atWarWith: number[];
  /** 首都を敵に支配されはじめた刻み (-1 = なし)。72 刻み続くと陥落 */
  capitalHeldSince: number;
  /** 建国の保護が切れる刻み (もとからある国は 0) */
  protectedUntilTick: number;
  /** 建国した国だけ (旗の形・3 色・紋章、指導者の名前と顔) */
  flag?: { shape: number; colors: number[]; emblem: number };
  leader?: { name: string; face: number[] };
};

/** 部隊の見え方 (画面に出す分だけ) */
export type UnitInfo = {
  id: number;
  country: number;
  /** data/units.json の番号 */
  type: number;
  hex: number;
  /** 兵力・結束 0〜100000 */
  strength: number;
  org: number;
  order: 'idle' | 'move' | 'attack' | 'hold' | 'sea';
  /** 命令の目標のマス */
  target: number;
  /** 次に入るマス (-1 = なし) と、そこまでの進み具合 0〜1 */
  next: number;
  progress: number;
  atSea: boolean;
  /** 補給 (食料・燃料・弾薬のいちばん低いもの) 0〜1000 */
  supply: number;
  /** 退いたあとの立て直し中 */
  regrouping: boolean;
  /** 進む道 (次のマスから目標まで)。遊ぶ人の国の部隊だけ (よその国の予定は見せない) */
  path?: number[];
  /**
   * いまのはやさ (マス/日 ×1000)。動いているときは次の 1 歩 (地形・道・川)、止まっているときはこのマスから出る速い方と遅い方。
   * sim の stepCost と速さから Worker が作る (画面は式を持たない)
   */
  pace?: { min: number; max: number; via: 'rail' | 'road' | 'none' | 'sea' };
  /** 補給による攻め・守りの倍率 ‰ (sim の supplyOf) */
  supplyMul?: number;
  /** 運ぶ形の補給 (S2-06): 糧食・燃料・弾薬の届いた足り具合 ‰ と、携行の残り日数 (自分の国の部隊だけ。燃料を使わない部隊は fuel = -1) */
  parts?: { food: number; fuel: number; ammo: number };
  carryDays?: { food: number; fuel: number; ammo: number };
  /** 自分の部隊のいるマスが末端の届く割合 50% 未満 (DQ30、GAME_RULES 7-2「補給が届かない所」) */
  unreached?: boolean;
  /** 任せた部隊 (S2-36・S2-37。自分の部隊だけ)。status = sim の delegateStatus の 1 行 */
  delegate?: { kind: 'hold' | 'push' | 'advance' | 'colonize' | 'claim'; home: number; hex?: number; boldness: number; retreat: { strength: number; cohesion: number; supply: number }; state: 'task' | 'falling' | 'paused'; planned?: number; status: string };
  /** 燃料・糧食・弾薬が尽きて止まっている (P4) */
  halted?: 'fuel' | 'food' | 'ammo';
  /** 段 0 新兵 / 1 正規 / 2 熟練 / 3 精鋭 (S2-18・S2-19。敵の部隊も段だけは見える) */
  /** 義勇軍 (S5-03): 送った国 (受けた国が動かす。札に「義勇」と送った国の色の縁) */
  volunteer?: number;
  rank: number;
  /** 経験 0〜1000・訓練中か・訓練できない理由 (自分の国の部隊だけ。敵には送らない) */
  exp?: number;
  training?: boolean;
  trainBlock?: string | null;
};

/** 戦場 (攻められているマス) */
export type BattleView = { id: number; hex: number; attacker: number; defender: number; amphibious: boolean; startTick: number };

/** 戦場の数字 (sim の battleNumbers そのまま + 部隊の数と結束の合計) */
export type BattleInfo = {
  id: number;
  hex: number;
  attacker: number;
  defender: number;
  /** 攻める側の打撃 / 守る側の受け止め / 守る側が受ける比 (×1000) */
  attackS: number;
  defendT: number;
  defRatio: number;
  /** 守る側の打撃 / 攻める側の受け止め / 攻める側が受ける比 (×1000) */
  defendS: number;
  attackT: number;
  attRatio: number;
  directions: number;
  /** このままの減り方で、前の列が戦えなくなるまでのおおよその刻み */
  defTicksLeft: number;
  attTicksLeft: number;
  attUnits: number;
  defUnits: number;
  /** 前の列の部隊の数と、その結束の平均 (0〜100000) */
  attFront: number;
  defFront: number;
  attOrg: number;
  defOrg: number;
  /** 自国が加わっていない、見えているだけの戦場 (設計部 F2 21:05): 兵力・結束の数は出さず予想だけ */
  hidden?: boolean;
};

/** 世界の記録 (sim の LogEntry の画面に要る分) */
export type LogView = { tick: number; kind: string; text: string; hex: number; countries: number[] };

/** チャット (サーバーだけ。app/server PROTOCOL 25 章) */
export type ChatChannel = 'all' | 'pair' | 'ally';
export type ChatLineView = { id: number; at: number; tick: number; ch: ChatChannel; to?: number[]; from: string; name: string; fc: number; cn: string; text: string };
export type ChatReportView = { id: number; at: number; line: ChatLineView; by: string; byName: string; reason: string };

/** 段階 5 (11/16) の画面の形 */
export type Stage5View = {
  economy: ReturnType<typeof cycleView>;
  events: ReturnType<typeof eventsView>;
  straits: ReturnType<typeof straitsView>;
};

export type ToWorker =
  /** チャット (サーバーだけ): send・history・report */
  | { type: 'chat'; op: 'send' | 'history' | 'report'; ch?: ChatChannel; to?: number; text?: string; id?: number; reason?: string }
  /** 新しい世界 (地図は世界づくり部のデータ。seed で国の性格・歴史がゆれる) */
  | { type: 'newWorld'; seed: number }
  /** 見ている区画 (細かい層を頼む)。hexPx = いまの 1 マスの幅 */
  | { type: 'view'; chunkIds: number[]; hexPx: number }
  /** 時間の速さ (0 = 止める、1 = 現実 1 時間でゲーム 1 週) */
  | { type: 'setSpeed'; speed: number }
  /** 開発用: 区画の列 4 本 (新しい大陸) を足す (S1-05 の済んだ形) */
  | { type: 'devGrowMap' }
  /** 開発用 (検証部 R6): n 刻みを時計を待たずに全速で進める。進めている間も画面へは少しずつ送る */
  | { type: 'devAdvance'; ticks: number }
  /** 開発用「空の試し」(上空モードを確かめる。手元の世界だけ) */
  | { type: 'devSkyDemo' }
  /** マスで建てられる物・置ける防御物を聞く (S2-12、sim の buildOptions・fortOptions) */
  | { type: 'buildCheck'; hex: number }
  /** 生産できる部隊の見積もり (S2-13、sim の productionEstimate) */
  | { type: 'prodCheck' }
  /** 大きな建物の形の影 (sim の shapeCells と canBuildAt / canBuildFort をその向きで) */
  | { type: 'buildPreview'; hex: number; key: string; what: 'building' | 'fort'; rot: number }
  /** 開発用: マスに建物・防御物を直接置く (sim の build / buildFort が入るまで、描き方を見る用。0 で消す) */
  | { type: 'devPlace'; hex: number; building?: number; fort?: number; big?: { key: string; rot: number }; damage?: number; controller?: number }
  /** 命令。country を省くと遊ぶ人の国から (setPlayer だけは対象の国を入れる) */
  | { type: 'command'; cmd: UiCommand; country?: number }
  /** 自動の保存をする / しない (ほかのタブで遊んでいるとき止める) */
  | { type: 'autoSave'; on: boolean }
  /** 研究の画面を開いた / 閉じた (開いているあいだ 1 日 1 回と命令のあとに research が来る。段階 2b S2-25) */
  /** 開発用「霧を消す」(on = false で全部見える。S2-30) */
  | { type: 'fog'; on: boolean }
  /** 朝刊 (from = 前に閉じた刻み。なければこの 1 か月) と年表 (段階 3a S3-11・S3-13) */
  | { type: 'newspaper'; from?: number }
  | { type: 'history' }
  /** 年表の早送り (手元: このタブで開いた日から。start / pause / resume / stop) */
  | { type: 'replay'; op: 'start' | 'pause' | 'resume' | 'stop' }
  | { type: 'research'; open: boolean }
  /** 相場のパネル (S4-11): 開いているあいだ market を送る。dev = 開発用「指標を見る」 */
  | { type: 'market'; open: boolean; dev?: boolean }
  /** 軍隊の欄 (11/13) を開いた・閉じた。開いているあいだ自国の陸の部隊の全部が armyList で届く */
  | { type: 'army'; open: boolean }
  /** 外交の画面 (S4-13): open のあいだは 1 ゲーム日ごとと命令のあとに diplo。閉じていても届いた提案・参戦の呼びかけが変わったら送る */
  | { type: 'diplo'; open: boolean }
  /** 提案を出す前の確かめ (sim の checkClauses・peaceWeight・victoryPoints)。seq は画面の番号 */
  | { type: 'diploCheck'; seq: number; target: number; template: string; clauses: ClauseLike[]; days: number }
  /** 援助の道を 1 国だけ (外交の画面の国の欄を開いたとき。11/19 ラグの直し) */
  | { type: 'aidRoute'; seq: number; target: number }
  /** 設計局のつまみ (sim の designPreview をそのまま呼ぶ) */
  | { type: 'designPreview'; node: string; alloc: Record<string, number> }
  /** 改装できる型 (選んだ部隊ごとの理由) */
  | { type: 'refitOptions'; unitIds: number[] }
  /** 灰燼弾を使う前の下見 (sim の cannotLaunchWmd) */
  | { type: 'wmdCheck'; carrier: number; target: number; heavy?: boolean }
  /** 開発用のギフトコード (S2-38。code = SAIKYO / SHIGEN / KENKYU / BUTAI / MAMORI) */
  | { type: 'devGift'; code: string; nation?: number }
  /**
   * サーバーの世界だけ (ServerClient がそのまま送る。Worker には無い)。管理する人の道具 (PROTOCOL 13・14・16 章)・
   * 配る用のギフトコード (作る・一覧・取り消す)・コードを使う (自分の国に。答えは commandResult kind redeemGift)
   */
  | { type: 'admin'; op: AdminOp; id?: number; confirm?: number | string; at?: number; note?: string; speed?: WorldSpeed; person?: string; device?: string; link?: string; label?: string; days?: number }
  | { type: 'giftCreate'; name: string; pack: FriendPack; expiresAt?: number | null }
  | { type: 'giftList' }
  | { type: 'giftRevoke'; codeId: number }
  | { type: 'redeem'; code: string }
  /** 自分の端末 (Q11): addLink = 端末を足すリンク (15 分・1 回きり) / list = 端末の一覧 */
  | { type: 'device'; op: 'addLink' | 'list' }
  /** ブラウザ通知 (Q9、app/server PROTOCOL 22 章) */
  | { type: 'push'; op: 'key' | 'test' }
  | { type: 'push'; op: 'subscribe'; sub: PushSubscriptionJSON; kinds: string[] }
  | { type: 'push'; op: 'unsubscribe'; endpoint: string }
  /** なぞって置く (道路・鉄道は planEdges、防壁などは planBuildMany) の見積もり。line = 始点と終点の一直線 */
  | { type: 'tracePlan'; mode: TraceMode; hexes: number[]; line: boolean; pace: BuildPace }
  /** なぞった並びを建てる (道路・鉄道は 1 辺ずつ buildEdge、防御物は buildMany 1 つ) */
  | { type: 'traceBuild'; mode: TraceMode; hexes: number[]; pace: BuildPace }
  /** 地図に重ねる色 (補給の強さ / 建国できる所) */
  | { type: 'overlay'; kind: 'none' | 'supply' | 'found' }
  /** 建国できるかの確かめと下見 (sim の canFoundAt・foundingPlan) */
  | { type: 'foundCheck'; hex: number }
  /** 建国の色 32 色と使えるか (sim の foundColors) */
  | { type: 'foundColors' }
  /** 引き継げる国 (sim の takeOverCandidates) */
  | { type: 'takeOverCandidates' }
  /** 国の数字 (領土のマス数・部隊の数) */
  | { type: 'countryStats'; country: number }
  /** 宣戦できるか (sim の cannotDeclareWar) */
  | { type: 'warCheck'; target: number }
  /** 戦場の数字を頼む */
  | { type: 'battleInfo'; id: number }
  /** 保存する (manual = 手動の 1 枠、auto = 自動セーブ。画面を閉じるときなど) */
  | { type: 'save'; slot: 'manual' | 'auto' }
  /** 新しい方の保存を読み込む */
  | { type: 'load' }
  /** 保存があるかを聞く */
  | { type: 'saveInfo' };

export type FromWorker =
  | {
      type: 'map';
      /** new = 新しい世界、grow = 地図が広がった (カメラはそのまま)、load = 保存から読み込んだ */
      reason: 'new' | 'grow' | 'load';
      seed: number;
      /** 区画の列 (cx) の西→東の並び */
      columnOrder: number[];
      rows: number;
      chunks: ChunkRef[];
      /** マスの番号 (区画の番号 × 1024 + 区画の中の位置) で引く配列。区画 id の分は [id×1024, id×1024+625) */
      fields: MapFields;
      countries: CountryView[];
      /** 建国の候補地 (世界づくり部の下書きの数字) */
      foundingSites: { key: string; hex: number }[];
      ms: number;
    }
  /** 命令を受けた / 断った (理由つき) */
  | { type: 'commandResult'; kind: string; ok: boolean; reason?: string }
  /** 時間が進んだ (まとめて何刻みか進んだあとに 1 回) */
  | { type: 'tick'; tick: number; speed: number; stepMs?: number; /** 世界の緊張度 0〜100000 */ tension?: number }
  /** 持ち主・支配が変わった区画 (区画ごとに 625 マスずつ並べる) */
  | { type: 'ownership'; chunkIds: number[]; owner: Uint16Array; controller: Uint16Array; /** 道路・鉄道 (6 辺のビット、区画ごとに 625。11/13) */ roads?: Uint8Array; rails?: Uint8Array }
  /** 国の一覧が変わった (宣戦・講和・滅亡・名前) */
  | { type: 'countries'; countries: CountryView[]; /** 遊ぶ人が付けた都市・町の名前 (マス → 名前。sim の world.placeNames。11/16) */ placeNames?: Record<number, string> }
  /** 世界の記録が増えた */
  | { type: 'log'; entries: LogView[] }
  /** 頼まれた区画の部隊 (区画の外の部隊は入らない) */
  | { type: 'units'; chunkIds: number[]; units: UnitInfo[] }
  /** 補給の強さ (0〜100%)。区画ごとに 625 マスずつ並べる。重ねる色を出している間だけ届く */
  | { type: 'supply'; chunkIds: number[]; values: Uint8Array }
  /** 建国できる所 (1 = できる)。区画ごとに 625 マスずつ */
  | { type: 'foundMask'; chunkIds: number[]; values: Uint8Array }
  /** 見えるマス (0 見えない / 1 見える / 2 近くから)。変わった区画だけ。on = 霧が効いている */
  | { type: 'editions'; editions: Edition[]; auto?: boolean }
  /** 更新の日 (サーバー、PROTOCOL 14 章)。at はミリ秒、state = announced 予告中 / stopped 止めた */
  | { type: 'updateNotice'; update: { at: number; atTick: number; note?: string; state: 'announced' | 'stopped' } | null }
  | { type: 'history'; world: HistoryYear[]; nation: HistoryYear[] }
  | { type: 'replayFrame'; day: number; date: string; headline?: string; done: boolean }
  | { type: 'fogMask'; chunkIds: number[]; values: Uint8Array; on: boolean }
  | {
      type: 'foundCheck';
      hex: number;
      ok: boolean;
      reason?: string;
      territory: number[];
      towns: number[];
      /** 段階 2 (S2-07・S2-15): この場所の下見。sim の foundingKit・foundStartBuildings・産地の数 */
      look?: FoundSpotLook;
    }
  | { type: 'foundColors'; choices: { color: number; ok: boolean }[] }
  /** restart = 再開の待ち (sim の restartBlock。滅んでからゲーム 12 か月。null = すぐ再開できる) */
  | { type: 'takeOverCandidates'; countries: number[]; restart?: string | null }
  | { type: 'warCheck'; target: number; reason: string | null }
  | { type: 'countryStats'; country: number; territory: number; units: number; cap: number; /** 部隊の維持 お金/日 */ upkeep?: number }
  /** 遊ぶ人の国に届いている講和の申し入れ (sim の world.peaceOffers のうち自分あて) */
  | { type: 'peaceOffers'; offers: { from: number; tick: number }[] }
  /** 遊ぶ人の国が決まった / 変わった (建国・引き継ぎ) */
  | { type: 'player'; country: number }
  /** 戦場の一覧 (全部。数十まで) */
  | { type: 'battles'; battles: BattleView[] }
  | { type: 'battleInfo'; info: BattleInfo | undefined }
  /** 引いたとき用: 区画ごとの部隊の数。3 つずつ [区画の番号, いちばん多い国, 部隊の数] */
  | { type: 'unitSummary'; triples: Int32Array }
  /** 保存の見出し (はじめの画面の「続きから」) */
  | { type: 'saveInfo'; exists: boolean; tick?: number; savedAt?: number; /** 読めない理由 (前の版など)。あれば「続きから」を押せない */ unreadable?: string }
  /** 保存した / できなかった */
  | { type: 'saved'; slot: 'manual' | 'auto'; ok: boolean; bytes?: number; tick?: number; reason?: string; /** 写して書き終えるまで (ms) */ ms?: number }
  /** devAdvance の進み具合 */
  | { type: 'devAdvanced'; done: number; total: number; ms: number }
  /**
   * 建物・防御物・資源の産地 (段階 2 S2-01 のマスの層、区画ごと 625 個ずつ)。wall は防壁の 6 辺のつながり (画面が作る見た目だけ、walls.ts)。
   * 地図を送ったあとは全部の区画、そのあとは変わった区画とそのとなりの区画
   */
  | { type: 'infra'; chunkIds: number[]; building: Uint8Array; buildingDamage: Uint8Array; fort: Uint8Array; fortHp: Uint16Array; deposit: Uint8Array; wall: Uint8Array }
  /** マスで建てられる物 (表の順、理由つき) と置ける防御物。費用は資源の量、日数は日 */
  | { type: 'buildOptions'; hex: number; buildings: BuildOpt[]; forts: BuildOpt[]; /** 軍需工場のマスなら弾薬に回す割合 ‰ (sim の ammoShare、はじめ 300) */ ammoShare?: number; /** 監視塔の見える範囲 (建っている / 建てたとき) */ tower?: { radius: number; built: boolean }; /** 自国の都市・町のマスなら: 地名・首都か・遷都できない理由 (null = できる。sim の cannotMoveCapital。11/16) */ place?: { name: string; site: number; isCapital: boolean; moveBlock: string | null } }
  /** 自分の国の生産の列 (sim の productionQueue。permille = 次の 1 部隊の進み ‰) */
  /** 生産の列。spawnAt = 選んだ出す場所 (sites に無ければ使えない → 首都に出る)、sites = いま出せる自国の都市・町 */
  | { type: 'prodQueue'; jobs: { id: number; unitKey: string; model?: string; modelName?: string; count: number; done: number; permille: number; spawnAt?: number; spawnName?: string }[]; defaultSpawn?: number; sites: { hex: number; name: string }[] }
  /** 生産の見積もり (部隊の種類ごと。days -1 = 生産点がない) */
  | { type: 'prodEstimates'; items: { key: string; model?: string; name?: string; domain?: string; days: number; cost: Record<string, number>; manpower: number }[] }
  /** 自分の国の建設の列 (sim の buildQueue。日の区切りと命令のあと) */
  | { type: 'buildQueue'; jobs: BuildJobView[] }
  /** 形の影の答え: 使うマスと、その向きで置けるか */
  | { type: 'buildPreview'; hex: number; key: string; rot: number; cells: number[]; ok: boolean; reason?: string }
  /** 大きな建物 (2〜4 マス、sim の world.bigBuildings)。cells は shapeCells の答え、stopped = 支配で止まっている。
   *  taken・damage は cells と同じ並び (そのマスが持ち主以外に支配されている・壊れ度 0〜100) */
  | ({ type: 'tracePlan' } & TracePlan)
  /** 自国の補給の拠点 (S2-06、sim の depotsOf・depotSpots)。在庫は資源の単位、max は表の depotMax */
  | { type: 'depots'; items: DepotView[] }
  /** 自分の国の留守の状態 (S3-08。変わったときだけ) */
  | { type: 'awayState'; nation: number; state: AwayStateView }
  /** 自分の国の研究・設計 (sim の researchView・designsOf・producibleModels) */
  | { type: 'research'; view: ResearchView; designs: DesignView[]; models: ModelView[]; refits: { unitId: number; permille: number; to: string }[] }
  /** 自分の国の歩み (方針の木、S5-01。sim の policyViewDaily。1 日 1 回と変わったとき) */
  | { type: 'policy'; view: PolicyView }
  | { type: 'designPreview'; node: string; alloc: Record<string, number>; preview: DesignPreview }
  | { type: 'refitOptions'; unitIds: number[]; options: RefitOption[] }
  /** 艦・航空団 (sim の shipsView・wingsView)。zones = 自国の任務の空域の制空 ‰ */
  /** 海の道 (11/16、sim の seaLanesView)。自国の線は全部、ほかの国の線は見えている所を通る物だけ */
  | { type: 'seaLanes'; lanes: SeaLaneMsg[] }
  /** 空の道 (11/16、sim の airLanesView)。自国の空港どうしの線は全部、ほかの国の線は端の空港が見えている物だけ */
  | { type: 'airLanes'; lanes: AirLaneMsg[] }
  /** 段階 5 (11/16): 景気・世界の出来事・海峡 (sim の cycleView・eventsView・straitsView) */
  | ({ type: 'stage5' } & Stage5View)
  | { type: 'naval'; ships: ShipView[]; wings: WingView[]; zones: { zone: number; control: number }[]; wastes: { hex: number; share: number }[]; fights?: AirFightView[]; formations?: FormationView[]; orbit?: OrbitView; sats?: SatPublicView[]; icbms?: IcbmFlightView[]; seaZones?: SeaZoneView[] }
  | { type: 'wmdCheck'; carrier: number; target: number; reason: string | null }
  /** 管理する人へ (サーバーの admin の答え)。ServerClient は welcome のあと status を聞き、これが来たら管理する人 */
  | { type: 'adminState'; state: AdminStateView }
  /** 管理する人へ: 配る用のコードの一覧 (使った国・日時つき) */
  | { type: 'gifts'; codes: GiftCodeView[] }
  /** サーバーの世界の速さ (welcome の msPerTick と、全員への speed から。×1 = 1 刻み 5 秒) */
  | { type: 'worldSpeed'; speed: number }
  /** 招待で入った: この端末を登録した (鍵は ServerClient が残す。画面には名前だけ) */
  | { type: 'deviceKey'; player: string; label: string; device: string }
  /** 通知の鍵 (VAPID の公開鍵)。null = サーバーに通知の送り口がまだない */
  | { type: 'pushKey'; key: string | null }
  /** まとめて送っている命令の残り (サーバーの世界。1 秒 7 つずつ) */
  | { type: 'batchProgress'; left: number }
  /** 自分の購読 (サーバーの端末の数と種類) */
  | { type: 'pushState'; subscribed: number; kinds: string[] }
  /** 端末を足すリンクを作った (token はこのときだけ) */
  | { type: 'deviceLink'; link: NewLinkView }
  /** 自分の端末の一覧 (current = いまの端末) */
  | { type: 'devices'; devices: DeviceView[]; current?: string }
  /** 管理する人へ: 招待を作った (token はこのときだけ) */
  | { type: 'invite'; link: NewLinkView }
  /** 管理する人へ: 遊ぶ人の一覧と、使われていないリンク */
  | { type: 'people'; people: PersonRowView[]; links: LinkRowView[] }
  | { type: 'adminLog'; entries: { tick: number; by: number; nation: number; code: string; result: string }[] }
  | { type: 'bigBuildings'; items: { key: string; hex: number; rot: number; cells: number[]; stopped: boolean; taken: boolean[]; damage: number[] }[] }
  /** 自分の国の帳簿 (段階 2。日の区切りと命令のあと) */
  | { type: 'ledger'; ledger: LedgerView }
  /** 相場のパネル (S4-11、worker/market.ts が sim の marketView から作る) */
  | { type: 'market'; view: MarketView }
  | { type: 'armyList'; units: ArmyUnitView[] }
  /** 外交の画面 (S4-13、worker/diplo.ts が sim から作る) */
  | { type: 'diplo'; view: DiploView }
  | { type: 'diploCheck'; seq: number; check: DiploCheck }
  | { type: 'aidRoute'; seq: number; check: AidRouteCheck }
  /** チャット (サーバーだけ): full = 見える分を全部 */
  | { type: 'chat'; lines: ChatLineView[]; full?: boolean; you?: string }
  | { type: 'chatError'; message: string; op: string }
  | { type: 'chatReports'; reports: ChatReportView[] }
  | { type: 'error'; message: string };

export const CHUNK_STRIDE = 1024;

/** 管理する人の道具 (app/server PROTOCOL 13・14・16 章の admin の op) */
export type AdminOp = 'status' | 'pause' | 'resume' | 'growMap' | 'growthHold' | 'growthResume' | 'announceUpdate' | 'cancelUpdate' | 'snapshots' | 'restore' | 'setSpeed' | 'resetWorld' | 'invite' | 'cancelInvite' | 'people' | 'removeDevice' | 'removePerson' | 'renamePerson' | 'chatReports' | 'chatDismiss';

/** 世界の速さ (サーバーの WORLD_SPEEDS。×1 = 現実 1 時間でゲーム 1 か月) */
export const WORLD_SPEEDS = [0.5, 1, 2, 4] as const;
export type WorldSpeed = (typeof WORLD_SPEEDS)[number];

/** サーバーの adminState (paused・地図の広がり・更新の日・まるごとの写し) */
export type AdminStateView = {
  paused: boolean;
  /** 世界の速さと 1 刻みの現実の長さ (ミリ秒)、変えた記録 (新しい 10 件、古い順) */
  speed: number;
  msPerTick: number;
  speeds: { at: number; tick: number; speed: number; by: string }[];
  growth: { strips: number; pending: boolean; reasons: string[]; held: boolean; checkedTick: number };
  update: { at: number; atTick: number; note: string; state: 'announced' | 'stopped' } | null;
  /** op: snapshots の答えのときだけ (新しい順) */
  snapshots?: { id: number; tick: number; createdAt: number; date: string }[];
};

/** 配る用のコードの品 (GAME_RULES 20 章。サーバーの gift.ts checkFriendPack と同じ選び) */
export type FriendItem =
  | { item: 'support'; days: 30 | 60 }
  | { item: 'research'; mode: 'a' | 'b' }
  | { item: 'units'; unit: 'infantry' | 'mediumTank'; count: 1 | 2 }
  | { item: 'defense'; protect: boolean };
export type FriendPack = { items: FriendItem[] };

/** 遊ぶ人と端末・リンク (サーバーの invite.ts の PersonView・LinkView と protocol.ts の PersonRow。鍵もハッシュも入らない) */
export type DeviceView = { id: string; addedAt: number; lastSeenAt: number; via: 'invite' | 'addDevice' };
export type PersonRowView = {
  id: string;
  player: string;
  label: string;
  admin: boolean;
  createdAt: number;
  lastSeenAt: number;
  devices: DeviceView[];
  country: number;
  countryName?: string;
  leader?: string;
  online: boolean;
};
export type LinkRowView = { id: string; kind: 'invite' | 'addDevice'; person?: string; label?: string; admin?: boolean; createdAt: number; expiresAt: number; by: string };
export type NewLinkView = LinkRowView & { token: string };

/** サーバーの GiftCode (gift.ts) */
export type GiftCodeView = {
  codeId: number;
  code: string;
  name: string;
  pack: FriendPack;
  expiresAt: number | null;
  createdAt: number;
  revoked: boolean;
  used?: { player: string; country: number; at: number; tick: number };
};

/** 自分の設計 (sim の Design。ready = 試作が終わった) */
export type DesignView = { id: number; name: string; node: string; unit: string; alloc: Record<string, number>; ready: boolean; daysLeft: number; weight: number };
/** 作れる型 (sim の producibleModels。model なし = もとの型) */
export type ModelView = { unit: string; model?: string; name: string; domain: string };
/** 改装の先 1 つ (to は refit の to)。reason = だめな理由 (部隊ごとの最初の物)、ok = 改装できる部隊の数 */
export type RefitOption = { to: string; name: string; ok: number; reason?: string; points: number; cost: Record<string, number>; sameLine: boolean };
/** 海の道 1 本 (sim の seaLanesView に港の地名を足した物)。strength ‰: 1000 = ふつう、0 = 切れた */
export type SeaLaneMsg = SeaLaneView & { fromName: string; toName: string };
/** 空の道 1 本 (sim の airLanesView に空港の地名を足した物)。strength ‰: 1000 = ふつう、0 = 切れた */
export type AirLaneMsg = AirLaneView & { fromName: string; toName: string };
/** 艦 1 つ (sim の shipsView)。strength は %、target = 行き先のマス (なし -1)、cargo = 積んだ陸の部隊 */
export type ShipView = { id: number; country: number; unitKey: string; model?: string; hex: number; strength: number; order: string; target: number; retreating: boolean; cargo: number[]; /** あといくつ積めるか (重なった輸送船団の分も。11/19。古いサーバーはなし) */ cargoRoom?: number };
/** 航空団 1 つ (sim の wingsView)。base = 空港のマス、carrier = 空母の艦の番号 (なし -1)、zone = 空域 (区画の番号) */
export type WingView = { id: number; country: number; unitKey: string; model?: string; base: number; carrier: number; strength: number; mission: { kind: string; zone: number; hex: number } | null; resting: boolean; /** 入っている編隊の番号 */ formation?: number };
/** 空中戦 (sim の airFightsView。11/13「上空で戦闘」): 同じ空域に戦争の相手どうしの任務中の団。sides = 国ごとの団の数・兵力の合計 %・戦闘機の数・制空 ‰ */
export type AirFightView = { zone: number; hex: number; sides: { country: number; wings: number; strength: number; fighters: number; control: number }[] };
/** 軌道 (S2-39、sim の orbitView・satellitesPublic・icbmsInFlight の形のまま) */
export type OrbitStockView = { sat: number; icbm: number; asat: number };
export type OrbitSiteView = { hex: number; rot: number; cells: number[]; work: number; launchWork: number; firedToday: boolean; reason: string | null };
export type SatelliteView = { id: number; zone: number; nextZone: number | null; working: boolean; readyTick: number; unpaid: boolean; watchChangedToday: boolean };
export type OrbitView = { stock: OrbitStockView; stockMax: OrbitStockView; orbitMax: number; satellites: SatelliteView[]; sites: OrbitSiteView[] };
export type SatPublicView = { country: number; count: number; sats: { id: number; zone: number }[] };
/** 飛んでいる大陸間弾道ミサイル: from = 撃った国、target = 的のマス、land = 落ちる刻み、mine = 自国が撃った物 (積み荷は出さない) */
export type IcbmFlightView = { id: number; from: number; target: number; land: number; mine: boolean; /** 撃った発射炉のマスと撃った刻み (飛ぶ様子の動き) */ site?: number; launched?: number; /** 自国が撃った物だけ: 灰燼弾を積んだ */ wmd?: boolean };
/** 自国の編隊 (11/13「編隊を組んで飛ばしたい」) */
export type FormationView = { id: number; name: string; wings: number[] };
/** 自動の開拓 (sim の autoColonizeView)。status = 止まっている理由 (null = 動いている) */
export type AutoColonizeView = {
  on: boolean; policy: 'round' | 'resource' | 'toward'; mark: number;
  reserve: { kind: 'days30' | 'days60' | 'fixed'; money?: number }; slots: number;
  /** deficit・debt は設計部 G2 (21:05) で分かれる (2b が直す) */
  status: 'reserve' | 'deficit' | 'debt' | 'slots' | 'queue' | 'none' | 'daily' | 'off' | null;
  today: number; perDay: number; active: number; buildPower: number; next: number[];
  /** 赤字のとき、お金が尽きるまでの日数 (sim の deficitDays。赤字でなければ大きな数か -1) */
  moneyDays?: number;
};
