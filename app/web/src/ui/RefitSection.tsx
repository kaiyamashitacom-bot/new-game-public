// 部隊のパネルの「改装」(段階 2b S2-21・S2-25)。選んだ自分の部隊を、研究した型・自分の設計に取り替える。
// 改装できるか・点・材料は Worker が sim の cannotRefit・refitTarget・defOf で答える (refitOptions)。
import { useEffect, useState } from 'react';
import { designTable } from '@game/data';
import type { RefitOption } from '../worker/protocol';
import { RES_NAME } from './ledger';
import type { ResKey } from '../worker/protocol';

type Props = {
  unitIds: number[];
  options?: { unitIds: number[]; options: RefitOption[] };
  onAsk: (unitIds: number[]) => void;
  onRefit: (unitIds: number[], to: string) => void;
  /** 改装中の部隊 (‰) */
  busy: { unitId: number; permille: number; to: string }[];
};

export function RefitSection({ unitIds, options, onAsk, onRefit, busy }: Props) {
  const [open, setOpen] = useState(false);
  const key = unitIds.join(',');
  useEffect(() => {
    if (open && unitIds.length) onAsk(unitIds);
  }, [open, key]);
  if (!unitIds.length) return null;
  const mine = busy.filter((b) => unitIds.includes(b.unitId));
  const opts = options && options.unitIds.join(',') === key ? options.options : undefined;
  const RF = designTable.refit;
  return (
    <div className="refit-sec">
      <button className="small-btn refit-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        改装{open ? ' ▴' : ' ▾'}
      </button>
      {mine.length > 0 && (
        <p className="small amber">
          改装中 {mine.length} 部隊 ({Math.floor(mine.reduce((s, b) => s + b.permille, 0) / mine.length / 10)}%)。都市・町を離れると取りやめ
        </p>
      )}
      {open &&
        (!opts ? (
          <p className="small muted">調べている…</p>
        ) : opts.length === 0 ? (
          <p className="small muted">取り替えられる型がない (研究で型を開くか、設計局で設計する)</p>
        ) : (
          <ul className="refit-list">
            {opts.map((o) => (
              <li key={o.to}>
                <button disabled={!o.ok} onClick={() => onRefit(unitIds, o.to)}>
                  <b>
                    {o.name}
                    {o.to.startsWith('d') ? ' (自分の設計)' : ''}
                  </b>
                  <span className="small muted">
                    {o.ok ? `${o.ok} 部隊` : o.reason}・生産点 {o.points}
                    {Object.entries(o.cost)
                      .filter(([, v]) => v > 0)
                      .map(([k, v]) => `・${RES_NAME[k as ResKey] ?? k} ${v}`)
                      .join('')}
                    ・経験 −{Math.round((o.sameLine ? RF.sameLine : RF.otherLine) * 100)}%
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ))}
      {open && <p className="small muted">自国の都市・町にいる、戦っていない部隊だけ。点と材料は新しい型の半分で、軍需工場の生産点を先に使う。</p>}
    </div>
  );
}
