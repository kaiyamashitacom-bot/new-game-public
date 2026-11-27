// 外交の画面の国の欄の「援助」と「義勇軍」(段階 5 S5-02・S5-03、design/STAGE5_NEW_RULES.md 2・3 章)。
// 物資の援助: 物・量・日数 (1 回 / 毎日 30〜360 日) を選んで「あげる」、期限と返し方を選んで「貸す」(相手が答える)。
//   道 (陸・海・届かない) と 1 日の量・運ぶ費用は sim の答え (DiploView.aid) のまま。部隊の援助は生産の列に「援助: 相手」の行を足す
// 義勇軍: 戦争中の相手へ、本土で待機している陸の部隊を何個か送る (選び方は sim)。出している分は「戻す」
// 受け取りの設定 (全部 / 関係 50 以上と同盟国から / 受けない) は自分の国のことなので、ここにも出す
import { useEffect, useRef, useState } from 'react';
import { aidTable as AT, unitTypeByKey } from '@game/data';
import type { UiCommand } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import { resName, type AidRouteCheck, type DiploRow, type DiploView } from './diplo';
import { bigNum } from './numText';

type Props = {
  /** 道 (陸・海、1 日の量) はこの国の欄を開いたときと 1 日ごとに 1 国だけ聞く (aidRoute。11/19 ラグの直し) */
  client?: SimClient | ServerClient;
  row: DiploRow;
  view: DiploView;
  me: number;
  name: (id: number) => string;
  send: (cmd: UiCommand, text: string) => void;
};

const ACCEPT: { k: 'all' | 'friends' | 'none'; t: string }[] = [
  { k: 'all', t: '全部受ける' },
  { k: 'friends', t: '関係 50 以上と同盟国から' },
  { k: 'none', t: '受けない' },
];
const AID_UNITS = ['infantry', 'mountain', 'motorized', 'cavalry', 'artillery', 'antiTank', 'antiAir', 'engineer', 'lightTank', 'mediumTank'].filter((k) => unitTypeByKey[k]);
const amt = (x: number) => bigNum(Math.floor(x / 1000));
const resText = (k: string) => (k === 'fee' ? '運ぶ費用' : resName(k));

/** 道を 1 国だけ聞く。答えは seq の新しい物だけ。1 ゲーム日ごと (view.tick の日が変わる) と相手が変わったときに聞き直す */
function useAidRoute(client: Props['client'], target: number, day: number): AidRouteCheck | null {
  const [check, setCheck] = useState<AidRouteCheck | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!client) return;
    const my = ++seq.current;
    const off = client.on((m) => {
      if (m.type === 'aidRoute' && m.seq === my) setCheck(m.check);
    });
    client.send({ type: 'aidRoute', seq: my, target });
    return off;
  }, [client, target, day]);
  return check && check.target === target ? check : null;
}

export function AidBox({ client, row, view, me, name, send }: Props) {
  const aid = view.aid;
  const asked = useAidRoute(client, row.id, Math.floor((view.tick ?? 0) / 24));
  const [res, setRes] = useState('iron');
  const [amount, setAmount] = useState(100);
  const [days, setDays] = useState(30);
  const [loanDays, setLoanDays] = useState(180);
  const [repay, setRepay] = useState<'money' | 'same'>('money');
  const [unitKey, setUnitKey] = useState('infantry');
  const [vol, setVol] = useState(1);
  if (!aid) return null;
  const r = { ...aid.rows.find((x) => x.id === row.id), ...(asked && !asked.block ? asked : {}) };
  const block = r.block ?? null;
  const flows = aid.flows.filter((f) => f.from === row.id || f.to === row.id);
  const loans = aid.loans.filter((l) => l.from === row.id || l.to === row.id);
  const units = aid.units.filter((u) => u.from === row.id || u.to === row.id);
  const volsThere = aid.volunteers.mine.filter((v) => v.host === row.id);
  const volsIn = aid.volunteers.incoming[row.id] ?? 0;
  const room = Math.max(0, aid.volunteers.cap - aid.volunteers.out);
  const route =
    !r.route ? '' : r.route === 'land' ? `陸の道 (1 日 ${amt(r.cap ?? 0)} まで)` : r.route === 'sea' ? `海の線 (太さ ${Math.round((r.strength ?? 0) / 10)}%・1 日 ${amt(r.cap ?? 0)} まで)` : '陸の道も海の線もない (資源・部隊は届かない。お金は届く)';
  return (
    <>
      <div className="dp-sec">物資の援助</div>
      <div className="aid-box">
        <p className="small">{block ? <span className="ng">{block}</span> : <span className="muted">{route || 'いま送れる'}。戦争にはならない。資源は運ぶ費用 (値打ちの 陸 5%・海 10%) がかかる</span>}</p>
        <div className="aid-row">
          <select value={res} onChange={(e) => setRes(e.target.value)} aria-label="送る物">
            {AT.send.map((k) => (
              <option key={k} value={k}>
                {resName(k)}
              </option>
            ))}
          </select>
          <input type="number" min={1} value={amount} onChange={(e) => setAmount(Math.max(1, Math.floor(Number(e.target.value) || 1)))} aria-label="量" />
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="日数">
            {AT.giveDays.map((d) => (
              <option key={d} value={d}>
                {d === 0 ? '1 回' : `毎日 × ${d} 日`}
              </option>
            ))}
          </select>
          <button className="small-btn primary" disabled={!!block} onClick={() => send({ kind: 'sendAid', to: row.id, res, amount, days } as UiCommand, `${name(row.id)}へ${resName(res)} ${bigNum(amount)} をあげる${days ? ` (毎日 ${days} 日)` : ''}`)}>
            あげる
          </button>
        </div>
        <div className="aid-row">
          <span className="small muted">貸す</span>
          <select value={loanDays} onChange={(e) => setLoanDays(Number(e.target.value))} aria-label="返す期限">
            {AT.loanDays.map((d) => (
              <option key={d} value={d}>
                {d} 日後に返す
              </option>
            ))}
          </select>
          <select value={repay} onChange={(e) => setRepay(e.target.value as 'money' | 'same')} aria-label="返し方">
            <option value="money">お金で返す</option>
            <option value="same">同じ物で返す</option>
          </select>
          <button className="small-btn" disabled={!!block || row.rel < AT.loanMinRelation} title={row.rel < AT.loanMinRelation ? `関係 ${AT.loanMinRelation} 以上で貸せる` : '相手が答える。1.1 倍を 30 日で返す'} onClick={() => send({ kind: 'offerLoan', to: row.id, res, amount, days: loanDays, repay } as UiCommand, `${name(row.id)}に${resName(res)} ${bigNum(amount)} の貸与を申し入れた`)}>
            貸す
          </button>
        </div>
        <div className="aid-row">
          <span className="small muted">部隊</span>
          <select value={unitKey} onChange={(e) => setUnitKey(e.target.value)} aria-label="送る部隊">
            {AID_UNITS.map((k) => (
              <option key={k} value={k}>
                {unitTypeByKey[k].name}
              </option>
            ))}
          </select>
          <button className="small-btn" disabled={!!block} title={`生産点と材料は自国、兵員は相手。1 か月に ${AT.unitsPerMonth} つまで`} onClick={() => send({ kind: 'queueProduction', unitType: unitKey, count: 1, deliverTo: row.id } as UiCommand, `生産の列に「援助: ${name(row.id)}」の${unitTypeByKey[unitKey].name}を足した`)}>
            作って送る
          </button>
        </div>
        {flows.map((f) => (
          <div key={f.id} className="aid-item small">
            <span>
              {f.from === me ? `→ ${name(f.to)}` : `${name(f.from)} →`} {resName(f.res)} {amt(f.perDay)}
              {f.loan ? ' (貸与)' : f.once ? ' (1 回・残り)' : ` /日・残り ${f.daysLeft} 日`}
            </span>
            {f.from === me && !f.loan && (
              <button className="small-btn" onClick={() => send({ kind: 'stopAid', id: f.id } as UiCommand, '援助を止めた')}>
                止める
              </button>
            )}
          </div>
        ))}
        {units.map((u) => (
          <div key={u.id} className="aid-item small">
            <span>
              {u.from === me ? `→ ${name(u.to)}` : `${name(u.from)} →`} {unitTypeByKey[u.unitKey]?.name ?? u.unitKey}
              {u.arrive < 0 ? ' (道がなく待っている)' : u.waiting ? ' (相手の兵員を待っている)' : ' (運んでいる)'}
            </span>
          </div>
        ))}
        {loans.map((l) => (
          <div key={l.id} className="aid-item small">
            <span>
              {l.from === me ? `${name(l.to)}へ貸す` : `${name(l.from)}から借りる`} {resName(l.res)} {amt(l.amount)} → {l.days} 日後に {resName(l.repayRes)} {amt(l.repay)} を 30 日で返す
              {l.state === 'offer' ? ' (答え待ち)' : ''}
            </span>
            {l.state === 'offer' && l.to === me && (
              <span className="dp-acts">
                <button className="small-btn" onClick={() => send({ kind: 'answerLoan', id: l.id, accept: false } as UiCommand, '貸与を断った')}>
                  断る
                </button>
                <button className="small-btn primary" onClick={() => send({ kind: 'answerLoan', id: l.id, accept: true } as UiCommand, '貸与を受けた')}>
                  受ける
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="dp-sec">義勇軍</div>
      <div className="aid-box">
        <p className="small muted">
          出している {aid.volunteers.out} / 上限 {aid.volunteers.cap}
          {volsIn ? `・${name(row.id)}から来ている ${volsIn}` : ''}
          {volsThere.length ? `・${name(row.id)}に出している ${volsThere.length}` : ''}
        </p>
        {r?.volunteer ? (
          <p className="small ng">{r.volunteer}</p>
        ) : (
          <div className="aid-row">
            <input type="number" min={1} max={Math.max(1, room)} value={Math.min(vol, Math.max(1, room))} onChange={(e) => setVol(Math.max(1, Math.floor(Number(e.target.value) || 1)))} aria-label="送る部隊の数" />
            <span className="small muted">部隊 (本土で待機している陸の部隊 {aid.volunteers.free} から)</span>
            <button className="small-btn primary" disabled={room <= 0 || aid.volunteers.free <= 0} onClick={() => send({ kind: 'sendVolunteers', to: row.id, units: [], count: Math.min(vol, room) } as UiCommand, `${name(row.id)}へ義勇軍を送った`)}>
              送る
            </button>
          </div>
        )}
        {volsThere.length > 0 && (
          <div className="aid-row">
            <span className="small muted">着いたら{name(row.id)}が動かす。戻すと 10〜20 日で本国へ</span>
            <button className="small-btn" onClick={() => send({ kind: 'recallVolunteers', units: volsThere.map((v) => v.id) } as UiCommand, `${name(row.id)}の義勇軍を戻す`)}>
              戻す
            </button>
          </div>
        )}
        {aid.volunteers.transit
          .filter((t) => t.host === row.id)
          .map((t) => (
            <div key={t.id} className="aid-item small">
              {t.owner === me ? '' : `${name(t.owner)}の`}
              {unitTypeByKey[t.unitKey]?.name ?? t.unitKey} {t.back ? '帰る途中' : t.arrive < 0 ? '道を待っている' : '向かっている'}
            </div>
          ))}
      </div>
      <AidAccept aid={aid} send={send} />
    </>
  );
}

/** 自分の受け取りの設定ときのうの出入り (国の欄の上に 1 回) */
export function AidAccept({ aid, send }: { aid: NonNullable<DiploView['aid']>; send: Props['send'] }) {
  const ins = Object.entries(aid.dayIn).filter(([, v]) => v);
  const outs = Object.entries(aid.dayOut).filter(([, v]) => v);
  return (
    <>
      <div className="dp-sec">援助の受け取り (自国の設定)</div>
      <div className="aid-box">
        <div className="seg" role="group" aria-label="援助の受け取り">
          {ACCEPT.map((a) => (
            <button key={a.k} className={aid.accept === a.k ? 'on' : ''} aria-pressed={aid.accept === a.k} onClick={() => send({ kind: 'setAidAccept', mode: a.k } as UiCommand, `援助の受け取り: ${a.t}`)}>
              {a.t}
            </button>
          ))}
        </div>
        {(ins.length > 0 || outs.length > 0) && (
          <p className="small muted">
            きのう 援助 (出) {outs.map(([k, v]) => `${resText(k)} ${amt(v)}`).join('・') || '—'} / 援助 (入) {ins.map(([k, v]) => `${resText(k)} ${amt(v)}`).join('・') || '—'}
          </p>
        )}
      </div>
    </>
  );
}
