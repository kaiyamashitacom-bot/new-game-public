// 演出を地図の上に重ねる (光る輪・ふくらむ点・短い知らせ)。押せない (pointer-events: none)。
// 輪は出た時の画面の位置に置き、1 秒足らずで消える。知らせは 1 つずつ 2.4 秒。
import { useEffect, useRef, useState } from 'react';
import { onFx, type FxEvent, type FxKind } from './feedback';
import { Icon } from './Icon';

type Ring = { id: number; kind: FxKind; x: number; y: number };
type Toast = { id: number; icon: Extract<FxEvent, { type: 'toast' }>['icon']; text: string };

const RING_MS = 900;
const TOAST_MS = 2400;
const MAX_RINGS = 12;

export function FxOverlay() {
  const [rings, setRings] = useState<Ring[]>([]);
  const [toast, setToast] = useState<Toast | undefined>();
  const nextId = useRef(1);
  const timers = useRef(new Set<number>());

  useEffect(() => {
    const later = (fn: () => void, ms: number) => {
      const t = window.setTimeout(() => {
        timers.current.delete(t);
        fn();
      }, ms);
      timers.current.add(t);
    };
    const off = onFx((e) => {
      if (e.type === 'ring') {
        const id = nextId.current++;
        setRings((old) => [...old.slice(-(MAX_RINGS - 1)), { id, kind: e.kind, x: e.x, y: e.y }]);
        later(() => setRings((old) => old.filter((r) => r.id !== id)), RING_MS);
      } else if (e.type === 'toast') {
        const id = nextId.current++;
        setToast({ id, icon: e.icon, text: e.text });
        later(() => setToast((t) => (t?.id === id ? undefined : t)), TOAST_MS);
      } else {
        // メニューのボタンを 1 回光らせる (MainMenu の data-group)
        for (const el of document.querySelectorAll<HTMLElement>(`.mm-group[data-group="${e.group}"]`)) {
          el.classList.remove('mm-pulse');
          void el.offsetWidth; // 続けて来たときも始めから
          el.classList.add('mm-pulse');
        }
      }
    });
    const ts = timers.current;
    return () => {
      off();
      for (const t of ts) clearTimeout(t);
      ts.clear();
    };
  }, []);

  return (
    <div className="fx-layer" aria-hidden="true">
      {rings.map((r) => (
        <span key={r.id} className={`fx-ring fx-${r.kind}`} style={{ left: r.x, top: r.y }}>
          <i />
        </span>
      ))}
      {toast && (
        <div key={toast.id} className="fx-toast">
          <Icon name={toast.icon} size={18} />
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
