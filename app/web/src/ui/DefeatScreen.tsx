// 負けの画面 (STAGE1 S1-13・1.5 章): 「首都陥落。○○政府は降伏した」→ 建国し直す / 小さめの国を引き継ぐ / 新しい世界
// 引き継げる国は sim の takeOverCandidates の答え。
import { useState } from 'react';
import type { CountryView } from '../worker/protocol';

type Props = {
  countryName: string;
  candidates: CountryView[];
  onRefound: () => void;
  onTakeOver: (country: number) => void;
  onJump: (c: CountryView) => void;
  onNewWorld: () => void;
  /** 再開の待ち (段階 3a S3-12: 滅んでからゲーム 12 か月 = 現実 約 12 時間)。あいだは建国し直す・引き継ぐを押せない */
  wait?: string;
};

export function DefeatScreen({ countryName, candidates, onRefound, onTakeOver, onJump, onNewWorld, wait }: Props) {
  const [choosing, setChoosing] = useState(false);
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  if (choosing)
    return (
      <section className="panel" aria-label="引き継ぐ国">
        <header className="panel-head">
          <h2>引き継ぐ国</h2>
          <button className="icon-btn" onClick={() => setChoosing(false)} aria-label="戻る">
            ×
          </button>
        </header>
        <p className="muted small">コンピューターの国のうち小さめの国。名前を押すと地図が寄る。</p>
        <ul className="takeover-list">
          {candidates.map((c) => (
            <li key={c.id}>
              <button className="link" onClick={() => onJump(c)}>
                <span className="flag" style={{ background: hex(c.color) }} /> {c.name}
              </button>
              <button className="primary" onClick={() => onTakeOver(c.id)}>
                引き継ぐ
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <div className="screen-cover defeat" role="dialog" aria-modal="true" aria-label="敗北">
      <div className="start-card">
        <p className="defeat-head">首都陥落</p>
        <h1 className="defeat-title">{countryName}政府は降伏した。</h1>
        {wait && (
          <p className="defeat-wait" role="status">
            {wait}。そのあいだ世界は動き続ける。
          </p>
        )}
        <button className="primary" disabled={!!wait} onClick={onRefound}>
          建国し直す
        </button>
        <button disabled={!!wait || candidates.length === 0} onClick={() => setChoosing(true)}>
          小さめの国を引き継ぐ
        </button>
        {candidates.length === 0 && <p className="muted small">引き継げる国がない。</p>}
        <button onClick={onNewWorld}>新しい世界</button>
      </div>
    </div>
  );
}
