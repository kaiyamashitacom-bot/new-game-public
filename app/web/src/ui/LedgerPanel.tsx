// 国の帳簿 (STAGE2 S2-11): 上の帯の下の資源の列 (押すとパネル) と、帳簿のパネル (資源 10 種 + 弾薬、安定度・厭戦・兵員)。
import { EconomyLine } from './Stage5Host';
import { Fragment, useEffect, useState } from 'react';
import { IconLabel } from './Icon';
import { found, stage2Tables, unitDefs } from '@game/data';
import { AutoColonizeTab, type AutoCmd } from './AutoColonizeTab';
import { WmdBox } from './WmdBox';
import { AutoModelRow, NamesBox } from './RealmBits';
import { ResistCard } from './Stage6Bits';
import { jobLeftText } from './timeText';
import type { AwayStateView, BuildJobView, FacilityView, LedgerView, ResKey, UiCommand } from '../worker/protocol';
import { orderText } from './AwaySection';
import { formatDate } from './calendar';
import { BAR_RES_NARROW, BAR_RES_WIDE, GOV_NAME, govChangeDaysOf, govNote, isShort, netPerDay, RES_NAME, RES_ORDER, shortNum, signed } from './ledger';
import { bigNum } from './numText';

/** 資源の平らなアイコン (14px)。色と形だけ */
export function ResIcon({ k }: { k: ResKey }) {
  const c = ICON_COLOR[k];
  return (
    <svg className="res-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      {k === 'money' && <circle cx="7" cy="7" r="5.5" fill={c} />}
      {k === 'population' && (
        <>
          <circle cx="7" cy="4.5" r="2.5" fill={c} />
          <path d="M2 13c0-3 2.2-5 5-5s5 2 5 5z" fill={c} />
        </>
      )}
      {k === 'manpower' && <path d="M7 1l1.8 3.8 4.2.5-3.1 2.9.8 4.1L7 10.3 3.3 12.3l.8-4.1L1 5.3l4.2-.5z" fill={c} />}
      {k === 'food' && <path d="M7 1c2.5 2 3.5 4 3.5 6.5S9 13 7 13s-3.5-3-3.5-5.5S4.5 3 7 1z" fill={c} />}
      {k === 'iron' && <path d="M1 10l2.5-5h7L13 10z" fill={c} />}
      {k === 'coal' && <path d="M2 9l3-5 4 1 3 4-3 3H5z" fill={c} />}
      {k === 'oil' && <path d="M7 1c2.5 4 4 6 4 8a4 4 0 0 1-8 0c0-2 1.5-4 4-8z" fill={c} />}
      {k === 'rubber' && <circle cx="7" cy="7" r="5" fill="none" stroke={c} strokeWidth="2.5" />}
      {k === 'aluminium' && <rect x="2" y="4" width="10" height="6" rx="1" fill={c} />}
      {k === 'power' && <path d="M8 1L3 8h3.5L5.5 13 11 6H7.5z" fill={c} />}
      {k === 'ammo' && <path d="M5 13V5.5C5 3.5 6 2 7 1c1 1 2 2.5 2 4.5V13z" fill={c} />}
      {k === 'lumen' && <path d="M7 1l4.5 5L7 13 2.5 6z" fill={c} />}
    </svg>
  );
}

const ICON_COLOR: Record<ResKey, string> = {
  money: '#d9b25a',
  population: '#b9c3cc',
  manpower: '#a3b08a',
  food: '#9bc26b',
  iron: '#9aa7b4',
  coal: '#6b7178',
  oil: '#5a6f8a',
  rubber: '#8a7a5a',
  aluminium: '#c7ced6',
  power: '#e8d36a',
  ammo: '#c98a3a',
  lumen: '#8fd8c8',
};

type StripProps = { ledger: LedgerView; narrow: boolean; onOpen: () => void; open: boolean };

/** 上の帯の下の資源の列。押すと帳簿のパネル */
export function ResStrip({ ledger, narrow, onOpen, open }: StripProps) {
  const keys = narrow ? BAR_RES_NARROW : BAR_RES_WIDE;
  const debtOver = ledger.debt > ledger.debtCap;
  return (
    <button className={`res-strip ${open ? 'on' : ''}`} aria-pressed={open} onClick={onOpen} aria-label="国の帳簿を開く">
      {keys.map((k) => {
        const l = ledger.res[k];
        const short = isShort(k, l) || (k === 'money' && debtOver);
        const net = netPerDay(l);
        return (
          <span key={k} className={`res-item ${short ? 'short' : ''}`} title={RES_NAME[k]}>
            <ResIcon k={k} />
            <span className="num">{k === 'power' ? `${Math.round(ledger.powerRatio / 10)}%` : shortNum(l.stock)}</span>
            {k !== 'power' && <span className={`num delta ${net < 0 ? 'neg' : ''}`}>{signed(net)}</span>}
          </span>
        );
      })}
    </button>
  );
}

export type ProdJob = { id: number; unitKey: string; model?: string; modelName?: string; count: number; done: number; permille: number; spawnAt?: number; spawnName?: string };
export type SpawnSite = { hex: number; name: string };
export type ProdEstimate = { key: string; model?: string; name?: string; domain?: string; days: number; cost: Record<string, number>; manpower: number };

type PanelProps = {
  /** 見出しのすぐ下に出す 1 行 (国の歩み。S5-01) */
  topLine?: React.ReactNode;
  ledger: LedgerView;
  countryName?: string;
  onClose: () => void;
  /** 生産の列 (S2-13) */
  prod?: ProdJob[];
  estimates?: ProdEstimate[];
  onQueue?: (unitKey: string, count: number, model?: string) => void;
  onEditProd?: (jobId: number, op: 'remove' | 'up' | 'down') => void;
  /** 政変 (S2-16) */
  onChangeGov?: (gov: string) => void;
  /** 世界の緊張度 0〜100000 */
  tension?: number;
  /** 生産のタブを開いたとき (見積もりを聞く) */
  onOpenProd?: () => void;
  /** 作った部隊の出る場所 (23:19 setSpawn)。sites = いま出せる自国の都市・町 */
  spawn?: { sites: SpawnSite[]; defaultSpawn?: number };
  onSpawn?: (item: number | 'default', hex: number) => void;
  /** 建設の列 (S2-32・S2-33): 急ぎに上げる・取りやめ・地図でその場所へ */
  jobs?: BuildJobView[];
  onRush?: (jobId: number) => void;
  onCancelJob?: (jobId: number) => void;
  onJumpHex?: (hex: number) => void;
  /** 留守の指示の 1 枚 (段階 3a S3-08) */
  away?: AwayStateView;
  onAwayPolicy?: (p: AwayStateView['policy']) => void;
  onAutoReply?: (rules: AwayStateView['autoReply']) => void;
  onDisbandArmy?: (army: number) => void;
  /** 開発用「留守のふり」(setAway。開発用の組み立てだけ) */
  onDevAway?: (on: boolean) => void;
  /** 自動の開拓 (S2-35)。tab = はじめに開くタブ、onTab = タブを変えたとき (地図の印を出すため) */
  onAuto?: (c: AutoCmd) => void;
  onPickMark?: () => void;
  pickingMark?: boolean;
  tab?: LedgerTab;
  onTab?: (t: LedgerTab) => void;
  /** 灰燼弾を作る・解体する (S2-29) */
  onWmd?: (op: 'build' | 'dismantle', heavy?: boolean) => void;
  /** 資源を売る (sellResource、11/13 Q34 = A)。amount は画面の単位 */
  onSell?: (res: ResKey, amount: number) => void;
  /** 国名・首都名の変更・生産の型の自動の切り替え (11/16、realm.ts の命令) */
  onCmd?: (cmd: UiCommand) => void;
  /** 世界遺産の一覧を開く (S5-08。本物の地図のときだけ) */
  onHeritage?: () => void;
};
export type LedgerTab = 'ledger' | 'prod' | 'build' | 'gov' | 'away' | 'auto';

/** 帳簿のパネル */
export function LedgerPanel({ topLine, ledger, countryName, onClose, prod, estimates, onQueue, onEditProd, onChangeGov, tension, onOpenProd, jobs, onRush, onCancelJob, onJumpHex, spawn, onSpawn, away, onAwayPolicy, onAutoReply, onDisbandArmy, onDevAway, onAuto, onPickMark, pickingMark, tab: tab0, onTab, onWmd, onSell, onCmd, onHeritage }: PanelProps) {
  const [selling, setSelling] = useState<ResKey | null>(null);
  const debtOver = ledger.debt > ledger.debtCap;
  const [tab, setTab0] = useState<LedgerTab>(tab0 ?? 'ledger');
  const setTab = (t: LedgerTab) => {
    setTab0(t);
    onTab?.(t);
  };
  useEffect(() => {
    if (tab0) setTab0(tab0);
  }, [tab0]);
  return (
    <section className="panel ledger-panel" aria-label="国の帳簿">
      <header className="panel-head">
        <h2>{countryName ?? '国'}の帳簿</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      {topLine}
      {onCmd && <ResistCard resist={ledger.resist} onCmd={onCmd} />}
      <div className="seg ic-compact" role="group" aria-label="国の帳簿の種類">
        <button className={tab === 'ledger' ? 'on' : ''} aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')} title="帳簿" data-tip="帳簿">
          <IconLabel name="ledger">帳簿</IconLabel>
        </button>
        <button
          className={tab === 'prod' ? 'on' : ''}
          aria-pressed={tab === 'prod'}
          onClick={() => {
            setTab('prod');
            onOpenProd?.();
          }}
          title="生産"
          data-tip="生産"
        >
          <IconLabel name="production">生産</IconLabel>
        </button>
        <button className={tab === 'build' ? 'on' : ''} aria-pressed={tab === 'build'} onClick={() => setTab('build')} title="建設" data-tip="建設">
          <IconLabel name="build">建設</IconLabel>
          {jobs?.length ? ` ${jobs.length}` : ''}
        </button>
        <button className={tab === 'gov' ? 'on' : ''} aria-pressed={tab === 'gov'} onClick={() => setTab('gov')} title="政治" data-tip="政治">
          <IconLabel name="gov">政治</IconLabel>
        </button>
        {away && (
          <button className={tab === 'away' ? 'on' : ''} aria-pressed={tab === 'away'} onClick={() => setTab('away')} title="留守" data-tip="留守">
            <IconLabel name="away">留守</IconLabel>
          </button>
        )}
        {ledger.auto && onAuto && (
          <button className={tab === 'auto' ? 'on' : ''} aria-pressed={tab === 'auto'} onClick={() => setTab('auto')} title="開拓" data-tip="開拓">
            <IconLabel name="auto">開拓</IconLabel>
          </button>
        )}
      </div>
      {tab === 'auto' && ledger.auto && onAuto && <AutoColonizeTab auto={ledger.auto} onSet={onAuto} onPickMark={() => onPickMark?.()} picking={!!pickingMark} onJump={onJumpHex} />}
      {tab === 'away' && away && <AwayTab away={away} onPolicy={onAwayPolicy} onAutoReply={onAutoReply} onDisband={onDisbandArmy} onDevAway={onDevAway} />}
      {tab === 'build' && <BuildTab jobs={jobs ?? []} workshops={ledger.workshops} onRush={onRush} onCancel={onCancelJob} onJump={onJumpHex} />}
      {tab === 'prod' && <ProdTab prod={prod ?? []} estimates={estimates} onQueue={onQueue} onEdit={onEditProd} spawn={spawn} onSpawn={onSpawn} autoModel={ledger.autoModel} onAutoModel={onCmd && ((on) => onCmd({ kind: 'setAutoModel', on }))} />}
      {tab === 'gov' && <GovTab ledger={ledger} tension={tension} onChangeGov={onChangeGov} />}
      {tab === 'gov' && onCmd && ledger.name !== undefined && (
        <NamesBox
          name={ledger.name}
          color={ledger.color ?? 0}
          capitalName={ledger.capitalName ?? ''}
          onRenameCountry={(name, color) => onCmd({ kind: 'renameCountry', name, color })}
          onRenameCapital={(name) => onCmd({ kind: 'renameCapital', name })}
        />
      )}
      {tab === 'ledger' && (
        <>
      <EconomyLine />
      <table className="unit-table ledger-table">
        <thead>
          <tr>
            <th>資源</th>
            <th className="num">残り</th>
            <th className="num">入る</th>
            <th className="num">出る</th>
            <th className="num">1 日</th>
          </tr>
        </thead>
        <tbody>
          {RES_ORDER.map((k) => {
            const l = ledger.res[k];
            const short = isShort(k, l);
            const net = netPerDay(l);
            const canSell = !!onSell && !!l.sellPrice;
            return (
              <Fragment key={k}>
              <tr className={short ? 'short' : ''}>
                <td>
                  <span className="res-name">
                    <ResIcon k={k} />
                    {RES_NAME[k]}
                  </span>
                  {canSell && (
                    <button
                      className={`sell-btn ${selling === k ? 'on' : ''}`}
                      aria-expanded={selling === k}
                      onClick={() => setSelling((s) => (s === k ? null : k))}
                    >
                      売る
                    </button>
                  )}
                  {!!l.wasted && !!l.sellPrice && (
                    <span className="muted small sold-note">あふれた分を売った +{shortNum(Math.floor((l.wasted * l.sellPrice) / 1000))}</span>
                  )}
                </td>
                <td className="num">
                  {k === 'power' ? '—' : shortNum(l.stock)}
                  {l.cap !== undefined && <span className="muted small"> / {shortNum(l.cap)}</span>}
                </td>
                <td className="num">{shortNum(l.inPerDay)}</td>
                <td className="num">{shortNum(l.outPerDay)}</td>
                <td className={`num ${net < 0 ? 'neg' : ''}`}>{signed(net)}</td>
              </tr>
              {canSell && selling === k && (
                <tr className="sell-row">
                  <td colSpan={5}>
                    <SellBox
                      name={RES_NAME[k]}
                      left={l.sellLeft ?? 0}
                      price={l.sellPrice ?? 0}
                      onSell={(n) => {
                        onSell?.(k, n);
                        setSelling(null);
                      }}
                      onCancel={() => setSelling(null)}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <dl className="ledger-kv">
        <dt>電力の足り具合</dt>
        <dd className={`num ${ledger.powerRatio < 1000 ? 'neg' : ''}`}>{Math.round(ledger.powerRatio / 10)}% (工場の働き)</dd>
        <dt>借金</dt>
        <dd className={`num ${debtOver ? 'neg' : ''}`}>
          {shortNum(ledger.debt)} / 上限 {shortNum(ledger.debtCap)}
          {debtOver && ' (上限を超えた。新しい生産・建設・研究は止まる)'}
        </dd>
        <dt>兵員</dt>
        <dd className="num">
          {shortNum(ledger.res.manpower.stock)} / {shortNum(ledger.manpowerCap)}
        </dd>
        <dt>安定度</dt>
        <dd className={`num ${ledger.stability < 20 ? 'neg' : ''}`}>{ledger.stability}</dd>
        <dt>厭戦</dt>
        <dd className="num">{ledger.warWeariness}</dd>
        <dt>政治</dt>
        <dd>{GOV_NAME[ledger.gov] ?? ledger.gov}</dd>
        {onHeritage && (
          <>
            <dt>自国の世界遺産</dt>
            <dd>
              <span className="num">{ledger.heritage ?? 0}</span>{' '}
              <button className="small-btn" onClick={onHeritage}>
                世界遺産の一覧
              </button>
            </dd>
          </>
        )}
        {ledger.walkClaim && (
          <>
            <dt>きょう部隊で取った空き地</dt>
            <dd className="num">
              {ledger.walkClaim.count} / {ledger.walkClaim.cap} マス
            </dd>
          </>
        )}
        {ledger.exclave && ledger.exclave.length > 0 && (
          <>
            <dt>
              飛び地<span className="amber"> !</span>
            </dt>
            <dd>
              {ledger.exclave.length} マス <span className="small muted">(本土とつながっていない。人口・食料・建物の働きが半分、補給が届きにくい。地図の琥珀のふち。飛び地と本土の両方に港か空港を建てると本土扱い)</span>
            </dd>
          </>
        )}
        {ledger.army && (
          <>
            <dt>
              部隊の維持
              {ledger.army.paid < 1000 && <span className="red-bang" title="払えないと結束・兵力が毎日減り、戻らない">!</span>}
            </dt>
            <dd className={`num ${ledger.army.paid < 1000 ? 'neg' : ''}`}>
              {ledger.army.units} 部隊・お金 {bigNum(ledger.army.upkeep)}/日
              {ledger.army.paid < 1000 && ` (払えた ${Math.round(ledger.army.paid / 10)}%)`}
              {ledger.army.lowDays > 0 && <span className="small"> 半分未満が {ledger.army.lowDays} 日 (30 日で解散が始まる)</span>}
            </dd>
          </>
        )}
        {ledger.labs && <FacilityRow label="研究所" what="研究の速さ" f={ledger.labs} />}
        {ledger.workshops && <FacilityRow label="作業所" what="建設の速さ" f={ledger.workshops} />}
      </dl>
      <p className="muted small">1 日の増減は前の日の計算。足りないものは赤。</p>
      {ledger.wmd && onWmd && <WmdBox wmd={ledger.wmd} onBuild={(heavy) => onWmd('build', heavy)} onDismantle={(heavy) => onWmd('dismantle', heavy)} />}
        </>
      )}
    </section>
  );
}

const POLICY: { p: AwayStateView['policy']; name: string; note: string }[] = [
  { p: 'defend', name: '守り', note: '列が空になったら守りの部隊と防御物' },
  { p: 'expand', name: '広げる', note: '開拓と町' },
  { p: 'economy', name: '経済', note: '工場・発電所・鉱山' },
];
const ANSWER = { accept: '受ける', reject: '断る', hold: '保留' } as const;

/** 留守の指示の 1 枚 (S3-08): 方針・講和の申し入れへの自動の答え・軍の一覧・留守の報告 */
/** 留守の指示の外交の自動の答え (sim の autoReply の kind = 提案のひな形の key・allyCall・council) */
const AUTO_KINDS: { kind: string; name: string; labels?: Record<'accept' | 'reject' | 'hold', string> }[] = [
  { kind: 'allyCall', name: '同盟の参戦', labels: { accept: '参戦する', reject: 'しない', hold: '保留' } },
  { kind: 'alliance', name: '同盟の提案' },
  { kind: 'nonAggression', name: '不可侵条約' },
  { kind: 'passage', name: '通行権' },
  { kind: 'trade', name: '貿易' },
  { kind: 'tech', name: '技術の譲り渡し' },
  { kind: 'blueprint', name: '図面の売り買い' },
  { kind: 'council', name: '協約連盟の票', labels: { accept: '賛成', reject: '反対', hold: '棄権' } },
];

function AwayTab({ away, onPolicy, onAutoReply, onDisband, onDevAway }: { away: AwayStateView; onPolicy?: (p: AwayStateView['policy']) => void; onAutoReply?: (r: AwayStateView['autoReply']) => void; onDisband?: (a: number) => void; onDevAway?: (on: boolean) => void }) {
  const ai = away.autoReply.find((r) => r.kind === 'peace' && r.when?.some((w) => w.fromAI))?.answer ?? 'hold';
  const human = away.autoReply.find((r) => r.kind === 'peace' && !r.when?.length)?.answer ?? 'hold';
  // 講和のほかの決まり (外交の提案・同盟の参戦・会議) は残したまま書きかえる
  const setPeace = (fromAI: 'accept' | 'reject' | 'hold', other: 'accept' | 'reject' | 'hold') =>
    onAutoReply?.([
      ...away.autoReply.filter((r) => r.kind !== 'peace'),
      { kind: 'peace', when: [{ fromAI: true }], answer: fromAI },
      { kind: 'peace', answer: other },
    ]);
  const ruleOf = (kind: string) => away.autoReply.find((r) => r.kind === kind && !r.when?.length)?.answer ?? 'hold';
  const setRule = (kind: string, answer: 'accept' | 'reject' | 'hold') => onAutoReply?.([...away.autoReply.filter((r) => r.kind !== kind), { kind, answer }]);
  const empty = away.armies.filter((a) => !a.away).length;
  return (
    <div className="away-tab">
      <p className="small">
        {away.away ? <span className="amber">いま交代中 (留守の指示とコンピューターの守りで動いている)</span> : <span className="muted">いまは遊んでいる。画面を閉じて 5 分たつと交代中になる</span>}
      </p>
      {empty > 0 && <p className="small amber">留守の指示が空の軍が {empty} つあります</p>}
      <h3>列が空になったときの方針</h3>
      <div className="seg" role="radiogroup" aria-label="留守の方針">
        {POLICY.map((x) => (
          <button key={x.p} role="radio" aria-checked={away.policy === x.p} className={away.policy === x.p ? 'on' : ''} title={x.note} onClick={() => onPolicy?.(x.p)}>
            {x.name}
          </button>
        ))}
      </div>
      <h3>講和の申し入れへの答え</h3>
      {(['ai', 'human'] as const).map((who) => (
        <div key={who} className="reply-row">
          <span className="small">{who === 'ai' ? 'コンピューターの国から' : '人の国から'}</span>
          <div className="seg" role="radiogroup" aria-label={`${who === 'ai' ? 'コンピューター' : '人'}の国からの講和`}>
            {(['accept', 'reject', 'hold'] as const).map((a) => {
              const cur = who === 'ai' ? ai : human;
              return (
                <button key={a} role="radio" aria-checked={cur === a} className={cur === a ? 'on' : ''} onClick={() => (who === 'ai' ? setPeace(a, human) : setPeace(ai, a))}>
                  {ANSWER[a]}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <h3>外交の提案への答え (段階 4)</h3>
      <p className="small muted">返事の期限 (ゲーム 2 か月) までに答えなかった提案に使う。「保留」は断る扱い。同盟の参戦は選ばないと約束を破った扱い</p>
      {AUTO_KINDS.map((k) => (
        <div key={k.kind} className="reply-row">
          <span className="small">{k.name}</span>
          <div className="seg" role="radiogroup" aria-label={`${k.name}への答え`}>
            {(['accept', 'reject', 'hold'] as const).map((a) => (
              <button key={a} role="radio" aria-checked={ruleOf(k.kind) === a} className={ruleOf(k.kind) === a ? 'on' : ''} onClick={() => setRule(k.kind, a)}>
                {k.labels?.[a] ?? ANSWER[a]}
              </button>
            ))}
          </div>
        </div>
      ))}
      <h3>軍 {away.armies.length} / 10</h3>
      {away.armies.length === 0 && <p className="muted small">部隊を選んで「軍にする」で作る。</p>}
      <ul className="army-list">
        {away.armies.map((a) => (
          <li key={a.id}>
            <span>
              <b>{a.name}</b> <span className="muted small">{a.units.length} 部隊</span>
              <span className={`small ${a.away ? '' : 'amber'}`}> {orderText(a.away)}</span>
            </span>
            {onDisband && (
              <button className="small-btn" onClick={() => onDisband(a.id)}>
                解く
              </button>
            )}
          </li>
        ))}
      </ul>
      <h3>留守の報告</h3>
      {away.report.length === 0 ? (
        <p className="muted small">まだない</p>
      ) : (
        <ul className="away-report">
          {[...away.report].reverse().slice(0, 30).map((r, i) => (
            <li key={`${r.tick}-${i}`} className="small">
              <span className="muted">{formatDate(r.tick, false)}</span> {r.text}
            </li>
          ))}
        </ul>
      )}
      {onDevAway && (
        <div className="btn-row">
          <button onClick={() => onDevAway(!away.away)}>{away.away ? '開発: 留守のふりをやめる' : '開発: 留守のふり'}</button>
        </div>
      )}
    </div>
  );
}

const mulText = (m: number) => `×${(m / 1000).toFixed(2)}`;
/** 研究所・作業所の 1 行 (設計部 22:46・23:05): 「研究所 5 (研究の速さ ×2.49)」「次の 1 つ: ×2.98・維持 +お金 120・電力 30/日」。数える数が持っている数より少ない (壊れ・維持が払えない) ときは琥珀の ! */
/** 資源を売る (11/13 Q34 = A): 量を選ぶ → 1 回確かめて売る。値段は 1 あたり price ÷ 1000 のお金 */
function SellBox({ name, left, price, onSell, onCancel }: { name: string; left: number; price: number; onSell: (n: number) => void; onCancel: () => void }) {
  const [n, setN] = useState(() => Math.min(left, Math.max(1, Math.floor(left / 2))));
  const [ask, setAsk] = useState(false);
  const amt = Math.max(0, Math.min(left, Math.floor(n)));
  const money = Math.floor((amt * price) / 1000);
  if (left <= 0)
    return (
      <div className="sell-box">
        <p className="muted small">きょうはもう売れません (1 日に倉庫の上限の 10% まで・在庫の分まで)。</p>
        <button onClick={onCancel}>閉じる</button>
      </div>
    );
  return (
    <div className="sell-box">
      <p className="small">
        {name}を売る — 1 あたり {price / 1000} のお金。きょう売れるのはあと {shortNum(left)}
      </p>
      <div className="sell-pick">
        <input
          type="range"
          min={1}
          max={left}
          value={amt}
          aria-label={`${name}の売る量`}
          onChange={(e) => {
            setN(Number(e.target.value));
            setAsk(false);
          }}
        />
        <span className="num">{shortNum(amt)}</span>
      </div>
      <div className="sell-quick">
        {[
          ['1/4', Math.max(1, Math.floor(left / 4))],
          ['半分', Math.max(1, Math.floor(left / 2))],
          ['全部', left],
        ].map(([label, v]) => (
          <button
            key={label as string}
            onClick={() => {
              setN(v as number);
              setAsk(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {!ask ? (
        <div className="sell-actions">
          <button className="primary" disabled={amt <= 0} onClick={() => setAsk(true)}>
            売る (+{shortNum(money)})
          </button>
          <button onClick={onCancel}>やめる</button>
        </div>
      ) : (
        <div className="sell-actions">
          <span className="small">
            {name} {shortNum(amt)} を売って、お金 +{shortNum(money)}。よいですか
          </span>
          <button className="primary" onClick={() => onSell(amt)}>
            売る
          </button>
          <button onClick={() => setAsk(false)}>戻る</button>
        </div>
      )}
    </div>
  );
}

function FacilityRow({ label, what, f }: { label: string; what: string; f: FacilityView }) {
  const short = f.count < f.n;
  return (
    <>
      <dt>
        {label}
        {short && (
          <span className="amber-bang" title="壊れているか、維持が払えず数に入っていない">
            !
          </span>
        )}
      </dt>
      <dd>
        <span className="num">
          {f.n}
          {short ? ` (働く ${f.count})` : ''} ({what} {mulText(f.mul)})
        </span>
        <span className="muted small fac-next">
          次の 1 つ: {mulText(f.nextMul)}・維持 +お金 {f.nextUpkeep.money}・電力 {f.nextUpkeep.power}/日
        </span>
      </dd>
    </>
  );
}

const B_NAME: Record<string, string> = Object.fromEntries(stage2Tables.buildings.map((b) => [b.key, b.name]));
const F_NAME: Record<string, string> = Object.fromEntries(stage2Tables.forts.map((f) => [f.key, f.name]));
const PACE_NAME = { rush: '急ぎ', normal: 'ふつう', slow: 'ゆっくり' } as const;
function jobName(j: BuildJobView): string {
  if (j.what === 'edge') return j.key === 'rail' ? '鉄道' : j.key === 'railRaze' ? '鉄道の破壊' : j.key === 'railFix' ? '鉄道の修理' : '道路';
  if (j.what === 'repair') return `${B_NAME[j.key] ?? j.key}の修理`;
  if (j.what === 'colonize') return '開拓';
  if (j.what === 'convert') return j.key === 'gate' ? '城門への作りかえ' : '壁への作りかえ';
  return (j.what === 'fort' ? F_NAME[j.key] : B_NAME[j.key]) ?? j.key;
}

/** 建設の列 (S2-32・S2-33): 進み・工期・お金待ち / 枠待ち・急ぎに上げる・取りやめ。一括の束はまとめて 1 行 */
/** 資源の合計 (束の全部) を「お金 120・鉄 30」に */
function sumText(list: (Record<string, number> | null | undefined)[]): string {
  const t: Record<string, number> = {};
  for (const c of list) for (const [k, v] of Object.entries(c ?? {})) t[k] = (t[k] ?? 0) + v;
  const parts = Object.entries(t)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${RES_NAME[k as ResKey] ?? k} ${bigNum(v)}`);
  return parts.length ? parts.join('・') : 'なし';
}

function BuildTab({ jobs, workshops, onRush, onCancel, onJump }: { jobs: BuildJobView[]; workshops?: FacilityView; onRush?: (id: number) => void; onCancel?: (id: number) => void; onJump?: (hex: number) => void }) {
  const [confirm, setConfirm] = useState<number | undefined>();
  // 一括の束はまとめる (同じ batch)。束の行の操作は束の 1 つ目に
  const rows: { head: BuildJobView; all: BuildJobView[] }[] = [];
  for (const j of jobs) {
    const r = j.batch !== undefined ? rows.find((x) => x.head.batch === j.batch) : undefined;
    if (r) r.all.push(j);
    else rows.push({ head: j, all: [j] });
  }
  return (
    <div className="build-tab">
      {workshops && (
        <p className="muted small">
          作業所 {workshops.count} (建設の速さ {mulText(workshops.mul)})
        </p>
      )}
      {rows.length === 0 && <p className="muted small">建設中の物はない。マスを押して建てる。</p>}
      <ul className="job-rows">
        {rows.map(({ head: j, all }) => {
          const prog = Math.round(all.reduce((a, x) => a + (x.progress ?? 0), 0) / all.length / 10);
          const waiting = all.filter((x) => x.waiting).length;
          const blocked = all.some((x) => x.blocked);
          const days = Math.max(...all.map((x) => x.daysLeft));
          return (
            <li key={j.id}>
              <button className="job-name" onClick={() => onJump?.(j.hex)} title="地図でその場所へ">
                <b>
                  {jobName(j)}
                  {all.length > 1 ? ` × ${all.length}` : ''}
                </b>
                <span className="muted small">
                  {PACE_NAME[j.pace ?? 'normal']}・{waiting === all.length ? `${days} 日かかる (始まるのを待っている)` : jobLeftText(days)}{waiting ? (j.waiting && all.length === 1 ? '・順番待ち (お金か枠)' : `・順番待ち ${waiting}`) : ''}
                  {blocked && <span className="warn">・敵に支配されたマスがある</span>}
                  {j.pace !== 'rush' && j.rush && <span>・{sumText(all.map((x) => x.rush)) === 'なし' ? '急ぎの差額なし (まだ始まっていない)' : `急ぎに +${sumText(all.map((x) => x.rush))}`}</span>}
                </span>
              </button>
              <span className="bar job-bar" aria-label={`進み ${prog}%`}>
                <span style={{ width: `${prog}%` }} />
              </span>
              <span className="job-ops">
                {onRush && j.pace !== 'rush' && j.what !== 'colonize' && j.rush !== null && (
                  <button className="small-btn" onClick={() => all.forEach((x) => onRush(x.id))} title={`急ぎに上げる: ${sumText(all.map((x) => x.rush))}`}>
                    急ぎに
                  </button>
                )}
                {onCancel && (
                  <button className="small-btn" onClick={() => setConfirm(j.id)}>
                    取りやめ
                  </button>
                )}
              </span>
              {confirm === j.id && (
                <div className="confirm-inline" role="alertdialog" aria-label="取りやめの確認">
                  <p className="small">
                    {jobName(j)}
                    {all.length > 1 ? ` (${all.length} マス)` : ''}を取りやめる。戻る: {sumText(all.map((x) => x.refund))}
                  </p>
                  <div className="btn-row">
                    <button onClick={() => setConfirm(undefined)}>やめる</button>
                    <button
                      className="danger-btn"
                      onClick={() => {
                        all.forEach((x) => onCancel?.(x.id));
                        setConfirm(undefined);
                      }}
                    >
                      取りやめる
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 出す場所の選び (いま出せる都市・町だけ。選ばなければ placeholder の所) */
function SpawnSelect({ sites, value, placeholder = '首都', onChange }: { sites: SpawnSite[]; value?: number; placeholder?: string; onChange: (hex: number) => void }) {
  const has = value !== undefined && sites.some((x) => x.hex === value);
  return (
    <select className="spawn-select" value={has ? value : ''} aria-label="出す場所" onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))}>
      <option value="">{placeholder}</option>
      {sites.map((x) => (
        <option key={x.hex} value={x.hex}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

const UNIT_NAME: Record<string, string> = Object.fromEntries(unitDefs.map((d) => [d.key, d.name]));

/** 生産の列 (S2-13): 国に 1 本。足す・並べ替える・取り消す。日数は sim の productionEstimate */
export function ProdTab({ prod, estimates, onQueue, onEdit, spawn, onSpawn, autoModel, onAutoModel }: { prod: ProdJob[]; estimates?: ProdEstimate[]; onQueue?: (k: string, n: number, model?: string) => void; onEdit?: (id: number, op: 'remove' | 'up' | 'down') => void; spawn?: { sites: SpawnSite[]; defaultSpawn?: number }; onSpawn?: (item: number | 'default', hex: number) => void; /** 生産の型の自動の切り替え (11/16) */ autoModel?: boolean; onAutoModel?: (on: boolean) => void }) {
  const sites = spawn?.sites ?? [];
  const ok = (h?: number) => h !== undefined && sites.some((x) => x.hex === h);
  return (
    <div className="prod-tab">
      <h3>生産の列</h3>
      {onAutoModel && <AutoModelRow on={autoModel !== false} onSet={onAutoModel} />}
      {onSpawn && sites.length > 0 && (
        <label className="spawn-row">
          <span className="muted small">いつもの出す場所</span>
          <SpawnSelect sites={sites} value={spawn?.defaultSpawn} onChange={(h) => onSpawn('default', h)} />
          {spawn?.defaultSpawn !== undefined && !ok(spawn.defaultSpawn) && <span className="amber small">使えない → 首都に出ます</span>}
        </label>
      )}
      {prod.length === 0 ? (
        <p className="muted small">列は空。下から足す。</p>
      ) : (
        <ol className="prod-list">
          {prod.map((j, i) => (
            <li key={j.id}>
              <span className="prod-name">
                {j.modelName ?? UNIT_NAME[j.unitKey] ?? j.unitKey} <span className="muted small num">{j.done} / {j.count}</span>
                {onSpawn && sites.length > 0 && (
                  <span className={`spawn-tag ${j.spawnAt !== undefined && !ok(j.spawnAt) ? 'amber' : ''}`}>
                    →{' '}
                    <SpawnSelect sites={sites} value={j.spawnAt} placeholder={spawn?.defaultSpawn !== undefined && ok(spawn.defaultSpawn) ? 'いつもの所' : '首都'} onChange={(h) => onSpawn(j.id, h)} />
                    {j.spawnAt !== undefined && !ok(j.spawnAt) && <span className="small"> 使えない → 首都に出ます</span>}
                  </span>
                )}
              </span>
              <span className="bar">
                <span style={{ width: `${Math.min(100, j.permille / 10)}%`, background: 'var(--accent)' }} />
              </span>
              {onEdit && (
                <span className="prod-ops">
                  <button className="small-btn" disabled={i === 0} onClick={() => onEdit(j.id, 'up')} aria-label="上へ">
                    ↑
                  </button>
                  <button className="small-btn" disabled={i === prod.length - 1} onClick={() => onEdit(j.id, 'down')} aria-label="下へ">
                    ↓
                  </button>
                  <button className="small-btn" onClick={() => onEdit(j.id, 'remove')} aria-label="取り消す">
                    ×
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      <h3>列に足す</h3>
      {!estimates ? (
        <p className="muted small">調べている…</p>
      ) : (
        <>
          {DOMAINS.filter(([d]) => estimates.some((e) => (e.domain ?? 'land') === d)).map(([d, label]) => (
            <div key={d}>
              <h4 className="small muted prod-domain">{label}</h4>
              <ul className="build-list">
                {estimates
                  .filter((e) => (e.domain ?? 'land') === d)
                  .map((e) => (
                    <li key={`${e.key}/${e.model ?? ''}`}>
                      <button disabled={!onQueue} onClick={() => onQueue?.(e.key, 1, e.model)}>
                        <b>
                          {e.name ?? UNIT_NAME[e.key] ?? e.key}
                          {e.model?.startsWith('d') && <span className="chip small"> 自分の設計</span>}
                        </b>
                        <span className="muted small">
                          {e.days < 0 ? '生産点がない (軍需工場と電力。建国の日は次の日から)' : `1 ${d === 'stock' ? '発' : '部隊'} 約 ${e.days} 日`}
                          {Object.entries(e.cost)
                            .filter(([, v]) => v > 0)
                            .map(([k, v]) => `・${RES_NAME[k as ResKey] ?? k} ${v}`)
                            .join('')}
                          {e.manpower ? `・兵員 ${shortNum(e.manpower)}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          <p className="muted small">海の部隊は造船所のある所に、誘導弾は 1 発ずつ在庫に入る。研究で開くと型が増える。</p>
        </>
      )}
    </div>
  );
}

const DOMAINS: [string, string][] = [['land', '陸'], ['sea', '海 (造船所)'], ['air', '空 (空港)'], ['stock', '在庫 (誘導弾・衛星)']];

/** 政治 (S2-16): 政治の仕組み・安定度・厭戦・世界の緊張度・政変 (確認つき) */
function GovTab({ ledger, tension, onChangeGov }: { ledger: LedgerView; tension?: number; onChangeGov?: (g: string) => void }) {
  const [to, setTo] = useState<string | undefined>();
  const busy = !!ledger.govChange;
  return (
    <div className="gov-tab">
      <dl className="ledger-kv">
        <dt>政治</dt>
        <dd>
          {GOV_NAME[ledger.gov] ?? ledger.gov}
          {ledger.govChange && (
            <span className="muted small">
              {' '}
              → {GOV_NAME[ledger.govChange.to] ?? ledger.govChange.to} (政変 残り {ledger.govChange.daysLeft} 日)
            </span>
          )}
        </dd>
        <dt>安定度</dt>
        <dd className={`num ${ledger.stability < 20 ? 'neg' : ''}`}>{ledger.stability}{ledger.stability < 20 ? ' (反乱のおそれ)' : ''}</dd>
        <dt>厭戦</dt>
        <dd className="num">{ledger.warWeariness}</dd>
        {tension !== undefined && (
          <>
            <dt>世界の緊張度</dt>
            <dd className="num">{Math.round(tension / 1000)}</dd>
          </>
        )}
      </dl>
      {onChangeGov && (
        <>
          <h3>政変</h3>
          <p className="muted small">90 日かけて移る (連邦制へ・連邦制からは 135 日)。すぐに安定度 −30、その間 生産 −20%。</p>
          <div className="gov-list">
            {found.govs
              .filter((g) => g !== ledger.gov)
              .map((g) => (
                <button key={g} className={`gov ${to === g ? 'on' : ''}`} disabled={busy} onClick={() => setTo(g)}>
                  <b>{GOV_NAME[g] ?? g}</b>
                  <span className="muted small">{govNote(g)}</span>
                </button>
              ))}
          </div>
          {to && !busy && (
            <div className="confirm-inline" role="alertdialog" aria-label="政変の確認">
              <p>
                {GOV_NAME[to] ?? to}へ政変を起こす ({govChangeDaysOf(ledger.gov, to)} 日)。
              </p>
              <div className="btn-row">
                <button onClick={() => setTo(undefined)}>やめる</button>
                <button
                  className="danger-btn"
                  onClick={() => {
                    onChangeGov(to);
                    setTo(undefined);
                  }}
                >
                  政変を起こす
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
