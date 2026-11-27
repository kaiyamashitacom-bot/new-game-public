// 提案の組み立て (S4-02・S4-05、見本 art/mockups/stage4.html 3): 右のパネル。地図は左に出したまま。
// ひな形の条項カードを足し引きし、領土・非武装の帯は地図のマスを押して選ぶ。講和は「戦勝の点 / 使った重さ」の帯。
// 出せるかは Worker / サーバーの diploCheck (sim の checkClauses・peaceWeight・victoryPoints) で前もって見る。最後の答えは sim。
// 届いた提案の「中身を見る」もここ (answering): 読むだけで、受ける / 断る / 直して出し直す。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CountryView, UiCommand } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import { Flag } from './FlagFace';
import {
  ARMY_WHAT,
  MAX_CLAUSES,
  MAX_HEXES,
  TRADE_RES,
  clauseName,
  clauseText,
  daysName,
  leftText,
  mapHexes,
  resName,
  techName,
  templateDays,
  templateName,
  templateWar,
  tradeHint,
  type ClauseLike,
  type DiploCheck,
  type DiploProposal,
  type DiploView,
} from './diplo';

export type Draft = {
  target: number;
  template: string;
  clauses: ClauseLike[];
  days: number;
  filed: boolean;
  /** 届いた提案の中身を見ている (答える) */
  answering?: DiploProposal;
};

type Props = {
  client?: SimClient | ServerClient;
  draft: Draft;
  setDraft: (d: Draft | undefined) => void;
  view?: DiploView;
  me: number;
  name: (id: number) => string;
  countries: CountryView[];
  msPerTick: number;
  setPick: (fn: ((hex: number) => void) | undefined) => void;
  result?: { ok: boolean; text: string };
  onSend: (cmd: UiCommand, text: string) => void;
  onAnswer: (p: DiploProposal, accept: boolean) => void;
  onClose: () => void;
};

const WAR_ADD = ['territory', 'reparation', 'demilitarized', 'armyCap', 'nonAggression', 'payment', 'puppet'];
const PEACE_ADD = ['nonAggression', 'alliance', 'passage', 'trade', 'tech', 'payment', 'royalty', 'reparation', 'demilitarized', 'armyCap', 'territory'];
const DAY_CHOICES = [30, 180, 365, 730, 1825, -1];

/** 足すときのはじめの形 */
function newClause(kind: string, me: number, them: number, war: boolean, view?: DiploView): ClauseLike {
  switch (kind) {
    case 'territory':
      return { kind, from: war ? them : me, hexes: [] };
    case 'demilitarized':
      return { kind, country: them, hexes: [] };
    case 'reparation':
      return { kind, payer: war ? them : me, res: 'money', perDay: 10000, days: 365 };
    case 'royalty':
      return { kind, payer: them, res: 'money', perDay: 1000, days: 365 };
    case 'payment':
      return { kind, payer: war ? them : me, res: 'money', amount: 100000 };
    case 'armyCap':
      return { kind, country: them, what: 'land', max: 20 };
    case 'trade':
      return { kind, from: me, give: 'money', giveAmt: 10000, get: 'iron', getAmt: 5000 };
    case 'tech':
      return { kind, from: me, node: view?.techs[view.techs.length - 1] ?? '' };
    case 'puppet':
      return { kind, country: them };
    default:
      return { kind };
  }
}

export function ProposalPanel({ client, draft, setDraft, view, me, name, countries, msPerTick, setPick, result, onSend, onAnswer, onClose }: Props) {
  const them = draft.target;
  const war = templateWar(draft.template);
  const reading = !!draft.answering;
  const [picking, setPicking] = useState<number | undefined>();
  const [check, setCheck] = useState<DiploCheck | undefined>();
  const seq = useRef(0);
  const c = countries.find((x) => x.id === them);
  const row = view?.rows.find((r) => r.id === them);
  const pair: [number, number] = reading ? [draft.answering!.from, draft.answering!.to] : [me, them];

  // 地図のマスを押す → 選んでいる条項のマスを足す / 外す
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    if (picking === undefined || reading) {
      setPick(undefined);
      return;
    }
    setPick((h: number) => {
      const d = draftRef.current;
      const cl = d.clauses[picking];
      if (!cl) return;
      const hx = new Set((cl.hexes as number[]) ?? []);
      if (hx.has(h)) hx.delete(h);
      else if (mapHexes(d.clauses) < MAX_HEXES) hx.add(h);
      const clauses = d.clauses.map((x, i) => (i === picking ? { ...x, hexes: [...hx] } : x));
      setDraft({ ...d, clauses });
    });
    return () => setPick(undefined);
  }, [picking, reading, setPick, setDraft]);

  // 出せるかを前もって聞く (変えるたびに。答えは seq の新しい物だけ)
  useEffect(() => {
    if (!client || reading) return;
    const my = ++seq.current;
    const off = client.on((m) => {
      if (m.type === 'diploCheck' && m.seq === my) setCheck(m.check);
    });
    const t = setTimeout(() => client.send({ type: 'diploCheck', seq: my, target: them, template: draft.template, clauses: draft.clauses, days: draft.days }), 120);
    return () => {
      clearTimeout(t);
      off();
    };
  }, [client, draft, them, reading]);

  const set = (i: number, patch: Partial<ClauseLike>) => setDraft({ ...draft, clauses: draft.clauses.map((x, k) => (k === i ? ({ ...x, ...patch } as ClauseLike) : x)) });
  const remove = (i: number) => {
    if (picking === i) setPicking(undefined);
    else if (picking !== undefined && picking > i) setPicking(picking - 1);
    setDraft({ ...draft, clauses: draft.clauses.filter((_, k) => k !== i) });
  };
  const add = (kind: string) => {
    const cl = newClause(kind, me, them, war, view);
    setDraft({ ...draft, clauses: [...draft.clauses, cl] });
    if (kind === 'territory' || kind === 'demilitarized') setPicking(draft.clauses.length);
  };
  const fixedDays = templateDays(draft.template) === 0;
  const vp = check?.vp ?? Math.max(0, row?.vp ?? 0);
  const used = check?.weight ?? 0;
  const reason = reading ? null : check?.reason;
  const addKinds = (war ? WAR_ADD : PEACE_ADD).filter((k) => !(['nonAggression', 'alliance', 'puppet'].includes(k) && draft.clauses.some((x) => x.kind === k)));
  const hexCount = mapHexes(draft.clauses);
  const designs = useMemo(() => [...(view?.designs.mine ?? []), ...(view?.designs.others ?? [])], [view]);

  const sendIt = () => {
    onSend({ kind: 'propose', target: them, template: draft.template, clauses: draft.clauses, days: draft.days, ...(draft.filed ? { filed: true } : {}) } as unknown as UiCommand, `${name(them)}に${templateName(draft.template)}を提案した`);
  };

  return (
    <aside className="panel dp-prop" role="dialog" aria-label={`${templateName(draft.template)}の提案`}>
      <div className="dp-ph">
        {c?.flag && <Flag flag={c.flag} width={24} />}
        <h4>
          {reading ? `${name(draft.answering!.from)}からの${templateName(draft.template)}` : `${templateName(draft.template)} — ${name(them)}`}
        </h4>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      {war && (
        <div className="dp-vband">
          <div className="dp-vl">
            <span>
              戦勝の点 <b className="num">{vp}</b>
            </span>
            <span>
              / 使った重さ <b className="num">{used}</b>
            </span>
            <span className={`dp-rest ${used > vp ? 'ng' : ''}`}>残り {vp - used}</span>
          </div>
          <div className="dp-vmeter">
            <i style={{ width: `${vp > 0 ? Math.min(100, (used / vp) * 100) : used > 0 ? 100 : 0}%` }} className={used > vp ? 'over' : ''} />
          </div>
          {/* 決まりの説明は横向きの高さを取るので、たたんでおく */}
          <details className="small muted dp-vrule">
            <summary>点と重さの決まり</summary>
            点: 都市 20・首都 50・占領中のマス 1・沈めた艦・壊した師団 3 (取られた分を引く)。重さ: 1 マス 1・都市 20・お金 1,000 = 1・帯 1 マス 0.5・軍の上限 30・不可侵 1 年 5
          </details>
        </div>
      )}
      <div className="dp-pb">
        {reading && (
          <p className="small muted">
            返事の期限 {leftText(draft.answering!.expires - (view?.tick ?? 0), msPerTick)}。答えないと留守の指示の答え、なければ断る
          </p>
        )}
        {draft.clauses.map((cl, i) => (
          <div key={i} className={`dp-ccard ${picking === i ? 'picking' : ''}`}>
            <div className="dp-ct">
              <b>{clauseName(cl.kind)}</b>
              <span className="small muted">{clauseText(cl, pair, name)}</span>
            </div>
            {!reading && cl.kind !== 'statusQuo' && (
              <button className="dp-rm" onClick={() => remove(i)} aria-label={`${clauseName(cl.kind)}を外す`}>
                ×
              </button>
            )}
            {!reading && <ClauseEdit cl={cl} i={i} me={me} them={them} name={name} view={view} designs={designs} picking={picking === i} onPicking={(on) => setPicking(on ? i : undefined)} set={set} heldHexes={row?.held} />}
          </div>
        ))}
        {!reading && draft.clauses.length < MAX_CLAUSES && (
          <>
            <div className="dp-sec">条項を足す ({draft.clauses.length} / {MAX_CLAUSES})</div>
            <div className="dp-addl">
              {addKinds.map((k) => (
                <button key={k} onClick={() => add(k)}>
                  {clauseName(k)}
                </button>
              ))}
            </div>
          </>
        )}
        {!reading && (
          <div className="dp-opts">
            <label className="small">
              長さ{' '}
              {fixedDays ? (
                <b>{daysName(0)}</b>
              ) : (
                <select value={draft.days} onChange={(e) => setDraft({ ...draft, days: Number(e.target.value) })}>
                  {[...new Set([draft.days, ...DAY_CHOICES])].map((d) => (
                    <option key={d} value={d}>
                      {daysName(d)}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <label className="small dp-check">
              <input type="checkbox" checked={draft.filed} onChange={(e) => setDraft({ ...draft, filed: e.target.checked })} />
              協約連盟に届け出る (破ると総会で自動の制裁の議案)
            </label>
          </div>
        )}
        {hexCount > 0 && <p className="small muted">地図のマス {hexCount} / {MAX_HEXES} (白 = 渡す領土、斜線 = 非武装の帯)</p>}
      </div>
      {result && <p className={`dp-res small ${result.ok ? 'ok' : 'ng'}`}>{result.text}</p>}
      {reason && <p className="dp-res small ng">{reason}</p>}
      <div className="dp-pf">
        {reading ? (
          <>
            <button onClick={() => onAnswer(draft.answering!, false)}>断る</button>
            <button onClick={() => setDraft({ ...draft, answering: undefined, target: draft.answering!.from })}>直して出す</button>
            <button className="primary" onClick={() => onAnswer(draft.answering!, true)}>
              受ける
            </button>
          </>
        ) : (
          <>
            <button onClick={onClose}>やめる</button>
            <button className="primary" disabled={!!reason || !check} onClick={sendIt}>
              提案する
            </button>
          </>
        )}
      </div>
    </aside>
  );
}

const toK = (v: string) => Math.max(0, Math.round(Number(v) * 1000));

function ClauseEdit({
  cl,
  i,
  me,
  them,
  name,
  view,
  designs,
  picking,
  onPicking,
  set,
  heldHexes,
}: {
  cl: ClauseLike;
  i: number;
  me: number;
  them: number;
  name: (id: number) => string;
  view?: DiploView;
  designs: { id: number; country: number; name: string; origin?: number }[];
  picking: boolean;
  onPicking: (on: boolean) => void;
  set: (i: number, patch: Partial<ClauseLike>) => void;
  heldHexes?: number[];
}) {
  const who = (key: string) => (
    <select value={Number(cl[key])} onChange={(e) => set(i, { [key]: Number(e.target.value) })} aria-label="国">
      <option value={me}>{name(me)}</option>
      <option value={them}>{name(them)}</option>
    </select>
  );
  const res = (key: string) => (
    <select value={String(cl[key])} onChange={(e) => set(i, { [key]: e.target.value })} aria-label="資源">
      {TRADE_RES.map((r) => (
        <option key={r} value={r}>
          {resName(r)}
        </option>
      ))}
    </select>
  );
  const num = (key: string, k1000 = true, label = '量') => (
    <input type="number" min={0} inputMode="decimal" aria-label={label} value={k1000 ? Number(cl[key]) / 1000 : Number(cl[key])} onChange={(e) => set(i, { [key]: k1000 ? toK(e.target.value) : Math.max(0, Math.floor(Number(e.target.value))) })} />
  );
  switch (cl.kind) {
    case 'trade':
      return (
        <div className="dp-ce">
          {who('from')} が {res('give')} {num('giveAmt')}/日 → 相手が {res('get')} {num('getAmt')}/日
          {view && <span className="small muted dp-hint">{tradeHint(cl, me, view.prices)}</span>}
        </div>
      );
    case 'reparation':
    case 'royalty':
      return (
        <div className="dp-ce">
          {who('payer')} が {res('res')} {num('perDay')}/日 を {num('days', false, '日数')} 日
        </div>
      );
    case 'payment':
      return (
        <div className="dp-ce">
          {who('payer')} が {res('res')} {num('amount')} を 1 回
        </div>
      );
    case 'armyCap':
      return (
        <div className="dp-ce">
          {who('country')} の
          <select value={String(cl.what)} onChange={(e) => set(i, { what: e.target.value })} aria-label="軍の種類">
            {Object.entries(ARMY_WHAT).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          を {num('max', false, '上限')} まで
        </div>
      );
    case 'passage':
      return (
        <div className="dp-ce">
          <select value={cl.grantor === undefined ? 'both' : String(cl.grantor)} onChange={(e) => set(i, { grantor: e.target.value === 'both' ? undefined : Number(e.target.value) })} aria-label="通す国">
            <option value="both">おたがい</option>
            <option value={me}>{name(me)}の土地を通す</option>
            <option value={them}>{name(them)}の土地を通る</option>
          </select>
        </div>
      );
    case 'tech':
      return (
        <div className="dp-ce">
          <select value={String(cl.node)} onChange={(e) => set(i, { node: e.target.value, from: me })} aria-label="研究">
            {(view?.techs ?? []).map((k) => (
              <option key={k} value={k}>
                {techName(k)}
              </option>
            ))}
          </select>
          を渡す
        </div>
      );
    case 'blueprint': {
      const from = Number(cl.from);
      const list = designs.filter((d) => d.country === from && !d.origin);
      return (
        <div className="dp-ce">
          {who('from')} の
          <select value={Number(cl.design)} onChange={(e) => set(i, { design: Number(e.target.value) })} aria-label="設計">
            {list.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            {!list.length && <option value={-1}>売れる設計がない</option>}
          </select>
          <select value={cl.lease === undefined ? 'sell' : String(cl.lease)} onChange={(e) => set(i, { lease: e.target.value === 'sell' ? undefined : Number(e.target.value) })} aria-label="売る・貸す">
            <option value="sell">売る</option>
            <option value="365">1 年貸す (同盟国だけ)</option>
            <option value="730">2 年貸す (同盟国だけ)</option>
          </select>
        </div>
      );
    }
    case 'territory':
    case 'demilitarized': {
      const hx = (cl.hexes as number[]) ?? [];
      return (
        <div className="dp-ce">
          {cl.kind === 'territory' ? <>{who('from')} が渡す</> : <>{who('country')} が置かない</>}
          <button className={`small-btn ${picking ? 'on' : ''}`} aria-pressed={picking} onClick={() => onPicking(!picking)}>
            {picking ? '地図で選んでいる (押すと終わる)' : `地図で選ぶ (${hx.length} マス)`}
          </button>
          {cl.kind === 'territory' && Number(cl.from) === them && heldHexes && heldHexes.length > 0 && (
            <button className="small-btn" onClick={() => set(i, { hexes: [...heldHexes] })}>
              占領中の {heldHexes.length} マス
            </button>
          )}
          {hx.length > 0 && (
            <button className="small-btn" onClick={() => set(i, { hexes: [] })}>
              選び直す
            </button>
          )}
        </div>
      );
    }
    default:
      return null;
  }
}
