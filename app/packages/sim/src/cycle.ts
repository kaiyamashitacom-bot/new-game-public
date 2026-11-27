// 景気の波 (STAGE5_NEW_RULES 5 章 S5-05)。開発部 11/16
// 世界の景気 W と国の景気 N (×1000。80,000〜120,000、ふつう 100,000) が、毎月 1 日の 0 時に決まった式で動く (運なし)。
//   T_W = 100 + 波 (4 年で 1 回りの三角、±4) + 貿易 (直近 90 日 ÷ その前 − 1) × 20 (±6) − 戦争中の国の割合 × 20 − max(0, 緊張 − 40) × 0.15
//   W += (T_W − W) ÷ 6
//   T_N = W + 伸び (お金の入り 直近 90 日 ÷ その前の 90 日 − 1) × 20 (±5) + (安定度 − 60) × 0.1 − 戦争 (4 + 占領された都市 1 つ +1、+8 まで)
//         − 海の運送線の止まった割合 × 5 + 手当て (公共の工事 +3 / 引き締め −3)
//   N += (T_N − N) ÷ 4、効く値 N' = 100 + (N − 100) × 政治の揺れ (商業共和制 1.5・評議会制 0.5・ほか 1)
// 効き目 (毎日): 税・民需工場のお金 × N'/100、軍需工場・造船所の生産点 ±5〜10% (段階)、不況 −0.15/日・過熱 −0.1/日 の安定度。
// 株の目標と配当 × N'/100、資源の相場の目標 × W/100 (market.ts)。研究・建設の速さには効かない。
// world.cycle ははじめの月の 1 日に作る (それより前の保存の指紋は変わらない)。
import { cycleTable, diplomacyTable, plain } from '@game/data';
import { SITE } from './hex';
import { personaOf } from './ai2b';
import { addStability, nations } from './mods';
import { stageOf } from './cycleMul';
export { stageOf, nationLevel, worldLevel, cycleMul } from './cycleMul';
import { laneStrength, lanesOf } from './sealanes';
import type { Country, World } from './state';
import { addLog, dateOf, TICKS_PER_DAY } from './world';

const T = cycleTable;
const ONE = 1000;
const LO = T.range[0] * ONE;
const HI = T.range[1] * ONE;
const MID = 100 * ONE;
const WAVE_MONTHS = T.waveYears * 12;
const KEEP_TRADE = 450;
const KEEP_INCOME = 180;

export type CycleNation = {
  /** 景気 N ×1000 と、効く値 N' ×1000 (政治の揺れのあと) */
  n: number;
  e: number;
  /** 目標と内わけ (画面の「たたんだ内わけ」) ×1000 */
  t: number;
  parts: Record<string, number>;
  /** お金の 1 日の入り (直近 180 日、×1000) */
  inc: number[];
  /** 手当て (公共の工事 public / 引き締め tighten) と、その終わり・次に選べる刻み */
  stim?: { kind: 'public' | 'tighten'; until: number };
  nextStim?: number;
  stage: string;
};

export type Cycle = {
  /** 世界の景気 W ×1000・目標・内わけ */
  w: number;
  t: number;
  parts: Record<string, number>;
  /** 波の始まり (月。世界の種で決める) */
  phase: number;
  /** 世界の 1 日の取引の値打ち (直近 450 日) */
  trade: number[];
  nations: Record<number, CycleNation>;
  stage: string;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 波の値 ×1000 (月の通し番号 m。0 → +4 → 0 → −4 → 0) */
export function waveAt(phase: number, m: number): number {
  const q = WAVE_MONTHS / 4;
  const p = (((m + phase) % WAVE_MONTHS) + WAVE_MONTHS) % WAVE_MONTHS;
  const amp = T.waveAmp * ONE;
  if (p < q) return Math.floor((p * amp) / q);
  if (p < 2 * q) return Math.floor(((2 * q - p) * amp) / q);
  if (p < 3 * q) return -Math.floor(((p - 2 * q) * amp) / q) || 0;
  return -Math.floor(((4 * q - p) * amp) / q) || 0; // −0 にしない
}

/** 月の通し番号 (はじめの年の 1 月 = 0) */
export function monthIndex(tick: number): number {
  const d = dateOf(tick);
  return (d.year - plain.calendar.startYear) * 12 + d.month - 1;
}

/** 資源の取り決め・売った資源の 1 日の値打ち (世界の合計。値段は基準の値段) */
function tradeValue(world: World): number {
  const prices = diplomacyTable.prices as Record<string, number>;
  let v = 0;
  for (const t of world.treaties)
    if (t.end === -1 || world.tick < t.end)
      for (const c of t.clauses)
        if (c.kind === 'trade')
          v += Math.floor(c.giveAmt * (prices[c.give] ?? 0)) + Math.floor(c.getAmt * (prices[c.get] ?? 0));
  for (const c of nations(world)) v += c.ledger?.soldMoney ?? 0;
  return Math.floor(v);
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** (直近 ÷ その前 − 1) × mul を cap で切る (×1000)。その前が 0 なら 0 */
function growth(now: number[], before: number[], mul: number, cap: number): number {
  const a = sum(now) * before.length;
  const b = sum(before) * now.length;
  if (!now.length || !before.length || b <= 0) return 0;
  return clamp(Math.floor(((a * ONE) / b - ONE) * mul), -cap * ONE, cap * ONE);
}

/** 国ごとの占領された都市・町の数 (持ち主 ≠ 支配する国) */
function occupiedSites(world: World): Map<number, number> {
  const hx = world.map.hex;
  const out = new Map<number, number>();
  for (const cid of world.map.chunks.keys())
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.site[h] === SITE.none || !hx.owner[h] || hx.owner[h] === hx.controller[h]) continue;
      out.set(hx.owner[h], (out.get(hx.owner[h]) ?? 0) + 1);
    }
  return out;
}

function startCycle(world: World): Cycle {
  return (world.cycle = {
    w: MID,
    t: MID,
    parts: {},
    phase: ((world.seed % WAVE_MONTHS) + WAVE_MONTHS) % WAVE_MONTHS,
    trade: [],
    nations: {},
    stage: 'normal',
  });
}

/** 毎月 1 日の 0 時 (stage5d.ts から)。W と全部の国の N を動かす */
export function cycleMonth(world: World): void {
  // 作った月は目標と内わけだけ (景気は 100 のまま。はじめの 1 か月は今までと同じ数)
  const move = !!world.cycle;
  const cy = world.cycle ?? startCycle(world);
  const all = nations(world);
  // 世界
  const wave = waveAt(cy.phase, monthIndex(world.tick));
  const trade = growth(cy.trade.slice(-90), cy.trade.slice(-KEEP_TRADE, -90), T.tradeMul, T.tradeCap);
  const war = all.length
    ? Math.floor((all.filter((c) => c.atWarWith.length).length * T.warMul * ONE) / all.length)
    : 0;
  const tension = Math.floor(Math.max(0, world.tension - T.tensionFrom * ONE) * T.tensionMul);
  cy.parts = { wave, trade, war: -war, tension: -tension };
  cy.t = MID + wave + trade - war - tension;
  if (move) cy.w = clamp(cy.w + Math.trunc((cy.t - cy.w) / T.worldDiv), LO, HI);
  const wStage = stageOf(cy.w).key;
  if (wStage !== cy.stage) {
    if (wStage === 'slump' || wStage === 'overheat')
      addLog(
        world,
        'economyWorld',
        [],
        -1,
        `世界の景気が${stageOf(cy.w).name}に入った (${Math.round(cy.w / ONE)})`,
      );
    cy.stage = wStage;
  }
  // 国
  const occ = occupiedSites(world);
  for (const c of all) {
    const nn = (cy.nations[c.id] ??= {
      n: cy.w,
      e: cy.w,
      t: cy.w,
      parts: {},
      inc: [],
      stage: stageOf(cy.w).key,
    });
    const grow = growth(nn.inc.slice(-90), nn.inc.slice(-KEEP_INCOME, -90), T.growthMul, T.growthCap);
    const stab = Math.round((c.stability - T.stabilityFrom) * T.stabilityMul * ONE);
    const warP = c.atWarWith.length
      ? T.warPenalty * ONE + Math.min(T.occupiedCap * ONE, (occ.get(c.id) ?? 0) * T.occupiedPer * ONE)
      : 0;
    const lanes = lanesOf(world, c.id);
    const stopped = lanes.filter((l) => laneStrength(world, c.id, l) <= 0).length;
    const laneP = lanes.length ? Math.floor((stopped * T.laneMul * ONE) / lanes.length) : 0;
    const stim =
      nn.stim && nn.stim.until > world.tick
        ? (nn.stim.kind === 'public' ? 1 : -1) * T.stimulus.delta * ONE
        : 0;
    nn.parts = { world: cy.w, growth: grow, stability: stab, war: -warP, lanes: -laneP, stimulus: stim };
    nn.t = cy.w + grow + stab - warP - laneP + stim;
    if (move) nn.n = clamp(nn.n + Math.trunc((nn.t - nn.n) / T.nationDiv), LO, HI);
    const swing = T.swing[c.gov] ?? 1;
    nn.e = clamp(Math.round(MID + (nn.n - MID) * swing), LO, HI);
    const st = stageOf(nn.e);
    if (st.key !== nn.stage) {
      addLog(
        world,
        'economy',
        [c.id],
        c.capital,
        `${c.name}の景気が${st.name}に (${Math.round(nn.e / ONE)})`,
      );
      nn.stage = st.key;
    }
    if (nn.stim && nn.stim.until <= world.tick) delete nn.stim;
    if (!c.isPlayer) aiStimulus(world, c, nn);
  }
  for (const id of Object.keys(cy.nations).map(Number))
    if (!world.countries[id]?.alive) delete cy.nations[id];
}

/** 毎日 0 時 (stage5d.ts から): 世界の取引の値打ちを貯める */
export function cycleWorldDay(world: World): void {
  const cy = world.cycle;
  if (!cy) return;
  cy.trade.push(tradeValue(world));
  if (cy.trade.length > KEEP_TRADE) cy.trade.splice(0, cy.trade.length - KEEP_TRADE);
}

/** 国の 1 日 (economyDay のあと): お金の入りを貯め、段階の安定度を動かす */
export function cycleCountryDay(world: World, c: Country): void {
  const nn = world.cycle?.nations[c.id];
  if (!nn) return;
  nn.inc.push(c.ledger?.in.money ?? 0);
  if (nn.inc.length > KEEP_INCOME) nn.inc.splice(0, nn.inc.length - KEEP_INCOME);
  const st = stageOf(nn.e);
  if (!st.stabilityDaily) return;
  // 引き締めのあいだは「過熱」の下がりなし
  if (st.key === 'overheat' && nn.stim?.kind === 'tighten' && nn.stim.until > world.tick) return;
  addStability(c, Math.round(st.stabilityDaily * ONE));
}

/** 30 日分の入り (直近 30 日の平均 × 30。×1000) */
function monthIncome(nn: CycleNation): number {
  const last = nn.inc.slice(-30);
  return last.length ? Math.floor((sum(last) * 30) / last.length) : 0;
}

/** 国の手当て (命令 economyPolicy)。断るときは理由 */
export function economyPolicy(world: World, country: number, kind: unknown): string | null {
  const c = world.countries[country];
  const nn = world.cycle?.nations[country];
  if (kind !== 'public' && kind !== 'tighten') return '手当ては public (公共の工事) か tighten (引き締め)';
  if (!nn) return 'まだ景気の数がない (月のはじめから)';
  if ((nn.nextStim ?? 0) > world.tick) return `手当ては ${T.stimulus.days} 日に 1 回`;
  if (kind === 'public') {
    const cost = Math.floor((monthIncome(nn) * T.stimulus.cost) / 30);
    if ((c.stock.money ?? 0) < cost) return `お金が足りない (30 日分の入り ${Math.floor(cost / ONE)} が要る)`;
    c.stock.money = (c.stock.money ?? 0) - cost;
  }
  const until = world.tick + T.stimulus.days * TICKS_PER_DAY;
  nn.stim = { kind, until };
  nn.nextStim = until;
  return null;
}

/** コンピューターの国: N' < 95 でお金が 60 日分あれば公共の工事、N' > 112 なら引き締め (慎重さ ≥ 5 だけ) */
function aiStimulus(world: World, c: Country, nn: CycleNation): void {
  if ((nn.nextStim ?? 0) > world.tick) return;
  if (nn.e < 95 * ONE && (c.stock.money ?? 0) >= monthIncome(nn) * 2) economyPolicy(world, c.id, 'public');
  else if (nn.e > 112 * ONE && personaOf(c).caution >= 5) economyPolicy(world, c.id, 'tighten');
}

/** 画面: 景気の 1 行と内わけ、予報 (波の向き・来月の世界の目標) */
export function cycleView(world: World, country: number) {
  const cy = world.cycle;
  if (!cy) return null;
  const nn = cy.nations[country];
  const m = monthIndex(world.tick);
  const nextWave = waveAt(cy.phase, m + 1);
  const forecast = MID + nextWave + (cy.parts.trade ?? 0) + (cy.parts.war ?? 0) + (cy.parts.tension ?? 0);
  return {
    world: { level: cy.w, target: cy.t, stage: stageOf(cy.w).key, parts: cy.parts },
    forecast: { target: forecast, wave: nextWave >= waveAt(cy.phase, m) ? 'up' : 'down' },
    nation: nn
      ? {
          level: nn.e,
          raw: nn.n,
          target: nn.t,
          stage: stageOf(nn.e).key,
          stageName: stageOf(nn.e).name,
          parts: nn.parts,
          stim: nn.stim ?? null,
          nextStim: nn.nextStim ?? 0,
          publicCost: Math.floor((monthIncome(nn) * T.stimulus.cost) / 30),
        }
      : null,
  };
}
