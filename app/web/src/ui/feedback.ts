// 出来事 → 演出と効果音。どの出来事に何を出すかの決まりをここに集める (画面は FxOverlay、音は sound.ts)。
// 演出は控えめ (光る輪・ふくらむ点・短い知らせ)。むごい絵は出さない。端末の「動きを減らす」か設定で切ると出ない。
import type { BattleView, LogView } from '../worker/protocol';
import { effectsOn, play, type SoundKind } from './sound';

export type FxKind = 'battle' | 'capture' | 'built';
export type FxEvent =
  | { type: 'ring'; kind: FxKind; x: number; y: number }
  /** 画面の上に短い知らせ (場所のない出来事: 研究の完了など) */
  | { type: 'toast'; icon: 'research' | 'production' | 'mil' | 'diplomacy' | 'build' | 'policy'; text: string }
  /** メニューのボタンを光らせる */
  | { type: 'pulse'; group: 'home' | 'mil' | 'dip' };

export type Reaction = { fx?: FxKind; sound?: SoundKind; toast?: Extract<FxEvent, { type: 'toast' }>['icon']; pulse?: 'home' | 'mil' | 'dip' };

/** 世界の記録 1 件 → 何を出すか。player = 遊ぶ人の国 (0 = なし)。自分に関わる物だけ音を鳴らす */
export function reactionOf(e: Pick<LogView, 'kind' | 'hex' | 'countries'>, player: number): Reaction {
  const mine = player > 0 && e.countries[0] === player;
  const involved = player > 0 && e.countries.includes(player);
  switch (e.kind) {
    case 'cityCaptured':
    case 'capitalFallen':
      // 都市の占領: 見えていれば誰の物でも輪。音と知らせは自分に関わる物だけ
      return { fx: 'capture', sound: involved ? 'capture' : undefined, pulse: involved ? 'mil' : undefined };
    case 'built':
      return mine ? { fx: 'built', sound: 'done', pulse: 'home' } : {};
    case 'produced':
      return mine ? { fx: e.hex >= 0 ? 'built' : undefined, sound: 'done', pulse: 'mil' } : {};
    case 'research':
    case 'newEra':
      return mine ? { sound: 'done', toast: 'research', pulse: 'home' } : {};
    case 'policy':
    case 'policyLeaf':
      // 国の歩み (S5-01): 自分の国の節が済んだ
      return mine ? { sound: 'done', toast: 'policy', pulse: 'home' } : {};
    case 'war':
      return involved ? { sound: 'notice', toast: 'mil', pulse: 'dip' } : {};
    case 'peace':
      return involved ? { sound: 'notice', toast: 'diplomacy', pulse: 'dip' } : {};
    case 'peaceOffer':
    case 'proposal':
      // 自分あてに届いた申し入れ (自分が出した物は鳴らさない)
      return involved && !mine ? { sound: 'notice', pulse: 'dip' } : {};
    default:
      return {};
  }
}

/** 新しく始まった戦い (前に見た番号にない物)。はじめの 1 回 (seen が undefined) は何も返さない */
export function newBattles(battles: BattleView[], seen: Set<number> | undefined): BattleView[] {
  if (!seen) return [];
  return battles.filter((b) => !seen.has(b.id));
}

// ---------------------------------------------------------------- 画面への橋

type Locator = (hex: number) => { x: number; y: number } | undefined;
let locate: Locator = () => undefined;
const listeners = new Set<(e: FxEvent) => void>();
let seenBattles: Set<number> | undefined;
let skipLogs = 0;

/** マスの番号 → 画面の位置 (見えていなければ undefined)。地図の画面ができたら App が入れる */
export function setLocator(l: Locator): void {
  locate = l;
}
export function onFx(l: (e: FxEvent) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function emit(e: FxEvent): void {
  if (!effectsOn()) return;
  for (const l of listeners) l(e);
}

/** 1 回に出す輪の上限 (早送りで記録がまとめて届いても画面を埋めない) */
const MAX_RINGS_PER_BATCH = 6;

/** いまの刻みからこれより古い記録には何も出さない (読み込みのとき届く前の記録・まとめて進めた分) */
const FRESH_TICKS = 48;

export function handleLog(entries: LogView[], player: number, nowTick: number): void {
  if (skipLogs > 0) {
    // 新しい世界・読み込みのすぐあとに届く「これまでの記録」には出さない
    skipLogs--;
    return;
  }
  let rings = 0;
  for (const e of entries) {
    if (e.tick < nowTick - FRESH_TICKS) continue;
    const r = reactionOf(e, player);
    if (r.fx && e.hex >= 0 && rings < MAX_RINGS_PER_BATCH) {
      const p = locate(e.hex);
      if (p) {
        emit({ type: 'ring', kind: r.fx, x: p.x, y: p.y });
        rings++;
      }
    }
    if (r.toast) emit({ type: 'toast', icon: r.toast, text: e.text });
    if (r.pulse) emit({ type: 'pulse', group: r.pulse });
    if (r.sound) play(r.sound);
  }
}

export function handleBattles(battles: BattleView[], player: number): void {
  const fresh = newBattles(battles, seenBattles);
  seenBattles = new Set(battles.map((b) => b.id));
  let rings = 0;
  for (const b of fresh) {
    const p = rings < MAX_RINGS_PER_BATCH ? locate(b.hex) : undefined;
    if (p) {
      emit({ type: 'ring', kind: 'battle', x: p.x, y: p.y });
      rings++;
    }
    if (player > 0 && (b.attacker === player || b.defender === player)) {
      play('battle');
      emit({ type: 'pulse', group: 'mil' });
    }
  }
}

/** 新しい世界・読み込みのとき: 前の世界の戦いを忘れる (はじめの一覧では演出を出さない) */
export function resetFeedback(skipFirstLog = true): void {
  seenBattles = undefined;
  skipLogs = skipFirstLog ? 1 : 0;
}

/** 命令を出した音 (移動・攻撃・守るなど部隊への命令だけ) */
const ORDER_KINDS = new Set(['move', 'attack', 'hold', 'sea', 'gather', 'merge', 'airMission', 'navalMove']);
export function orderSound(kind: string): void {
  if (ORDER_KINDS.has(kind)) play('order');
}
