// 地図で外交の関係を色分け (11/16 ユーザーの一覧)。いつもの地図の国境 (内側の帯・引いた絵のふち) を自国から見た関係の色にする:
//   敵 (戦争) = 赤、同盟 = 青、不可侵 = 黄、自国 = 白。関係のない (平和の) 国はいつもの国の色のまま。
// 左下の小さな札が色の見本。押すと「外交の地図」(国の塗りも関係の色、関係のない国は灰色) に切り替わる。もう一度で戻す。
// 戦争は国の一覧 (atWarWith、いつも新しい)、同盟・不可侵は外交の答え (DiploHost の rows) から。
import { useEffect, useMemo, useState } from 'react';
import type { MapView } from '../map/MapView';
import { REL_COLOR, type MapRelation } from '../map/atlas';
import type { CountryView } from '../worker/protocol';
import type { RelState } from './diplo';
import { css } from './resources';
import './polish.css';

type Props = {
  view?: MapView;
  me?: CountryView;
  /** 外交の答えの国ごとの関係 (まだ届いていなければ空) */
  rows: readonly { id: number; state: RelState }[];
};

const NAME: Record<MapRelation, string> = { enemy: '敵', ally: '同盟', pact: '不可侵', self: '自国' };
const ORDER: MapRelation[] = ['enemy', 'ally', 'pact', 'self'];

/** 自国から見た関係 (戦争は atWarWith を優先) */
export function relationsOf(me: Pick<CountryView, 'id' | 'atWarWith'> | undefined, rows: readonly { id: number; state: RelState }[]): Map<number, MapRelation> {
  const out = new Map<number, MapRelation>();
  if (!me) return out;
  out.set(me.id, 'self');
  for (const r of rows) {
    if (r.id === me.id) continue;
    if (r.state === 'alliance') out.set(r.id, 'ally');
    else if (r.state === 'nonAggression') out.set(r.id, 'pact');
  }
  for (const e of me.atWarWith) out.set(e, 'enemy');
  return out;
}

export function RelationKey({ view, me, rows }: Props) {
  const [fill, setFill] = useState(false);
  const rel = useMemo(() => relationsOf(me, rows), [me, rows]);
  useEffect(() => {
    if (!view) return;
    view.atlas.setRelations(rel, fill);
    view.requestDraw();
  }, [view, rel, fill]);
  const have = new Set(rel.values());
  // 自国しかない (敵も同盟もない) ときは札を出さない (国境の白だけ)
  if (!me || (have.size <= 1 && !fill)) return null;
  const shown = ORDER.filter((k) => have.has(k) || k !== 'self');
  return (
    <button className={`relkey ${fill ? 'on' : ''}`} aria-pressed={fill} onClick={() => setFill((f) => !f)} title={fill ? '国の色に戻す' : '国を関係の色で塗る (外交の地図)'}>
      <span className="relkey-title">{fill ? '外交の地図' : '国境の色'}</span>
      {shown.map((k) => (
        <span key={k} className={`relkey-item ${have.has(k) ? '' : 'none'}`}>
          <i style={{ background: css(REL_COLOR[k]) }} />
          {NAME[k]}
        </span>
      ))}
      <span className="relkey-act">{fill ? '戻す' : '塗る'}</span>
    </button>
  );
}
