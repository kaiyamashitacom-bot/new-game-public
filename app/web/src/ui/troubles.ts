// 困ることの一覧 (11/16 ユーザーの一覧「大事なことを赤で: 借金・食料切れ・兵員切れ・首都が取られかけ・包囲された部隊・宣戦された など」)。
// 画面に届いている帳簿・国・部隊・記録から「いま困っていること」を拾う。数えるだけで、sim の式は持たない。
// 赤 (now) = いま困っている。橙 (soon) = このままだと困る。色だけに頼らないよう、札には「!」の印と字を必ず付ける。
import { unitDefs } from '@game/data';
import type { CountryView, LedgerView, LogView, UnitInfo } from '../worker/protocol';
import { isShort, netPerDay } from './ledger';
import { bigNum } from './numText';

export type TroubleLevel = 'now' | 'soon';
export type TroubleAction = { kind: 'ledger' } | { kind: 'hex'; hex: number } | { kind: 'log' } | { kind: 'units'; ids: number[] };
export type Trouble = { key: string; level: TroubleLevel; text: string; detail: string; act: TroubleAction };

/** 首都が敵に支配されてから陥落までの刻み (sim tick.ts の checkCapitals、CountryView.capitalHeldSince の説明) */
export const CAPITAL_FALL_TICKS = 72;
/** 宣戦されたことを札に出しておく間 (刻み = 時間。30 日) */
export const WAR_NOTICE_TICKS = 24 * 30;
/** 食料の「あと何日」を橙で出す日数 */
const FOOD_SOON_DAYS = 30;
/** 部隊 1 つを作るのに要るいちばん少ない兵員 (帳簿の兵員と同じ単位。sim の中は × 1000) と、歩兵 1 師団の兵員 */
const MIN_MANPOWER = Math.min(...unitDefs.filter((d) => d.manpower > 0).map((d) => d.manpower));
const DIVISION_MANPOWER = unitDefs.find((d) => d.key === 'infantry')?.manpower ?? 10_000;

/**
 * 記録の 1 行が、自国 (player) にとって悪い知らせか。
 * 記録の countries の並びは sim の addLog に合わせる: war は [宣戦した国, された国]、cityCaptured・capitalFallen は [取った国, 取られた国]、
 * rebels は [反乱軍, 国]、sunk・unsupplied・halted・disband は [その国]
 */
export function isBadFor(e: Pick<LogView, 'kind' | 'countries'>, player: number): boolean {
  if (!player) return false;
  const [a, b] = e.countries;
  switch (e.kind) {
    case 'war':
    case 'cityCaptured':
    case 'capitalFallen':
    case 'rebels':
      return b === player;
    case 'sunk':
    case 'unsupplied':
    case 'halted':
    case 'disband':
    case 'outOfFuel':
    case 'reactorAccident':
      return a === player;
    default:
      return false;
  }
}

export type TroubleInput = {
  player: number;
  tick: number;
  ledger?: LedgerView;
  countries: readonly CountryView[];
  units: Iterable<UnitInfo>;
  log: readonly LogView[];
};

const nameOf = (cs: readonly CountryView[], id: number) => cs.find((c) => c.id === id)?.name ?? `国 ${id}`;

/** いま困っていること (大事な順) */
export function troublesOf({ player, tick, ledger, countries, units, log }: TroubleInput): Trouble[] {
  const out: Trouble[] = [];
  if (!player) return out;
  const me = countries.find((c) => c.id === player);

  // 首都が取られかけ (敵に支配されて 72 時間で陥落)
  if (me && me.capitalHeldSince >= 0) {
    const left = Math.max(0, CAPITAL_FALL_TICKS - (tick - me.capitalHeldSince));
    out.push({ key: 'capital', level: 'now', text: `首都が取られかけ あと ${left} 時間`, detail: `${me.capitalName}を敵が押さえている。${left} 時間のうちに取り返さないと首都が陥落する`, act: { kind: 'hex', hex: me.capital } });
  }

  // 宣戦された (30 日のあいだ)
  const seen = new Set<number>();
  for (const e of log) {
    if (tick - e.tick > WAR_NOTICE_TICKS) break; // 記録は新しい順
    if (e.kind !== 'war' || !isBadFor(e, player)) continue;
    const by = e.countries[0];
    if (seen.has(by) || !me?.atWarWith.includes(by)) continue;
    seen.add(by);
    out.push({ key: `war${by}`, level: 'now', text: `${nameOf(countries, by)}が宣戦`, detail: e.text, act: { kind: 'log' } });
  }

  // 包囲・補給の届かない部隊、燃料などが尽きて止まった部隊
  const cut: number[] = [];
  const halted: number[] = [];
  for (const u of units) {
    if (u.country !== player) continue;
    if (u.unreached) cut.push(u.id);
    else if (u.halted) halted.push(u.id);
  }
  if (cut.length) out.push({ key: 'cut', level: 'now', text: `包囲・補給切れの部隊 ${cut.length}`, detail: '補給の届かない所にいる (携行の分だけで戦う)。押すとその部隊へ', act: { kind: 'units', ids: cut } });
  if (halted.length) out.push({ key: 'halted', level: 'now', text: `止まった部隊 ${halted.length}`, detail: '燃料・糧食・弾薬が尽きて動けない。押すとその部隊へ', act: { kind: 'units', ids: halted } });

  if (ledger && ledger.country === player) {
    if (ledger.debt > ledger.debtCap) out.push({ key: 'debt', level: 'now', text: '借金が上限超え', detail: `借金 ${bigNum(ledger.debt)} / 上限 ${bigNum(ledger.debtCap)}。新しい生産・建設・研究は止まる`, act: { kind: 'ledger' } });
    else if (ledger.debtCap > 0 && ledger.debt >= ledger.debtCap * 0.8) out.push({ key: 'debt', level: 'soon', text: '借金が上限に近い', detail: `借金 ${bigNum(ledger.debt)} / 上限 ${bigNum(ledger.debtCap)}`, act: { kind: 'ledger' } });

    const army = ledger.army;
    if (army && army.lowDays > 0) out.push({ key: 'upkeep', level: 'now', text: '部隊の維持費が払えない', detail: `払えた割合 ${Math.round(army.paid / 10)}%。${army.lowDays} 日続いた (30 日で部隊の解散が始まる)`, act: { kind: 'ledger' } });

    const food = ledger.res.food;
    if (food) {
      const net = netPerDay(food);
      if (isShort('food', food)) out.push({ key: 'food', level: 'now', text: '食料切れ', detail: `1 日 ${bigNum(-net)} 足りない。人口が減り、部隊の糧食も届かない`, act: { kind: 'ledger' } });
      else if (net < 0 && food.stock / -net < FOOD_SOON_DAYS) out.push({ key: 'food', level: 'soon', text: `食料 あと ${Math.floor(food.stock / -net)} 日`, detail: `残り ${bigNum(food.stock)}・1 日 ${bigNum(net)}`, act: { kind: 'ledger' } });
    }

    const mp = ledger.res.manpower;
    if (mp && mp.stock < MIN_MANPOWER) out.push({ key: 'manpower', level: 'now', text: '兵員切れ', detail: `兵員 ${bigNum(mp.stock)}。新しい部隊を作れない`, act: { kind: 'ledger' } });
    else if (mp && mp.stock < DIVISION_MANPOWER) out.push({ key: 'manpower', level: 'soon', text: '兵員が少ない', detail: `兵員 ${bigNum(mp.stock)}。歩兵 1 師団 (${bigNum(DIVISION_MANPOWER)}) に足りない`, act: { kind: 'ledger' } });
  }

  const rank = (t: Trouble) => (t.level === 'now' ? 0 : 1);
  return out.map((t, i) => [t, i] as const).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
}
