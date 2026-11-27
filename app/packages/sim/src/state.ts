// 世界の状態の型 (STAGE1 3 章)。数はすべて整数 (兵力・結束などは 1000 倍)。
import type { DayLedger } from './economy';
import type { MapLayout } from './hex';
import type { ResearchState } from './research';
import type { ModelStats, Stage2b } from './state2b';
import type { AutoColonize } from './autocolonize';
import type { Delegate } from './delegate';
import type { Stage3State } from './away/state';
import type { Market } from './market';
import type { Council } from './council';
import type { AidState } from './aid';
import type { ColonyState } from './colony';
import type { ExerciseState } from './exercise';
import type { Stage6Country, Stage6State } from './stage6state';
import type { Cycle } from './cycle';
import type { WorldEvents } from './worldEvents';
import type { StraitsState } from './straits';
import type { Mod } from './mods';

export type Order =
  | { kind: 'idle' }
  | { kind: 'move'; target: number }
  | { kind: 'attack'; target: number }
  | { kind: 'hold' }
  /**
   * 上陸の途中 (輸送船団の landShip から。path = [上がる陸のマス])。target = 上がる陸のマス。
   * 段階 1 の簡単な輸送 (港から自分で海を渡る `sea` の命令) は 2b で消した (NAV-05)
   */
  | { kind: 'sea'; target: number };

export type Unit = {
  /** 世界で通し番号。消えても使い回さない */
  id: number;
  country: number;
  /** data/units.json の番号 */
  type: number;
  hex: number;
  /** 兵力 0〜100000 (100% = 100000) */
  strength: number;
  /** 結束 0〜100000 */
  org: number;
  /** 掘り込み 0〜200 (×1000 の割合。+20% = 200) */
  entrench: number;
  /** 同じマスで動かずにいる刻みの数 (掘り込みの計算用) */
  stillTicks: number;
  order: Order;
  /** 進む道 (次のマスから目標まで) */
  path: number[];
  /** 次のマスまでの進み具合 (道のりの重さ × 24 で 1 マス) */
  moveProgress: number;
  /** 退く先がなく、もう一度負けると降伏する */
  trapped: boolean;
  /** 海の上 (輸送船の上) */
  atSea: boolean;
  /** 退いたあとの立て直しが終わる刻み (それまで攻める命令を受けない) */
  regroupUntil: number;
  /** 足り具合 0〜1000 (糧食・燃料・弾薬)。段階 1 は 3 つとも補給の強さ × 10 (S1-10) */
  supplyFood: number;
  supplyFuel: number;
  supplyAmmo: number;
  /** 経験 0〜1000 (段 = 新兵・正規・熟練・精鋭。S2-18) */
  exp: number;
  /** 訓練中か (平和な間だけ。S2-18) */
  training: boolean;
  /** 型 (研究の節の key か 'd' + 設計の番号) と、その数値 (unitDef が重ねる。2b) */
  model?: string;
  stats?: ModelStats;
  /** 誘導弾を撃った日 (1 日 1 発。2b) */
  firedDay?: number;
  /** 任せた部隊 (S2-36) */
  delegate?: Delegate;
  /** 携行の物資 (S2-06。× 1000。ないときは満タンとみなす) */
  carry?: { food: number; fuel: number; ammo: number };
  /** きのう動いた (1)・戦った (2) の印 (S2-06 の使う量) */
  act?: number;
  /** 補給の届かない所にいる (末端 20 より遠い。DQ30 の印) */
  outOfReach?: boolean;
  /** 止まっている理由 (P4。燃料・糧食・弾薬が 0 のときだけ) */
  halted?: 'fuel' | 'food' | 'ammo';
  /** 防壁のマスにいるとき、入ってきたマス (出られるのはそこと となりの城門だけ。23:1x) */
  wallEntry?: number;
  /** コンピューターの歩いて取る部隊の印 (11/13。-2 = 携行が少なく補給に戻っているあいだ) */
  walkTarget?: number;
  /** この刻みまで維持のお金がかからない (建国で付いてくる部隊は保護のあいだ。DQ27 のおすすめ) */
  upkeepFreeUntil?: number;
  /** 義勇軍 (S5-03、aid.ts): owner = 送った国 (維持・補充の兵員・厭戦)、host = 受けた国 (country と同じ。動かす国) */
  volunteer?: { owner: number; host: number };
  /** 郷土守備旅団 (段階 6 S6-10 最後の総動員): 自国の土地から出られない。総動員が終わると解散 */
  homeGuard?: boolean;
};

export type Personality = { aggression: number; caution: number };

export type Country = {
  id: number;
  /** data/nations.json の印 (A〜Z)。遊ぶ人が建てた国は '' */
  key: string;
  name: string;
  /** 0xRRGGBB */
  color: number;
  capital: number;
  capitalName: string;
  isPlayer: boolean;
  alive: boolean;
  personality: Personality;
  /** 戦争の相手 (小さい順にそろえて持つ) */
  atWarWith: number[];
  /** 都市ごとの補充の時計 (日) */
  reinforceDays: number;
  /** はじめに持っていた都市・首都の数 (講和の判断用) */
  startCities: number;
  /** 建国した刻み (もとからある国は null) */
  foundedTick: number | null;
  /** 建国の保護が切れる刻み (もとからある国は 0) */
  protectedUntilTick: number;
  /** 相手ごとの宣戦の刻み (猶予の計算) */
  warStartTick: Record<number, number>;
  /** 段階 1 のわく補充の時計 (段階 2 では使わない。PRD-06 で止めた。保存の形を変えないために残す) */
  reinforceTimers: Record<number, number>;
  /** 部隊の維持の払えた割合が 50% 未満の日の続き (30 日で 1 日 1 つ解散。22:34) */
  armyLowDays?: number;
  /** きょう sellResource で売った量 (資源の key → 画面の単位。day が違えば 0 とみなす。11/13 Q34 = A) */
  sold?: { day: number; amt: Record<string, number> };
  /** 首都を敵に支配されはじめた刻み (-1 = 支配されていない)。72 刻み続くと陥落 */
  capitalHeldSince: number;
  /** 宣戦の線のゆらぎ (世界の種で −3〜+3。検証部 N1) */
  warLineShift: number;
  /** 相手ごとの「宣戦できるようになる刻み」(講和から 1 年。DQ12) */
  noWarUntil: Record<number, number>;
  /** 歩いて開拓した数 (その日の分) */
  colonized: { day: number; count: number };
  /** 資源の帳簿 (S2-01): 資源の key → 量 × 1000。お金が負なら借金 */
  stock: Stock;
  /** 前の日の帳簿の計算の結果 (S2-02) */
  ledger: DayLedger;
  /** 人口の増え (ppm。食料が足りている間 1 年 +1%) */
  popGrowth: number;
  /** 政治の仕組み (democracy / constitutional / council / dictatorship。S2-09) */
  gov: string;
  /** 軍需工場ごとの弾薬の割合 ‰ (マスの番号 → ‰。ないマスは表のはじめの値 300) */
  ammoShare: Record<number, number>;
  /** 生産の列全体の出す場所 (23:19。setSpawn の item 'default') */
  defaultSpawn?: number;
  /** 安定度 0〜100 (はじめ 70) と厭戦 0〜100。動かすのは S2-09 */
  stability: number;
  warWeariness: number;
  /** 安定度・厭戦の小数の貯め (× 1000 の余り。S2-09) と、きょう失った兵員 (× 1000)・はじめの都市と町の数・遷都の混乱の終わり */
  /** コンピューターの上陸の計画 (NAV-05、輸送船団で渡る。ai/invasion.ts) */
  invasion?: { ship: number; port: number; spot: number; target: number; enemy: number; since: number };
  /** 反乱軍の国 (S2-09、RC-36。1 つだけ) と、この国で最後に反乱軍が立った刻み */
  rebel?: boolean;
  rebelTick?: number;
  stabilityFrac?: number;
  wearinessFrac?: number;
  lostManpower?: number;
  startSites?: number;
  chaosUntil?: number;
  /** 遷都の混乱の生産の差 (× 1000。なければ首都陥落の −30%。自分で遷都は −10%。11/16) と、自分で遷都した刻み */
  chaosMul?: number;
  capitalMovedTick?: number;
  /** 生産の型の自動の切り替え (false = 切り替えない。なし = 切り替える。11/16) */
  autoModel?: boolean;
  /** 建国した国の旗と指導者 (画面だけの見た目。sim は番号を持つだけ。S2-15) */
  /** 政変の途中 (S2-09): to = 次の政治、until = 変わる刻み。その間 生産 −20% */
  govChange?: { to: string; until: number };
  flag?: { shape: number; colors: number[]; emblem: number };
  leader?: { name: string; face: number[] };
  /** 研究 (段階 2b、S2-20)。なければ researchOf が作る */
  research?: ResearchState;
  /** 原子力の安全停止 (マス → 止めた刻み。2b) */
  reactors?: Record<number, number>;
  /** 自動の開拓 (S2-34) */
  autoColonize?: AutoColonize;
  /** 部隊で取ったマスの数 (国の 1 日。11/13 歩いて取る) と、その日の上限 */
  walked?: { day: number; count: number; cap: number };
  /** 飛び地のマス (番号の小さい順。国の 1 日の区切りで決める。11/13) */
  exclave?: number[];
  /** 海の道 (11/16、sealanes.ts): 港から港への線の端。国の 1 日に作り直す。マスの並びは地形で決まるので残さない */
  seaLanes?: SeaLane[];
  /** 空の道 (11/16、airlanes.ts): 自国の空港どうしの線の端。国の 1 日に作り直す。線がなければ持たない (指紋・保存は前のまま) */
  airLanes?: AirLane[];
  /** 段階 5: 一時の効き目 (出来事・景気。key ごとの値 ×1000、until = 刻み。-1 = ずっと)。使ったときだけ */
  mods?: Mod[];
  /** 最強のコードの倍率 (11/13 00:2x ユーザー: 建設 ×1000・研究 ×1 億。ずっと、取り消しなし) */
  boost?: { build?: number; research?: number };
  /** 段階 6 (stage6state.ts): 従属国・最後の総動員。使ったときだけ持つ */
  s6?: Stage6Country;
  /** 国の歩み (方針の木、S5-01)。使った国だけが持つ (policy.ts) */
  policy?: import('./policy').PolicyState;
};

/** 海の道 1 本: 港 from (自国) → 港 to。partner = to の国 (自国の港どうしは自国、貿易の線は相手の国) */
export type SeaLane = { from: number; to: number; partner: number };

/** 空の道 1 本: 自国の空港 from (大きな建物の起点のマス) → 自国の空港 to */
export type AirLane = { from: number; to: number };

/** 資源の帳簿 (data stage2Tables.resourceKeys の key → 量 × 1000) */
export type Stock = Record<string, number>;

/** 建設の列の 1 つ (S2-03)。what = 建物 / 道路・鉄道の辺 / 防御物。hexB は辺のときだけ (ほかは -1) */
export type BuildJob = {
  id: number;
  country: number;
  /** convert = 防壁と城門の作りかえ (key = 'gate' か 'wall'。できるまでは前の物のまま。23:1x) */
  what: 'building' | 'edge' | 'fort' | 'repair' | 'colonize' | 'convert';
  key: string;
  hex: number;
  hexB: number;
  daysLeft: number;
  daysTotal: number;
  /** 大きな建物・大要塞の向き (shapeCells の rot。大きな物のときだけ) */
  rot?: number;
  // ---- S2-32 (23:05): 進み・工期・一括 ----
  /** 進み × 1000 (daysTotal × 1000 で完成) */
  progress: number;
  /** 工期 (急ぎ・ふつう・ゆっくり) */
  pace: BuildPace;
  /** ふつうの工期の費用 (急ぎへの上げ・取りやめの戻りに使う) と、この工期で払う (払った) 費用。どちらも資源の単位 */
  base: Record<string, number>;
  cost: Record<string, number>;
  /** 費用を払って工事が始まったか (始まるまでは順番待ち) */
  paid: boolean;
  /** 一括の建設の束の番号 */
  batch?: number;
  /** 置きかえ (一括の replace) */
  replace?: boolean;
  /** 順番待ちのマスが敵に支配された刻み (30 日で束から外す) */
  blockedSince?: number;
};
export type BuildPace = 'rush' | 'normal' | 'slow';

/** 提案の条項の入力 (S4-02。画面・コンピューターから。量は × 1000/日、days は日数) */
export type ClauseInput =
  | { kind: 'nonAggression' }
  | { kind: 'alliance' }
  | { kind: 'passage'; grantor?: number }
  | { kind: 'trade'; from: number; give: string; giveAmt: number; get: string; getAmt: number }
  | { kind: 'reparation'; payer: number; res: string; perDay: number; days: number }
  | { kind: 'territory'; from: number; hexes: number[] }
  | { kind: 'demilitarized'; country: number; hexes: number[] }
  | { kind: 'armyCap'; country: number; what: string; max: number }
  | { kind: 'tech'; from: number; node: string }
  /** 段階 6 (S6-07): country を傀儡国にする (講和だけ。vassal.ts) */
  | { kind: 'puppet'; country: number }
  /** S4-10 図面の売り買い (from が自分の設計 design を相手へ。lease = 貸す日数、なければ売る) */
  | { kind: 'blueprint'; from: number; design: number; lease?: number }
  /** 1 回払い (結んだ日に payer → 相手) */
  | { kind: 'payment'; payer: number; res: string; amount: number }
  /** 毎日の使用料 (賠償と同じ形。払えないと未払い) */
  | { kind: 'royalty'; payer: number; res: string; perDay: number; days: number }
  | { kind: 'statusQuo' };

/** 提案 (S4-02)。expires の刻みに答えがなければ留守の指示の自動の答え → なければ断る */
export type Proposal = {
  id: number;
  from: number;
  to: number;
  template: string;
  clauses: ClauseInput[];
  /** 条約の長さ (日。-1 = 期限なし) */
  days: number;
  tick: number;
  expires: number;
  /** 結んだら協約会議に届け出る */
  filed?: boolean;
  /** 協約会議の停戦の呼びかけの提案 (断ると緊張度 + と関係 −) */
  council?: boolean;
};

/** 段階 4 の外交の状態 (S4-01・S4-02) */
export type Diplomacy = {
  /** 関係の値 × 1000 (−100000〜100000)。鍵は "小さい国,大きい国"。0 のときは持たない */
  rel: Record<string, number>;
  proposals: Proposal[];
  nextProposal: number;
  /** 断られた同じ中身を出し直せない刻み (鍵は "from,to,中身") */
  refused: Record<string, number>;
  // ---- S4-04 破棄・未払い ----
  /** 国 → 最後に条約を破った刻み (30 日 新しい条約を結べない・協約会議の票 1 年半分) */
  broke?: Record<number, number>;
  /** "破られた国,破った国" → この刻みまで猶予なしで宣戦できる */
  freeWar?: Record<string, number>;
  /** 猶予なしで始まった戦争 ("a,b,始まりの刻み") */
  noGrace?: string[];
  /** 届け出た条約を破った記録 (S4-09 の自動の制裁の議案) */
  filedBreaches?: { country: number; treaty: number; tick: number }[];
  /** S4-05 戦勝の点 × 1000 (鍵は "戦争の a,b,始まりの刻み:国") */
  vp?: Record<string, number>;
  /** S4-06 同盟の参戦の呼びかけ (member が ally を攻めた enemy に参戦するか、until の刻みまでに選ぶ) */
  calls?: { member: number; ally: number; enemy: number; until: number }[];
  /** 同盟の約束で参戦した戦争 ("参戦した国,相手,始まりの刻み")。2 か国までに数えない */
  defensive?: string[];
  /** S4-07 通行の許可が切れた: country の部隊は until の刻みまでに grantor の土地から出る */
  exits?: { country: number; grantor: number; until: number }[];
  /** S4-10 見本の試験 (country が design を頼んだ。ready の刻みから 4 つの数が見える) */
  samples?: { country: number; design: number; ready: number }[];
};

/**
 * 大きな建物 (22:48。2 マス以上を使う建物と大要塞)。key = buildings.json / fortifications.json の key、
 * hex = 起点のマス (空港はまん中)、rot = 向き (shapeCells)。空港の rot = -1 は 1 マスの小さな飛行場
 */
export type BigBuilding = { key: string; hex: number; rot: number };

/**
 * 条約の条項 (GAME_RULES 9 章「条約の効力」22:52。段階 4 で 8 種に広げる)。
 * 段階 2 の講和は「いまの支配のまま」statusQuo と、講和から 1 年の不可侵 nonAggression (DQ12) の 2 つ
 */
export type TreatyClause =
  | { kind: 'statusQuo' }
  | { kind: 'nonAggression'; until: number }
  // ---- 段階 4 (S4-03、diplomacy.ts)。量は × 1000、until は刻み (-1 = 条約の終わりまで) ----
  /** 領土の受け渡し: from の hexes を to へ (結んだ日に。部隊は近い自国のマスへ) */
  | { kind: 'territory'; from: number; to: number; hexes: number[] }
  /** 賠償: payer → payee に毎日 res を perDay。足りない分は owed にたまり、足りない日の続きが unpaidDays */
  | {
      kind: 'reparation';
      payer: number;
      payee: number;
      res: string;
      perDay: number;
      until: number;
      owed: number;
      unpaidDays: number;
      /** 差し押さえ中 (S4-04: 相手からの資源の取り決めの受け取りを未払いに回す) */
      seizing?: boolean;
      /** 図面の使用料 (S4-10。形は賠償と同じ) */
      royalty?: boolean;
    }
  /** 非武装の帯: country の部隊・防御物を hexes に置かない (入る・建てる命令を断る)。clearBy までに中の部隊は外へ */
  | { kind: 'demilitarized'; country: number; hexes: number[]; clearBy: number }
  /** 軍の数の上限: country の what (land・sea・air か部隊の種類の key) を max まで。超えた分は毎月減らす (reduceBy = 1 か月の分) */
  | { kind: 'armyCap'; country: number; what: string; max: number; reduceBy: number }
  /** 通行の許可: grantee の部隊が grantor の土地を通れる (S4-07) */
  | { kind: 'passage'; grantor: number; grantee: number }
  /** 資源の取り決め: from が give を giveAmt/日、to が get を getAmt/日 渡す */
  | { kind: 'trade'; from: number; to: number; give: string; giveAmt: number; get: string; getAmt: number }
  /** 同盟の約束 (S4-06) */
  | { kind: 'alliance' }
  /** 技術の譲り渡し: from の研究 node を to へ (結んだ日に 1 回) */
  | { kind: 'tech'; from: number; to: number; node: string }
  | { kind: 'puppet'; country: number; overlord: number }
  /** S4-10 図面 (結んだ日に相手の設計の写しを作る。copy = 写しの設計の番号、leaseUntil = 貸すとき) */
  | { kind: 'blueprint'; from: number; to: number; design: number; copy: number; until: number }
  /** 1 回払い (結んだ日に済む) */
  | { kind: 'payment'; payer: number; payee: number; res: string; amount: number };
/** 条約 (講和・停戦も)。start・end は刻み (end = -1 は期限なし)。template = 段階 4 の提案のひな形 (段階 2 の講和はなし) */
export type Treaty = {
  id: number;
  parties: number[];
  clauses: TreatyClause[];
  start: number;
  end: number;
  template?: string;
  /** 協約会議に届け出た (S4-09。破棄・違反で自動の制裁の議案) */
  filed?: boolean;
};

/** 生産の列の 1 つ (S2-04)。progress = いまの 1 部隊に使った生産点 × 1000 */
export type ProdJob = {
  id: number;
  country: number;
  unitType: number;
  count: number;
  done: number;
  progress: number;
  /** 出す場所 (23:19。自国の都市・町。決めなければ国の defaultSpawn → 首都) */
  spawnAt?: number;
  /** 部隊の援助 (S5-02、aid.ts): できた部隊を相手の国へ送る */
  deliverTo?: number;
};

/** 補給の拠点の在庫 (S2-06)。量 × 1000 */
export type Depot = {
  hex: number;
  country: number;
  food: number;
  fuel: number;
  ammo: number;
  priority: boolean;
};

export type War = {
  a: number;
  b: number;
  startTick: number;
  /** 前線が動いたかを見る区切りの刻み */
  checkTick: number;
  /** 区切りのときの a・b の支配するマスの数 */
  aHexesAtCheck: number;
  bHexesAtCheck: number;
};

export type Battle = {
  id: number;
  /** 攻められているマス */
  hex: number;
  attacker: number;
  defender: number;
  startTick: number;
  /** 上陸の戦い (攻撃 −50%) */
  amphibious: boolean;
};

export type LogKind =
  | 'start'
  | 'war'
  | 'peace'
  | 'capitalFallen'
  | 'countryDefeated'
  | 'battleWon'
  | 'cityCaptured'
  | 'surrender'
  | 'reinforce'
  | 'mapGrown'
  | 'founded'
  | 'takeOver'
  | 'peaceOffer'
  | 'built'
  | 'produced'
  | 'rankUp'
  | 'govChange'
  /** S5-01 国の歩み: 節が済んだ・選び直した / 葉を選んだ (朝刊に載る) */
  | 'policy'
  | 'policyLeaf'
  | 'research'
  | 'newEra'
  | 'reactorAccident'
  | 'navalBattle'
  | 'sunk'
  | 'landing'
  | 'bombing'
  | 'missile'
  | 'wmd'
  | 'updateNotice'
  | 'updateDay'
  /** 世界の速さが変わった (サーバーの setSpeed、S3 管理) */
  | 'worldSpeed'
  | 'autoColonize'
  | 'delegate'
  | 'disband'
  | 'halted'
  | 'unsupplied'
  | 'gift'
  | 'capitalMoved'
  // ---- 段階 6 (stage6.ts): 最後通牒・奇襲・総動員・従属国・合同 ----
  | 'ultimatum'
  | 'surprise'
  | 'mobilize'
  | 'vassal'
  | 'merge'
  | 'rebels'
  /** 段階 4: 提案・条約を結んだ・条約が切れた・提案が断られた */
  | 'proposal'
  | 'treaty'
  | 'treatyEnded'
  | 'proposalRefused'
  /** S4-04: 条約を破った・差し押さえ */
  | 'treatyBroken'
  /** S4-06: 同盟の参戦の呼びかけ・答え */
  | 'allyCall'
  /** S4-09: 協約会議 (可決・否決・脱退) */
  | 'council'
  | 'colony'
  | 'exercise'
  | 'seized'
  /** S2-39: ミサイル発射炉の完成・衛星の打ち上げ・撃墜・大陸間弾道ミサイルの着弾・迎撃 */
  | 'orbit'
  /** S5-08: 世界遺産の持ち主が変わった */
  | 'heritage'
  /** S5-02 物資の援助・S5-03 義勇軍 (aid.ts) */
  | 'aid'
  | 'volunteer'
  /** 段階 5 (S5-05): 景気の段階が変わった (国・世界) */
  | 'economy'
  /** 段階 5 (S5-04): 世界の出来事が起きた・選んだ */
  | 'worldEvent'
  /** 段階 5 (S5-05): 世界の景気が不況・過熱に入った (全員) */
  | 'economyWorld'
  /** 段階 5 (S5-07): 海峡・運河の封鎖・通行料・開く */
  | 'strait';

export type LogEntry = {
  tick: number;
  kind: LogKind;
  /** 関わる国 (1 つ目が主語) */
  countries: number[];
  /** 関わるマス (なければ -1) */
  hex: number;
  /** 固い言葉の文 (画面はこのまま出してよい。日付は画面が付ける) */
  text: string;
};

export type World = {
  seed: number;
  /** 刻み = ゲーム 1 時間 */
  tick: number;
  map: MapLayout;
  /** 区画の列を足すたびに +1 */
  mapVersion: number;
  /** マスごとの補給の強さ (0〜100%、支配している国から見た値。0 = まだ測っていない / 届かない) */
  supply: Uint8Array;
  units: Map<number, Unit>;
  nextUnitId: number;
  /** 国 (添字 0 は空き。国の番号 = 添字) */
  countries: Country[];
  wars: War[];
  battles: Battle[];
  nextBattleId: number;
  /** 世界の緊張度 0〜100000 */
  tension: number;
  /** この週に始まった戦争の数 (DQ16: 世界で 1 週に 2 つまで)。week = floor(刻み ÷ 168) */
  warStarts?: { week: number; count: number };
  log: LogEntry[];
  /** コンピューターから遊ぶ人への講和の申し入れ (答えるまで残る) */
  peaceOffers: { from: number; to: number; tick: number }[];
  /** 建国の候補地 (世界づくり部の下書きの数字。段階 1 の建国で使う) */
  foundingSites: { key: string; hex: number }[];
  // ---- 段階 2 (S2-01) ----
  /** 建設の列 (国の番号 → 受け付けた順) */
  buildJobs: BuildJob[];
  /** 生産の列 (国に 1 本。国の番号 → 列の順) */
  prodJobs: ProdJob[];
  /** 補給の拠点 (マスの番号の小さい順) */
  depots: Depot[];
  /** 建設・生産の列の次の番号 (世界で 1 つ) */
  nextJobId: number;
  /** 大きな建物と大要塞 (起点のマスの番号の小さい順。空港・造船所・大要塞など) */
  bigBuildings: BigBuilding[];
  /** 条約 (結んだ順。段階 2 は講和だけ) */
  treaties: Treaty[];
  /** 段階 2b (研究・設計・海・空・灰燼弾) の状態。なければ b2(world) が作る */
  b2?: Stage2b;
  /** 段階 3a: 留守の指示・軍・交代中の印・留守の報告 (away/state.ts。サーバー部) */
  stage3?: Stage3State;
  /** 遊ぶ人が付けた都市・町の名前 (マス → 名前。realm.ts の namePlace・moveCapital。11/16) */
  placeNames?: Record<number, string>;
  /** 段階 6 の外交と軍事 (stage6state.ts): 最後通牒・奇襲・保護国の準備・合同の準備。使ったときだけ持つ */
  s6?: Stage6State;
  /** 1 年前 (暦の 1 月 1 日) の世界の部隊の数 (DQ33、軍備の拡大の緊張度) */
  armyYearAgo?: number;
  /** S5-08 世界遺産 (heritage.ts): 遺産ごとのきのうの持ち主 (worldHeritage の順)。本物の地図の世界で最初の日に作る */
  heritage?: { owner: number[] };
  /** 使われた配る用のギフトコードの番号 (S2-38。2 回目は捨てる) */
  giftsUsed?: number[];
  /** 管理の記録 (S2-38。遊ぶ人の画面へは返さない) */
  adminLog?: { tick: number; by: number; nation: number; code: string; result: string }[];
  /** 段階 4 の外交 (diplomacy.ts): 関係の値・提案。なければ diploOf(world) が作る */
  diplo?: Diplomacy;
  /** 段階 4 の株の市場・資源の相場 (market.ts、S4-11)。なければ marketOf(world) が作る */
  market?: Market;
  /** 段階 4 の協約会議 (council.ts、S4-09)。なければ councilOf(world) が作る */
  council?: Council;
  /** STAGE6 の植民地 (colony.ts、S6-05)。使ったときだけ */
  colonies?: ColonyState;
  /** STAGE6 の共同軍事演習 (exercise.ts、S6-04)。使ったときだけ */
  exercises?: ExerciseState;
  /** 段階 5 (S5-05): 景気の波 (はじめの月の 1 日から) */
  cycle?: Cycle;
  /** 段階 5 (S5-04): 世界の出来事 (はじめて起きてから) */
  wevents?: WorldEvents;
  /** 段階 5 (S5-07): 海峡・運河の形 (はじめて形を選んでから) */
  straits?: StraitsState;
  /** 無主地に建てた防壁・城門の持ち主 (マス → 国。11/13 00:1x。マスを支配する国が決まれば、その国の物) */
  freeForts?: Record<number, number>;
  /** 段階 5 の物資の援助・義勇軍 (aid.ts、S5-02・S5-03)。使ったときだけ作る */
  aid?: AidState;
  /** 運ぶ形の補給 (S2-06) を使う世界か (世界づくり部の世界は true。試験の小さな世界は段階 1 の距離の形のまま) */
  logistics?: boolean;
};

export const NO_COUNTRY = 0;
