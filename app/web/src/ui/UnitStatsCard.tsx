// 部隊の種類の数値のカード (部隊のパネル・生産・研究の木で同じ部品)。
import type { UnitDef } from '@game/data';
import { statRows, traits } from './unitStats';

type Mod = { label: string; value: string; bad?: boolean };

/** 種類の数値。mods は「いまのこの部隊で変わる分」(補給・レベル・装備の型など) */
export function UnitStats({ def, mods }: { def: UnitDef; mods?: Mod[] }) {
  const tr = traits(def);
  return (
    <div className="unit-stats">
      <div className="unit-stats-name">{def.name}</div>
      <dl className="stat-grid">
        {statRows(def).map((r) => (
          <div key={r.key} className="stat" title={r.hint}>
            <dt>{r.label}</dt>
            <dd className="num">{r.value}</dd>
          </div>
        ))}
      </dl>
      {tr.length > 0 && <p className="muted small">{tr.join('。')}</p>}
      {mods && mods.length > 0 && (
        <ul className="stat-mods">
          {mods.map((m) => (
            <li key={m.label} className={m.bad ? 'bad' : ''}>
              <span className="muted">{m.label}</span> <span className="num">{m.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
