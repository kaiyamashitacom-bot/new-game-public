// ゲームの中のチャット (11/16「チャットは追加」、app/server PROTOCOL 25 章)。サーバー部
// サーバーの世界だけ (一人で遊ぶ手元の Worker では出さない。App.tsx は SERVER のときだけこれを置く)。
// 開くボタン (読んでいない数の印つき) とパネルをここにまとめ、App.tsx には 1 行だけ足す。
// 欄: 全体 / 同盟 / 国どうし (相手の国を選ぶ)。ほかの人の文の名前を押すと「通報する」(安全の仕組みは通報だけ。ユーザー 11/16)。
// 管理する人の画面 (AdminScreen) の「チャット」のタブ (ChatReportsTab) に通報の一覧を出す。
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CountryView, ToWorker } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import {
  CHAT_MAX_LEN,
  EMPTY_CHAT,
  charCount,
  chatReduce,
  chatReports,
  keyOf,
  loadRead,
  markRead,
  pairPartners,
  saveRead,
  totalUnread,
  unreadCounts,
  type ChatKey,
  type ChatState,
} from './chatModel';
import './chat.css';

type Props = {
  client?: SimClient | ServerClient;
  /** 自分の国 (0 = まだない) */
  me: number;
  countries: CountryView[];
};

const hm = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function ChatHost({ client, me, countries }: Props) {
  const [s, setS] = useState<ChatState>(EMPTY_CHAT);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'ally' | 'pair'>('all');
  const [partner, setPartner] = useState(0);
  const [read, setRead] = useState<Partial<Record<ChatKey, number>>>({});
  const [text, setText] = useState('');
  const [pick, setPick] = useState<number | undefined>();
  const [reporting, setReporting] = useState<{ id: number; reason: string } | undefined>();
  /** 通報を送った知らせ (断られたら s.error の方が出る) */
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  /** 送った文 (断られたら入力に戻す) */
  const pendingRef = useRef<string | undefined>(undefined);
  const send = useCallback((m: ToWorker) => client?.send(m), [client]);

  useEffect(() => {
    if (!client) return;
    const off = client.on((m) => {
      if ((m.type as string) === 'welcome' || m.type === 'player') client.send({ type: 'chat', op: 'history' });
      if (m.type === 'chatReports') chatReports.set(m.reports);
      if (m.type === 'chatError' && m.op === 'send' && pendingRef.current !== undefined) {
        const back = pendingRef.current;
        pendingRef.current = undefined;
        setText((t) => (t ? t : back));
      }
      if (m.type === 'chat' && !m.full) pendingRef.current = undefined;
      if (m.type === 'chatError') setNotice('');
      if (m.type === 'chat' || m.type === 'chatError' || m.type === 'chatReports') setS((x) => chatReduce(x, m));
    });
    client.send({ type: 'chat', op: 'history' });
    return off;
  }, [client]);
  useEffect(() => setRead(loadRead(s.you)), [s.you]);

  const key: ChatKey = tab === 'pair' ? `pair:${partner}` : tab;
  const unread = useMemo(() => unreadCounts(s, me, read), [s, me, read]);
  const total = totalUnread(unread);
  const pairUnread = [...unread].reduce((n, [k, v]) => (k.startsWith('pair:') ? n + v : n), 0);
  // 開いている欄は読んだことにする
  useEffect(() => {
    if (!open || (tab === 'pair' && !partner)) return;
    const next = markRead(s, me, read, key);
    if (next !== read) {
      setRead(next);
      saveRead(s.you, next);
    }
  }, [open, tab, partner, key, s, me, read]);
  const shown = useMemo(() => s.lines.filter((l) => keyOf(l, me) === key), [s.lines, me, key]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length, open, key]);

  const name = useCallback((id: number) => countries.find((c) => c.id === id)?.name ?? `国 ${id}`, [countries]);
  const partners = useMemo(() => pairPartners(s, me), [s, me]);
  // 国どうしの欄を開いて相手がまだなら、最近話した国 (読んでいない物があればその国)
  useEffect(() => {
    if (tab !== 'pair' || partner || !partners.length) return;
    setPartner(partners.find((c) => (unread.get(`pair:${c}`) ?? 0) > 0) ?? partners[0]);
  }, [tab, partner, partners, unread]);
  // 選べる相手: 話したことのある国、建国した国 (遊ぶ人の国)、ほかの生きている国
  const choices = useMemo(() => {
    const alive = countries.filter((c) => c.alive && c.id !== me);
    const founded = alive.filter((c) => c.flag && !partners.includes(c.id));
    const rest = alive.filter((c) => !c.flag && !partners.includes(c.id));
    return [...partners.map((id) => ({ id, name: name(id) })), ...founded, ...rest];
  }, [countries, me, partners, name]);
  const len = charCount(text.trim());
  const canSend = len > 0 && len <= CHAT_MAX_LEN && (tab !== 'pair' || partner > 0) && (tab === 'all' || me > 0);
  const submit = () => {
    if (!canSend) return;
    pendingRef.current = text.trim();
    send({ type: 'chat', op: 'send', ch: tab, ...(tab === 'pair' ? { to: partner } : {}), text: text.trim() });
    setText('');
  };

  return (
    <>
      <button className={`chat-fab ${open ? 'on' : ''}`} aria-label={`チャット${total ? ` (読んでいない ${total})` : ''}`} aria-pressed={open} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">💬</span>
        {total > 0 && !open && <span className="chat-badge">{total > 99 ? '99+' : total}</span>}
      </button>
      {open && (
        <section className="chat" role="dialog" aria-label="チャット">
          <header className="chat-head">
            <h2>チャット</h2>
            <nav className="chat-tabs" role="tablist">
              {(
                [
                  ['all', '全体', unread.get('all') ?? 0],
                  ['ally', '同盟', unread.get('ally') ?? 0],
                  ['pair', '国どうし', pairUnread],
                ] as const
              ).map(([k, label, n]) => (
                <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                  {label}
                  {n > 0 && <span className="chat-dot">{n}</span>}
                </button>
              ))}
            </nav>
            <button className="chat-x" aria-label="閉じる" onClick={() => setOpen(false)}>
              ×
            </button>
          </header>
          {tab === 'pair' && (
            <div className="chat-partner">
              <label>
                相手の国
                <select value={partner || ''} onChange={(e) => setPartner(Number(e.target.value))}>
                  <option value="">選ぶ…</option>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {(unread.get(`pair:${c.id}`) ?? 0) > 0 ? ` (${unread.get(`pair:${c.id}`)})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="chat-list" ref={listRef}>
            {tab !== 'all' && !me && <p className="chat-note">国を持つと、同盟・国どうしで話せる。</p>}
            {tab === 'pair' && me > 0 && !partner && <p className="chat-note">話す相手の国を選んで。相手の国に遊ぶ人がいるときだけ届く。</p>}
            {tab === 'ally' && me > 0 && <p className="chat-note">自国と同盟の国だけに見える。</p>}
            {shown.length === 0 && (tab === 'all' || (tab === 'pair' && partner > 0)) && <p className="chat-note">まだ何もない。</p>}
            {shown.map((l) => {
              const mine = l.from === s.you;
              return (
                <div key={l.id} className={`chat-line ${mine ? 'mine' : ''}`}>
                  <button className="chat-meta" disabled={mine} aria-expanded={pick === l.id} onClick={() => setPick((p) => (p === l.id ? undefined : l.id))}>
                    <b>{l.name}</b>
                    {l.fc > 0 && <span className="chat-cn">{l.cn || name(l.fc)}</span>}
                    <time>{hm(l.at)}</time>
                  </button>
                  <p className="chat-text">{l.text}</p>
                  {pick === l.id && (
                    <div className="chat-acts">
                      {!mine && <button onClick={() => setReporting({ id: l.id, reason: '' })}>通報する</button>}
                    </div>
                  )}
                  {reporting?.id === l.id && (
                    <div className="chat-report">
                      <input value={reporting.reason} maxLength={100} placeholder="理由 (なくてもよい)" onChange={(e) => setReporting({ id: l.id, reason: e.target.value })} />
                      <button
                        className="primary"
                        onClick={() => {
                          send({ type: 'chat', op: 'report', id: l.id, reason: reporting.reason.trim() });
                          setNotice(`${l.name}の文を通報した (管理する人に届く)`);
                          setReporting(undefined);
                          setPick(undefined);
                        }}
                      >
                        送る
                      </button>
                      <button onClick={() => setReporting(undefined)}>やめる</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {notice && <p className="chat-notice">{notice}</p>}
          {s.error && (
            <p className="chat-error" role="alert">
              {s.error}
            </p>
          )}
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              value={text}
              rows={1}
              placeholder={tab === 'all' ? '全体へ' : tab === 'ally' ? '同盟へ' : partner ? `${name(partner)}へ` : '相手の国を選んで'}
              disabled={(tab !== 'all' && !me) || (tab === 'pair' && !partner)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <span className={`chat-count ${len > CHAT_MAX_LEN ? 'over' : ''}`}>
              {len}/{CHAT_MAX_LEN}
            </span>
            <button className="primary" type="submit" disabled={!canSend}>
              送る
            </button>
          </form>
        </section>
      )}
    </>
  );
}

/** 管理する人の画面の「チャット」のタブ: 片付いていない通報 (新しい順)。片付ける = 一覧から外す (文はそのまま) */
export function ChatReportsTab({ send }: { send: (m: ToWorker) => void }) {
  const reports = useSyncExternalStore(chatReports.subscribe, chatReports.get);
  useEffect(() => send({ type: 'admin', op: 'chatReports' }), [send]);
  if (!reports.length) return <p className="muted">通報はない。</p>;
  return (
    <ul className="chat-reports">
      {[...reports].reverse().map((r) => (
        <li key={r.id}>
          <p className="small muted">
            {new Date(r.at).toLocaleString('ja-JP')} ・ {r.byName} が通報{r.reason ? `「${r.reason}」` : ''}
          </p>
          <p>
            <b>{r.line.name}</b>
            {r.line.cn && <span className="muted"> ({r.line.cn})</span>}
            <span className="muted small"> {r.line.ch === 'all' ? '全体' : r.line.ch === 'ally' ? '同盟' : '国どうし'}</span>
          </p>
          <p className="chat-reported">{r.line.text}</p>
          <div className="chat-acts">
            <button onClick={() => send({ type: 'admin', op: 'chatDismiss', id: r.id })}>片付ける</button>
          </div>
        </li>
      ))}
    </ul>
  );
}
