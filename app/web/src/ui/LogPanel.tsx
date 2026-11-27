// 世界の記録 (STAGE1 S1-13): 固い言葉の短い報告を新しい順に。押すとその場所へ飛ぶ。
// 降伏・編成・小さな戦いの勝ちは数が多いので、「大事な出来事」では週ごとに 1 行にまとめる (検証部 N7)。
import { useState } from 'react';
import { Icon } from './Icon';
import { plain } from '@game/data';
import { formatDate } from './calendar';
import type { LogView } from '../worker/protocol';
import { Flag, type FlagLook } from './FlagFace';
import { TroubleMark } from './TroubleStrip';
import { isBadFor } from './troubles';

/** 数が多く、ふだんはまとめて見せる種類 */
export const MINOR_KINDS = new Set(['surrender', 'reinforce', 'battleWon']);
/** 建設・生産・段の上がり (S2-16 の切り替え。大事な出来事には入れない) */
export const BUILD_KINDS = new Set(['built', 'produced', 'rankUp', 'colonized', 'outOfFuel']);
export const isMajor = (e: LogView) => !MINOR_KINDS.has(e.kind) && !BUILD_KINDS.has(e.kind);

const MINOR_NAME: Record<string, string> = { surrender: '師団の降伏', reinforce: '新しい編成', battleWon: '戦いの勝ち' };

type Row = { kind: 'entry'; e: LogView } | { kind: 'week'; week: number; tick: number; counts: Record<string, number> };

type Props = {
  entries: LogView[];
  onJump: (hex: number) => void;
  onClose: () => void;
  /** 旗のある国 (建国した国) の旗。記録の行の頭に小さく出す */
  flagOf?: (country: number) => FlagLook | undefined;
  /** 自国。自国にとって悪い知らせ (宣戦された・都市を取られた・船が沈んだ など) を赤と「!」で出す */
  player?: number;
};

function RowFlags({ e, flagOf }: { e: LogView; flagOf?: Props['flagOf'] }) {
  if (!flagOf) return null;
  const fs = e.countries.map((c) => flagOf(c)).filter((f): f is FlagLook => !!f);
  if (fs.length === 0) return null;
  return (
    <span className="log-flags" aria-hidden="true">
      {fs.slice(0, 2).map((f, i) => (
        <Flag key={i} flag={f} width={18} />
      ))}
    </span>
  );
}

export function LogPanel({ entries, onJump, onClose, flagOf, player = 0 }: Props) {
  const [mode, setMode] = useState<'major' | 'build' | 'all'>('major');
  const all = mode === 'all';
  const ticksPerWeek = plain.ticksPerDay * plain.daysPerWeek;
  const rows: Row[] = [];
  if (all) for (const e of entries) rows.push({ kind: 'entry', e });
  else if (mode === 'build') {
    for (const e of entries) if (BUILD_KINDS.has(e.kind)) rows.push({ kind: 'entry', e });
  } else {
    // entries は新しい順。小さな出来事は週ごとに 1 行へ
    let cur: Extract<Row, { kind: 'week' }> | undefined;
    for (const e of entries) {
      if (isMajor(e)) {
        rows.push({ kind: 'entry', e });
        continue;
      }
      if (BUILD_KINDS.has(e.kind)) continue;
      const week = Math.floor(e.tick / ticksPerWeek);
      if (!cur || cur.week !== week) {
        cur = { kind: 'week', week, tick: e.tick, counts: {} };
        rows.push(cur);
      }
      cur.counts[e.kind] = (cur.counts[e.kind] ?? 0) + 1;
    }
  }
  return (
    <section className="panel log-panel" aria-label="世界の記録">
      <header className="panel-head">
        <h2>
          <Icon name="log" size={18} /> 世界の記録
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <div className="seg" role="group" aria-label="記録の種類">
        <button className={mode === 'major' ? 'on' : ''} aria-pressed={mode === 'major'} onClick={() => setMode('major')}>
          宣戦・講和・陥落
        </button>
        <button className={mode === 'build' ? 'on' : ''} aria-pressed={mode === 'build'} onClick={() => setMode('build')}>
          建設・生産
        </button>
        <button className={all ? 'on' : ''} aria-pressed={all} onClick={() => setMode('all')}>
          すべて
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="muted">記録はまだない。</p>
      ) : (
        <ol className="log-list">
          {rows.map((r, i) =>
            r.kind === 'entry' ? (
              <li key={`${r.e.tick}-${i}`} className={isBadFor(r.e, player) ? 'bad' : undefined}>
                <span className="log-date num">{formatDate(r.e.tick, false)}</span>
                {isBadFor(r.e, player) && <TroubleMark level="now" />}
                <RowFlags e={r.e} flagOf={flagOf} />
                {r.e.hex >= 0 ? (
                  <button className="link" onClick={() => onJump(r.e.hex)} title="地図でその場所へ">
                    {r.e.text}
                    <span className="go" aria-hidden="true">
                      {' '}›
                    </span>
                  </button>
                ) : (
                  <span>{r.e.text}</span>
                )}
              </li>
            ) : (
              <li key={`w${r.week}-${i}`} className="log-week">
                <span className="log-date num">{formatDate(r.tick, false)} の週</span>
                <span className="muted">
                  {Object.entries(r.counts)
                    .map(([k, n]) => `${MINOR_NAME[k] ?? k} ${n}`)
                    .join('・')}
                </span>
              </li>
            ),
          )}
        </ol>
      )}
    </section>
  );
}
