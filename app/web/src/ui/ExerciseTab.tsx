// 共同軍事演習の 1 枚 (STAGE6 S6-04)。呼びかける (場所・相手・部隊の数)・届いた呼びかけに答える・演習の進み・連携。
// 部隊は数だけ選ぶ (sim が場所の区画に近い自国の陸の部隊を選ぶ)。場所は自国の首都・都市・町のある区画
import { useState } from 'react';
import { exerciseTable as K } from '@game/data';
import type { UiCommand } from '../worker/protocol';
import { leftText, type DiploView } from './diplo';

type Props = {
  view: DiploView;
  me: number;
  msPerTick: number;
  name: (id: number) => string;
  send: (cmd: UiCommand, text: string) => void;
};

export function ExerciseTab({ view, me, msPerTick, name, send }: Props) {
  const ex = view.exercises;
  const zones = ex?.zones ?? [];
  const [zone, setZone] = useState<number>(zones[0]?.zone ?? -1);
  const [count, setCount] = useState(4);
  const [answerCount, setAnswerCount] = useState(4);
  const [picked, setPicked] = useState<number[]>([]);
  // 呼べる相手: 同盟国か関係 50 以上 (戦争していない)
  const can = view.rows.filter((r) => r.state !== 'war' && (r.state === 'alliance' || r.rel >= K.minRelation));
  const hosting = (ex?.list ?? []).some((e) => e.host === me);
  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < K.maxNations - 1 ? [...p, id] : p));
  const propose = () =>
    send(
      { kind: 'proposeExercise', zone, partners: picked, count } as unknown as UiCommand,
      `${picked.map(name).join('・')}に共同演習を呼びかけた`,
    );
  return (
    <div className="dp-council">
      <div className="dp-chd small">
        <span className="muted">
          {K.minNations}〜{K.maxNations} 国・部隊 {K.minUnits}〜{K.maxUnits}。呼びかけから {K.gatherDays} 日で始まり {K.days} 日。終わると区画にいた部隊は経験 +{K.exp} ({K.expCap} まで)・結束 +{K.org}、
          加わった国どうし関係 +{K.relation}・{K.linkDays} 日の連携 (同じ戦場で打撃 +{Math.round(K.linkMul * 100)}%)。費用は部隊 1 つに お金 {K.moneyPerUnit}/日。
          ほかの国の国境から {K.nearBorder} マス以内の演習は見せつけ (その国の関係 {K.nearRelation}・緊張度 +{K.tensionNear})
        </span>
      </div>
      {(ex?.list ?? []).length === 0 && <p className="small muted">演習はまだない</p>}
      <div className="dp-cgrid">
        {(ex?.list ?? []).map((e) => (
          <div key={e.id} className="dp-ag">
            <div className="small muted">
              {name(e.host)}の呼びかけ・{zones.find((z) => z.zone === e.zone)?.name ?? `区画 ${e.zone}`}・
              {e.running ? `演習中 (終わりまで ${leftText(e.end - view.tick, msPerTick)})` : `始まりまで ${leftText(e.start - view.tick, msPerTick)}`}
            </div>
            <ul className="small">
              {e.members.map((m) => (
                <li key={m.country}>
                  {m.name}: {m.out ? '戦争で外れた' : m.accepted === null ? '答え待ち' : m.accepted ? `部隊 ${m.units} (区画に ${m.inZone})` : '断った'}
                </li>
              ))}
            </ul>
            {e.mine && (
              <div className="dp-myv">
                <input type="number" min={K.minUnits} max={K.maxUnits} value={answerCount} onChange={(ev) => setAnswerCount(Math.max(K.minUnits, Math.min(K.maxUnits, Math.floor(Number(ev.target.value)))))} aria-label="出す部隊の数" />
                <button className="yes" onClick={() => send({ kind: 'answerExercise', id: e.id, accept: true, count: answerCount } as unknown as UiCommand, `共同演習に加わる (部隊 ${answerCount})`)}>
                  加わる
                </button>
                <button className="no" onClick={() => send({ kind: 'answerExercise', id: e.id, accept: false } as unknown as UiCommand, '共同演習を断った')}>
                  断る
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {!hosting && (
        <div className="dp-motion">
          <span className="small">共同演習を呼びかける</span>
          <select value={zone} onChange={(e) => setZone(Number(e.target.value))} aria-label="場所">
            {zones.map((z) => (
              <option key={z.zone} value={z.zone}>
                {z.name} の区画
              </option>
            ))}
          </select>
          <input type="number" min={K.minUnits} max={K.maxUnits} value={count} onChange={(e) => setCount(Math.max(K.minUnits, Math.min(K.maxUnits, Math.floor(Number(e.target.value)))))} aria-label="自国の部隊の数" />
          <span className="small">部隊・相手:</span>
          {can.length === 0 && <span className="small muted">同盟国か関係 {K.minRelation} 以上の国がない</span>}
          {can.map((r) => (
            <label key={r.id} className="small">
              <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} /> {name(r.id)}
            </label>
          ))}
          <button className="primary" disabled={!picked.length || zone < 0} onClick={propose}>
            呼びかける
          </button>
        </div>
      )}
      {(ex?.links ?? []).length > 0 && (
        <div className="dp-rec small">
          {ex!.links.map((l) => (
            <div key={l.with}>
              {name(l.with)}と連携 (同じ戦場で打撃 +{Math.round(K.linkMul * 100)}%、あと {leftText(l.until - view.tick, msPerTick)})
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
