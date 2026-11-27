// 段階 6 の外交と軍事 (design/STAGE6_DIPLO_MILITARY.md 6・7・3・8・9・10 章) の状態の形。
// どれも「使ったときだけ」持つ (なければ何もない = 今までの保存・指紋のまま)。
import type { ClauseInput } from './state';

/** 最後通牒 (S6-06) */
export type Ultimatum = {
  id: number;
  from: number;
  to: number;
  /** 要求の条項 (講和の条項と同じ形。相手が負うものだけ) */
  clauses: ClauseInput[];
  /** 同盟を解く (相手の同盟の条約の番号) */
  dropAlliance?: number;
  /** 協約会議を抜ける */
  leaveCouncil?: boolean;
  /** 重さ × 1000 */
  weight: number;
  tick: number;
  expires: number;
};

/** 奇襲で始まった戦争 (S6-08)。half = 相手が備えていた (効き目は半分) */
export type Surprise = { a: number; b: number; start: number; half: boolean; human: boolean };

/** 保護国をつくる準備 (S6-03): ready の刻みに生まれる */
export type PendingProtectorate = {
  country: number;
  hexes: number[];
  name: string;
  gov: string;
  cost: number;
  ready: number;
};

/** 平和の合同 (S6-09): from が to を合わせる。proposal = 答え待ち、ready = 合同の日 (準備中に戦争があると先へのびる) */
export type Merge = {
  id: number;
  from: number;
  to: number;
  /** なぜ合同できるか (保護国・傀儡国・仲の良い国) */
  why: 'protectorate' | 'puppet' | 'friend';
  state: 'proposal' | 'preparing';
  tick: number;
  ready: number;
};

export type Stage6State = {
  nextId: number;
  ultimatums: Ultimatum[];
  /** "from,to" → 最後に突きつけた刻み (同じ相手に 180 日に 1 つ) */
  lastUltimatum: Record<string, number>;
  surprises: Surprise[];
  /** 国 → 最後に奇襲した刻み (2 年に 1 回) */
  lastSurprise: Record<number, number>;
  protectorates: PendingProtectorate[];
  merges: Merge[];
  /** 傀儡国の独立の交渉 (遊ぶ人の本国が答える) */
  indepAsks: { puppet: number; overlord: number; tick: number }[];
};

/** 従属国 (0 章): 保護国と傀儡国は同じ形で、違いは表の数だけ */
export type Overlord = {
  of: number;
  kind: 'protectorate' | 'puppet';
  since: number;
  /** 傀儡国の独立の気運 × 1000 (0〜100000) */
  unrest?: number;
  /** 保護国: 関係 20 未満の日の続き */
  lowDays?: number;
  /** 傀儡国: 本国が最後に政変を命じた刻み */
  govTick?: number;
};

export type Stage6Country = {
  overlord?: Overlord;
  /** 最後の総動員 (S6-10) の途中: until = 終わる刻み、wars = 使った戦争の鍵、stabFrac・popLost = 小数の貯めと減らした人口 (ppm) */
  mob?: { start: number; until: number; wars: string[]; stabFrac: number; popLost: number };
  /** 総動員を使った戦争の鍵 ("a,b,始まりの刻み"。1 つの戦争に 1 回) */
  mobUsed?: string[];
  /** 総動員のあとの立て直しが終わる刻みと、戻す人口 (ppm) */
  afterUntil?: number;
  popBack?: number;
  /** 合同のあとの生産 −20% が終わる刻み */
  mergeProdUntil?: number;
};

export function s6Of(world: { s6?: Stage6State }): Stage6State {
  if (!world.s6)
    world.s6 = {
      nextId: 1,
      ultimatums: [],
      lastUltimatum: {},
      surprises: [],
      lastSurprise: {},
      protectorates: [],
      merges: [],
      indepAsks: [],
    };
  return world.s6;
}

export function c6Of(c: { s6?: Stage6Country }): Stage6Country {
  if (!c.s6) c.s6 = {};
  return c.s6;
}
