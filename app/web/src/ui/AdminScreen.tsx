// 管理する人の画面「管理」(STAGE3 S3-05「管理する人の道具」、app/server PROTOCOL 13・14・16 章)。
// サーバーの世界では管理する人 (手元のサーバーは --admin で決める) にだけ出す。タブは 4 つ:
//   世界 = 止める・動かす / 更新の日の予告と取り消し・地図 = 広げるのを止める・続ける / 帯を今足す・
//   写し = まるごとの写しから戻す (2 回聞く)・ギフト = 配る用のコードを作る・一覧・取り消す + 最強のコード + コードを使う
// 手元 (Worker) の開発用はギフトのタブだけ (最強のコードを国を選んで入れる)。入れる人を足す・外すは本番のログイン (Q11) のあと。
// 形は朝刊と同じ全画面 (上 44 の見出しとタブ、見た目部 HANDOFF_UI 17・19 章)。
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatDate } from './calendar';
import { GiftPanel } from './GiftPanel';
import { WORLD_SPEEDS, type AdminStateView, type CountryView, type FriendItem, type FriendPack, type GiftCodeView, type LinkRowView, type NewLinkView, type PersonRowView, type ToWorker, type WorldSpeed } from '../worker/protocol';
import { inviteLink } from '../store/deviceKey';
import { ChatReportsTab } from './ChatHost';

/** 最強のコードの欄は公開の組み立てに入れない (検証部 G3) */
const GIFT_TOOLS = import.meta.env.VITE_PUBLIC !== '1';
/** 予告は更新の日の 24 時間前まで (サーバーの UPDATE_NOTICE_MS) */
const NOTICE_MS = 24 * 3600 * 1000;

export type AdminTab = 'world' | 'people' | 'map' | 'snap' | 'gift' | 'chat';

type Props = {
  /** サーバーの世界の管理する人か (false = 手元の開発用。ギフトのタブだけ) */
  server: boolean;
  state?: AdminStateView;
  gifts?: GiftCodeView[];
  /** 遊ぶ人と使われていないリンク (Q11)、作った招待 (鍵はこのときだけ) */
  people?: { people: PersonRowView[]; links: LinkRowView[] };
  newInvite?: NewLinkView;
  countries: CountryView[];
  me?: number;
  /** いまの刻み (写しの「いまから ○ 日前」) */
  tick: number;
  /** 最後の知らせ (サーバーの断りの理由など) */
  status?: string;
  /** 手元の管理の記録 (Worker の adminLog) */
  devLog: { tick: number; nation: number; code: string; result: string }[];
  send: (m: ToWorker) => void;
  /** 最強のコード・打ったコードを使う (手元は devGift、サーバーは redeem) */
  onGift: (code: string, nation: number) => void;
  onClose: () => void;
  initialTab?: AdminTab;
  /** 世界をリセットを送った (App は新しい世界の地図を待って建国の画面へ) */
  onResetSent?: () => void;
};

const TABS: [AdminTab, string][] = [
  ['world', '世界'],
  ['people', '遊ぶ人'],
  ['map', '地図'],
  ['snap', '写し'],
  ['gift', 'ギフト'],
  ['chat', 'チャット'],
];

export function AdminScreen({ server, state, gifts, people, newInvite, countries, me, tick, status, devLog, send, onGift, onClose, initialTab, onResetSent }: Props) {
  const [tab, setTab] = useState<AdminTab>(server ? (initialTab ?? 'world') : 'gift');
  useEffect(() => {
    if (!server) return;
    if (tab === 'snap') send({ type: 'admin', op: 'snapshots' });
    else if (tab === 'gift') send({ type: 'giftList' });
    else if (tab === 'people') send({ type: 'admin', op: 'people' });
    else send({ type: 'admin', op: 'status' });
  }, [tab, server, send]);
  const tabs = server ? TABS : TABS.filter(([k]) => k === 'gift');
  return (
    <div className="news admin" role="dialog" aria-label="管理">
      <header className="news-bar">
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
        <h2 className="admin-title">{server ? '管理' : '管理 (開発用)'}</h2>
        <nav className="research-tabs" role="tablist">
          {tabs.map(([k, name]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {name}
            </button>
          ))}
        </nav>
        {server && state && <span className={`admin-badge ${state.paused ? 'paused' : ''}`}>{state.paused ? '止めている' : '動いている'}</span>}
      </header>
      <div className="news-body admin-body">
        {status && <p className="admin-status small">{status}</p>}
        {server && !state && tab !== 'gift' && tab !== 'people' && tab !== 'chat' && <p className="muted">サーバーに聞いている…</p>}
        {server && state && tab === 'world' && (
          <>
            <WorldTab state={state} send={send} />
            <ResetSec send={send} onSent={onResetSent} />
          </>
        )}
        {server && tab === 'people' && <PeopleTab people={people} newInvite={newInvite} send={send} />}
        {server && tab === 'chat' && <ChatReportsTab send={send} />}
        {server && state && tab === 'map' && <MapTab state={state} send={send} />}
        {server && state && tab === 'snap' && <SnapTab state={state} tick={tick} send={send} />}
        {tab === 'gift' && (
          <>
            {server && <FriendCodes gifts={gifts} countries={countries} send={send} />}
            {GIFT_TOOLS && <GiftPanel countries={countries} me={me} log={devLog} pickNation={!server} onGift={onGift} />}
            <section className="admin-sec" aria-label="コードを使う">
              <h3>コードを使う</h3>
              <RedeemRow
                onRedeem={(code) => {
                  onGift(code, me ?? 0);
                  if (server) send({ type: 'giftList' }); // サーバーは使用済みにしてから答えるので、すぐ聞き直してよい
                }}
              />
              <p className="small muted">{server || !GIFT_TOOLS ? '自分の国に入る。配る用のコードは 1 回きり' : '手元の世界では最強のコードの文字 (SAIKYO など) だけ'}</p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** 世界を止める・動かす、更新の日の予告と取り消し */
function WorldTab({ state, send }: { state: AdminStateView; send: (m: ToWorker) => void }) {
  const u = state.update;
  const [at, setAt] = useState(() => toLocalInput(Date.now() + NOTICE_MS + 3600 * 1000));
  const [note, setNote] = useState('');
  const atMs = at ? new Date(at).getTime() : NaN;
  const tooSoon = !Number.isFinite(atMs) || atMs <= Date.now() + NOTICE_MS;
  return (
    <>
      <section className="admin-sec">
        <h3>世界の時計</h3>
        <p className="small">
          いま: <b>{state.paused ? '止めている' : '動いている'}</b>
          <span className="muted"> — 止めた間は数えない (保護・猶予は減らない)</span>
        </p>
        <div className="admin-row">
          {state.paused ? (
            <button className="primary" onClick={() => send({ type: 'admin', op: 'resume' })}>
              世界を動かす
            </button>
          ) : (
            <button onClick={() => send({ type: 'admin', op: 'pause' })}>世界を止める</button>
          )}
        </div>
      </section>
      <SpeedSec state={state} send={send} />
      <section className="admin-sec">
        <h3>更新の日</h3>
        {u?.state === 'stopped' ? (
          <>
            <p className="small">更新のため止めて写しを取った ({realTime(u.at)})。新しい版のサーバーで立ち上げ直すと動き出す</p>
            {u.note && <p className="small muted">{u.note}</p>}
            <Confirm label="版を上げずに戻す…" ask="予告を消して、いまの版のまま世界を動かします" ok="戻す" onOk={() => send({ type: 'admin', op: 'resume' })} />
          </>
        ) : u?.state === 'announced' ? (
          <>
            <p className="small">
              予告中: <b>{realTime(u.at)}</b> に世界を止める <span className="muted">(ゲームの {formatDate(u.atTick)})</span>
            </p>
            {u.note && <p className="small muted">{u.note}</p>}
            <Confirm label="予告を取り消す…" ask="みんなの上の帯から予告が消えます" ok="取り消す" onOk={() => send({ type: 'admin', op: 'cancelUpdate' })} />
          </>
        ) : (
          <>
            <p className="small muted">予告はいまから 24 時間より後。みんなの上の帯と朝刊に出る。その時刻に、広げる印があれば帯を足し → 世界を止め → まるごとの写しを取る</p>
            <div className="admin-row">
              <label className="small">
                止める時刻 <input className="admin-input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              </label>
            </div>
            <div className="admin-row">
              <input className="admin-input wide" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="ひとこと (なくてよい)" aria-label="予告のひとこと" />
            </div>
            <div className="admin-row">
              <button className="primary" disabled={tooSoon} onClick={() => send({ type: 'admin', op: 'announceUpdate', at: atMs, ...(note.trim() ? { note: note.trim() } : {}) })}>
                予告する
              </button>
              {tooSoon && <span className="small warn">いまから 24 時間より後の時刻にする</span>}
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** 2 回目に打たせる言葉 (サーバーの resetWorld の confirm と同じ) */
export const RESET_WORD = '世界を消す';

/** 世界をリセット (ユーザーの頼み 11/13 00:4x): 消える物を並べる → 1 回目 → 「世界を消す」と打つ → resetWorld */
function ResetSec({ send, onSent }: { send: (m: ToWorker) => void; onSent?: () => void }) {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [word, setWord] = useState('');
  return (
    <section className="admin-sec reset-sec" aria-label="世界をリセット">
      <h3>世界をリセット</h3>
      <p className="small muted">いまの世界を消して、新しい世界を 1 から始めます。取り消せません</p>
      {step === 0 ? (
        <div className="admin-row">
          <button className="danger-btn" onClick={() => setStep(1)}>
            世界をリセット…
          </button>
        </div>
      ) : (
        <div className="admin-confirm" role="alertdialog" aria-label="世界をリセットする">
          <p className="small">
            <b>消えるもの</b>
          </p>
          <ul className="small reset-list">
            <li>全員の国 (人の国もコンピューターの国も。部隊・建物・研究・お金)</li>
            <li>時間 (はじめの日に戻る) と、世界の記録・朝刊・年表</li>
            <li>ほかの人の登録と招待 (みんな新しい招待のリンクが要る)</li>
          </ul>
          <p className="small">
            <b>残るもの</b>: 管理する人 (あなた) の登録と、この端末の鍵
          </p>
          {step === 1 ? (
            <div className="admin-row">
              <button onClick={() => setStep(0)}>やめる</button>
              <button className="danger-btn" onClick={() => setStep(2)}>
                リセットへ進む
              </button>
            </div>
          ) : (
            <>
              <p className="small">
                <b>もう一度だけ聞きます。</b>本当に消すなら「{RESET_WORD}」と打ってください
              </p>
              <div className="admin-row">
                <input className="admin-input wide" value={word} onChange={(e) => setWord(e.target.value)} placeholder={RESET_WORD} aria-label="確かめの言葉" autoComplete="off" />
              </div>
              <div className="admin-row">
                <button
                  onClick={() => {
                    setStep(0);
                    setWord('');
                  }}
                >
                  やめる
                </button>
                <button
                  className="danger-btn"
                  disabled={word.trim() !== RESET_WORD}
                  onClick={() => {
                    send({ type: 'admin', op: 'resetWorld', confirm: RESET_WORD });
                    setStep(0);
                    setWord('');
                    onSent?.();
                  }}
                >
                  世界を消して作り直す
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** 世界の速さ (×0.5・×1・×2・×4)。選ぶ → 確かめの一言 → setSpeed */
export function speedAsk(from: number, to: number): string {
  const per = `現実 1 時間でゲーム ${to === 0.5 ? '半月' : `${to} か月`}`;
  return `${to > from ? '全員の世界が速くなります' : '全員の世界が遅くなります'} (×${from} → ×${to}、${per})。世界の記録と朝刊に出ます`;
}

function SpeedSec({ state, send }: { state: AdminStateView; send: (m: ToWorker) => void }) {
  const [pick, setPick] = useState<WorldSpeed | undefined>();
  const cur = state.speed;
  const last = state.speeds[state.speeds.length - 1];
  return (
    <section className="admin-sec">
      <h3>世界の速さ</h3>
      <p className="small">
        いま: <b>×{cur}</b>
        <span className="muted"> — 1 刻み {(state.msPerTick / 1000).toFixed(2).replace(/\.?0+$/, '')} 秒。×1 = 現実 1 時間でゲーム 1 か月</span>
      </p>
      <div className="away-btns" role="group" aria-label="世界の速さ">
        {WORLD_SPEEDS.map((s) => (
          <button key={s} className={`small-btn ${(pick ?? cur) === s ? 'on' : ''}`} aria-pressed={cur === s} disabled={cur === s && !pick} onClick={() => setPick(s === cur ? undefined : s)}>
            ×{s}
          </button>
        ))}
      </div>
      {pick !== undefined && pick !== cur && (
        <div className="admin-confirm" role="alertdialog" aria-label="世界の速さを変える">
          <p className="small">{speedAsk(cur, pick)}</p>
          <div className="admin-row">
            <button onClick={() => setPick(undefined)}>やめる</button>
            <button
              className="danger-btn"
              onClick={() => {
                send({ type: 'admin', op: 'setSpeed', speed: pick });
                setPick(undefined);
              }}
            >
              ×{pick} にする
            </button>
          </div>
        </div>
      )}
      {last && (
        <p className="small muted">
          最後に変えた: {realTime(last.at)} ×{last.speed} ({last.by.replace(/^dev:/, '')}、ゲームの {formatDate(last.tick)})
        </p>
      )}
    </section>
  );
}

/** 地図の広がり (Q21)。世界の拡張はなくした (ユーザーの決定 11/16 22:2x): 足した帯の数だけ見せる */
function MapTab({ state }: { state: AdminStateView; send: (m: ToWorker) => void }) {
  const g = state.growth;
  return (
    <section className="admin-sec">
      <h3>地図の広がり</h3>
      <p className="small muted">世界の拡張はなくしました。地図に帯は足しません。</p>
      <dl className="admin-kv small">
        <dt>これまでに足した帯</dt>
        <dd>{g.strips} 本</dd>
      </dl>
    </section>
  );
}

/** まるごとの写しから戻す (確かめを 2 回) */
function SnapTab({ state, tick, send }: { state: AdminStateView; tick: number; send: (m: ToWorker) => void }) {
  const [pick, setPick] = useState<{ id: number; step: 1 | 2 } | undefined>();
  const list = state.snapshots;
  if (!list) return <p className="muted">写しを聞いている…</p>;
  const sel = pick && list.find((s) => s.id === pick.id);
  return (
    <section className="admin-sec">
      <h3>まるごとの写し</h3>
      <p className="small muted">6 時間ごと 8 つ + 1 日ごと 7 つ (新しい順)。戻すと、その時刻より後の命令と写しは消え、戻した分は止まっていた長さに入る</p>
      {list.length === 0 ? (
        <p className="muted small">まだ写しがない</p>
      ) : (
        <ul className="admin-list">
          {list.map((s) => (
            <li key={s.id} className={pick?.id === s.id ? 'on' : ''}>
              <span className="admin-snap">
                <b>{s.date}</b>
                <span className="small muted">
                  {realTime(s.createdAt)}・{Math.max(0, Math.round((tick - s.tick) / 24))} 日前・刻み {s.tick}
                </span>
              </span>
              <button className="small-btn" onClick={() => setPick({ id: s.id, step: 1 })}>
                ここへ戻す…
              </button>
            </li>
          ))}
        </ul>
      )}
      {pick && sel && (
        <div className="admin-confirm" role="alertdialog" aria-label="写しから戻す">
          {pick.step === 1 ? (
            <>
              <p>
                <b>{sel.date}</b> ({realTime(sel.createdAt)}) の写しに戻しますか。
              </p>
              <p className="small">戻すと、この時刻より後の命令は消えます。つないでいる全員の地図を送り直します。</p>
              <div className="admin-row">
                <button onClick={() => setPick(undefined)}>やめる</button>
                <button className="danger-btn" onClick={() => setPick({ id: sel.id, step: 2 })}>
                  戻す
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                <b>もう一度だけ聞きます。</b>本当に {sel.date} に戻しますか。
              </p>
              <p className="small">刻み {sel.tick} より後の命令は取り戻せません。</p>
              <div className="admin-row">
                <button onClick={() => setPick(undefined)}>やめる</button>
                <button
                  className="danger-btn"
                  onClick={() => {
                    send({ type: 'admin', op: 'restore', id: sel.id, confirm: sel.id });
                    send({ type: 'admin', op: 'snapshots' }); // 戻した刻みより後の写しは消えるので聞き直す
                    setPick(undefined);
                  }}
                >
                  本当に戻す
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** 見本の 5 つ (GAME_RULES 20 章) */
export const SAMPLES: { name: string; pack: FriendPack }[] = [
  { name: '建国のお祝い', pack: { items: [{ item: 'support', days: 30 }, { item: 'defense', protect: true }] } },
  { name: '立て直しの支え', pack: { items: [{ item: 'support', days: 60 }] } },
  { name: '研究の後押し', pack: { items: [{ item: 'research', mode: 'a' }] } },
  { name: '援軍', pack: { items: [{ item: 'units', unit: 'infantry', count: 2 }] } },
  { name: '戦車の贈り物', pack: { items: [{ item: 'units', unit: 'mediumTank', count: 1 }, { item: 'support', days: 30 }] } },
];

/** 品の 1 行 */
export function itemText(it: FriendItem): string {
  switch (it.item) {
    case 'support':
      return `はじめの支え ${it.days} 日`;
    case 'research':
      return it.mode === 'a' ? 'いまの研究を済ませる' : '研究の速さ ×1.5 (30 日)';
    case 'units':
      return `${it.unit === 'infantry' ? '歩兵' : '中戦車'}師団 ${it.count}`;
    case 'defense':
      return it.protect ? 'トーチカ・保護 +1 日' : 'トーチカ';
  }
}

/** コードの様子 (まだ / 使用済み / 期限切れ / 取り消し) */
export function codeState(g: GiftCodeView, now: number): 'unused' | 'used' | 'expired' | 'revoked' {
  if (g.used) return 'used';
  if (g.revoked) return 'revoked';
  if (g.expiresAt !== null && now > g.expiresAt) return 'expired';
  return 'unused';
}
const STATE_NAME = { unused: 'まだ', used: '使用済み', expired: '期限切れ', revoked: '取り消し' } as const;

/** 配る用のコード: 作る・見本の 5 つ・一覧・取り消す */
function FriendCodes({ gifts, countries, send }: { gifts?: GiftCodeView[]; countries: CountryView[]; send: (m: ToWorker) => void }) {
  const [name, setName] = useState('');
  const [support, setSupport] = useState<0 | 30 | 60>(30);
  const [research, setResearch] = useState<'' | 'a' | 'b'>('');
  const [unit, setUnit] = useState<'' | 'infantry' | 'mediumTank'>('');
  const [count, setCount] = useState<1 | 2>(1);
  const [defense, setDefense] = useState<'' | 'plain' | 'protect'>('');
  const [expires, setExpires] = useState('');
  const [revoke, setRevoke] = useState<number | undefined>();
  const items: FriendItem[] = [
    ...(support ? [{ item: 'support', days: support } as const] : []),
    ...(research ? [{ item: 'research', mode: research } as const] : []),
    ...(unit ? [{ item: 'units', unit, count } as const] : []),
    ...(defense ? [{ item: 'defense', protect: defense === 'protect' } as const] : []),
  ];
  const expMs = expires ? new Date(expires).getTime() : null;
  const badExp = expMs !== null && (!Number.isFinite(expMs) || expMs <= Date.now());
  const now = Date.now();
  const list = [...(gifts ?? [])].sort((a, b) => b.codeId - a.codeId);
  const opt = <T,>(cur: T, v: T, set: (v: T) => void, label: ReactNode) => (
    <button className={`small-btn ${cur === v ? 'on' : ''}`} aria-pressed={cur === v} onClick={() => set(v)}>
      {label}
    </button>
  );
  return (
    <>
      <section className="admin-sec" aria-label="配る用のコードを作る">
        <h3>配る用のコードを作る</h3>
        <p className="small muted">1 回きり。文字はサーバーが作る 10 文字。品は 1〜4 つ</p>
        <div className="admin-row">
          <input className="admin-input wide" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="名前 (例 建国のお祝い。世界の記録に出る)" aria-label="コードの名前" />
        </div>
        <div className="admin-opt">
          <span className="small">① はじめの支え</span>
          <div className="away-btns">
            {opt(support, 0, setSupport, 'なし')}
            {opt(support, 30, setSupport, '30 日')}
            {opt(support, 60, setSupport, '60 日')}
          </div>
        </div>
        <div className="admin-opt">
          <span className="small">② 研究の後押し</span>
          <div className="away-btns">
            {opt(research, '', setResearch, 'なし')}
            {opt(research, 'a', setResearch, 'いまの研究を済ませる')}
            {opt(research, 'b', setResearch, '×1.5 を 30 日')}
          </div>
        </div>
        <div className="admin-opt">
          <span className="small">③ 部隊の贈り物</span>
          <div className="away-btns">
            {opt(unit, '', setUnit, 'なし')}
            {opt(unit, 'infantry', setUnit, '歩兵')}
            {opt(unit, 'mediumTank', setUnit, '中戦車')}
            {unit && (
              <>
                {opt(count, 1, setCount, '1')}
                {opt(count, 2, setCount, '2')}
              </>
            )}
          </div>
        </div>
        <div className="admin-opt">
          <span className="small">④ 守りの支え</span>
          <div className="away-btns">
            {opt(defense, '', setDefense, 'なし')}
            {opt(defense, 'plain', setDefense, 'トーチカ')}
            {opt(defense, 'protect', setDefense, 'トーチカ + 保護 +1 日')}
          </div>
        </div>
        <div className="admin-row">
          <label className="small">
            使う期限 <input className="admin-input" type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </label>
          {expires && (
            <button className="small-btn" onClick={() => setExpires('')}>
              期限なしにする
            </button>
          )}
        </div>
        <div className="admin-row">
          <button
            className="primary"
            disabled={!items.length || badExp}
            onClick={() => send({ type: 'giftCreate', name: name.trim() || '贈り物', pack: { items }, expiresAt: expMs })}
          >
            作る
          </button>
          <span className="small muted">{items.length ? items.map(itemText).join('・') : '品を 1 つ以上選ぶ'}</span>
          {badExp && <span className="small warn">期限はいまより後にする</span>}
        </div>
        <div className="admin-row">
          <button
            className="small-btn"
            onClick={() => {
              for (const s of SAMPLES) send({ type: 'giftCreate', name: s.name, pack: s.pack, expiresAt: null });
            }}
          >
            見本の 5 つを作る
          </button>
        </div>
      </section>
      <section className="admin-sec" aria-label="作ったコード">
        <h3>作ったコード {gifts ? `(${gifts.length})` : ''}</h3>
        {!gifts ? (
          <p className="muted small">一覧を聞いている…</p>
        ) : list.length === 0 ? (
          <p className="muted small">まだ作っていない</p>
        ) : (
          <ul className="admin-list">
            {list.map((g) => {
              const st = codeState(g, now);
              return (
                <li key={g.codeId} className={`gift-row ${st}`}>
                  <span className="gift-main">
                    <span>
                      <code className="gift-code-text">{g.code}</code> <b>{g.name}</b> <span className={`gift-state ${st}`}>{STATE_NAME[st]}</span>
                    </span>
                    <span className="small muted">{g.pack.items.map(itemText).join('・')}</span>
                    <span className="small muted">
                      期限 {g.expiresAt === null ? 'なし' : realTime(g.expiresAt)}・作った {realTime(g.createdAt)}
                      {g.used && ` ・ ${countries.find((c) => c.id === g.used!.country)?.name ?? `国 ${g.used.country}`} (${g.used.player.replace(/^dev:/, '')}) が ${realTime(g.used.at)} に使った`}
                    </span>
                  </span>
                  <span className="gift-ops">
                    {st === 'unused' && (
                      <button className="small-btn" onClick={() => void navigator.clipboard?.writeText(g.code).catch(() => undefined)}>
                        写す
                      </button>
                    )}
                    {!g.used && !g.revoked &&
                      (revoke === g.codeId ? (
                        <>
                          <button className="small-btn" onClick={() => setRevoke(undefined)}>
                            やめる
                          </button>
                          <button
                            className="small-btn danger-btn"
                            onClick={() => {
                              send({ type: 'giftRevoke', codeId: g.codeId });
                              setRevoke(undefined);
                            }}
                          >
                            取り消す
                          </button>
                        </>
                      ) : (
                        <button className="small-btn" onClick={() => setRevoke(g.codeId)}>
                          取り消す…
                        </button>
                      ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

/** コードを打って使う 1 行 (管理の画面と、遊ぶ人の「コードを使う」の欄) */
export function RedeemRow({ onRedeem }: { onRedeem: (code: string) => void }) {
  const [code, setCode] = useState('');
  return (
    <div className="admin-row">
      <input
        className="admin-input gift-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && code.trim()) {
            onRedeem(code.trim());
            setCode('');
          }
        }}
        placeholder="コード"
        aria-label="ギフトコード"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
      />
      <button
        className="primary"
        disabled={!code.trim()}
        onClick={() => {
          onRedeem(code.trim());
          setCode('');
        }}
      >
        使う
      </button>
    </div>
  );
}

/** 押すともう一度聞く 1 行 (取り消し・帯を足すなど) */
function Confirm({ label, ask, ok, onOk }: { label: string; ask: string; ok: string; onOk: () => void }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <div className="admin-row">
        <button onClick={() => setOpen(true)}>{label}</button>
      </div>
    );
  return (
    <div className="admin-confirm" role="alertdialog" aria-label={label}>
      <p className="small">{ask}</p>
      <div className="admin-row">
        <button onClick={() => setOpen(false)}>やめる</button>
        <button
          className="danger-btn"
          onClick={() => {
            onOk();
            setOpen(false);
          }}
        >
          {ok}
        </button>
      </div>
    </div>
  );
}

/** 遊ぶ人 (Q11): 招待のリンクを作る・一覧・端末ごと / 人ごとに外す・名前を変える・使われていないリンクを取り消す */
function PeopleTab({ people, newInvite, send }: { people?: { people: PersonRowView[]; links: LinkRowView[] }; newInvite?: NewLinkView; send: (m: ToWorker) => void }) {
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(7);
  const [asked, setAsked] = useState<string | undefined>();
  const [open, setOpen] = useState<string | undefined>();
  const [rename, setRename] = useState<{ id: string; label: string } | undefined>();
  const [drop, setDrop] = useState<{ person: string; device?: string } | undefined>();
  const list = people?.people ?? [];
  const who = (id?: string) => list.find((p) => p.id === id)?.label ?? id ?? '';
  // 作った招待は、この画面で頼んだ物だけ見せる (前に作った物の鍵は残っていない)
  const shown = newInvite && asked && (newInvite.label === asked || newInvite.person === asked) ? newInvite : undefined;
  return (
    <>
      <section className="admin-sec" aria-label="招待のリンクを作る">
        <h3>招待のリンクを作る</h3>
        <p className="small muted">管理用の名前 (人どうしで重ならない。遊ぶ人には見えない) を入れて作る。1 回きり。開いた端末が登録され、建国へ進む</p>
        <div className="admin-row">
          <input className="admin-input wide" value={label} maxLength={24} onChange={(e) => setLabel(e.target.value)} placeholder="管理用の名前 (例 たろう)" aria-label="管理用の名前" />
          <label className="small">
            期限{' '}
            <select className="admin-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>
                  {d} 日
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={!label.trim() || list.some((p) => p.label === label.trim())}
            onClick={() => {
              setAsked(label.trim());
              send({ type: 'admin', op: 'invite', label: label.trim(), days });
              setLabel('');
            }}
          >
            作る
          </button>
        </div>
        {label.trim() && list.some((p) => p.label === label.trim()) && <p className="small warn">その名前の人はもういる</p>}
        {shown && (
          <div className="invite-new">
            <p className="small">
              <b>{shown.label ?? who(shown.person)}</b> {shown.kind === 'addDevice' || shown.person ? 'の端末を足す招待' : 'への招待'} ({realTime(shown.expiresAt)} まで)。このリンクはいまだけ表示します
            </p>
            <CopyLink url={inviteLink(shown.token, location.href)} />
          </div>
        )}
      </section>
      <section className="admin-sec" aria-label="遊ぶ人">
        <h3>遊ぶ人 {people ? `(${list.length})` : ''}</h3>
        {!people ? (
          <p className="muted small">一覧を聞いている…</p>
        ) : list.length === 0 ? (
          <p className="muted small">まだだれもいない</p>
        ) : (
          <ul className="admin-list">
            {[...list]
              .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
              .map((p) => (
                <li key={p.id} className="person-row">
                  <span className="gift-main">
                    <span>
                      <i className={`online-dot ${p.online ? 'on' : ''}`} title={p.online ? 'いまつないでいる' : 'つないでいない'} />
                      {rename?.id === p.id ? (
                        <input
                          className="admin-input"
                          value={rename.label}
                          maxLength={24}
                          autoFocus
                          aria-label="管理用の名前"
                          onChange={(e) => setRename({ id: p.id, label: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && rename.label.trim()) {
                              send({ type: 'admin', op: 'renamePerson', person: p.id, label: rename.label.trim() });
                              setRename(undefined);
                            } else if (e.key === 'Escape') setRename(undefined);
                          }}
                        />
                      ) : (
                        <b>{p.label}</b>
                      )}
                      {p.admin && <span className="gift-state unused"> 管理する人</span>}
                    </span>
                    <span className="small muted">
                      {p.country ? `${p.countryName ?? `国 ${p.country}`}${p.leader ? `・指導者 ${p.leader}` : ''}` : 'まだ国がない'}・端末 {p.devices.length}・最後につないだ {p.lastSeenAt ? realTime(p.lastSeenAt) : '—'}
                    </span>
                    {open === p.id && (
                      <ul className="device-list small">
                        {p.devices.map((d, i) => (
                          <li key={d.id}>
                            端末 {i + 1} ({d.via === 'invite' ? '招待' : 'リンクで足した'}・{realTime(d.addedAt)}・最後 {realTime(d.lastSeenAt)})
                            {drop?.person === p.id && drop.device === d.id ? (
                              <>
                                <button className="small-btn" onClick={() => setDrop(undefined)}>
                                  やめる
                                </button>
                                <button
                                  className="small-btn danger-btn"
                                  onClick={() => {
                                    send({ type: 'admin', op: 'removeDevice', person: p.id, device: d.id });
                                    setDrop(undefined);
                                  }}
                                >
                                  この端末を外す
                                </button>
                              </>
                            ) : (
                              <button className="small-btn" onClick={() => setDrop({ person: p.id, device: d.id })}>
                                外す…
                              </button>
                            )}
                          </li>
                        ))}
                        <li>
                          <button
                            className="small-btn"
                            onClick={() => {
                              setAsked(p.id);
                              send({ type: 'admin', op: 'invite', person: p.id, days: 7 });
                            }}
                          >
                            端末を足す招待を作る
                          </button>
                          <span className="muted"> (端末をみな失ったとき)</span>
                        </li>
                      </ul>
                    )}
                    {drop?.person === p.id && !drop.device && (
                      <div className="admin-confirm" role="alertdialog" aria-label="人を外す">
                        <p className="small">「{p.label}」の端末をみな外し、つなぎを切ります。国は残り、つないでこないので留守と同じになります</p>
                        <div className="admin-row">
                          <button onClick={() => setDrop(undefined)}>やめる</button>
                          <button
                            className="danger-btn"
                            onClick={() => {
                              send({ type: 'admin', op: 'removePerson', person: p.id });
                              setDrop(undefined);
                            }}
                          >
                            外す
                          </button>
                        </div>
                      </div>
                    )}
                  </span>
                  <span className="gift-ops">
                    <button className="small-btn" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? undefined : p.id)}>
                      端末
                    </button>
                    <button className="small-btn" onClick={() => setRename(rename?.id === p.id ? undefined : { id: p.id, label: p.label })}>
                      名前
                    </button>
                    {!p.admin && (
                      <button className="small-btn" onClick={() => setDrop({ person: p.id })}>
                        外す…
                      </button>
                    )}
                  </span>
                </li>
              ))}
          </ul>
        )}
      </section>
      {people && people.links.length > 0 && (
        <section className="admin-sec" aria-label="使われていないリンク">
          <h3>使われていないリンク ({people.links.length})</h3>
          <ul className="admin-list">
            {people.links.map((l) => (
              <li key={l.id}>
                <span className="admin-snap">
                  <b>{l.kind === 'invite' && !l.person ? `${l.label ?? ''} への招待` : `${l.label ?? who(l.person)} の端末を足す`}</b>
                  <span className="small muted">
                    作った {realTime(l.createdAt)}・{realTime(l.expiresAt)} まで{l.expiresAt < Date.now() ? ' (期限切れ)' : ''}
                  </span>
                </span>
                <button className="small-btn" onClick={() => send({ type: 'admin', op: 'cancelInvite', link: l.id })}>
                  取り消す
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** リンクを見せてコピーする 1 行 (clipboard が使えないとき (http の LAN など) は欄を選んで execCommand) */
export function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState<'ok' | 'fail' | undefined>();
  const ref = useRef<HTMLInputElement>(null);
  const fallback = () => {
    const el = ref.current;
    if (!el) return setDone('fail');
    el.focus();
    el.select();
    el.setSelectionRange(0, url.length);
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    setDone(ok ? 'ok' : 'fail');
  };
  return (
    <>
      <div className="admin-row">
        <input ref={ref} className="admin-input wide link-text" readOnly value={url} aria-label="リンク" onFocus={(e) => e.currentTarget.select()} />
        <button
          className="primary"
          onClick={() => {
            if (navigator.clipboard?.writeText)
              navigator.clipboard
                .writeText(url)
                .then(() => setDone('ok'))
                .catch(fallback);
            else fallback();
          }}
        >
          {done === 'ok' ? 'コピーした' : 'コピー'}
        </button>
      </div>
      {done === 'fail' && <p className="small warn">コピーできませんでした。欄を長押しして全部選び、コピーしてください</p>}
    </>
  );
}

/** 現実の時刻 (11/14 05:00) */
export function realTime(ms: number): string {
  return new Date(ms).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** datetime-local の値 (手元の時刻、分まで) */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  d.setMinutes(0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
