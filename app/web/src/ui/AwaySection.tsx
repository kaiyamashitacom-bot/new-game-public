// 部隊のパネルの「留守のとき」の欄 (段階 3a S3-08、GAME_RULES 13 章)。選んだ自分の部隊に、軍を作る / 解く と、
// 留守の指示 4 つ (守る・目標へ進む・退く線・線を守る (軍だけ)) を出す。効くのは交代中 (閉じて 5 分) だけ。
import type { AwayOrderView, AwayStateView } from '../worker/protocol';

export type AwayTarget = { army: number } | { units: number[] };

export function orderText(o: AwayOrderView | undefined): string {
  if (!o) return 'なし (コンピューターが守りだけ)';
  if (o.kind === 'hold') return '守る (このマスから動かない)';
  if (o.kind === 'advance') return '目標へ進む';
  if (o.kind === 'holdLine') return `線を守る (${o.line.length} マス)`;
  return `退く線 (${o.line.length} マス、兵力 ${Math.round((o.strength ?? 500) / 10)}%・結束 ${o.cohesion ?? 30} を切ったら)`;
}

type Props = {
  /** 選んだ部隊のうち自分の国の物 */
  unitIds: number[];
  state?: AwayStateView;
  onMakeArmy: (units: number[], army?: number) => void;
  onDisband: (army: number) => void;
  onOrder: (t: AwayTarget, order: AwayOrderView | null) => void;
  onPickAdvance: (t: AwayTarget) => void;
  onTraceLine: (t: AwayTarget, kind: 'holdLine' | 'fallback' | 'front') => void;
  picking?: boolean;
  /** 作戦の線 (S3-10、軍だけ): 攻めの矢印を地図で 1 段足す・消す、前線の線を消す */
  pickingArrow?: boolean;
  onPickArrow?: (army: number) => void;
  onClearArrows?: (army: number) => void;
  onClearFront?: (army: number) => void;
};

export function AwaySection({ unitIds, state, onMakeArmy, onDisband, onOrder, onPickAdvance, onTraceLine, picking, pickingArrow, onPickArrow, onClearArrows, onClearFront }: Props) {
  if (!unitIds.length || !state) return null;
  const armies = state.armies;
  const armyOf = (id: number) => armies.find((a) => a.units.includes(id));
  const sel = new Set(unitIds);
  // 選んだ部隊がちょうど 1 つの軍の全部 (か一部) なら、その軍に出す
  const inArmies = [...new Set(unitIds.map((id) => armyOf(id)?.id).filter((x): x is number => x !== undefined))];
  const army = inArmies.length === 1 && unitIds.every((id) => armyOf(id)) ? armies.find((a) => a.id === inArmies[0]) : undefined;
  const loose = unitIds.filter((id) => !armyOf(id));
  const target: AwayTarget | undefined = army ? { army: army.id } : loose.length === unitIds.length ? { units: loose } : undefined;
  const current = army ? army.away : loose.length === 1 ? state.unitOrders[loose[0]] : undefined;
  const fellBack = unitIds.filter((id) => state.fellBack.includes(id)).length;
  return (
    <div className="away-sec">
      <h3>
        留守のとき{state.away && <span className="amber small"> (いま交代中)</span>}
      </h3>
      {army ? (
        <p className="small">
          <b>{army.name}</b> ({army.units.length} 部隊{army.units.some((u) => !sel.has(u)) ? '・ほかにも入っている' : ''})
        </p>
      ) : inArmies.length > 1 || (inArmies.length === 1 && loose.length) ? (
        <p className="small warn">軍に入っている部隊と入っていない部隊がまざっている。軍を選ぶか、軍に入れ直す</p>
      ) : null}
      {target && <p className="small muted">いまの指示: {loose.length > 1 && !army ? '部隊ごと' : orderText(current)}</p>}
      {fellBack > 0 && <p className="small amber">退く線まで下がった部隊 {fellBack} (指示を出し直すと戻る)</p>}
      <div className="away-btns">
        {!army && armies.length < 10 && (
          <button className="small-btn" onClick={() => onMakeArmy(unitIds)}>
            軍にする
          </button>
        )}
        {army && (
          <button className="small-btn" onClick={() => onDisband(army.id)}>
            軍を解く
          </button>
        )}
      </div>
      {target && (
        <div className="away-btns" role="group" aria-label="留守の指示">
          <button className="small-btn" onClick={() => onOrder(target, { kind: 'hold' })}>
            守る
          </button>
          <button className={`small-btn ${picking ? 'on' : ''}`} aria-pressed={!!picking} onClick={() => onPickAdvance(target)}>
            {picking ? '地図で目標を押す…' : '目標へ進む'}
          </button>
          <button className="small-btn" onClick={() => onTraceLine(target, 'fallback')}>
            退く線
          </button>
          {army && (
            <button className="small-btn" onClick={() => onTraceLine(target, 'holdLine')}>
              線を守る
            </button>
          )}
          <button className="small-btn" onClick={() => onOrder(target, null)}>
            消す
          </button>
        </div>
      )}
      <p className="muted small">効くのは画面を閉じて 5 分たった後 (交代中) だけ。指示のない部隊はコンピューターが守りだけをする。</p>
      {army && (
        <div className="ops-sec">
          <h3>作戦の線 <span className="muted small">(留守でなくても毎日動く)</span></h3>
          <p className="small muted">
            前線の線: {army.front?.length ? `${army.front.length} マス` : 'なし'}
            {'　'}攻めの矢印: {army.arrows?.stages.length ? `${Math.min(army.arrows.stage + 1, army.arrows.stages.length)} / ${army.arrows.stages.length} 段${army.arrows.stage >= army.arrows.stages.length ? ' (終わった)' : ''}` : 'なし'}
          </p>
          <div className="away-btns">
            <button className="small-btn" onClick={() => onTraceLine({ army: army.id }, 'front')}>
              前線の線をなぞる
            </button>
            {army.front?.length ? (
              <button className="small-btn" onClick={() => onClearFront?.(army.id)}>
                線を消す
              </button>
            ) : null}
            <button className={`small-btn ${pickingArrow ? 'on' : ''}`} aria-pressed={!!pickingArrow} disabled={(army.arrows?.stages.length ?? 0) >= 3 && !pickingArrow} onClick={() => onPickArrow?.(army.id)}>
              {pickingArrow ? '地図で矢印の先を押す…' : `矢印を足す (${army.arrows?.stages.length ?? 0}/3)`}
            </button>
            {army.arrows?.stages.length ? (
              <button className="small-btn" onClick={() => onClearArrows?.(army.id)}>
                矢印を消す
              </button>
            ) : null}
          </div>
          <p className="muted small">軍の部隊は毎日線の上に並べ直される (手で動かすなら軍から外す)。矢印は段の目標を取ると次の段、兵力 40%・補給 50% を切ると前線の線へ戻る。</p>
        </div>
      )}
    </div>
  );
}
