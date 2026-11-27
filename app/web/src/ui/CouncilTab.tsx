// 協約連盟の 1 枚 (もと協約会議。S4-09、見本 art/mockups/stage4.html 5、STAGE6 S6-02 で広げた)。議題の札・自分の票 (賛成 / 反対 / 棄権)・
// 支持・議案を出す・効いている決議と総会の記録。STAGE6: 脱退の予告 (180 日)・加盟の申請・基金・制裁の段・臨時の総会・参戦。
// 票の見込みは sim が総会に数えるので、ここでは支持の数と自分の票の重さだけ出す。
import { useState } from 'react';
import type { CountryView, UiCommand } from '../worker/protocol';
import { MOTION_KINDS, MOTION_NAME, leftText, type DiploView, type VoteChoice } from './diplo';

type Props = {
  view: DiploView;
  me: number;
  countries: CountryView[];
  msPerTick: number;
  name: (id: number) => string;
  send: (cmd: UiCommand, text: string) => void;
};

const VOTE_NAME: Record<VoteChoice, string> = { yes: '賛成', no: '反対', abstain: '棄権' };
const SANCTION_NAME = ['', '軽い制裁', '経済の制裁', '全面の制裁'];
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

export function CouncilTab({ view, me, countries, msPerTick, name, send }: Props) {
  const k = view.council;
  const [kind, setKind] = useState('sanction');
  // 議案の相手: 外交の一覧の国 (反乱軍・滅んだ国は入らない)
  const others = countries.filter((c) => view.rows.some((r) => r.id === c.id));
  const withMe = countries.filter((c) => c.id === me || view.rows.some((r) => r.id === c.id));
  const [target, setTarget] = useState<number>(others[0]?.id ?? 0);
  const [pairB, setPairB] = useState<number>(others[1]?.id ?? others[0]?.id ?? 0);
  const [what, setWhat] = useState('land');
  const [max, setMax] = useState(20);
  if (!k)
    return (
      <div className="dp-council">
        <p className="muted">協約連盟はまだ開いていない (最初の総会は世界ができてから 12 か月)。議案は総会が始まってから出せる</p>
      </div>
    );
  const submit = () => {
    const pair = kind === 'disarm' || kind === 'ceasefire';
    const motion = pair ? { kind, pair: [target, pairB] as [number, number], ...(kind === 'disarm' ? { what, max } : {}) } : kind === 'wmdReduce' ? { kind } : { kind, target };
    send({ kind: 'submitMotion', motion } as unknown as UiCommand, `議案「${MOTION_NAME[kind]}」を出した`);
  };
  const needPair = kind === 'disarm' || kind === 'ceasefire';
  return (
    <div className="dp-council">
      <div className="dp-chd small">
        <span>
          次の総会まで <b>{leftText(k.next - view.tick, msPerTick)}</b>
        </span>
        <span>
          自分の票の重さ <b>{(k.myWeight / 1000).toFixed(1)}</b> ({pct(k.myWeight, k.totalWeight)}%)
          {view.marks.voteHalved && <span className="ng"> 条約を破ったので 1 年半分</span>}
        </span>
        <span className="muted">通るのは票の重さの 50% 超 (全面の制裁・除名は 2/3)。議題は支持の多い 3 つ</span>
        <span>
          連盟の基金 <b>{Math.floor(k.fund / 1000).toLocaleString()}</b>
          <span className="muted"> (加盟国は毎日 お金の入りの 1% を払う。侵略された国の援助に使う)</span>
        </span>
        {k.sanctionLevel > 0 && <span className="ng">自国は{SANCTION_NAME[k.sanctionLevel]}を受けている</span>}
        {k.member && k.leavingAt === null && (
          <button className="small-btn" onClick={() => send({ kind: 'leaveCouncil', leave: true } as UiCommand, '協約連盟からの脱退を予告した (180 日後に抜ける)')}>
            脱退を予告する (180 日)
          </button>
        )}
        {k.member && k.leavingAt !== null && (
          <span>
            <span className="ng">脱退まで {leftText(k.leavingAt - view.tick, msPerTick)}</span>{' '}
            <button className="small-btn" onClick={() => send({ kind: 'leaveCouncil', leave: false } as UiCommand, '脱退の予告を取り消した')}>
              予告を取り消す
            </button>
          </span>
        )}
        {!k.member && (
          <button
            className="small-btn"
            disabled={k.rejoining || (k.bannedUntil ?? -1) > view.tick}
            onClick={() => send({ kind: 'leaveCouncil', leave: false } as UiCommand, '協約連盟に加盟を申請した (次の総会で票)')}
          >
            {(k.bannedUntil ?? -1) > view.tick ? `除名のため申請できない (あと ${leftText(k.bannedUntil! - view.tick, msPerTick)})` : k.rejoining ? '申請した (次の総会で票)' : '加盟を申請する'}
          </button>
        )}
      </div>
      {(k.emergency.length > 0 || k.joinable.length > 0) && (
        <div className="dp-rec small">
          {k.emergency.map((e, i) => (
            <div key={`e${i}`}>
              臨時の総会: {e.text} ({leftText(e.at - view.tick, msPerTick)}後に票。{name(e.aggressor)}・{name(e.victim)}は投票しない)
            </div>
          ))}
          {k.joinable.map((j) => (
            <div key={`j${j.aggressor}`}>
              侵略の認定: {name(j.aggressor)} → {name(j.victim)}。{name(j.victim)}の側で参戦できる (あと {leftText(j.until - view.tick, msPerTick)}。猶予なし・2 か国の数に入らない){' '}
              <button className="small-btn" onClick={() => send({ kind: 'joinLeagueWar', aggressor: j.aggressor } as UiCommand, `${name(j.victim)}の側で参戦した`)}>
                参戦する
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="dp-cgrid">
        {k.motions.length === 0 && <p className="small muted">議案はまだない</p>}
        {k.motions.map((m) => {
          const sup = m.support.includes(me);
          return (
            <div key={m.id} className="dp-ag">
              <div className="small muted">
                {m.name}・{m.by ? `${name(m.by)}が出した` : '自動の議案'}・支持 {m.support.length} か国
              </div>
              <h5>{m.text}</h5>
              <button className={`small-btn ${sup ? 'on' : ''}`} aria-pressed={sup} onClick={() => send({ kind: 'supportMotion', id: m.id, on: !sup } as UiCommand, sup ? '支持をやめた' : '議案を支持した')}>
                {sup ? '支持している' : '支持する'}
              </button>
              <div className="dp-myv">
                {(['yes', 'no', 'abstain'] as VoteChoice[]).map((v) => (
                  <button key={v} className={`${m.myVote === v ? 'on' : ''} ${v}`} aria-pressed={m.myVote === v} disabled={!k.member} onClick={() => send({ kind: 'setVote', id: m.id, vote: v } as UiCommand, `「${m.text}」に${VOTE_NAME[v]}`)}>
                    {VOTE_NAME[v]}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {k.member && (
        <div className="dp-motion">
          <span className="small">議案を出す</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="議案の種類">
            {MOTION_KINDS.map((x) => (
              <option key={x} value={x}>
                {MOTION_NAME[x]}
              </option>
            ))}
          </select>
          {kind !== 'wmdReduce' && (
            <select value={target} onChange={(e) => setTarget(Number(e.target.value))} aria-label="国">
              {(needPair ? withMe : others).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id === me ? '自国' : c.name}
                </option>
              ))}
            </select>
          )}
          {needPair && (
            <select value={pairB} onChange={(e) => setPairB(Number(e.target.value))} aria-label="もう 1 国">
              {withMe
                .filter((c) => c.id !== target)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id === me ? '自国' : c.name}
                  </option>
                ))}
            </select>
          )}
          {kind === 'disarm' && (
            <>
              <select value={what} onChange={(e) => setWhat(e.target.value)} aria-label="軍の種類">
                <option value="land">陸軍</option>
                <option value="sea">艦</option>
                <option value="air">航空団</option>
              </select>
              <input type="number" min={0} value={max} onChange={(e) => setMax(Math.max(0, Math.floor(Number(e.target.value))))} aria-label="上限" />
            </>
          )}
          <button className="primary" onClick={submit}>
            出す
          </button>
        </div>
      )}
      {(k.resolutions.length > 0 || k.record.length > 0) && (
        <div className="dp-rec small">
          {k.resolutions.map((r) => (
            <div key={r.id}>
              効いている決議: {r.text} ({leftText(r.until - view.tick, msPerTick)})
            </div>
          ))}
          {k.record.slice(0, 5).map((r, i) => (
            <div key={i} className="muted">
              {MOTION_NAME[r.kind] ?? r.kind}
              {r.target ? ` (${name(r.target)})` : r.pair ? ` (${name(r.pair[0])}・${name(r.pair[1])})` : ''} — {r.passed ? '可決' : '否決'} (賛成 {pct(r.yes, r.total)}%)
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
