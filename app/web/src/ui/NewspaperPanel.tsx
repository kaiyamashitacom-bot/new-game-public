// 朝刊と年表 (段階 3a S3-11・S3-13、GAME_RULES 19 章 ②)。号・見出し・点数はみな sim の buildEditions・worldHistory の答え。
// 朝刊: 1 面 (大きな出来事)・2 面 (自国と留守の報告)・3 面 (友達の国)・欄外 (数)。見出しを押すとその場所へ飛ぶ。
// 年表: 年ごとの公開の出来事 (世界 / 自国)。国境の早送りはサーバーの日ごとの差分が要るので、まだ出さない。
import { useEffect, useState } from 'react';
import type { Edition, HistoryYear, NewsItem } from '@game/sim';

type Props = {
  editions?: Edition[];
  history?: { world: HistoryYear[]; nation: HistoryYear[] };
  onAsk: (what: 'newspaper' | 'history') => void;
  onJump: (hex: number) => void;
  onClose: () => void;
  /** 国境の移り変わりの早送り (手元だけ。サーバーは日ごとの差分の読み込みがまだ) */
  onReplay?: () => void;
};

export function NewspaperPanel({ editions, history, onAsk, onJump, onClose, onReplay }: Props) {
  const [tab, setTab] = useState<'paper' | 'history'>('paper');
  const [ed, setEd] = useState(-1);
  const [scope, setScope] = useState<'world' | 'nation'>('world');
  useEffect(() => {
    onAsk(tab === 'paper' ? 'newspaper' : 'history');
  }, [tab, onAsk]);
  const list = editions ?? [];
  const e = list[ed >= 0 && ed < list.length ? ed : list.length - 1];
  const item = (n: NewsItem, big = false) => (
    <li key={`${n.index}-${n.tick}-${n.headline}`} className={big ? 'lead' : ''}>
      <button className="news-item" disabled={n.hex < 0} onClick={() => n.hex >= 0 && onJump(n.hex)}>
        <b>{n.headline}</b>
        {(big || n.text !== n.headline) && <span>{n.text}</span>}
      </button>
    </li>
  );
  return (
    <div className="news" role="dialog" aria-label="朝刊と年表">
      <header className="news-bar">
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
        <nav className="research-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'paper'} className={tab === 'paper' ? 'on' : ''} onClick={() => setTab('paper')}>
            朝刊
          </button>
          <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
            年表
          </button>
        </nav>
        {tab === 'paper' && list.length > 1 && (
          <div className="news-eds">
            {list.map((x, i) => (
              <button key={x.from} className={`small-btn ${x === e ? 'on' : ''}`} onClick={() => setEd(i)}>
                {x.kind === 'summary' ? 'まとめ' : x.date}
              </button>
            ))}
          </div>
        )}
        {tab === 'history' && (
          <div className="news-eds">
            <button className={`small-btn ${scope === 'world' ? 'on' : ''}`} onClick={() => setScope('world')}>
              世界
            </button>
            <button className={`small-btn ${scope === 'nation' ? 'on' : ''}`} onClick={() => setScope('nation')}>
              自国
            </button>
          </div>
        )}
      </header>
      <div className="news-body">
        {tab === 'paper' ? (
          !editions ? (
            <p className="muted">号を刷っている…</p>
          ) : !e ? (
            <p className="muted">まだ号がない</p>
          ) : (
            <article className="paper">
              <h1 className="masthead">
                {e.masthead}
                <small>
                  {e.kind === 'summary' ? 'まとめの号・' : ''}
                  {e.date}
                </small>
              </h1>
              <section>
                <h2>1 面</h2>
                {e.front.length ? <ul className="news-list">{e.front.map((n, i) => item(n, i === 0))}</ul> : <p className="muted small">大きな出来事はなかった</p>}
              </section>
              <div className="paper-cols">
                <section>
                  <h2>2 面 自国</h2>
                  {e.home.length ? <ul className="news-list">{e.home.map((n) => item(n))}</ul> : <p className="muted small">自国の出来事はなかった</p>}
                </section>
                <section>
                  <h2>3 面 友達の国</h2>
                  {e.friends.length ? <ul className="news-list">{e.friends.map((n) => item(n))}</ul> : <p className="muted small">友達の国の知らせはない</p>}
                </section>
              </div>
              <p className="paper-margin small">
                出来事 {e.margin.events}・世界の緊張 {e.margin.tension}・戦争 {e.margin.wars}
                {e.margin.more ? `・載せきれなかった出来事 ${e.margin.more}` : ''}
              </p>
            </article>
          )
        ) : !history ? (
          <p className="muted">年表を調べている…</p>
        ) : (
          <div className="history">
            {(scope === 'world' ? history.world : history.nation).length === 0 && <p className="muted">まだ年表に載る出来事がない</p>}
            {[...(scope === 'world' ? history.world : history.nation)].reverse().map((y) => (
              <section key={y.year}>
                <h2>{y.year} 年</h2>
                <ul className="news-list">{y.items.map((n) => item(n))}</ul>
              </section>
            ))}
            {onReplay ? (
              <button className="small-btn replay-btn" onClick={onReplay}>
                国境の移り変わりを早送りで見る
              </button>
            ) : (
              <p className="muted small">国境の移り変わりの早送りは、サーバーの日ごとの記録の読み込みがまだ。</p>
            )}
            <p className="muted small">サーバーの世界ははじめからの移り変わり、手元はこの画面で世界を開いた日からの移り変わり。</p>
          </div>
        )}
      </div>
    </div>
  );
}
