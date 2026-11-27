// なぞって置く間の下の帯 (見た目部 15 章 段 N・S2-33、道路・鉄道の planEdges)。
// 合計の費用・いま始められる数・日数の目安はすべて sim の答え。工期を変えるたびに聞き直す。
import { stage2Tables } from '@game/data';
import type { BuildPace, TraceMode, TracePlan } from '../worker/protocol';
import { daysText } from './timeText';
import { bigNum } from './numText';

const RES_NAME: Record<string, string> = {
  money: 'お金',
  iron: '鉄',
  coal: '石炭',
  oil: '石油',
  rubber: 'ゴム',
  aluminum: 'アルミ',
  steel: '鋼',
  power: '電力',
};
const F_NAME = Object.fromEntries(stage2Tables.forts.map((f) => [f.key, f.name]));
const B_NAME = Object.fromEntries(stage2Tables.buildings.map((b) => [b.key, b.name]));
const PACES: { p: BuildPace; label: string; note: string }[] = [
  { p: 'rush', label: '急ぎ', note: '日数 ×0.6・費用 ×1.6' },
  { p: 'normal', label: 'ふつう', note: '' },
  { p: 'slow', label: 'ゆっくり', note: '日数 ×1.5・費用 ×0.8・枠半分' },
];

export const traceName = (m: TraceMode) =>
  m === 'road'
    ? '道路'
    : m === 'rail'
      ? '鉄道'
      : m === 'railRaze'
        ? '鉄道を壊す'
        : m === 'railFix'
          ? '鉄道を直す'
          : 'fort' in m
            ? (F_NAME[m.fort] ?? m.fort)
            : 'building' in m
              ? (B_NAME[m.building] ?? m.building)
            : m.line === 'front'
              ? '作戦: 前線の線'
              : m.line === 'holdLine'
                ? '留守: 線を守る'
                : '留守: 退く線';
const costText = (c: Record<string, number>) =>
  Object.entries(c)
    .filter(([, v]) => v)
    .map(([k, v]) => `${RES_NAME[k] ?? k} ${bigNum(v)}`)
    .join('・') || '—';

const verb = (m: TraceMode) => (m === 'railRaze' ? '壊す' : m === 'railFix' ? '直す' : '建てる');
function buildLabel(m: TraceMode, n: number, unit: string): string {
  if (typeof m === 'object' && 'line' in m) return n ? `${n} マスの線で決める` : '線で決める';
  if (verb(m) === '建てる') return n ? `まとめて建てる (${n} ${unit})` : 'まとめて建てる';
  return n ? `${n} ${unit}を${verb(m)}` : verb(m);
}

type Props = {
  mode: TraceMode;
  pace: BuildPace;
  cells: number;
  plan?: TracePlan;
  onPace: (p: BuildPace) => void;
  onClear: () => void;
  onBuild: () => void;
  onClose: () => void;
  /** 建築のメニューへ戻って種類を替える (メニューから始めたときだけ) */
  onMenu?: () => void;
};

export function TraceBar({ mode, pace, cells, plan, onPace, onClear, onBuild, onClose, onMenu }: Props) {
  const edges = typeof mode === 'string';
  // 壊す・直すは 1 辺 1 日・費用なし・工期なし
  const lineMode = typeof mode === 'object' && 'line' in mode;
  const work = mode === 'railRaze' || mode === 'railFix' || lineMode;
  const unit = edges ? '辺' : 'マス';
  return (
    <section className="trace-bar" aria-label={`${traceName(mode)}をなぞって置く`}>
      <div className="trace-head">
        <b>{traceName(mode)}</b>
        <span className="muted small">
          {cells === 0
            ? edges || (typeof mode === 'object' && 'fort' in mode && mode.fort === 'wall')
              ? '地図を指でなぞる (2 本指で地図を動かす。PC は Shift で一直線)'
              : 'マスを続けて押すか、指でなぞる (押し直すと外す。2 本指で地図を動かす)'
            : plan
              ? `${plan.count} ${unit}`
              : '調べている…'}
        </span>
        {onMenu && (
          <button className="small-btn" onClick={onMenu}>
            種類を替える
          </button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="なぞるのをやめる">
          ×
        </button>
      </div>
      {plan && cells > 0 && !lineMode && (
        <p className="small trace-sum">
          {costText(plan.cost)}・{daysText(plan.days)}
          {plan.startNow !== undefined && !edges ? `・建設力でいま始まる ${plan.startNow}` : ''}
          {plan.reason && <span className="warn"> {plan.reason}</span>}
        </p>
      )}
      {!work && (
        <div className="seg trace-pace" role="radiogroup" aria-label="工期">
          {PACES.map((x) => (
            <button
              key={x.p}
              role="radio"
              aria-checked={pace === x.p}
              className={pace === x.p ? 'on' : ''}
              title={x.note}
              onClick={() => onPace(x.p)}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      <div className="btn-row">
        <button onClick={onClear} disabled={cells === 0}>
          消す
        </button>
        <button className="primary" disabled={!plan || !plan.count} onClick={onBuild}>
          {buildLabel(mode, plan?.count ?? 0, unit)}
        </button>
      </div>
    </section>
  );
}
