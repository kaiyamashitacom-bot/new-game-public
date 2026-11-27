// 困ることの札 (11/16 ユーザーの一覧「大事なことを赤で」)。上の帯の下、左に赤い札を並べる。
// 赤 = いま困っている (丸に「!」)、橙 = このままだと困る (三角に「!」)。色だけに頼らず、印の形と字で分ける。
// 押すと帳簿を開く・その場所へ飛ぶ・その部隊を選ぶ・記録を開く。スマホは 1 枚だけ出して「ほか N」で開く。
import { useEffect, useState } from 'react';
import type { Trouble } from './troubles';
import './polish.css';

type Props = {
  troubles: Trouble[];
  onAct: (t: Trouble) => void;
};

const compactQuery = '(max-width: 899px), (orientation: landscape) and (max-height: 500px)';

function useCompact(): boolean {
  const [c, setC] = useState(() => typeof window !== 'undefined' && window.matchMedia(compactQuery).matches);
  useEffect(() => {
    const m = window.matchMedia(compactQuery);
    const on = () => setC(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return c;
}

export function TroubleMark({ level }: { level: Trouble['level'] }) {
  return (
    <svg className={`tr-mark ${level}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {level === 'now' ? <circle cx="8" cy="8" r="7.5" /> : <path d="M8 0.8 L15.4 14.6 H0.6 Z" />}
      <path className="tr-bang" d={level === 'now' ? 'M8 3.6 V9' : 'M8 5.4 V10'} />
      <circle className="tr-dot" cx="8" cy={level === 'now' ? 11.8 : 12.6} r="1.2" />
    </svg>
  );
}

export function TroubleStrip({ troubles, onAct }: Props) {
  const compact = useCompact();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!troubles.length) setOpen(false);
  }, [troubles.length]);
  if (!troubles.length) return null;
  const max = compact ? 1 : 4;
  const shown = open ? troubles : troubles.slice(0, max);
  const rest = troubles.length - shown.length;
  return (
    <div className={`tr-strip ${open ? 'open' : ''}`} role="alert" aria-label={`困っていること ${troubles.length}`}>
      {shown.map((t) => (
        <button key={t.key} className={`tr-chip ${t.level}`} title={t.detail} onClick={() => onAct(t)}>
          <TroubleMark level={t.level} />
          <span className="tr-text">{t.text}</span>
          {open && <span className="tr-detail">{t.detail}</span>}
        </button>
      ))}
      {(rest > 0 || open) && (
        <button className="tr-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? 'たたむ' : `ほか ${rest}`}
        </button>
      )}
    </div>
  );
}
