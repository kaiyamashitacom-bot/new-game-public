// 建築のメニュー (ユーザーの頼み 11/13 00:1x「建築という項目で、一気に作れるようにして」)。
// 下のボタンの「建築」で開き、建てる物を選ぶと、なぞって置く形 (TraceBar) に入る。マスを続けて押すか、指でなぞる
// (道路・鉄道・防壁は線に沿って)。置けるかは sim (手元は Worker、サーバーはサーバー) の答え。
// 取り消し: 建設の列 (帳簿の「建設」) で 1 つずつ、ここで「さっきのまとめ」をまとめて。
import { stage2Tables } from '@game/data';
import { Icon } from './Icon';
import { MENU_BUILDINGS, MENU_FORTS } from './buildPlan';
import type { BuildJobView, TraceMode } from '../worker/protocol';
import { bigNum } from './numText';

const RES: Record<string, string> = { money: 'お金', iron: '鉄', coal: '石炭', oil: '石油', rubber: 'ゴム', aluminum: 'アルミ', steel: '鋼', power: '電力' };
const costShort = (c: Record<string, number>) =>
  Object.entries(c)
    .filter(([, v]) => v)
    .slice(0, 2)
    .map(([k, v]) => `${RES[k] ?? k} ${bigNum(v)}`)
    .join('・');

const EDGE = stage2Tables.buildings.filter((b) => b.slot === 'edge');

type Props = {
  /** さっきまとめて置いた物 (まだ列にある物だけ数える) */
  lastBatch?: { name: string; jobs: BuildJobView[] };
  onPick: (mode: TraceMode) => void;
  onCancelBatch: () => void;
  onClose: () => void;
};

export function BuildMenu({ lastBatch, onPick, onCancelBatch, onClose }: Props) {
  const item = (mode: TraceMode, name: string, cost: Record<string, number>, days: number, note?: string) => (
    <button key={typeof mode === 'string' ? mode : JSON.stringify(mode)} className="bm-item" onClick={() => onPick(mode)}>
      <b>{name}</b>
      <span className="small muted">
        {costShort(cost) || '—'}・{days} 日{note ? `・${note}` : ''}
      </span>
    </button>
  );
  return (
    <section className="panel build-menu" role="dialog" aria-label="建築">
      <div className="panel-head">
        <h2>
          <Icon name="build" size={18} /> 建築
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      <p className="small muted">建てる物を選んで、地図のマスを続けて押すか指でなぞる (2 本指で地図を動かす)。置けないマスは理由つきで飛ばす</p>
      {lastBatch && lastBatch.jobs.length > 0 && (
        <div className="bm-batch">
          <span className="small">
            さっきのまとめ: {lastBatch.name} {lastBatch.jobs.length} つが建設の列に
          </span>
          <button className="small-btn" onClick={onCancelBatch}>
            まとめて取り消す
          </button>
        </div>
      )}
      <h3 className="bm-h">線 (なぞった線に沿って)</h3>
      <div className="bm-grid">
        {EDGE.map((b) => item(b.key as 'road' | 'rail', b.name, b.cost, b.days, '1 辺あたり'))}
        {MENU_FORTS.filter((f) => f.key === 'wall').map((f) => item({ fort: f.key }, f.name, f.cost, f.days, '1 マスあたり'))}
      </div>
      <h3 className="bm-h">防御物</h3>
      <div className="bm-grid">{MENU_FORTS.filter((f) => f.key !== 'wall').map((f) => item({ fort: f.key }, f.name, f.cost, f.days))}</div>
      <h3 className="bm-h">建物 (1 マス)</h3>
      <div className="bm-grid">{MENU_BUILDINGS.map((b) => item({ building: b.key }, b.name, b.cost, b.days))}</div>
      <p className="small muted">2〜4 マスの大きな建物・城門は、マスを押して出る建設の欄から (向きを決める)</p>
    </section>
  );
}
