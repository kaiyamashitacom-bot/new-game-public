// 相場の値段の折れ線 (見た目部 art/mockups/market.html 5 章)。52 週を 1 本、下に薄い塗り、今の点。
// y はきりのいい目盛り 3〜4 本 (右に字)、x は 3 か月ごとの月。出来事は細い縦線と短い字、凍結の期間は灰の下地。
// 指でなぞる (マウスなら重ねる) といちばん近い週に縦線と値段の札。矢印キーでも動く。
import { useEffect, useRef, useState } from 'react';
import { tickToDate } from './calendar';
import { fmtPrice, niceTicks } from './market';

type Props = {
  values: number[];
  /** 点ごとの刻み (月の目盛り・札の日付) */
  ticks: number[];
  height: number;
  events?: { at: number; label: string }[];
  frozenFrom?: number;
  /** 値の書き方 (株は値段、資源も同じ × 1000) */
  label?: string;
};

const PAD_R = 34;
const PAD_B = 14;
const PAD_T = 12;

export function MarketChart({ values, ticks, height, events, frozenFrom, label = '値段' }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(160, Math.floor(el.clientWidth))));
    ro.observe(el);
    setW(Math.max(160, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  const n = values.length;
  if (n === 0) return <div ref={boxRef} className="mkt-chart" style={{ height }} />;
  const lo0 = Math.min(...values);
  const hi0 = Math.max(...values);
  const ys = niceTicks(lo0, hi0);
  const lo = Math.min(lo0, ys[0] ?? lo0);
  const hi = Math.max(hi0, ys[ys.length - 1] ?? hi0, lo + 1000);
  const iw = w - PAD_R;
  const ih = height - PAD_B - PAD_T;
  const x = (i: number) => (n === 1 ? iw : (i / (n - 1)) * iw);
  const y = (v: number) => PAD_T + ih - ((v - lo) / (hi - lo)) * ih;
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = `${line}L${x(n - 1).toFixed(1)},${PAD_T + ih}L0,${PAD_T + ih}Z`;
  // 月の目盛り: 3 か月ごと (1・4・7・10 月) の最初の週
  const months: { i: number; text: string }[] = [];
  let lastM = -1;
  ticks.forEach((t, i) => {
    const d = tickToDate(t);
    if (d.month !== lastM && (d.month - 1) % 3 === 0 && i > 0) months.push({ i, text: `${d.month}月` });
    lastM = d.month;
  });
  const pick = (clientX: number) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((clientX - r.left) / iw) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const hv = hover === null ? null : values[hover];
  const hd = hover === null ? null : tickToDate(ticks[hover] ?? 0);
  return (
    <div ref={boxRef} className="mkt-chart" style={{ height }}>
      <svg
        width={w}
        height={height}
        tabIndex={0}
        role="img"
        aria-label={`${label}の 52 週の折れ線。いま ${fmtPrice(values[n - 1])}、高値 ${fmtPrice(hi0)}、安値 ${fmtPrice(lo0)}`}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
          else if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? n - 2) + 1));
          else if (e.key === 'Escape') setHover(null);
          else return;
          e.preventDefault();
        }}
        onBlur={() => setHover(null)}
      >
        {frozenFrom !== undefined && frozenFrom < n && <rect x={x(frozenFrom)} y={PAD_T} width={iw - x(frozenFrom)} height={ih} className="mkt-frozen-band" />}
        {ys.map((v) => (
          <g key={v}>
            <line x1={0} x2={iw} y1={y(v)} y2={y(v)} className="mkt-grid" />
            <text x={iw + 4} y={y(v) + 3} className="mkt-axis">
              {v / 1000}
            </text>
          </g>
        ))}
        {months.map((m) => (
          <text key={m.i} x={x(m.i)} y={height - 2} className="mkt-axis" textAnchor="middle">
            {m.text}
          </text>
        ))}
        {(events ?? []).map((e) => (
          <g key={`${e.at}-${e.label}`}>
            <line x1={x(e.at)} x2={x(e.at)} y1={PAD_T} y2={PAD_T + ih} className="mkt-event" />
            <text x={x(e.at) + 3} y={PAD_T - 2} className="mkt-axis">
              {e.label}
            </text>
          </g>
        ))}
        <path d={area} className="mkt-area" />
        <path d={line} className="mkt-line" />
        <circle cx={x(n - 1)} cy={y(values[n - 1])} r={4} className="mkt-now" />
        {hover !== null && hv !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={PAD_T + ih} className="mkt-cursor" />
            <circle cx={x(hover)} cy={y(hv)} r={3.5} className="mkt-now" />
          </g>
        )}
      </svg>
      {hover !== null && hv !== null && hd && (
        <div className="mkt-tip" style={{ left: Math.min(Math.max(0, x(hover) - 40), w - 96) }}>
          <b className="num">{fmtPrice(hv)}</b>
          <span>
            {hd.year} 年 {hd.month} 月 {hd.day} 日の週
          </span>
        </div>
      )}
    </div>
  );
}
