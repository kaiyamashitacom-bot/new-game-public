// 帳簿の「開拓」の欄 (S2-35、sim の autoColonizeView・setAutoColonize。API_STAGE2B 7 章)。
// 入/切・方針 3 つ (丸く広げる / 資源優先 / 方向を指定)・予備のお金・開拓に回す枠・止まっている理由。
// 欄を開いているあいだ、地図に次に取るマス (5 つまで) と目印を出す (App の AutoMarkLayer)。
import { useState } from 'react';
import type { AutoColonizeView } from '../worker/protocol';

export type AutoCmd = { on?: boolean; policy?: AutoColonizeView['policy']; mark?: number; reserve?: AutoColonizeView['reserve']; slots?: number };

const POLICY: [AutoColonizeView['policy'], string][] = [
  ['round', '丸く広げる'],
  ['resource', '資源優先'],
  ['toward', '方向を指定'],
];
export const AUTO_STATUS: Record<string, string> = {
  reserve: '予備のお金を残すため止まっている (お金がたまると動く)',
  deficit: '赤字が続くため止まっている (このままでは 180 日もたずにお金が尽きる)',
  debt: '借金があるため止まっている (返すと動く)',
  slots: '開拓に回す枠がいっぱい (いまの開拓が終わると動く)',
  queue: '建設の列に払えていない工事があるので待っている',
  none: '取れるマスがない (危ない所・ほかの国のそばは取らない)',
  daily: '今日の分を始めた (明日また動く)',
  off: '切ってある',
};

type Props = { auto: AutoColonizeView; onSet: (c: AutoCmd) => void; onPickMark: () => void; picking: boolean; onJump?: (hex: number) => void };

export function AutoColonizeTab({ auto: a, onSet, onPickMark, picking, onJump }: Props) {
  const [money, setMoney] = useState(a.reserve.money ?? 1000);
  return (
    <div className="auto-tab">
      <div className="auto-row">
        <button className={`big-toggle ${a.on ? 'on' : ''}`} aria-pressed={a.on} onClick={() => onSet({ on: !a.on })}>
          自動の開拓: {a.on ? '入' : '切'}
        </button>
      </div>
      <p className={`small ${a.status && a.status !== 'daily' ? 'amber' : 'muted'}`}>{a.on ? (a.status === 'deficit' && a.moneyDays !== undefined && a.moneyDays >= 0 ? `赤字が続くため止まっている (あと ${a.moneyDays} 日でお金が尽きる)` : a.status ? AUTO_STATUS[a.status] : '動いている') : AUTO_STATUS.off}</p>
      <p className="small">
        今日 <b className="num">{a.today}/{a.perDay}</b> マス・動いている開拓 <b className="num">{a.active}/{a.slots}</b>
      </p>
      <h3>方針</h3>
      <div className="away-btns" role="group" aria-label="開拓の方針">
        {POLICY.map(([k, name]) => (
          <button key={k} className={`small-btn ${a.policy === k ? 'on' : ''}`} aria-pressed={a.policy === k} onClick={() => (k === 'toward' && a.mark < 0 ? onPickMark() : onSet({ policy: k }))}>
            {name}
          </button>
        ))}
      </div>
      {a.policy === 'toward' || picking ? (
        <div className="away-btns">
          <button className={`small-btn ${picking ? 'on' : ''}`} aria-pressed={picking} onClick={onPickMark}>
            {picking ? '地図で目印のマスを押す…' : a.mark >= 0 ? '目印を動かす' : '目印を置く'}
          </button>
          {a.mark >= 0 && onJump && (
            <button className="small-btn" onClick={() => onJump(a.mark)}>
              目印へ
            </button>
          )}
        </div>
      ) : null}
      <h3>予備のお金</h3>
      <div className="away-btns" role="group" aria-label="予備のお金">
        <button className={`small-btn ${a.reserve.kind === 'days30' ? 'on' : ''}`} onClick={() => onSet({ reserve: { kind: 'days30' } })}>
          30 日分
        </button>
        <button className={`small-btn ${a.reserve.kind === 'days60' ? 'on' : ''}`} onClick={() => onSet({ reserve: { kind: 'days60' } })}>
          60 日分
        </button>
        <label className="auto-money small">
          <input type="number" min={0} step={100} value={money} onChange={(e) => setMoney(Math.max(0, Number(e.target.value) || 0))} aria-label="予備のお金の額" />
          <button className={`small-btn ${a.reserve.kind === 'fixed' ? 'on' : ''}`} onClick={() => onSet({ reserve: { kind: 'fixed', money } })}>
            この額
          </button>
        </label>
      </div>
      <h3>開拓に回す枠</h3>
      <div className="auto-row">
        <button className="small-btn" disabled={a.slots <= 1} onClick={() => onSet({ slots: a.slots - 1 })} aria-label="枠を減らす">
          −
        </button>
        <b className="num">{a.slots}</b>
        <button className="small-btn" disabled={a.slots >= a.buildPower} onClick={() => onSet({ slots: a.slots + 1 })} aria-label="枠を増やす">
          +
        </button>
        <span className="small muted">建設力 {a.buildPower} のうち {a.slots} (手で出した開拓も数える)</span>
      </div>
      <p className="small muted">次に取るマス {a.next.length} (地図に点線と番号)。危ない所・戦場・敵の部隊のとなり・ほかの国のそばは取らない。留守のあいだも動く。</p>
    </div>
  );
}
