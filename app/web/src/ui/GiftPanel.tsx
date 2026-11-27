// 「最強」のギフトコード (S2-38、GAME_RULES 20 章)。管理の画面 (AdminScreen) のギフトのタブの中の欄。
// 手元 (Worker) は国を選んで devGift、サーバーの世界は自分の国にだけ使える (redeem。サーバーが管理する人か確かめる)。
// 公開の組み立て (VITE_PUBLIC=1) には入れない (検証部 G3。App・AdminScreen が GIFT_TOOLS で包むので字ごと消える)
import { useState } from 'react';
import type { CountryView } from '../worker/protocol';

const PACKS: [string, string][] = [
  ['SAIKYO', '最強'],
  ['SHIGEN', '資源'],
  ['KENKYU', '研究'],
  ['BUTAI', '部隊'],
  ['MAMORI', '守り'],
  ['ANTEI', '安定'],
  ['HOKYU', '補給'],
  ['KESSOKU', '結束'],
  ['KANSEI', '完成'],
  ['JINKO', '人口'],
  ['KAKU', '核'],
  ['HANRAN', '反乱軍'],
  ['TOKUBETSU', '特別'],
];

type Props = {
  countries: CountryView[];
  me?: number;
  /** 管理の記録 (手元の Worker の adminLog。サーバーは送らない) */
  log: { tick: number; nation: number; code: string; result: string }[];
  /** 国を選べるか (手元だけ。サーバーでは自分の国に) */
  pickNation: boolean;
  onGift: (code: string, nation: number) => void;
};

export function GiftPanel({ countries, me, log, pickNation, onGift }: Props) {
  const [nation, setNation] = useState(me ?? 0);
  const alive = countries.filter((c) => c.alive);
  return (
    <section className="admin-sec" aria-label="最強のコード">
      <h3>最強のコード (管理する人だけ)</h3>
      {pickNation ? (
        <label className="small admin-row">
          国{' '}
          <select className="admin-input" value={nation} onChange={(e) => setNation(Number(e.target.value))}>
            {alive.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.id === me ? ' (自国)' : ''}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="small muted">自分の国に入る。ほかの人には見えず、管理の記録にだけ残る</p>
      )}
      <div className="away-btns">
        {PACKS.map(([k, name]) => (
          <button key={k} className="small-btn" onClick={() => onGift(k, pickNation ? nation : (me ?? 0))}>
            {name}
          </button>
        ))}
      </div>
      {log.length > 0 && (
        <ul className="small muted gift-log">
          {[...log].reverse().map((x, i) => (
            <li key={i}>
              {countries.find((c) => c.id === x.nation)?.name ?? x.nation}: {x.code} — {x.result}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
