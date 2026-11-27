// 部隊のパネルの「任せる」(S2-37、sim の setDelegate・delegateStatus。API_STAGE2B 8 章)。
// 選んだ自分の部隊 (いくつでも) をまとめて任せる。任務 4 つ (守る / 押す / 目標まで攻める / 開拓の手伝い)、
// 押すは攻めっ気 (強気 / ふつう / 慎重)、目標まで攻めるは地図でマスを押す。下がる数は畳んだ欄。いまの様子は sim の 1 行。
import { useState } from 'react';
import type { UnitInfo } from '../worker/protocol';

type Mission = 'hold' | 'push' | 'advance' | 'colonize' | 'claim';
export type DelegateCmd = { on: boolean; mission?: Mission; hex?: number; boldness?: number; retreat?: { strength: number; cohesion: number; supply: number } };
const MISSIONS: [Mission, string][] = [
  ['hold', '守る'],
  ['push', '押す'],
  ['advance', '目標まで攻める'],
  ['colonize', '開拓の手伝い'],
  ['claim', '空き地を取る'],
];
const BOLD: [number, string][] = [
  [1200, '強気'],
  [1500, 'ふつう'],
  [2000, '慎重'],
];

type Props = {
  units: UnitInfo[];
  onSet: (c: DelegateCmd) => void;
  onPickTarget: (c: DelegateCmd) => void;
  picking: boolean;
  /** 作戦の線のある軍に入っている (段階 3a: 消すと任せられる) */
  blocked?: string;
};

export function DelegateSection({ units, onSet, onPickTarget, picking, blocked }: Props) {
  const [open, setOpen] = useState(false);
  const d = units.find((u) => u.delegate)?.delegate;
  const all = units.length > 0 && units.every((u) => u.delegate);
  const some = units.filter((u) => u.delegate).length;
  const [bold, setBold] = useState(d?.boldness ?? 1500);
  const [rt, setRt] = useState(d?.retreat ?? { strength: 500, cohesion: 30, supply: 500 });
  if (!units.length) return null;
  const mission = d?.kind;
  const base = { boldness: bold, retreat: rt };
  const choose = (m: Mission) => (m === 'advance' ? onPickTarget({ on: true, mission: m, ...base }) : onSet({ on: true, mission: m, ...base }));
  return (
    <div className="delegate-sec">
      <h3>
        任せる {some > 0 && <span className="small muted">({some}/{units.length} 部隊)</span>}
      </h3>
      {blocked ? (
        <p className="small amber">{blocked}</p>
      ) : (
        <>
          <div className="away-btns">
            <button className={`big-toggle ${all ? 'on' : ''}`} aria-pressed={all} onClick={() => (all || some ? onSet({ on: false }) : choose('hold'))}>
              {all || some ? '任せるのをやめる' : '任せる (守る)'}
            </button>
          </div>
          <div className="away-btns" role="group" aria-label="任務">
            {MISSIONS.map(([k, name]) => (
              <button key={k} className={`small-btn ${mission === k && some ? 'on' : ''} ${k === 'advance' && picking ? 'on' : ''}`} aria-pressed={mission === k} onClick={() => choose(k)}>
                {k === 'advance' && picking ? '地図で目標を押す…' : name}
              </button>
            ))}
          </div>
          {(mission === 'push' || mission === 'advance') && (
            <div className="away-btns" role="group" aria-label="攻めっ気">
              {BOLD.map(([v, name]) => (
                <button
                  key={v}
                  className={`small-btn ${bold === v ? 'on' : ''}`}
                  onClick={() => {
                    setBold(v);
                    onSet({ on: true, mission, hex: d?.hex, boldness: v, retreat: rt });
                  }}
                >
                  {name} (比 {v / 1000})
                </button>
              ))}
            </div>
          )}
          {d && <p className="small">{units.find((u) => u.delegate)?.delegate?.status}</p>}
          <button className="small-btn refit-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            下がる数{open ? ' ▴' : ' ▾'}
          </button>
          {open && (
            <div className="delegate-rt small">
              {(
                [
                  ['strength', '兵力', 1000, 10],
                  ['cohesion', '結束', 100, 1],
                  ['supply', '補給', 1000, 10],
                ] as const
              ).map(([k, name, max, div]) => (
                <label key={k}>
                  {name} <b className="num">{Math.round(rt[k] / div)}{k === 'cohesion' ? '' : '%'}</b> を切ったら下がる
                  <input type="range" min={0} max={max} step={max / 20} value={rt[k]} onChange={(e) => setRt({ ...rt, [k]: Number(e.target.value) })} aria-label={`${name}の下がる数`} />
                </label>
              ))}
              {some > 0 && (
                <button className="small-btn" onClick={() => onSet({ on: true, mission, hex: d?.hex, boldness: bold, retreat: rt })}>
                  この数にする
                </button>
              )}
            </div>
          )}
          <p className="small muted">担当は今いる所から 8 マス。手で動かすと任務を止め、着いたらそこから続ける。宣戦・講和はしない。</p>
        </>
      )}
    </div>
  );
}
