// 図面の売り買い (兵器の輸出、S4-10、見本 art/mockups/stage4.html 6)。
// 左: 自分の設計 (売る・貸す → その国への提案「図面の売り買い」を組む)。右: ほかの国の設計 (見本の試験 7 日 → 4 つの数、買う → 提案)。
// 値段は提案の条項 (1 回払い・毎日の使用料) で決め、相手が受けたら結ぶ。土台の研究がない国は作れない・買った図面は売れない (sim が断る)。
import { useState } from 'react';
import type { CountryView, UiCommand } from '../worker/protocol';
import { unitTypeByKey } from '@game/data';
import { Flag } from './FlagFace';
import { hex } from './DiploHost';
import type { Draft } from './ProposalPanel';
import { leftText, type DiploView } from './diplo';

type Props = {
  view: DiploView;
  me: number;
  countries: CountryView[];
  name: (id: number) => string;
  msPerTick: number;
  send: (cmd: UiCommand, text: string) => void;
  onDraft: (d: Draft) => void;
};

const unitName = (k: string) => unitTypeByKey[k]?.name ?? k;

export function BlueprintTab({ view, me, countries, name, msPerTick, send, onDraft }: Props) {
  // 売る相手: 外交の一覧の国 (反乱軍・滅んだ国は入らない) のうち戦争していない国
  const others = countries.filter((c) => view.rows.some((r) => r.id === c.id && r.state !== 'war'));
  const [buyer, setBuyer] = useState<number>(others[0]?.id ?? 0);
  const sell = (design: number) =>
    onDraft({
      target: buyer,
      template: 'blueprint',
      clauses: [
        { kind: 'blueprint', from: me, design },
        { kind: 'payment', payer: buyer, res: 'money', amount: 500000 },
      ],
      days: -1,
      filed: false,
    });
  const buy = (country: number, design: number) =>
    onDraft({
      target: country,
      template: 'blueprint',
      clauses: [
        { kind: 'blueprint', from: country, design },
        { kind: 'payment', payer: me, res: 'money', amount: 500000 },
      ],
      days: -1,
      filed: false,
    });
  const cv = (id: number) => countries.find((c) => c.id === id);
  return (
    <div className="dp-body dp-bp">
      <div className="dp-wl">
        <div className="dp-sec">自分の設計</div>
        <label className="small dp-buyer">
          売る相手{' '}
          <select value={buyer} onChange={(e) => setBuyer(Number(e.target.value))}>
            {others.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {view.designs.mine.length === 0 && <p className="small muted">設計がない (研究の画面の設計局で作る)</p>}
        {view.designs.mine.map((d) => (
          <div key={d.id} className={`dp-mrow ${d.origin ? 'bought' : ''}`}>
            <div>
              <div className="dp-t">
                {d.name} <span className="muted small">{unitName(d.unit)}</span>
              </div>
              <div className="small muted">
                {d.origin ? `${name(d.origin)}の図面 — 売れない・貸せない${d.leaseUntil !== undefined ? `・借りている (${leftText(d.leaseUntil - view.tick, msPerTick)})` : ''}` : !d.ready ? '試作中' : `図面を渡した国 ${d.sold ?? 0}`}
              </div>
            </div>
            <button disabled={!!d.origin || !d.ready || !buyer} onClick={() => sell(d.id)}>
              売る・貸す
            </button>
          </div>
        ))}
      </div>
      <div className="dp-wr">
        <div className="dp-whd small muted">
          <span>型・設計した国</span>
          <span>軽攻</span>
          <span>重攻</span>
          <span>防/突</span>
          <span>速さ</span>
          <span />
        </div>
        {view.designs.others.length === 0 && <p className="small muted">買える図面がない (ほかの国の設計で試作が済んだ物が出る。戦争の相手の物は出ない)</p>}
        {view.designs.others.map((d) => {
          const c = cv(d.country);
          const s = typeof d.sample === 'object' ? d.sample : undefined;
          return (
            <div key={d.id} className="dp-wrow">
              <div>
                <div className="dp-t">{d.name}</div>
                <div className="small muted dp-who2">
                  {c?.flag ? <Flag flag={c.flag} width={15} /> : <span className="dp-swatch sm" style={{ background: hex(c?.color) }} />}
                  {name(d.country)}・{unitName(d.unit)}
                </div>
              </div>
              {s ? (
                <>
                  <b className="num">{s.soft}</b>
                  <b className="num">{s.hard}</b>
                  <b className="num" title={s.kind === 'defense' ? '防御' : '突破'}>
                    {s.defOrBreak}
                  </b>
                  <b className="num">{s.speed}</b>
                </>
              ) : d.sample === 'waiting' ? (
                <span className="dp-span4 small muted">見本の試験中 (7 日)</span>
              ) : (
                <button className="dp-span4 small-btn" onClick={() => send({ kind: 'requestSample', design: d.id } as UiCommand, `「${d.name}」の見本の試験を頼んだ (7 日)`)}>
                  見本の試験を頼む (7 日)
                </button>
              )}
              <button className="primary" onClick={() => buy(d.country, d.id)}>
                買う
              </button>
            </div>
          );
        })}
        <p className="small muted">買うと「図面の売り買い」の提案が開く (値段は条項で決める)。土台の研究がないと作れない。買った図面は売れない・貸せない</p>
      </div>
    </div>
  );
}
