// 戦場の数字 (STAGE1 S1-13: 両方の打撃・受け止め・予想を全部出す。運なしなので予想が出せる)。
// 数字は sim の battleNumbers のまま (1000 倍の整数を 1/1000 にして見せる)。予想も sim の値 (前の列が戦えなくなるまでの刻み)。
import type { BattleInfo, CountryView } from '../worker/protocol';
import { plain } from '@game/data';
import { MS_PER_TICK_AT_X1 } from './calendar';

const f = (v: number) => (v / 1000).toFixed(1);

type Props = { info: BattleInfo | undefined; countries: CountryView[]; onClose: () => void };

/** 刻み → 「約 2.5 日」 */
function days(ticks: number): string {
  if (!Number.isFinite(ticks) || ticks <= 0 || ticks >= 1e8) return '決着しない';
  return `約 ${(ticks / plain.ticksPerDay).toFixed(1)} 日 (×1 で現実 ${realTime(ticks)})`;
}

/** 刻み → ×1 のときの現実の時間 「約 1 時間 5 分」「約 40 分」(設計部 22:45: 戦いが長くなったので現実の時間も出す) */
export function realTime(ticks: number): string {
  const min = Math.round((ticks * MS_PER_TICK_AT_X1) / 60000);
  if (min < 60) return `約 ${Math.max(1, min)} 分`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `約 ${h} 時間 ${m} 分` : `約 ${h} 時間`;
}

export function BattlePanel({ info, countries, onClose }: Props) {
  const name = (id: number) => countries.find((c) => c.id === id)?.name ?? '—';
  // 見えているだけのほかの国の戦場は、兵力・結束の数を「—」に (設計部 F2)
  const h = (s: string) => (info?.hidden ? '—' : s);
  let forecast = '';
  if (info) {
    const a = info.attTicksLeft, d = info.defTicksLeft;
    if (d < a) forecast = `このままなら${days(d)}で攻める側 (${name(info.attacker)}) が勝つ。`;
    else if (a < d) forecast = `このままなら${days(a)}で守る側 (${name(info.defender)}) が持ちこたえる。`;
    else forecast = `このままなら${days(a)}で両方とも戦えなくなる。`;
  }
  return (
    <section className="panel" aria-label="戦場">
      <header className="panel-head">
        <h2>戦場</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      {!info ? (
        <p className="muted">この戦いは終わった。</p>
      ) : (
        <>
          <p className="forecast">{forecast}</p>
          <table className="battle-table">
            <thead>
              <tr>
                <th />
                <th>攻める側</th>
                <th>守る側</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>国</th>
                <td>{name(info.attacker)}</td>
                <td>{name(info.defender)}</td>
              </tr>
              <tr>
                <th>部隊</th>
                <td className="num">{info.attUnits}</td>
                <td className="num">{info.defUnits}</td>
              </tr>
              <tr>
                <th>打撃</th>
                <td className="num">{h(f(info.attackS))}</td>
                <td className="num">{h(f(info.defendS))}</td>
              </tr>
              <tr>
                <th>受け止め</th>
                <td className="num">{h(f(info.attackT))}</td>
                <td className="num">{h(f(info.defendT))}</td>
              </tr>
              <tr>
                <th>受ける比</th>
                <td className="num">{h(f(info.attRatio))}</td>
                <td className="num">{h(f(info.defRatio))}</td>
              </tr>
              <tr>
                <th>前の列</th>
                <td className="num">
                  {info.attFront} 部隊・結束 平均 {h(String(Math.round(info.attOrg / 1000)))}
                </td>
                <td className="num">
                  {info.defFront} 部隊・結束 平均 {h(String(Math.round(info.defOrg / 1000)))}
                </td>
              </tr>
              <tr>
                <th>戦えなくなるまで</th>
                <td className="num">{days(info.attTicksLeft)}</td>
                <td className="num">{days(info.defTicksLeft)}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted small">攻める方向 {info.directions}。</p>
        </>
      )}
    </section>
  );
}
