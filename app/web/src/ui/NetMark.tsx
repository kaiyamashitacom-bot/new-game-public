// サーバーとのつながりの印 (11/16 ユーザーの一覧「つながっているの表示を Wi-Fi やアンテナのようなマーク 1 つに」)。
// 上の帯の字「つながっている」を、アンテナの棒 3 本の印 1 つに替える。形と色の両方で分ける (色だけに頼らない):
//   つながっている = 緑の棒 3 本 / 遅い = 黄の棒 2 本 (3 本目は薄い) / つないでいる = 棒が順に点く /
//   切れた = 赤の × と薄い棒 / 止まっている (更新の日) = 灰の ‖ と薄い棒
// 押すか長押しで字の説明を出す (PC はマウスを乗せても出る)。もう一度押すか 4 秒で消える。
import { useEffect, useRef, useState } from 'react';
import type { NetState } from '../store/serverClient';
import './polish.css';

export const NET_NAME: Record<NetState['state'], string> = { connecting: 'つないでいる', ok: 'つながっている', slow: '遅い', down: '切れた', stopped: '止まっている (更新の日)' };

/** 点く棒の数 (形で分ける) */
const BARS: Record<NetState['state'], number> = { connecting: 0, ok: 3, slow: 2, down: 0, stopped: 0 };

export function netDetail(net: NetState): string {
  const name = NET_NAME[net.state];
  if (net.reason) return `${name} — ${net.reason}`;
  if (net.rttMs !== undefined && (net.state === 'ok' || net.state === 'slow')) return `${name} (遅れ ${net.rttMs} ms)`;
  return name;
}

export function NetMark({ net }: { net: NetState }) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = (on: boolean) => {
    window.clearTimeout(timer.current);
    setOpen(on);
    if (on) timer.current = window.setTimeout(() => setOpen(false), 4000);
  };
  const lit = BARS[net.state];
  const detail = netDetail(net);
  return (
    <span className={`netmark netmark-${net.state}`} role="status">
      <button
        type="button"
        className="netmark-btn"
        aria-label={`サーバーとのつながり: ${detail}`}
        aria-expanded={open}
        title={detail}
        onClick={() => show(!open)}
        onContextMenu={(e) => {
          // 長押し (スマホ) で出る右クリックの代わりに説明を出す
          e.preventDefault();
          show(true);
        }}
      >
        <svg viewBox="0 0 20 16" width="20" height="16" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <rect key={i} className={`nb nb${i} ${i < lit ? 'lit' : ''}`} x={2 + i * 6} y={11 - i * 4} width="4" height={4 + i * 4} rx="1" />
          ))}
          {net.state === 'down' && <path className="nx" d="M11 2 L19 10 M19 2 L11 10" />}
          {net.state === 'stopped' && <path className="np" d="M13 2 V10 M17 2 V10" />}
        </svg>
      </button>
      {open && (
        <span className="netmark-tip" role="tooltip">
          {detail}
        </span>
      )}
    </span>
  );
}
