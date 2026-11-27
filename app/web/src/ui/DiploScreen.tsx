// 外交の画面 (S4-13、見本 art/mockups/stage4.html 1・5・6): 上の帯の下を全部使う 1 枚。札は 国 / 会議 / 図面 / 相場。
// 国: 左に国の一覧 (関係の横棒・状態の札・人の国・眠った国・退会)、右に選んだ国 (結んだ条約・提案のボタン・出した提案)。
// 会議 (S4-09) と図面の売り買い (S4-10) は 1 枚ずつ。相場は今の相場のパネルを開く。
import { useState } from 'react';
import { IconLabel } from './Icon';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import type { CountryView, UiCommand } from '../worker/protocol';
import { Flag, Face } from './FlagFace';
import { hex } from './DiploHost';
import type { Draft } from './ProposalPanel';
import {
  MAX_OPEN,
  STATE_NAME,
  TEMPLATE_KEYS,
  canSeize,
  clauseName,
  clauseText,
  debtText,
  leftText,
  relTone,
  sortRows,
  templateBlock,
  templateClauses,
  templateDays,
  templateName,
  treatyLeft,
  type DiploRow,
  type DiploTreaty,
  type DiploView,
} from './diplo';
import { CouncilTab } from './CouncilTab';
import { AidBox } from './AidBox';
import { BlueprintTab } from './BlueprintTab';
import { ExerciseTab } from './ExerciseTab';
import { ColonyTab } from './ColonyTab';
import { Stage6Nation } from './Stage6Bits';

type Tab = 'nations' | 'council' | 'blueprint' | 'exercise' | 'colony';

type Props = {
  /** 援助の道を 1 国だけ聞く (AidBox) */
  client?: SimClient | ServerClient;
  view?: DiploView;
  /** 答えが 3 秒来ない (サーバーがまだ外交の形を送らない) */
  late: boolean;
  me: number;
  countries: CountryView[];
  tick: number;
  msPerTick: number;
  picked?: number;
  onPick: (id: number) => void;
  name: (id: number) => string;
  result?: { ok: boolean; text: string };
  send: (cmd: UiCommand, text: string) => void;
  onDraft: (d: Draft) => void;
  onMarket: () => void;
  onClose: () => void;
  onJumpHex?: (hex: number) => void;
};

export function DiploScreen(props: Props) {
  const { view, late, onClose, onMarket, result } = props;
  const [tab, setTab] = useState<Tab>('nations');
  const pend = view ? view.incoming.length + view.calls.length : 0;
  return (
    <section className="dp-sheet" role="dialog" aria-label="外交">
      <div className="dp-head">
        <div className="dp-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'nations'} className={tab === 'nations' ? 'on' : ''} onClick={() => setTab('nations')}>
            <IconLabel name="nations">国</IconLabel>
            {pend ? <span className="badge">{pend}</span> : null}
          </button>
          <button role="tab" aria-selected={tab === 'council'} className={tab === 'council' ? 'on' : ''} onClick={() => setTab('council')}>
            <IconLabel name="council">連盟</IconLabel>
          </button>
          <button role="tab" aria-selected={tab === 'blueprint'} className={tab === 'blueprint' ? 'on' : ''} onClick={() => setTab('blueprint')}>
            <IconLabel name="blueprint">図面</IconLabel>
          </button>
          <button role="tab" aria-selected={tab === 'exercise'} className={tab === 'exercise' ? 'on' : ''} onClick={() => setTab('exercise')}>
            <IconLabel name="army">演習</IconLabel>
            {view?.exercises?.list.some((e) => e.mine) ? <span className="badge">!</span> : null}
          </button>
          <button role="tab" aria-selected={tab === 'colony'} className={tab === 'colony' ? 'on' : ''} onClick={() => setTab('colony')}>
            <IconLabel name="land">植民地</IconLabel>
          </button>
          <button role="tab" aria-selected={false} onClick={onMarket}>
            <IconLabel name="market">相場</IconLabel>
          </button>
        </div>
        {result && <span className={`dp-res small ${result.ok ? 'ok' : 'ng'}`}>{result.text}</span>}
        <button className="icon-btn dp-x" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      {!view ? (
        <p className="muted dp-wait">{late ? 'サーバーがまだ外交の形を送りません (サーバー部の作業待ち)。手元の世界では使えます' : '読み込み中…'}</p>
      ) : tab === 'nations' ? (
        <NationsTab {...props} view={view} />
      ) : tab === 'council' ? (
        <CouncilTab view={view} me={props.me} countries={props.countries} msPerTick={props.msPerTick} name={props.name} send={props.send} />
      ) : tab === 'exercise' ? (
        <ExerciseTab view={view} me={props.me} msPerTick={props.msPerTick} name={props.name} send={props.send} />
      ) : tab === 'colony' ? (
        <ColonyTab view={view} send={props.send} onJumpHex={props.onJumpHex} />
      ) : (
        <BlueprintTab view={view} me={props.me} countries={props.countries} name={props.name} msPerTick={props.msPerTick} send={props.send} onDraft={props.onDraft} />
      )}
    </section>
  );
}

function RelBar({ rel, wide }: { rel: number; wide?: boolean }) {
  const half = Math.min(100, Math.abs(rel)) / 2;
  const tone = relTone(rel);
  return (
    <span className={`dp-rel ${wide ? 'w' : ''}`} aria-label={`関係 ${rel}`}>
      <i className={tone} style={rel >= 0 ? { left: '50%', width: `${half}%` } : { right: '50%', width: `${half}%` }} />
    </span>
  );
}

function StateTag({ row }: { row: DiploRow }) {
  const cls = row.state === 'war' ? 'war' : row.state === 'alliance' ? 'ally' : row.state === 'nonAggression' ? 'nap' : '';
  return <span className={`dp-tag ${cls}`}>{STATE_NAME[row.state]}</span>;
}

function NationsTab({ client, view, me, countries, tick, msPerTick, picked, onPick, name, send, onDraft, onJumpHex }: Props & { view: DiploView }) {
  const rows = sortRows(view.rows);
  const sel = rows.find((r) => r.id === picked) ?? rows[0];
  const cv = (id: number) => countries.find((c) => c.id === id);
  return (
    <div className="dp-body">
      <div className="dp-list" role="listbox" aria-label="国の一覧">
        {rows.map((r) => {
          const c = cv(r.id);
          return (
            <button key={r.id} role="option" aria-selected={r.id === sel?.id} className={`dp-row ${r.id === sel?.id ? 'on' : ''}`} onClick={() => onPick(r.id)}>
              {c?.flag ? <Flag flag={c.flag} width={24} /> : <span className="dp-swatch" style={{ background: hex(c?.color) }} />}
              <span className="dp-nm">
                {c?.name ?? `国 ${r.id}`}
                {r.human && <span className="dp-tag hum">人</span>}
                {r.dormant && <span className="dp-tag hum">眠った国</span>}
                {r.left && <span className="dp-tag hum">退会</span>}
                {r.theirOpen > 0 && <span className="badge">{r.theirOpen}</span>}
              </span>
              <RelBar rel={r.rel} />
              <span className={`dp-relv num ${relTone(r.rel)}`}>{r.rel > 0 ? `+${r.rel}` : r.rel}</span>
              <StateTag row={r} />
            </button>
          );
        })}
        {!rows.length && <p className="small muted">ほかの国がない</p>}
      </div>
      {sel ? (
        <Detail client={client} row={sel} view={view} me={me} country={cv(sel.id)} tick={tick} msPerTick={msPerTick} name={name} send={send} onDraft={onDraft} onJumpHex={onJumpHex} />
      ) : (
        <div className="dp-det" />
      )}
    </div>
  );
}

function Detail({ client, row, view, me, country, tick, msPerTick, name, send, onDraft, onJumpHex }: { client?: Props['client']; row: DiploRow; view: DiploView; me: number; country?: CountryView; tick: number; msPerTick: number; name: (id: number) => string; send: Props['send']; onDraft: Props['onDraft']; onJumpHex?: (h: number) => void }) {
  const treaties = view.treaties.filter((t) => t.parties.includes(row.id));
  const out = view.outgoing.filter((p) => p.to === row.id);
  const inc = view.incoming.filter((p) => p.from === row.id);
  const blocks = TEMPLATE_KEYS.map((k) => ({ k, why: templateBlock(k, row, view) }));
  const firstWhy = blocks.find((b) => b.why && !(b.k === 'peace' && row.state !== 'war') && !(b.k !== 'peace' && row.state === 'war'))?.why;
  const startTpl = (k: string) => {
    if (k === 'blueprint') return; // 図面は「図面」の札から (設計を選ぶ)
    onDraft({ target: row.id, template: k, clauses: templateClauses(k, me, row.id, row), days: templateDays(k), filed: false });
  };
  return (
    <div className="dp-det">
      <div className="dp-chead">
        <span className="dp-face48">{country?.leader ? <Face face={country.leader.face} size={48} /> : <span className="dp-swatch big" style={{ background: hex(country?.color) }} />}</span>
        <div>
          <h4>
            {country?.flag && <Flag flag={country.flag} width={24} />}
            {country?.name ?? `国 ${row.id}`}
            <StateTag row={row} />
          </h4>
          <div className="dp-sub small muted">
            {country?.leader ? `${country.leader.name}・` : ''}
            {row.human ? '人の国' : 'コンピューターの国'}
            {row.dormant ? '・眠った国 (提案にはすぐ自動の答え・参戦しない)' : ''}
            {row.left ? '・退会した国 (コンピューターの国として答える)' : ''}
          </div>
          <div className="dp-rl small">
            関係 <RelBar rel={row.rel} wide /> <b className={relTone(row.rel)}>{row.rel > 0 ? `+${row.rel}` : row.rel}</b>
          </div>
        </div>
        <div className="dp-cnt small muted">
          提案中 {row.myOpen} / {MAX_OPEN}
          {row.state === 'war' && row.vp !== undefined && <div>戦勝の点 {row.vp}</div>}
          {row.freeWar && <div className="ng">相手が条約を破った: 30 日 猶予なしで宣戦できる</div>}
        </div>
      </div>
      <div className="dp-scroll">
        {(inc.length > 0 || out.length > 0) && <div className="dp-sec">提案</div>}
        {inc.map((p) => (
          <div key={p.id} className="dp-tr">
            <span>
              {name(p.from)}から{templateName(p.template)}
              <span className="dp-cl">{p.clauses.map((c) => clauseName(c.kind)).join('・')}</span>
            </span>
            <span className="small muted">期限 {leftText(p.expires - tick, msPerTick)}</span>
            <span className="dp-acts">
              <button className="small-btn" onClick={() => send({ kind: 'answerProposal', id: p.id, accept: false } as UiCommand, `${templateName(p.template)}の提案を断った`)}>
                断る
              </button>
              <button className="small-btn" onClick={() => onDraft({ target: p.from, template: p.template, clauses: p.clauses.map((c) => ({ ...c })), days: p.days, filed: !!p.filed, answering: p })}>
                中身
              </button>
              <button className="small-btn primary" onClick={() => send({ kind: 'answerProposal', id: p.id, accept: true } as UiCommand, `${templateName(p.template)}の提案を受けた`)}>
                受ける
              </button>
            </span>
          </div>
        ))}
        {out.map((p) => (
          <div key={p.id} className="dp-tr">
            <span>
              {templateName(p.template)}を提案中
              <span className="dp-cl">{p.clauses.map((c) => clauseText(c, [p.from, p.to], name)).join(' / ')}</span>
            </span>
            <span className="small muted">返事の期限 {leftText(p.expires - tick, msPerTick)}</span>
            <span className="dp-acts">
              <button className="small-btn" onClick={() => send({ kind: 'withdrawProposal', id: p.id } as UiCommand, `${templateName(p.template)}の提案を取り下げた`)}>
                取り下げる
              </button>
            </span>
          </div>
        ))}
        {view.s6 && (
          <Stage6Nation s6={view.s6} me={me} them={row.id} atWar={row.state === 'war'} human={!!row.human} tick={tick} msPerTick={msPerTick} name={name} send={send} />
        )}
        <div className="dp-sec">結んだ条約</div>
        {treaties.length === 0 && <p className="small muted dp-none">まだない</p>}
        {treaties.map((t) => (
          <TreatyRow key={t.id} t={t} me={me} tick={tick} msPerTick={msPerTick} name={name} send={send} onJumpHex={onJumpHex} />
        ))}
        <AidBox client={client} row={row} view={view} me={me} name={name} send={send} />
      </div>
      <div className="dp-pgrid">
        {blocks
          .filter((b) => (row.state === 'war' ? b.k === 'peace' : b.k !== 'peace'))
          .map(({ k, why }) => (
            <button key={k} disabled={!!why || k === 'blueprint'} title={k === 'blueprint' ? '図面は「図面」の札から' : (why ?? '')} onClick={() => startTpl(k)}>
              {templateName(k)}
            </button>
          ))}
        {row.state !== 'war' && (
          <button className="atk" onClick={() => send({ kind: 'declareWar', target: row.id } as UiCommand, `${name(row.id)}に宣戦した`)} title="不可侵の条約があると断られる (理由が出る)">
            宣戦布告
          </button>
        )}
      </div>
      <p className="dp-why small muted">{firstWhy ?? (row.state === 'war' ? '講和は条項を選んで出す (戦勝の点まで)' : 'ボタンを押すとひな形の条項が入った提案が開く。条項は足し引きできる')}</p>
    </div>
  );
}

function TreatyRow({ t, me, tick, msPerTick, name, send, onJumpHex }: { t: DiploTreaty; me: number; tick: number; msPerTick: number; name: (id: number) => string; send: Props['send']; onJumpHex?: (h: number) => void }) {
  const [ask, setAsk] = useState<'' | 'break' | 'leave'>('');
  const pair = [t.parties[0], t.parties[1]] as [number, number];
  const unpaid = t.debts.filter((d) => d.owed > 0);
  return (
    <div className="dp-treaty">
      <div className="dp-tr">
        <span>
          第 {t.id} 条約 {t.name}
          {t.filed && <span className="dp-tag hum">届け出</span>}
          <span className="dp-cl">{t.clauses.map((c) => clauseText(c, pair, name)).join(' / ')}</span>
        </span>
        <span className="small muted">{t.leaving ? `解ける (${treatyLeft(t.end, tick, msPerTick)})` : treatyLeft(t.end, tick, msPerTick)}</span>
        <span className={unpaid.length ? 'ng small' : 'ok small'}>{unpaid.length ? '未払いあり' : '守っている'}</span>
      </div>
      {t.debts.map((d) => (
        <div key={d.idx} className="dp-debt small">
          <span className={d.owed ? 'ng' : 'muted'}>{debtText(d, name)}</span>
          {canSeize(d, me) && (
            <button className="small-btn" onClick={() => send({ kind: 'seize', id: t.id } as UiCommand, '差し押さえた (相手の持つ自国の銘柄・取り決めの受け取り)')}>
              差し押さえる
            </button>
          )}
        </div>
      ))}
      {t.clauses.some((c) => c.kind === 'territory' || c.kind === 'demilitarized') && onJumpHex && (
        <button className="small-btn" onClick={() => onJumpHex(((t.clauses.find((c) => c.kind === 'demilitarized' || c.kind === 'territory')?.hexes as number[]) ?? [])[0])}>
          地図で見る
        </button>
      )}
      {ask ? (
        <div className="dp-ask small">
          {ask === 'break'
            ? `破棄すると: 安定度 −20・全部の国との関係 −30・緊張度 +5・30 日 新しい条約を結べない・協約連盟の票が 1 年半分。相手は 30 日 猶予なしで宣戦できる${t.alliance ? ' (同盟は罰が半分)' : ''}`
            : '同盟を 30 日後に解く (予告なので罰なし)'}
          <span className="dp-acts">
            <button className="small-btn" onClick={() => setAsk('')}>
              やめる
            </button>
            <button
              className={`small-btn ${ask === 'break' ? 'danger' : 'primary'}`}
              onClick={() => {
                if (ask === 'break') send({ kind: 'breakTreaty', id: t.id } as UiCommand, `第 ${t.id} 条約を破棄した`);
                else send({ kind: 'leaveAlliance', id: t.id } as UiCommand, '同盟を 30 日後に解くと予告した');
                setAsk('');
              }}
            >
              {ask === 'break' ? '破棄する' : '解くと予告する'}
            </button>
          </span>
        </div>
      ) : (
        (
          <span className="dp-acts">
            {t.alliance && !t.leaving && (
              <button className="small-btn" onClick={() => setAsk('leave')}>
                同盟を解く (30 日後)
              </button>
            )}
            <button className="small-btn danger" onClick={() => setAsk('break')}>
              破棄…
            </button>
          </span>
        )
      )}
    </div>
  );
}
