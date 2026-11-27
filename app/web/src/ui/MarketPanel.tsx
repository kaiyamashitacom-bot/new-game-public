// 「相場」のパネル (段階 4 S4-11・S4-13、GAME_RULES 18 章、見た目部の見本 art/mockups/market.html)。
// ゲームの中のお金だけの架空の株。本物のお金・株・会社とは一切つながらない。
// 横向き (スマホ) = 一覧 | 選んだ銘柄 の 2 列、PC (幅 1100 以上) = 一覧 | 選んだ銘柄 | 持ち株のまとめ の 3 列、
// 縦向き (幅 600 以下) = 一覧だけ、行を押すと選んだ銘柄に替わる (「← 一覧」で戻る)。売り買いは選んだ銘柄の下に固定。
import { useEffect, useMemo, useState } from 'react';
import './market.css';
import { MarketChart } from './MarketChart';
import { tickToDate } from './calendar';
import {
  change,
  filterStocks,
  fmtMoney,
  fmtPrice,
  holdSummary,
  HOLD_CAP,
  STOCK_INDEX_TEXT,
  STOCK_KINDS,
  tradeLimits,
  tradeMoney,
  yieldText,
  type Filter,
  type MarketView,
  type StockRow,
} from './market';

type Props = {
  view?: MarketView;
  /** 中身が入るまでの見本の数 (帯に「見本」と出す。押しても何も起きない) */
  sample?: boolean;
  onTrade: (op: 'buy' | 'sell', stock: number, shares: number) => void;
  /** 自国の資本の封鎖 (外国の新しい買いを止める / 戻す) */
  onBlock?: (on: boolean) => void;
  /** 最後の売り買いの答え (sim の断る理由をそのまま) */
  result?: { ok: boolean; text: string };
  onClose: () => void;
  /** 開発用「指標を見る」 */
  debug?: boolean;
};

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export function MarketPanel({ view, sample, onTrade, onBlock, result, onClose, debug }: Props) {
  const [tab, setTab] = useState<'stocks' | 'res'>('stocks');
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState<number | null>(null);
  const [sel, setSel] = useState<number | 'summary' | null>(null);
  const [resSel, setResSel] = useState<string | null>(null);
  const [qty, setQty] = useState(10);
  const [mode, setMode] = useState<'chart' | 'table'>('chart');
  const [confirmBlock, setConfirmBlock] = useState(false);
  const portrait = useMedia('(max-width: 600px) and (orientation: portrait)');
  const wide = useMedia('(min-width: 1100px)');
  const rows = useMemo(() => (view ? filterStocks(view, filter, kind) : []), [view, filter, kind]);
  const sum = useMemo(() => (view ? holdSummary(view) : undefined), [view]);
  // はじめは自国の重工業を選んでおく (縦向きは一覧から)
  useEffect(() => {
    if (sel === null && view && !portrait) setSel(view.stocks.find((s) => s.country === view.country)?.id ?? view.stocks[0]?.id ?? null);
  }, [view, sel, portrait]);
  useEffect(() => {
    if (!resSel && view?.resources?.length && !portrait) setResSel(view.resources[0].key);
  }, [view, resSel, portrait]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const stock = typeof sel === 'number' ? view?.stocks.find((s) => s.id === sel) : undefined;
  const showDetail = !portrait || sel !== null || (tab === 'res' && resSel !== null);
  const showList = !portrait || !showDetail;
  const res = view?.resources?.find((r) => r.key === resSel);

  return (
    <div className="mkt" role="dialog" aria-label="相場">
      <header className="mkt-head">
        <h2>相場</h2>
        <div className="mkt-seg" role="tablist">
          <button role="tab" aria-selected={tab === 'stocks'} className={tab === 'stocks' ? 'on' : ''} onClick={() => setTab('stocks')}>
            株
          </button>
          <button role="tab" aria-selected={tab === 'res'} className={tab === 'res' ? 'on' : ''} onClick={() => setTab('res')}>
            資源の値段
          </button>
        </div>
        {sample && <span className="mkt-sample">見本の数 (中身の入り待ち)</span>}
        <span className="mkt-cash">
          <span className="muted small">使えるお金</span> <b className="num">{view ? fmtMoney(view.money) : '—'}</b>
        </span>
        <button className="mkt-x" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      {!view ? (
        <p className="muted mkt-wait">相場を読んでいる…</p>
      ) : tab === 'res' ? (
        <div className="mkt-body">
          {showList && (
            <div className="mkt-list">
              <p className="mkt-note small muted">世界の資源の値段 (余り ÷ 足りない量で毎日動く)。資源の取り決めの目安。市場で直接は売り買いしない</p>
              <div className="mkt-rows">
                {(view.resources ?? []).map((r) => {
                  const c = change(r.weekAgo, r.price);
                  return (
                    <button key={r.key} className={`mkt-row res ${r.key === resSel ? 'sel' : ''}`} onClick={() => setResSel(r.key)}>
                      <span className="nm">
                        <span className="tn">{r.name}</span>
                      </span>
                      <span className="pr num">{fmtPrice(r.price)}</span>
                      <span className={`ch num ${c.dir}`}>{c.text}</span>
                    </button>
                  );
                })}
                {!view.resources?.length && <p className="muted small">資源の相場はまだない</p>}
              </div>
            </div>
          )}
          {showDetail && res && (
            <div className="mkt-det">
              {portrait && (
                <button className="mkt-back" onClick={() => setResSel(null)}>
                  ← 一覧
                </button>
              )}
              <div className="mkt-dh">
                <div className="dn">
                  <b>{res.name}</b>
                  <span className="nn">世界の値段 (目安)</span>
                </div>
                <PriceBig price={res.price} prev={res.weekAgo} />
              </div>
              {res.target !== undefined && (
                <p className="mkt-ixl">
                  目標 <b>{fmtPrice(res.target)}</b> ({res.target > res.price ? '上がっていく' : res.target < res.price ? '下がっていく' : '止まっている'}) · 世界の使った量 ÷ 入った量から毎日 1/10 ずつ近づく
                </p>
              )}
              <div className="mkt-cap">
                <span>値段 52 週</span>
              </div>
              <MarketChart values={res.history} ticks={view.weeks} height={wide ? 260 : 96} label={res.name} />
            </div>
          )}
        </div>
      ) : (
        <div className={`mkt-body ${wide ? 'three' : ''}`}>
          {showList && (
            <div className="mkt-list">
              <div className="mkt-flt">
                <div className="mkt-seg f3" role="group" aria-label="絞り込み">
                  {(
                    [
                      ['self', '自国'],
                      ['held', '持ち株'],
                      ['all', 'すべて'],
                    ] as const
                  ).map(([k, t]) => (
                    <button key={k} className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                      {t}
                    </button>
                  ))}
                </div>
                <div className="mkt-seg k4" role="group" aria-label="種類">
                  {STOCK_KINDS.map((name, k) => (
                    <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} title={name} aria-label={name} onClick={() => setKind((o) => (o === k ? null : k))}>
                      <KindIcon kind={k} size={18} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="mkt-rows">
                <div className="mkt-lhead">
                  <span />
                  <span />
                  <span>銘柄 {rows.length}</span>
                  <span>値段</span>
                  <span>1 週</span>
                  <span>配当</span>
                </div>
                {filter === 'held' && sum && (
                  <button className={`mkt-sumrow ${sel === 'summary' ? 'sel' : ''}`} onClick={() => setSel('summary')}>
                    <span className="muted">まとめ</span>
                    <b className="num">{fmtMoney(sum.value)}</b>
                    <span className={`num small ${change(sum.weekAgo, sum.value).dir}`}>{change(sum.weekAgo, sum.value).text}</span>
                    <span className="go">›</span>
                  </button>
                )}
                {rows.map((r) => (
                  <StockLine key={r.id} r={r} self={view.country} selected={r.id === sel} onPick={() => setSel(r.id)} />
                ))}
                {view.stocks.length === 0 && <p className="muted small mkt-empty">銘柄は世界の 2 日目の 0 時にできる (建国した国は 1 日たってから)</p>}
                {filter === 'held' && view.stocks.length > 0 && rows.length === 0 && <p className="muted small mkt-empty">ほかの国の株はまだ持っていない。「すべて」から選んで買える</p>}
                {filter === 'held' &&
                  (view.lost ?? []).map((l) => (
                    <p key={l.name} className="muted small mkt-lost">
                      <CrossIcon /> {l.name}: 国が滅んで {l.shares} 口が消えた
                    </p>
                  ))}
              </div>
            </div>
          )}
          {showDetail &&
            (sel === 'summary' && !wide ? (
              <div className="mkt-det">
                {portrait && (
                  <button className="mkt-back" onClick={() => setSel(null)}>
                    ← 一覧
                  </button>
                )}
                {sum && <Summary sum={sum} view={view} short />}
              </div>
            ) : stock ? (
              <Detail
                key={stock.id}
                r={stock}
                view={view}
                qty={qty}
                setQty={setQty}
                mode={mode}
                setMode={setMode}
                wide={wide}
                portrait={portrait}
                debug={debug}
                sample={sample}
                result={result}
                onBack={() => setSel(null)}
                onTrade={onTrade}
                onBlock={onBlock && (() => setConfirmBlock(true))}
              />
            ) : (
              <div className="mkt-det">
                <p className="muted small">左の一覧から銘柄を選ぶ</p>
              </div>
            ))}
          {wide && sum && (
            <div className="mkt-sumcol">
              <Summary sum={sum} view={view} />
            </div>
          )}
        </div>
      )}
      {confirmBlock && view && onBlock && (
        <div className="mkt-confirm" role="alertdialog" aria-label="資本の封鎖">
          <div className="mkt-confirm-card">
            <p>
              <b>{view.selfBlocked ? '資本の封鎖をやめる' : '資本の封鎖をする'}</b>
            </p>
            <p className="small">
              {view.selfBlocked
                ? 'ほかの国が自国の銘柄をまた新しく買えるようになる。'
                : 'ほかの国が自国の銘柄を新しく買えなくなる。すでに持たれている口はそのまま。持っている国との関係が 10 下がる。'}
            </p>
            <div className="mkt-confirm-btns">
              <button onClick={() => setConfirmBlock(false)}>やめておく</button>
              <button
                className="primary"
                onClick={() => {
                  onBlock(!view.selfBlocked);
                  setConfirmBlock(false);
                }}
              >
                {view.selfBlocked ? '封鎖をやめる' : '封鎖する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StockLine({ r, self, selected, onPick }: { r: StockRow; self: number; selected: boolean; onPick: () => void }) {
  const c = change(r.weekAgo, r.price);
  const own = r.country === self;
  return (
    <button className={`mkt-row ${selected ? 'sel' : ''} ${r.state}`} onClick={onPick} aria-pressed={selected}>
      <span className="chip" style={{ background: hex(r.color) }} />
      <span className="ic">
        <KindIcon kind={r.kind} size={18} />
      </span>
      <span className="nm">
        <span className="nn">{r.countryName}</span>
        <span className="tn">
          {STOCK_KINDS[r.kind]}
          {own && <span className="tag self">自国</span>}
          {r.state === 'blocked' && (
            <span className="tag blk">
              <NoEntryIcon /> 封鎖
            </span>
          )}
          {!own && r.held >= HOLD_CAP && <span className="tag max">上限</span>}
          {!own && r.held > 0 && r.state !== 'fallen' && <span className="tag held">{r.held} 口</span>}
        </span>
      </span>
      <span className="pr num">{r.state === 'fallen' ? '0' : fmtPrice(r.price)}</span>
      {r.state === 'frozen' ? (
        <span className="ch st frz">
          <LockIcon /> 凍結
        </span>
      ) : r.state === 'fallen' ? (
        <span className="ch st">
          <CrossIcon /> 滅亡
        </span>
      ) : (
        <span className={`ch num ${c.dir}`}>{c.text}</span>
      )}
      <span className="dy num">{yieldText(r)}</span>
    </button>
  );
}

type DetailProps = {
  r: StockRow;
  view: MarketView;
  qty: number;
  setQty: (n: number) => void;
  mode: 'chart' | 'table';
  setMode: (m: 'chart' | 'table') => void;
  wide: boolean;
  portrait: boolean;
  debug?: boolean;
  sample?: boolean;
  result?: { ok: boolean; text: string };
  onBack: () => void;
  onTrade: Props['onTrade'];
  onBlock?: () => void;
};

function Detail({ r, view, qty, setQty, mode, setMode, wide, portrait, debug, sample, result, onBack, onTrade, onBlock }: DetailProps) {
  const own = r.country === view.country;
  const lim = tradeLimits(r, view.money, view.country);
  const m = tradeMoney(r.price, qty);
  const hi = Math.max(...r.history);
  const lo = Math.min(...r.history);
  const step = (d: number) => setQty(Math.max(1, Math.min(HOLD_CAP + 400, qty + d)));
  const divMine = own ? 0 : Math.floor((r.divWeek * r.held) / 1000);
  // 押せない理由は金額の行に (見本 5 章)。口数が多すぎるときも
  const buyWhy = lim.buyReason ?? (qty > lim.maxBuy ? `いま買えるのは ${lim.maxBuy} 口まで` : null);
  const sellWhy = lim.sellReason ?? (qty > lim.maxSell ? `売れるのは持っている ${lim.maxSell} 口まで` : null);
  return (
    <div className="mkt-det">
      {portrait && (
        <button className="mkt-back" onClick={onBack}>
          ← 一覧
        </button>
      )}
      <div className="mkt-dsc">
        <div className="mkt-dh">
          <span className="chip" style={{ background: hex(r.color) }} />
          <span className="ic">
            <KindIcon kind={r.kind} size={22} />
          </span>
          <div className="dn">
            <span className="nn">{r.countryName}</span>
            <b>{r.name}</b>
          </div>
          {r.state === 'fallen' ? (
            <div className="dp">
              <span className="big num">0</span>
              <span className="small muted">滅亡</span>
            </div>
          ) : (
            <PriceBig price={r.price} prev={r.weekAgo} />
          )}
        </div>
        <p className="mkt-ixl">
          指標: <b>{STOCK_INDEX_TEXT[r.kind]}</b> × 国の様子
        </p>
        {r.state === 'frozen' && (
          <p className="mkt-banner frz">
            <LockIcon /> 凍結中 (戦争の相手): 売れない・配当なし・新しく買えない。講和で戻る
          </p>
        )}
        {r.state === 'blocked' && !own && (
          <p className="mkt-banner blk">
            <NoEntryIcon /> 資本の封鎖: この国は外国の新しい買いを止めている。持っている口は売れるし配当も出る
          </p>
        )}
        {own && view.selfBlocked && (
          <p className="mkt-banner blk">
            <NoEntryIcon /> 資本の封鎖中: ほかの国は自国の銘柄を新しく買えない (持たれている口はそのまま)
          </p>
        )}
        {r.sanctioned && <p className="mkt-banner blk">制裁中: 新しく買えない (目標の値段 ×0.8)</p>}
        {r.state === 'fallen' && <p className="mkt-banner dead">この国は滅んだ。銘柄の値打ちは 0 で、持っていた口は消えた</p>}
        <div className="mkt-cap">
          <span>値段 52 週</span>
          <div className="mkt-vt" role="group" aria-label="見せ方">
            <button className={mode === 'chart' ? 'on' : ''} aria-pressed={mode === 'chart'} onClick={() => setMode('chart')}>
              グラフ
            </button>
            <button className={mode === 'table' ? 'on' : ''} aria-pressed={mode === 'table'} onClick={() => setMode('table')}>
              表
            </button>
          </div>
        </div>
        {mode === 'chart' ? (
          <MarketChart values={r.history} ticks={view.weeks} height={wide ? 280 : portrait ? 160 : 92} events={r.events} frozenFrom={r.frozenFrom} />
        ) : (
          <WeekTable values={r.history} ticks={view.weeks} />
        )}
        <div className="mkt-hl">
          <span>
            持っている <b>{r.held}</b> 口{own ? ' (国の持ち分・配当なし)' : ''}
          </span>
          {!own && r.held > 0 && (
            <span>
              値打ち <b>{fmtMoney((r.price * r.held) / 1000)}</b>
            </span>
          )}
          {!own && (
            <span>
              今週の配当 <b>{fmtMoney(divMine)}</b>
            </span>
          )}
          <span>
            1 口の配当 <b>{(r.divWeek / 1000).toFixed(2)}</b>/週
          </span>
          <span>
            配当の割合 <b>{yieldText(r)}</b>
          </span>
          <span>
            市場に <b>{r.market}</b> 口
          </span>
          {wide && (
            <>
              <span>
                52 週の高値 <b>{fmtPrice(hi)}</b>
              </span>
              <span>
                安値 <b>{fmtPrice(lo)}</b>
              </span>
            </>
          )}
        </div>
        {debug && r.dev && (
          <p className="mkt-dev small">
            開発: 指標 {r.dev.index} / 世界ができた日 {r.dev.base} · 目標の値段 {fmtPrice(r.dev.target)}
          </p>
        )}
        {own && onBlock && (
          <button className="mkt-block-btn" onClick={onBlock}>
            {view.selfBlocked ? '資本の封鎖をやめる' : '資本の封鎖をする (外国の新しい買いを止める)'}
          </button>
        )}
      </div>
      {r.state !== 'fallen' && (
        <div className="mkt-dft">
          <p className="mkt-fee">
            <b>{qty} 口</b> · 買う <b className="num">{fmtMoney(m.buy)}</b> · 売る <b className="num">{fmtMoney(m.sell)}</b> <span className="muted">(手数料 2%)</span>
          </p>
          <p className={`mkt-fee why ${result && !result.ok ? 'bad' : ''}`} role="status">
            {result
              ? result.text
              : buyWhy && sellWhy
                ? `買えない: ${buyWhy} / 売れない: ${sellWhy}`
                : buyWhy
                  ? `買えない: ${buyWhy}`
                  : sellWhy && r.held > 0
                    ? `売れない: ${sellWhy}`
                    : `${own ? `買い戻せる ${lim.room}` : `あと ${lim.room}`} 口${own ? '' : ` (1 国 ${HOLD_CAP} まで)`} · 市場に ${r.market} 口 · 明日の値段 ±${(m.pushPermille / 10).toFixed(1)}%`}
          </p>
          <div className="mkt-trade">
            <div className="mkt-stp" role="group" aria-label="口数">
              <button onClick={() => step(qty >= 50 ? -10 : -1)} aria-label="減らす">
                −
              </button>
              <input
                className="q num"
                inputMode="numeric"
                aria-label="口数"
                value={qty}
                onChange={(e) => {
                  const v = parseInt(e.target.value.replace(/[^0-9]/g, ''), 10);
                  setQty(Number.isFinite(v) && v > 0 ? Math.min(HOLD_CAP + 400, v) : 1);
                }}
              />
              <button onClick={() => step(qty >= 50 ? 10 : qty >= 10 ? 5 : 1)} aria-label="増やす">
                +
              </button>
            </div>
            <button className="primary" disabled={!!buyWhy || sample} onClick={() => onTrade('buy', r.id, qty)}>
              買う
            </button>
            <button disabled={!!sellWhy || sample} onClick={() => onTrade('sell', r.id, qty)}>
              売る
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Summary({ sum, view, short }: { sum: ReturnType<typeof holdSummary>; view: MarketView; short?: boolean }) {
  const c = change(sum.weekAgo, sum.value);
  const top = short ? sum.byCountry.slice(0, 4) : sum.byCountry;
  const rest = sum.byCountry.length - top.length;
  const max = Math.max(1, ...sum.byCountry.map((b) => b.value));
  return (
    <div className="mkt-sum">
      <span className="lab">持ち株の値打ち (自国の持ち分を除く)</span>
      <div className="hero num">{fmtMoney(sum.value)}</div>
      <span className={`small num ${c.dir}`}>{c.text} (1 週)</span>
      <div className="mkt-stats">
        <div>
          先週の配当<b className="num">{fmtMoney(view.divWeek)}</b>
        </div>
        <div>
          もらった配当 (合計)<b className="num">{fmtMoney(view.divTotal)}</b>
        </div>
        <div>
          凍結中
          <b className="num">
            <LockIcon /> {fmtMoney(sum.frozen)}
          </b>
        </div>
      </div>
      <h5>どの国にどれだけ</h5>
      {top.map((b) => (
        <div key={b.country} className={`mkt-brow ${b.fallen ? 'dead' : ''}`} title={`${b.name}: ${fmtMoney(b.value)} (${b.shares} 口)`}>
          <span className="bn">
            {b.frozen && <LockIcon />}
            {b.name}
          </span>
          <span className="bar">{!b.fallen && <i style={{ width: `${(b.value / max) * 100}%`, background: hex(b.color) }} />}</span>
          <span className="bv num">
            {fmtMoney(b.value)} <span className="muted">{sum.value ? Math.round((b.value / sum.value) * 100) : 0}%</span>
          </span>
        </div>
      ))}
      {rest > 0 && <p className="muted small">ほか {rest} か国</p>}
      {sum.byCountry.length === 0 && <p className="muted small">ほかの国の株はまだ持っていない</p>}
    </div>
  );
}

function PriceBig({ price, prev }: { price: number; prev: number }) {
  const c = change(prev, price);
  return (
    <div className="dp">
      <span className="big num">{fmtPrice(price)}</span>
      <span className={`ch num ${c.dir}`}>{c.text}</span>
    </div>
  );
}

function WeekTable({ values, ticks }: { values: number[]; ticks: number[] }) {
  return (
    <div className="mkt-tbl">
      <table>
        <thead>
          <tr>
            <th>週</th>
            <th>値段</th>
            <th>前の週から</th>
          </tr>
        </thead>
        <tbody>
          {values
            .map((v, i) => ({ v, i }))
            .reverse()
            .map(({ v, i }) => {
              const c = change(values[i - 1] ?? v, v);
              return (
                <tr key={i}>
                  <td>{weekLabel(ticks[i] ?? 0)}</td>
                  <td>{fmtPrice(v)}</td>
                  <td className={c.dir}>{c.text}</td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}

/** 刻み → 「931 年 3 月 14 日」 */
function weekLabel(t: number) {
  const d = tickToDate(t);
  return `${d.year} 年 ${d.month} 月 ${d.day} 日`;
}

// ------------------------------------------------------------------ 小さな絵 (種類のアイコン・錠・⊘・×)

export function KindIcon({ kind, size }: { kind: number; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
      {kind === 0 && <path d="M2 17V9l4 2.5V9l4 2.5V9l4 2.5V4h3v13z" />}
      {kind === 1 && <path d="M10 2.5c3 4 5 6.6 5 9a5 5 0 0 1-10 0c0-2.4 2-5 5-9z" />}
      {kind === 2 && <path d="M3 12h14l-2.4 4.2H5.4zM9 3h2v8H9zM11 4.5l4.5 4.5H11z" />}
      {kind === 3 && <path d="M3 8l1.6-4.5h10.8L17 8v1.2a2 2 0 0 1-3.5 1.3 2 2 0 0 1-3.5 0 2 2 0 0 1-3.5 0A2 2 0 0 1 3 9.2zM4.5 11.6h11V17h-4v-3.5h-3V17h-4z" />}
    </svg>
  );
}
function LockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3.6 5.6V4.1a2.4 2.4 0 0 1 4.8 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2" y="5.4" width="8" height="5.6" rx="1.2" fill="currentColor" />
    </svg>
  );
}
function NoEntryIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2.9 9.1 9.1 2.9" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
function CrossIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function useMedia(q: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    f();
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}
