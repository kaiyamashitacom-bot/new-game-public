// 外交 (S4-13) の窓口。Worker / サーバーとのやりとりはここだけ: { type: 'diplo', open } で DiploView を受け、
// 命令 (propose・answerProposal・withdrawProposal・breakTreaty・seize・answerAllyCall・leaveAlliance・requestSample・
// 会議の 4 つ) を送り、commandResult の答え (断られた理由は sim の字のまま) を 1 行で出す。
// 出す物: 届いた提案と参戦の呼びかけの札 (いつも)・外交の画面 (open のとき)・提案の組み立て (右のパネル、地図でマスを選べる)。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CountryView, UiCommand } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import { Flag, Face } from './FlagFace';
import { DiploScreen } from './DiploScreen';
import { ProposalPanel, type Draft } from './ProposalPanel';
import { clauseName, clauseText, leftText, templateName, type DiploProposal, type DiploView } from './diplo';
import './diplo.css';

type Props = {
  client?: SimClient | ServerClient;
  me: number;
  countries: CountryView[];
  tick: number;
  msPerTick: number;
  /** 外交の画面を開いている */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** 「相場」の札 → 相場のパネル */
  onMarket: () => void;
  /** 地図のマスを押したときに呼ぶ関数 (提案の領土・非武装の帯を選ぶあいだ)。undefined でふつうに戻す */
  setPick: (fn: ((hex: number) => void) | undefined) => void;
  /** 地図の印: 効いている非武装の帯 (斜線) と組み立て中の条項のマス */
  onMapMarks: (marks: { dmz: number[]; territory: number[]; draftDmz: number[] }) => void;
  /** 届いた提案と参戦の呼びかけの数 (上の帯の「外交」の数) */
  onCount: (n: number) => void;
  onJumpHex?: (hex: number) => void;
  /** 国ごとの関係 (戦争・同盟・不可侵・平和)。地図の国境の色に使う (11/16 ユーザーの一覧、RelationKey) */
  onRelations?: (rows: { id: number; state: DiploView['rows'][number]['state'] }[]) => void;
};

const KINDS = new Set(['propose', 'answerProposal', 'withdrawProposal', 'breakTreaty', 'seize', 'answerAllyCall', 'leaveAlliance', 'requestSample', 'submitMotion', 'supportMotion', 'setVote', 'leaveCouncil']);

export function DiploHost({ client, me, countries, tick, msPerTick, open, onOpen, onMarket, setPick, onMapMarks, onCount, onJumpHex, onRelations }: Props) {
  const [view, setView] = useState<DiploView | undefined>();
  const [late, setLate] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | undefined>();
  const [draft, setDraft] = useState<Draft | undefined>();
  const [picked, setPicked] = useState<number | undefined>();
  /** 札を「あとで」にした提案・呼びかけ (この画面のあいだだけ) */
  const [later, setLater] = useState<Set<string>>(new Set());
  const pending = useRef<{ kind: string; text: string } | undefined>(undefined);

  useEffect(() => {
    if (!client) return;
    const off = client.on((m) => {
      if (m.type === 'diplo') {
        if (m.view.country === me) setView(m.view);
      } else if (m.type === 'commandResult' && KINDS.has(m.kind)) {
        const p = pending.current?.kind === m.kind ? pending.current : undefined;
        if (m.ok) {
          pending.current = undefined;
          setResult({ ok: true, text: p?.text ?? '受け付けた' });
        } else {
          pending.current = undefined;
          setResult({ ok: false, text: `断られた: ${m.reason ?? '理由なし'}` });
        }
      }
    });
    return off;
  }, [client, me]);
  useEffect(() => {
    if (view) onRelations?.(view.rows.map((r) => ({ id: r.id, state: r.state })));
  }, [view, onRelations]);
  // 開いているあいだは毎日、閉じていても届いた提案が変われば送ってもらう
  useEffect(() => {
    client?.send({ type: 'diplo', open });
    if (!open) return;
    setLate(false);
    const t = setTimeout(() => setLate(true), 3000);
    return () => clearTimeout(t);
  }, [client, open]);

  const name = useCallback((id: number) => (id === me ? '自国' : (countries.find((c) => c.id === id)?.name ?? `国 ${id}`)), [countries, me]);
  const send = useCallback(
    (cmd: UiCommand, text: string) => {
      pending.current = { kind: cmd.kind, text };
      setResult(undefined);
      client?.send({ type: 'command', cmd });
    },
    [client],
  );

  // 地図の印
  const dmzHexes = useMemo(() => [...new Set((view?.dmz ?? []).flatMap((z) => z.hexes))], [view]);
  useEffect(() => {
    const terr = draft ? draft.clauses.flatMap((c) => (c.kind === 'territory' ? ((c.hexes as number[]) ?? []) : [])) : [];
    const dz = draft ? draft.clauses.flatMap((c) => (c.kind === 'demilitarized' ? ((c.hexes as number[]) ?? []) : [])) : [];
    onMapMarks({ dmz: dmzHexes, territory: terr, draftDmz: dz });
  }, [draft, dmzHexes, onMapMarks]);
  useEffect(() => () => onMapMarks({ dmz: [], territory: [], draftDmz: [] }), [onMapMarks]);

  // 札の数
  const cards = useMemo(() => {
    if (!view) return [] as ({ kind: 'p'; p: DiploProposal } | { kind: 'c'; ally: number; enemy: number; until: number })[];
    return [...view.calls.map((c) => ({ kind: 'c' as const, ...c })), ...view.incoming.map((p) => ({ kind: 'p' as const, p }))];
  }, [view]);
  useEffect(() => onCount(cards.length), [cards.length, onCount]);
  const shown = cards.filter((c) => !later.has(c.kind === 'p' ? `p${c.p.id}` : `c${c.enemy}`));

  const startDraft = useCallback(
    (d: Draft) => {
      setDraft(d);
      onOpen(false);
    },
    [onOpen],
  );
  const closeDraft = useCallback(() => {
    setDraft(undefined);
    setPick(undefined);
  }, [setPick]);

  const answer = (p: DiploProposal, accept: boolean) =>
    send({ kind: 'answerProposal', id: p.id, accept } as UiCommand, `${name(p.from)}の${templateName(p.template)}の提案を${accept ? '受けた' : '断った'}`);

  const card = shown[0];
  return (
    <>
      {card && !draft && !open && (
        <div className="dp-cards" role="alert">
          {/* 答えの 1 行は札の束の頭に (別に出すと札に重なる) */}
          {result && (
            <div className={`dp-result in ${result.ok ? 'ok' : 'ng'}`} role="status" onClick={() => setResult(undefined)}>
              {result.text}
            </div>
          )}
          {card.kind === 'p' ? (
            <ProposalCard
              p={card.p}
              country={countries.find((c) => c.id === card.p.from)}
              rel={view?.rows.find((r) => r.id === card.p.from)?.rel}
              name={name}
              left={leftText(card.p.expires - (view?.tick ?? tick), msPerTick)}
              onAnswer={(a) => answer(card.p, a)}
              onLook={() => startDraft({ target: card.p.from, template: card.p.template, clauses: card.p.clauses.map((c) => ({ ...c })), days: card.p.days, filed: !!card.p.filed, answering: card.p })}
            />
          ) : (
            <div className="dp-card">
              <div className="dp-card-h">
                <b>同盟国 {name(card.ally)} が {name(card.enemy)} に宣戦されました</b>
                <span className="small muted">参戦を選べます (期限 {leftText(card.until - (view?.tick ?? tick), msPerTick)})。参戦は猶予なし・「同時に 2 か国まで」に数えない。選ばないと同盟の約束を破った扱い (関係 −50)</span>
              </div>
              <div className="dp-card-b">
                <button onClick={() => send({ kind: 'answerAllyCall', enemy: card.enemy, join: false } as UiCommand, `${name(card.enemy)}との戦争に参戦しない`)}>参戦しない</button>
                <button onClick={() => setLater((s) => new Set(s).add(`c${card.enemy}`))}>あとで</button>
                <button className="primary" onClick={() => send({ kind: 'answerAllyCall', enemy: card.enemy, join: true } as UiCommand, `${name(card.enemy)}に宣戦した (同盟の約束)`)}>
                  参戦する
                </button>
              </div>
            </div>
          )}
          {shown.length > 1 && (
            <button className="dp-more" onClick={() => onOpen(true)}>
              ほか {shown.length - 1} 件 — 外交の画面で見る
            </button>
          )}
          {card.kind === 'p' && (
            <button className="dp-later small-btn" onClick={() => setLater((s) => new Set(s).add(`p${card.p.id}`))}>
              あとで (期限までに答えないと留守の指示の答え、なければ断る)
            </button>
          )}
        </div>
      )}
      {result && !open && !draft && !card && (
        <div className={`dp-result ${result.ok ? 'ok' : 'ng'}`} role="status" onClick={() => setResult(undefined)}>
          {result.text}
        </div>
      )}
      {open && !draft && (
        <DiploScreen
          client={client}
          view={view}
          late={late}
          me={me}
          countries={countries}
          tick={view?.tick ?? tick}
          msPerTick={msPerTick}
          picked={picked}
          onPick={setPicked}
          name={name}
          result={result}
          send={send}
          onDraft={startDraft}
          onMarket={onMarket}
          onClose={() => onOpen(false)}
          onJumpHex={onJumpHex}
        />
      )}
      {draft && (
        <ProposalPanel
          client={client}
          draft={draft}
          setDraft={setDraft}
          view={view}
          me={me}
          name={name}
          countries={countries}
          msPerTick={msPerTick}
          setPick={setPick}
          result={result}
          onSend={(cmd, text) => {
            send(cmd, text);
          }}
          onAnswer={(p, a) => {
            answer(p, a);
            closeDraft();
          }}
          onClose={() => {
            closeDraft();
            onOpen(true);
          }}
        />
      )}
    </>
  );
}

function ProposalCard({ p, country, rel, name, left, onAnswer, onLook }: { p: DiploProposal; country?: CountryView; rel?: number; name: (id: number) => string; left: string; onAnswer: (accept: boolean) => void; onLook: () => void }) {
  return (
    <div className="dp-card">
      {/* 顔のない国 (もとからある国) は顔の列を作らない (列がずれて国名が 1 字ずつ縦に並んでいた) */}
      <div className={`dp-card-h dp-card-who ${country?.leader ? '' : 'noface'}`}>
        {country?.flag ? <Flag flag={country.flag} width={36} /> : <span className="dp-swatch card" style={{ background: hex(country?.color) }} />}
        {country?.leader && (
          <span className="dp-face">
            <Face face={country.leader.face} size={40} />
          </span>
        )}
        <span className="dp-who">
          <b>
            {name(p.from)}から{templateName(p.template)}の提案
          </b>
          <span className="small muted">
            {country?.leader ? `${country.leader.name}・` : ''}関係 {rel ?? 0}
            {p.council ? '・協約連盟の停戦の呼びかけ' : ''}
          </span>
        </span>
        <span className="dp-lim small muted">
          返事の期限
          <b>{left}</b>
        </span>
      </div>
      <div className="dp-chips">
        {p.clauses.map((c, i) => (
          <span key={i} className="dp-chip" title={clauseText(c, [p.from, p.to], name)}>
            {clauseName(c.kind)}
            <span className="muted"> {clauseText(c, [p.from, p.to], name)}</span>
          </span>
        ))}
      </div>
      <div className="dp-card-b">
        <button onClick={() => onAnswer(false)}>断る</button>
        <button onClick={onLook}>中身を見る</button>
        <button className="primary" onClick={() => onAnswer(true)}>
          受ける
        </button>
      </div>
    </div>
  );
}

export const hex = (c?: number) => `#${(c ?? 0x888888).toString(16).padStart(6, '0')}`;
