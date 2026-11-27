// 国の歩み (方針の木、S5-01、STAGE5_NEW_RULES 1 章)。幹 6 本をならべ、節はカード。進み中の節は帯と残りの日数。
// 同時に進めるのは 1 つ。葉は 2 つから 1 つで、選び直せるのは政変のあいだだけ (ユーザー 11/16)。
import { useEffect, useState } from 'react';
import type { PolicyNodeView, PolicyView } from '@game/sim';
import { Icon, type IconName } from './Icon';
import './policy.css';

type Cmd = { kind: 'startPolicy'; key: string } | { kind: 'cancelPolicy' } | { kind: 'repickPolicy'; trunk: string };
type Props = {
  view: PolicyView | undefined;
  onClose: () => void;
  onCommand: (cmd: Cmd) => void;
  /** 最後に断られた理由 (あれば上に出す) */
  status?: string;
};

const TRUNK_ICON: Record<string, IconName> = {
  land: 'land',
  industry: 'production',
  learning: 'research',
  sea: 'sea',
  relations: 'diplomacy',
  gov: 'gov',
};
const TRUNK_HINT: Record<string, string> = {
  land: '国を広げ、遠い土地を守る',
  industry: '作る力と蓄え',
  learning: '研究と設計',
  sea: '港と船',
  relations: 'ほかの国との付き合い',
  gov: 'いまの政治の国だけの歩み',
};
/** ゲームの日数 → 現実の長さ (速さ ×1: 1 日 = 2 分) */
export function realTime(days: number): string {
  const min = days * 2;
  if (min < 60) return `約 ${min} 分`;
  const h = min / 60;
  return `約 ${Number.isInteger(h) ? h : h.toFixed(1)} 時間`;
}
/** 帳簿などに出す 1 行 (「歩み: 境の測量 (あと 12 日)」) */
export function policyLine(view: PolicyView | undefined): string | undefined {
  if (!view) return undefined;
  const n = view.doing ? view.nodes.find((x) => x.key === view.doing) : undefined;
  if (n) return `歩み: ${n.name} (あと ${view.daysLeft} 日)`;
  if (view.idle) return '歩み: 選んでいない (進められる節がある)';
  return `歩み: 済み ${view.doneCount} / ${view.total}`;
}

type Ask = { text: string; yes: string; run: () => void };

export function PolicyScreen({ view, onClose, onCommand, status }: Props) {
  const [ask, setAsk] = useState<Ask | undefined>();
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (ask) setAsk(undefined);
      else onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [ask, onClose]);

  const doing = view?.doing ? view.nodes.find((n) => n.key === view.doing) : undefined;
  const start = (n: PolicyNodeView) => {
    const leaf = n.fork ? '葉は 2 つから 1 つです。選び直せるのは政変のあいだだけです。' : '';
    if (doing)
      setAsk({
        text: `いま進めている「${doing.name}」をやめて、「${n.name}」を進めますか。「${doing.name}」の進みは捨てます。${leaf}`,
        yes: '切り替える',
        run: () => {
          onCommand({ kind: 'cancelPolicy' });
          onCommand({ kind: 'startPolicy', key: n.key });
        },
      });
    else if (n.fork) setAsk({ text: `「${n.name}」を進めますか。${leaf}`, yes: '進める', run: () => onCommand({ kind: 'startPolicy', key: n.key }) });
    else onCommand({ kind: 'startPolicy', key: n.key });
  };
  const cancel = () =>
    doing && setAsk({ text: `「${doing.name}」をやめますか。ここまでの進みは捨てます。`, yes: 'やめる', run: () => onCommand({ kind: 'cancelPolicy' }) });
  const repick = (trunk: string, name: string) =>
    setAsk({
      text: `「${name}」の葉を選び直しますか。いまの葉の効き目と進みは捨てて、2 つの葉からまた 60 日かけて進めます。`,
      yes: '選び直す',
      run: () => onCommand({ kind: 'repickPolicy', trunk }),
    });

  return (
    <div className="pol" role="dialog" aria-label="国の歩み">
      <header className="pol-bar">
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
        <b className="pol-title">
          <Icon name="policy" size={18} /> 国の歩み
        </b>
        {view && (
          <span className="pol-count num" title="済んだ節の数 / いまの政治で進められる節の数">
            済み {view.doneCount} / {view.total}
          </span>
        )}
      </header>
      {!view ? (
        <p className="pol-empty muted">読み込んでいます…</p>
      ) : (
        <>
          <div className="pol-now">
            {doing ? (
              <>
                <div className="pol-now-text">
                  <b>{doing.name}</b>
                  <span className="num">
                    あと {view.daysLeft} 日 <span className="muted">(速さ ×1 なら {realTime(view.daysLeft)})</span>
                  </span>
                </div>
                <div className="pol-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor((view.progress * 100) / Math.max(1, view.need))}>
                  <i style={{ width: `${(view.progress * 100) / Math.max(1, view.need)}%` }} />
                </div>
                <button className="pol-stop" onClick={cancel}>
                  やめる
                </button>
              </>
            ) : (
              <p className={view.idle ? 'pol-idle' : 'muted'}>
                {view.idle ? 'いまは何も進めていません。下から 1 つ選んでください (日数だけで進みます。お金は使いません)。' : '進められる節はもうありません。'}
              </p>
            )}
            {view.canRepick && <p className="pol-repick-note">政変のあいだです。済んだ葉を選び直せます (前の葉の効き目と進みは捨てます)。</p>}
            {status && <p className="pol-status">{status}</p>}
          </div>
          <div className="pol-trunks">
            {view.trunks.map((t) => {
              const nodes = view.nodes.filter((n) => n.trunk === t.key);
              const stem = nodes.filter((n) => !n.fork);
              const leaves = nodes.filter((n) => n.fork);
              const picked = leaves.find((n) => n.state === 'done' || n.state === 'stopped' || n.state === 'doing');
              return (
                <section key={t.key} className="pol-trunk" aria-label={t.name}>
                  <h3>
                    <Icon name={TRUNK_ICON[t.key] ?? 'policy'} size={18} />
                    <span>{t.name}</span>
                    {t.fast && (
                      <span className="pol-fast" title="いまの政治では、この幹の日数が 4 分の 3 になる">
                        早い
                      </span>
                    )}
                  </h3>
                  <p className="pol-hint muted">{TRUNK_HINT[t.key]}</p>
                  {stem.length === 0 && <p className="muted small">いまの政治の歩みはありません。</p>}
                  {stem.map((n) => (
                    <NodeCard key={n.key} n={n} view={view} onStart={() => start(n)} onCancel={cancel} />
                  ))}
                  {leaves.length > 0 && (
                    <>
                      <p className="pol-fork-label">
                        <span>葉 (どちらか 1 つ)</span>
                        {view.canRepick && picked && (
                          <button className="pol-repick" onClick={() => repick(t.key, t.name)}>
                            選び直す
                          </button>
                        )}
                      </p>
                      <div className="pol-fork">
                        {leaves.map((n) => (
                          <NodeCard key={n.key} n={n} view={view} onStart={() => start(n)} onCancel={cancel} />
                        ))}
                      </div>
                    </>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      {ask && (
        <div className="pol-ask-cover" onPointerDown={(e) => e.target === e.currentTarget && setAsk(undefined)}>
          <div className="pol-ask" role="alertdialog" aria-label="確かめる">
            <p>{ask.text}</p>
            <div className="btn-row">
              <button onClick={() => setAsk(undefined)}>戻る</button>
              <button
                className="primary"
                onClick={() => {
                  ask.run();
                  setAsk(undefined);
                }}
              >
                {ask.yes}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const STATE_LABEL: Record<PolicyNodeView['state'], string> = { done: '済み', stopped: '止まっている', doing: '進み中', open: '', locked: '' };

function NodeCard({ n, view, onStart, onCancel }: { n: PolicyNodeView; view: PolicyView; onStart: () => void; onCancel: () => void }) {
  const pct = n.state === 'doing' ? (view.progress * 100) / Math.max(1, view.need) : 0;
  return (
    <article className={`pol-node s-${n.state}`}>
      <header>
        <b>{n.name}</b>
        <span className="pol-days num">{n.state === 'doing' ? `あと ${view.daysLeft} 日` : n.state === 'done' || n.state === 'stopped' ? STATE_LABEL[n.state] : `${n.days} 日`}</span>
      </header>
      <p className="pol-desc">{n.desc}</p>
      {n.state === 'doing' && (
        <div className="pol-meter">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      {n.state === 'stopped' && <p className="pol-why">{n.govOnly ? 'いまの政治では効き目が止まっています (同じ政治に戻すと戻ります)。' : '誓いを破ったので効き目が消えています。'}</p>}
      {n.state === 'locked' && n.why && <p className="pol-why">{n.why}</p>}
      {n.state === 'open' && (
        <button className="pol-go" onClick={onStart}>
          進める <span className="muted">({realTime(n.days)})</span>
        </button>
      )}
      {n.state === 'doing' && (
        <button className="pol-go" onClick={onCancel}>
          やめる
        </button>
      )}
    </article>
  );
}
