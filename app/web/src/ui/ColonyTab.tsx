// 植民地の 1 枚 (STAGE6 S6-05)。植民地ごとに 治め方・満足 (↑↓/日)・倉庫・送った量。植民地にできるまとまりを「植民地にする」、
// 植民地を「本土のまま (飛び地) に戻す」。地図の斜線と帳簿のページはまだ (引き継ぎ書)
import { colonyTable as K } from '@game/data';
import type { UiCommand } from '../worker/protocol';
import type { DiploView } from './diplo';

type Props = {
  view: DiploView;
  send: (cmd: UiCommand, text: string) => void;
  onJumpHex?: (hex: number) => void;
};

const RES_NAME: Record<string, string> = { iron: '鉄', coal: '石炭', oil: '石油', rubber: 'ゴム', aluminium: 'アルミ', lumen: '光鉱', food: '食料' };
const amt = (r: Record<string, number>) =>
  Object.entries(r)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${RES_NAME[k] ?? k} ${Math.floor(v / 1000)}`)
    .join('・') || 'なし';

export function ColonyTab({ view, send, onJumpHex }: Props) {
  const c = view.colonies;
  return (
    <div className="dp-council">
      <div className="dp-chd small">
        <span className="muted">
          首都と別の陸の {K.minHexes} マス以上・首都から {K.minDistance} マス以上の自国のまとまりは植民地にできる。治め方は {K.ruleChangeDays} 日に 1 回。
          満足 {K.unrest} 未満で反乱、{K.independence} 未満が {K.independenceDays} 日続くと独立 (戦争にはならない)
        </span>
      </div>
      {!c?.colonies.length && <p className="small muted">植民地はない</p>}
      <div className="dp-cgrid">
        {c?.colonies.map((col) => {
          const sat = Math.floor(col.sat / 1000);
          const d = col.satDelta / 1000;
          return (
            <div key={col.id} className="dp-ag">
              <div className="small muted">
                <button className="small-btn" onClick={() => onJumpHex?.(col.seat)}>
                  総督の町 {col.seatName}
                </button>
                ・{col.hexes} マス・海の道 {col.linked ? 'つながっている' : <span className="ng">切れている (産出は植民地の倉庫へ)</span>}
              </div>
              <h5>
                満足 <span className={sat < K.unrest ? 'ng' : ''}>{sat}</span> ({d >= 0 ? '↑' : '↓'}
                {Math.abs(d).toFixed(2)}/日){col.lowDays > 0 && <span className="ng"> 独立の動き {col.lowDays}/{K.independenceDays} 日</span>}
              </h5>
              <div className="dp-myv">
                {(['light', 'normal', 'heavy'] as const).map((r) => (
                  <button
                    key={r}
                    className={col.rule === r ? 'on' : ''}
                    aria-pressed={col.rule === r}
                    disabled={col.rule !== r && col.ruleWait > 0}
                    title={`税 ×${K.rule[r].tax}・本国へ送る ${Math.round(K.rule[r].send * 100)}%・満足 ${K.rule[r].sat >= 0 ? '+' : ''}${K.rule[r].sat}/日`}
                    onClick={() => send({ kind: 'setColonyRule', id: col.id, rule: r } as unknown as UiCommand, `治め方を「${K.rule[r].name}」に`)}
                  >
                    {K.rule[r].name}
                  </button>
                ))}
              </div>
              {col.ruleWait > 0 && <div className="small muted">治め方を変えられるまで {col.ruleWait} 日</div>}
              <div className="small">倉庫: {amt(col.store)}</div>
              <div className="small muted">
                きのう 本国へ: {amt(col.sent)} / 倉庫へ: {amt(col.kept)}
                {col.soldMoney > 0 ? `・あふれて売った お金 ${Math.floor(col.soldMoney / 1000)}` : ''}
              </div>
              <button className="small-btn" onClick={() => send({ kind: 'setColony', hex: col.seat, on: false } as unknown as UiCommand, '植民地を本土 (飛び地) に戻した')}>
                本土のまま (飛び地) に戻す
              </button>
            </div>
          );
        })}
      </div>
      {!!c?.candidates.length && (
        <div className="dp-rec small">
          {c.candidates.map((x) => (
            <div key={x.seat}>
              植民地にできるまとまり: {x.name}{' '}
              <button className="small-btn" onClick={() => send({ kind: 'setColony', hex: x.seat, on: true } as unknown as UiCommand, `${x.name}を植民地にした`)}>
                植民地にする
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
