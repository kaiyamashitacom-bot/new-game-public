// 段階 5 のうち 3 つの画面 (STAGE5_NEW_RULES 4・5・7 章、開発部 11/16)。手元の Worker でもサーバーの世界でも同じ (stage5 の知らせ)。
// - 世界の出来事: 自分が選ぶ出来事のカード (題・説明・選択肢と効き目・残りの日数)。押すと answerEvent
// - 景気の波: 帳簿のいちばん上の 1 行「景気: 好景気 106 (世界 103 ↑)」とたたんだ内わけ・手当て (EconomyLine、LedgerPanel に 1 行)
// - 運河・海峡: 一覧 (持ち主・形・自分の線が止まっているか)。持つ国は形を選ぶ (setStraitMode)。景気の行の「海峡」から開く
// App.tsx には <Stage5Host …/> の 1 行だけ。帳簿の行とはこのファイルの小さな入れ物 (stage5Store) でつなぐ。
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CountryView, Stage5View, ToWorker, UiCommand } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import './stage5.css';

type Client = SimClient | ServerClient;

// ---------------------------------------------------------------- 帳簿の行とつなぐ入れ物

let view: Stage5View | null = null;
let straitsOpen = false;
let sender: ((m: ToWorker) => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const stage5Store = {
  get: () => view,
  isOpen: () => straitsOpen,
  set(v: Stage5View | null) {
    view = v;
    emit();
  },
  open(o: boolean) {
    straitsOpen = o;
    emit();
  },
  send: (m: ToWorker) => sender?.(m),
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

const STAGE_NAME: Record<string, string> = { slump: '不況', down: '不景気', normal: 'ふつう', boom: '好景気', overheat: '過熱' };
const PART_NAME: Record<string, string> = {
  wave: '波',
  trade: '貿易',
  war: '戦争',
  tension: '緊張',
  world: '世界',
  growth: '伸び',
  stability: '安定',
  lanes: '運送',
  stimulus: '手当て',
};
const n1 = (v: number) => (v / 1000).toFixed(1).replace(/\.0$/, '');
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${n1(Math.abs(v))}`;
const cmd = (c: Record<string, unknown>) => stage5Store.send({ type: 'command', cmd: c as unknown as UiCommand });

/** 帳簿のいちばん上の 1 行 (景気) と、たためる内わけ・手当て・海峡の一覧を開くボタン */
export function EconomyLine() {
  const v = useSyncExternalStore(stage5Store.subscribe, stage5Store.get);
  const [more, setMore] = useState(false);
  const e = v?.economy;
  const straits = v?.straits ?? [];
  if (!e && !straits.length) return null;
  const nation = e?.nation;
  return (
    <div className="s5-econ">
      {e && (
        <button className="s5-econ-line" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          景気: <b className={`s5-${nation?.stage ?? e.world.stage}`}>{STAGE_NAME[nation?.stage ?? e.world.stage]} {Math.round((nation?.level ?? e.world.level) / 1000)}</b>
          <span className="muted">
            {' '}
            (世界 {Math.round(e.world.level / 1000)} {e.forecast.wave === 'up' ? '↑' : '↓'})
          </span>
        </button>
      )}
      {straits.length > 0 && (
        <button className="s5-strait-btn" onClick={() => stage5Store.open(true)}>
          海峡・運河 {straits.length}
          {straits.some((s) => s.blocksMe) && <span className="s5-red"> 閉じられている</span>}
        </button>
      )}
      {more && e && (
        <div className="s5-parts">
          <p className="small">
            世界の目標 {n1(e.world.target)}・来月の予報 {n1(e.forecast.target)} (波は{e.forecast.wave === 'up' ? '上り' : '下り'})
          </p>
          <p className="small muted">{Object.entries(e.world.parts).map(([k, x]) => `${PART_NAME[k] ?? k} ${signed(x)}`).join('・')}</p>
          {nation && (
            <>
              <p className="small">国の目標 {n1(nation.target)}</p>
              <p className="small muted">
                {Object.entries(nation.parts)
                  .filter(([k]) => k !== 'world')
                  .map(([k, x]) => `${PART_NAME[k] ?? k} ${signed(x)}`)
                  .join('・')}
              </p>
              <div className="s5-stim">
                {nation.stim ? (
                  <span className="small">
                    {nation.stim.kind === 'public' ? '公共の工事' : '引き締め'}のさいちゅう
                  </span>
                ) : (
                  <>
                    <button className="small-btn" onClick={() => cmd({ kind: 'economyPolicy', policy: 'public' })}>
                      公共の工事 (お金 {Math.floor(nation.publicCost / 1000).toLocaleString()}・180 日 +3)
                    </button>
                    <button className="small-btn" onClick={() => cmd({ kind: 'economyPolicy', policy: 'tighten' })}>
                      引き締め (180 日 −3・過熱の下がりなし)
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

type Props = {
  client?: Client;
  me: number;
  countries: CountryView[];
  onJump?: (hex: number) => void;
};

/** App.tsx に置く: 知らせを受けて入れ物に入れ、出来事のカードと海峡の一覧を出す */
export function Stage5Host({ client, me, countries, onJump }: Props) {
  const v = useSyncExternalStore(stage5Store.subscribe, stage5Store.get);
  const open = useSyncExternalStore(stage5Store.subscribe, stage5Store.isOpen);
  const [result, setResult] = useState<string>('');
  useEffect(() => {
    if (!client) return;
    sender = (m) => client.send(m);
    const off = client.on((m) => {
      if (m.type === 'stage5') stage5Store.set({ economy: m.economy, events: m.events, straits: m.straits });
      else if (m.type === 'commandResult' && ['answerEvent', 'setStraitMode', 'economyPolicy'].includes(m.kind))
        setResult(m.ok ? '' : `断られた: ${m.reason ?? ''}`);
    });
    return () => {
      off();
      sender = null;
    };
  }, [client]);
  const name = (id: number) => countries.find((c) => c.id === id)?.name ?? `国 ${id}`;
  const cards = v?.events.open ?? [];
  return (
    <>
      {cards.slice(0, 1).map((e) => (
        <section key={e.id} className="s5-card" role="dialog" aria-label={`世界の出来事 ${e.name}`}>
          <header>
            <span className="s5-tag">世界の出来事</span>
            <h3>{e.name}</h3>
            <span className="s5-days">あと {e.daysLeft} 日</span>
          </header>
          <p>
            {e.text}
            {e.targets.length > 1 && e.targets.length < 4 && <span className="muted"> ({e.targets.map(name).join('・')})</span>}
          </p>
          <div className="s5-opts">
            {e.options.map((o, k) => (
              <button key={o.key} className={k === 0 ? 'primary' : ''} onClick={() => cmd({ kind: 'answerEvent', id: e.id, option: k })}>
                <b>{o.name}</b>
                <span>{o.effect}</span>
              </button>
            ))}
          </div>
          <p className="small muted">選ばないまま期限が来ると「{e.options[0].name}」{cards.length > 1 ? `・ほかに ${cards.length - 1} 件` : ''}</p>
          {onJump && e.hex >= 0 && (
            <button className="small-btn" onClick={() => onJump(e.hex)}>
              地図で見る
            </button>
          )}
          {result && <p className="s5-red small">{result}</p>}
        </section>
      ))}
      {open && v && <StraitsPanel straits={v.straits} me={me} name={name} onJump={onJump} result={result} />}
    </>
  );
}

const MODE_NAME = { open: '開く', toll: '通行料', closed: '閉じる' } as const;
type Strait = Stage5View['straits'][number];

function StraitsPanel({ straits, me, name, onJump, result }: { straits: Strait[]; me: number; name: (id: number) => string; onJump?: (hex: number) => void; result: string }) {
  const [pick, setPick] = useState<Record<number, string>>({});
  const target = (s: Strait) =>
    !s.targets ? '' : s.targets === 'war' ? '戦争の相手' : s.targets === 'others' ? '同盟国のほか全部' : (s.targets as number[]).map(name).join('・');
  return (
    <section className="panel s5-straits" role="dialog" aria-label="海峡・運河">
      <header>
        <h3>海峡・運河</h3>
        <button className="icon-btn" aria-label="閉じる" onClick={() => stage5Store.open(false)}>
          ×
        </button>
      </header>
      <p className="small muted">両岸の半分以上を持ち、2 マス以内に沿岸砲台・砲台か海峡に水上艦があれば、形を選べる (3 日で効く)。平和な国を閉じると関係 −0.2/日・緊張 +2・会議に解除の議案。</p>
      <ul>
        {straits.map((s) => (
          <li key={s.id} className={s.blocksMe ? 's5-blocked' : ''}>
            <div className="s5-row">
              <b>{s.name}</b>
              <span className={`s5-mode s5-mode-${s.mode}`}>{MODE_NAME[s.mode]}</span>
              <span className="small muted">{s.kind === 'canal' ? '運河' : s.kind === 'isthmus' ? '地峡' : '海峡'} ・ {s.owner ? name(s.owner) : '持ち主なし'}</span>
              {onJump && s.hex >= 0 && (
                <button className="small-btn" onClick={() => onJump(s.hex)}>
                  地図
                </button>
              )}
            </div>
            {s.mode === 'closed' && <p className="small">閉じている相手: {target(s)}</p>}
            {s.blocksMe && <p className="small s5-red">自国の運送線は通れない (回り道か止まる)</p>}
            {s.tollMe > 0 && <p className="small">自国の通行料 お金 {s.tollMe}/日</p>}
            {s.pending && <p className="small">「{MODE_NAME[s.pending.mode]}」に変える (命令から 3 日で効く)</p>}
            {s.mine && (
              <div className="s5-set">
                {!s.power && <p className="small s5-red">封鎖の力がない (砲台か水上艦を置く)</p>}
                <select value={pick[s.id] ?? 'war'} onChange={(e) => setPick((p) => ({ ...p, [s.id]: e.target.value }))} aria-label="閉じる相手">
                  <option value="war">閉じる相手: 戦争の相手</option>
                  <option value="others">閉じる相手: 同盟国のほか全部</option>
                </select>
                <button className="small-btn" onClick={() => cmd({ kind: 'setStraitMode', strait: s.id, mode: 'open' })}>
                  開く
                </button>
                <button className="small-btn" disabled={!s.power} onClick={() => cmd({ kind: 'setStraitMode', strait: s.id, mode: 'toll' })}>
                  通行料
                </button>
                <button className="small-btn danger" disabled={!s.power} onClick={() => cmd({ kind: 'setStraitMode', strait: s.id, mode: 'closed', targets: pick[s.id] ?? 'war' })}>
                  閉じる
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {result && <p className="s5-red small">{result}</p>}
      {me === 0 && <p className="small muted">国を持つと形を選べる。</p>}
    </section>
  );
}
