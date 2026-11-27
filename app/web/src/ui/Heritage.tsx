// 世界遺産の画面 (S5-08、design/STAGE5_NEW_RULES.md 8-2): マスを押したときのカードと、「世界遺産 30」の一覧。
// 場所・名前は @game/data の worldHeritage、持ち主は地図の持ち主の層 (Worker でもサーバーでも地図と一緒に届く)。数には何も効かない。
import { heritageTable, worldHeritage, type HeritageKind, type WorldHeritage } from '@game/data';
import type { CountryView } from '../worker/protocol';
import { HERITAGE_GLYPH } from '../map/HeritageLayer';
import './heritage.css';

/** 種類の小さな平らなアイコン (地図の印と同じ形) */
export function HeritageIcon({ kind, size = 20 }: { kind: HeritageKind; size?: number }) {
  const def = HERITAGE_GLYPH[kind];
  return (
    <svg className="hr-icon" width={size} height={size} viewBox="-1 -1 2 2" aria-hidden>
      <circle r={0.95} className="hr-badge" />
      <g transform="scale(0.62)" className="hr-glyph">
        {def?.ellipse && <ellipse rx={def.ellipse[0]} ry={def.ellipse[1]} />}
        {def?.lines.map((pts, i) => (
          <polyline key={i} points={pts.join(' ')} />
        ))}
      </g>
    </svg>
  );
}

const kindName = (k: HeritageKind) => heritageTable.kinds[k]?.name ?? k;

/** そのマス (列・行) の世界遺産 */
export function heritageAt(col: number, row: number): WorldHeritage | undefined {
  return worldHeritage.find((s) => s.q === col && s.r === row);
}

function ownerText(owner: number, countries: CountryView[]): string {
  if (!owner) return 'どの国のものでもない';
  return countries.find((c) => c.id === owner)?.name ?? `国 ${owner}`;
}

/** マスを押したときのカード (選んだマスの欄の中) */
export function HeritageBox({
  site,
  owner,
  countries,
}: {
  site: WorldHeritage;
  owner: number;
  countries: CountryView[];
}) {
  const k = heritageTable.kinds[site.kind];
  return (
    <div className="hr-box">
      <div className="hr-box-h">
        <HeritageIcon kind={site.kind} size={28} />
        <div>
          <b>{site.name}</b>
          <div className="small muted">
            世界遺産・{k?.name ?? site.kind} ({k?.group})
          </div>
        </div>
      </div>
      <p className="small">{k?.desc}</p>
      <p className="small">
        持ち主: <b>{ownerText(owner, countries)}</b>
      </p>
      <p className="small muted">名所の印。持っても数には何も効かない (得も損もない)</p>
    </div>
  );
}

/** 「世界遺産 30」の一覧 (名前・種類・持ち主。押すとその場所へ) */
export function HeritageList({
  me,
  ownerOf,
  countries,
  onJump,
  onClose,
}: {
  me?: number;
  ownerOf: (s: WorldHeritage) => number;
  countries: CountryView[];
  onJump: (s: WorldHeritage) => void;
  onClose: () => void;
}) {
  const mine = me ? worldHeritage.filter((s) => ownerOf(s) === me).length : 0;
  return (
    <section className="panel hr-list" aria-label="世界遺産">
      <header className="panel-head">
        <h2>世界遺産 {worldHeritage.length}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <p className="small muted">
        世界の名所。持ち主が変わると朝刊に載る。数には何も効かない。{me ? `自国の世界遺産 ${mine}` : ''}
      </p>
      <ul>
        {worldHeritage.map((s) => {
          const o = ownerOf(s);
          return (
            <li key={s.id}>
              <button className={o && o === me ? 'mine' : ''} onClick={() => onJump(s)}>
                <HeritageIcon kind={s.kind} />
                <span className="hr-name">
                  <b>{s.name}</b>
                  <span className="small muted">
                    {kindName(s.kind)}・<span className={o ? 'hr-owned' : ''}>{ownerText(o, countries)}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
