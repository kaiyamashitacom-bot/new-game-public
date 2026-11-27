// 資源の場所のパネル (11/13 00:4x ユーザーの頼み「資源の場所を表示するためのタブ」)。下のボタン「資源」で開く。
// 開いているあいだ地図に産地を出し (ResourceLayer)、種類 (全部 / 1 つずつ) と持ち主 (自国・空き地・ほかの国) で絞る。
// 一覧は見えている産地を首都から近い順。押すと地図がそこへ飛ぶ。霧の中の産地は出さない (sim が画面に渡している分だけ)。
// App.tsx には開く・閉じるの数行だけ足す。置き場所: PC は左の札、スマホの縦は下の板 (たためる)、横は左の札。
import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon';
import type { MapView } from '../map/MapView';
import type { ResourceLayer } from '../map/ResourceLayer';
import { hexToColRow } from '../map/applyMap';
import type { CountryView, LedgerView } from '../worker/protocol';
import { ResIcon } from './LedgerPanel';
import { RES_NAME, RES_ORDER, isShort, netPerDay, shortNum, signed } from './ledger';
import { AMOUNT_NAME, DEPOSIT_KINDS, KIND_COLOR, KIND_NAME, LUMEN, countByKind, css, listDeposits, ownerText, type Owner, type ResourceFilter } from './resources';
import './resources.css';

type Props = {
  view?: MapView;
  layer?: ResourceLayer;
  player: number;
  countries: CountryView[];
  tick: number;
  /** 自国の帳簿 (各資源の残りと 1 日の増減を札の上に書く。11/16 ユーザー「書いてない書くようにして」「各資源」) */
  ledger?: LedgerView;
  onClose: () => void;
};

const OWNERS: { key: Owner; name: string }[] = [
  { key: 'self', name: '自国' },
  { key: 'free', name: '空き地' },
  { key: 'other', name: 'ほかの国' },
];
/** 一覧に出す数 (多いと重いので。残りは数だけ) */
const LIST_MAX = 120;
/** 一覧と点を作り直す間 (刻み)。霧と持ち主はこのくらいで変わる */
const RESTAMP_TICKS = 6;

const narrowQuery = '(max-width: 899px) and (orientation: portrait)';

export function ResourcePanel({ view, layer, player, countries, tick, ledger, onClose }: Props) {
  const [kind, setKind] = useState(0); // 0 = 全部
  const [owners, setOwners] = useState<ReadonlySet<Owner>>(() => new Set(['self', 'free', 'other']));
  const [folded, setFolded] = useState(false);
  const [picked, setPicked] = useState<number | undefined>();
  const stamp = Math.floor(tick / RESTAMP_TICKS);

  const filter: ResourceFilter = useMemo(() => ({ kinds: kind ? new Set([kind]) : new Set(), owners: owners.size === 3 ? new Set() : owners }), [kind, owners]);

  // 地図の層: 開いているあいだだけ描く
  useEffect(() => {
    if (!layer || !view) return;
    layer.on = true;
    view.requestDraw();
    return () => {
      layer.on = false;
      layer.focus = undefined;
      view.requestDraw();
    };
  }, [layer, view]);
  useEffect(() => {
    if (!layer || !view) return;
    layer.filter = filter;
    layer.player = player;
    layer.stamp = stamp;
    view.requestDraw();
  }, [layer, view, filter, player, stamp]);

  // 上の帯の高さは幅で 1〜2 段に変わるので、帯の下から置く (--res-top。縦のスマホは下の板なので使わない)
  const [top, setTop] = useState(56);
  useEffect(() => {
    const bar = document.querySelector('.topbar');
    if (!bar) return;
    const put = () => setTop(Math.round(bar.getBoundingClientRect().bottom) + 8);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(bar);
    return () => ro.disconnect();
  }, []);

  // stamp が変わったら作り直す (霧・持ち主は層の中で読む)
  const cells = useMemo(() => {
    if (!layer || !view) return [];
    layer.stamp = stamp;
    return layer.cellsNow(view);
  }, [layer, view, stamp]);
  const capital = countries.find((c) => c.id === player)?.capital;
  const from = useMemo(() => (view && capital !== undefined && capital >= 0 ? hexToColRow(view, capital) : undefined), [view, capital]);
  const cols = view?.atlas.width.cols ?? 0;
  const rows = useMemo(() => listDeposits(cells, filter, player, from, cols), [cells, filter, player, from, cols]);
  const counts = useMemo(() => countByKind(cells, player), [cells, player]);
  const nameOf = (id: number) => countries.find((c) => c.id === id)?.name ?? `国 ${id}`;
  const kindCount = (k: number) => {
    const c = counts[k];
    if (!c) return 0;
    return OWNERS.reduce((a, o) => a + (filter.owners.size && !filter.owners.has(o.key) ? 0 : c[o.key]), 0);
  };
  const ownerCount = (o: Owner) => (kind ? (counts[kind]?.[o] ?? 0) : DEPOSIT_KINDS.reduce((a, k) => a + (counts[k.kind]?.[o] ?? 0), 0));
  const total = DEPOSIT_KINDS.reduce((a, k) => a + kindCount(k.kind), 0);

  const toggleOwner = (o: Owner) =>
    setOwners((s) => {
      const n = new Set(s);
      if (n.has(o)) {
        if (n.size > 1) n.delete(o);
      } else n.add(o);
      return n;
    });

  const jump = (hex: number, col: number, row: number) => {
    if (!view || !layer) return;
    setPicked(hex);
    const cam = view.cam;
    view.focusCell(col, row, Math.max(cam.hexPx, 30));
    // 左の札に隠れないよう、札の幅の半分だけ右へずらす (PC・スマホの横)
    const card = document.querySelector('.res-card')?.getBoundingClientRect();
    const narrow = window.matchMedia(narrowQuery).matches;
    if (card && !narrow) {
      cam.cx -= card.width / 2 / cam.scale;
      cam.clamp();
    }
    if (narrow) setFolded(true);
    layer.focus = [col, row];
    view.requestDraw();
  };

  return (
    <section className={`res-card ${folded ? 'folded' : ''}`} aria-label="資源の場所" style={{ ['--res-top' as string]: `${top}px` }}>
      <header className="res-head">
        <h2>
          <Icon name="resource" size={18} /> 資源の場所
        </h2>
        <span className="res-total">{total} か所</span>
        <button className="res-fold" aria-expanded={!folded} onClick={() => setFolded((f) => !f)}>
          {folded ? '一覧' : 'たたむ'}
        </button>
        <button className="res-x" aria-label="資源の場所を閉じる" onClick={onClose}>
          ×
        </button>
      </header>
      {ledger && <StockList ledger={ledger} />}
      <div className="res-kinds" role="radiogroup" aria-label="資源の種類">
        <button role="radio" aria-checked={kind === 0} className={kind === 0 ? 'on' : ''} onClick={() => setKind(0)}>
          全部
        </button>
        {DEPOSIT_KINDS.map((k) => (
          <button key={k.kind} role="radio" aria-checked={kind === k.kind} className={kind === k.kind ? 'on' : ''} onClick={() => setKind(kind === k.kind ? 0 : k.kind)}>
            <i className="res-dot" style={{ background: css(k.color) }} />
            {k.name}
            <span className="res-n">{kindCount(k.kind)}</span>
          </button>
        ))}
      </div>
      {!folded && (
        <>
          <div className="res-owners" aria-label="誰の土地か">
            {OWNERS.map((o) => (
              <button key={o.key} aria-pressed={owners.has(o.key)} className={owners.has(o.key) ? 'on' : ''} onClick={() => toggleOwner(o.key)}>
                <i className={`res-ring ${o.key}`} />
                {o.name}
                <span className="res-n">{ownerCount(o.key)}</span>
              </button>
            ))}
          </div>
          <p className="res-note">
            {from ? '首都から近い順。' : ''}押すと地図がそこへ飛ぶ。霧の中の産地は出していない。
            {kind === LUMEN ? ' 光鉱の鉱山は「原子の研究」のあと。' : ''}
          </p>
          <ul className="res-list">
            {rows.slice(0, LIST_MAX).map((r) => (
              <li key={r.hex}>
                <button className={picked === r.hex ? 'on' : ''} onClick={() => jump(r.hex, r.col, r.row)}>
                  <i className={`res-dot big ${r.who}`} style={{ background: css(KIND_COLOR[r.kind]) }} />
                  <span className="res-what">
                    {KIND_NAME[r.kind]}
                    <small>{AMOUNT_NAME[r.amount]}</small>
                  </span>
                  <span className={`res-who ${r.who}`}>{ownerText(r, nameOf)}</span>
                  <span className="res-dist">{from ? `${r.dist} マス` : ''}</span>
                  {r.mined && <span className="res-mined">採掘中</span>}
                </button>
              </li>
            ))}
            {rows.length === 0 && <li className="res-empty">{cells.length ? 'この絞りに合う産地は見えていない' : '見えている産地はまだない (地図の区画が届くと出る)'}</li>}
            {rows.length > LIST_MAX && <li className="res-empty">ほか {rows.length - LIST_MAX} か所 (種類や持ち主で絞ると出る)</li>}
          </ul>
        </>
      )}
    </section>
  );
}

/** 自国の各資源: 残り (電力は足りている割合) と 1 日の増減。足りない物は赤 */
function StockList({ ledger }: { ledger: LedgerView }) {
  return (
    <div className="res-stock" aria-label="自国の資源">
      <span className="res-stock-title">自国の資源 (残り・1 日)</span>
      <ul>
        {RES_ORDER.map((k) => {
          const l = ledger.res[k];
          if (!l) return null;
          const net = netPerDay(l);
          return (
            <li key={k} className={isShort(k, l) ? 'short' : ''} title={RES_NAME[k]}>
              <ResIcon k={k} />
              <span className="res-stock-name">{RES_NAME[k]}</span>
              <span className="num res-stock-v">{k === 'power' ? `${Math.round(ledger.powerRatio / 10)}%` : shortNum(l.stock)}</span>
              <span className={`num res-stock-d ${net < 0 ? 'neg' : ''}`}>{k === 'power' ? '' : signed(net)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
