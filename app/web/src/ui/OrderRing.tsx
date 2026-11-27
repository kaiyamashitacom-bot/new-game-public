// 命令の輪 (STAGE1 S1-06: スマホは長押し、PC は右クリック)。押した場所のまわりに 3 つのボタンを出す。
import { useEffect } from 'react';
import { IconLabel } from './Icon';

export type RingOrder = 'move' | 'attack' | 'hold';

type Props = {
  x: number;
  y: number;
  onPick: (o: RingOrder) => void;
  onClose: () => void;
};

const ITEMS: { o: RingOrder; label: string; dx: number; dy: number }[] = [
  { o: 'move', label: '移動', dx: 0, dy: -62 },
  { o: 'attack', label: '攻撃', dx: 56, dy: 30 },
  { o: 'hold', label: '守る', dx: -56, dy: 30 },
];

/** 輪のボタンが上の帯・パネル・画面の端にかからないよう、輪の真ん中をずらす (見た目部 8 章)。点は押した所のまま */
function clampCenter(x: number, y: number): [number, number] {
  const pad = 8, rx = 56 + 40, up = 62 + 24, down = 30 + 24;
  const left = pad;
  let right = window.innerWidth - pad, top = pad, bottom = window.innerHeight - pad;
  const bar = document.querySelector('.topbar')?.getBoundingClientRect();
  if (bar) top = Math.max(top, bar.bottom + pad);
  const panel = document.querySelector('.panel')?.getBoundingClientRect();
  if (panel) {
    // 右の列のパネル (横向き・PC) なら右を、下からのパネル (縦) なら下を狭める
    if (panel.height > window.innerHeight / 2 && panel.left > window.innerWidth / 3) right = Math.min(right, panel.left - pad);
    else if (panel.width > window.innerWidth / 2) bottom = Math.min(bottom, panel.top - pad);
  }
  const cx = right - left < rx * 2 ? (left + right) / 2 : Math.min(Math.max(x, left + rx), right - rx);
  const cy = bottom - top < up + down ? (top + bottom) / 2 : Math.min(Math.max(y, top + up), bottom - down);
  return [cx, cy];
}

export function OrderRing({ x, y, onPick, onClose }: Props) {
  const [cx, cy] = clampCenter(x, y);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="ring-cover" onPointerDown={onClose}>
      <span className="ring-dot" style={{ left: x, top: y }} />
      <div className="ring" style={{ left: cx, top: cy }} role="menu" aria-label="命令">
        {ITEMS.map((it) => (
          <button
            key={it.o}
            role="menuitem"
            className={`ring-btn ring-${it.o}`}
            style={{ transform: `translate(calc(-50% + ${it.dx}px), calc(-50% + ${it.dy}px))` }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onPick(it.o)}
          >
            <IconLabel name={it.o}>{it.label}</IconLabel>
          </button>
        ))}
      </div>
    </div>
  );
}
