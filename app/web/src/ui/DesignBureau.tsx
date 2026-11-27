// 設計局 (段階 2b S2-21・S2-25、GAME_RULES 8 章「自分だけの兵器を設計する」)。
// 研究し終えた兵器の木の節を土台に選び、項目をつまみで割り振って名前をつける。
// 設計点・重さ・数値・だめな理由は、つまみを動かすたびに sim の designPreview を呼んだ答え (式を画面に書かない)。
import { useEffect, useMemo, useState } from 'react';
import { designTable, techTable, unitTypeByKey } from '@game/data';
import type { DesignPreview, ResearchView } from '@game/sim';
import type { DesignView } from '../worker/protocol';
import { UnitStats } from './UnitStatsCard';
import { maskStyle, unitIconByKey } from './unitIcons';

type Node = ResearchView['nodes'][number];
const TECH = new Map(techTable.nodes.map((n) => [n.key, n]));
export const ITEM_NAME: Record<string, string> = {
  firepower: '火力', armor: '装甲', engine: 'エンジン', reliability: '信頼性', rifles: '小銃', antiTank: '対戦車', lightness: '軽さ',
  mainGun: '主砲', range: '航続', antiAir: '対空', stealth: '隠れる力', airWeapons: '空の武装', groundWeapons: '地上の武装', speed: '速さ', protection: '防護',
};
const baseUnit = (key: string) => TECH.get(key)?.unit ?? TECH.get(key)?.variant?.base;
const classOf = (unit: string) => Object.entries(designTable.classes).find(([, c]) => c.units.includes(unit));
const jp = (s: string) => s.replace(/[a-zA-Z]+/g, (w) => ITEM_NAME[w] ?? w);

type Props = {
  nodes: Node[];
  designs: DesignView[];
  initial?: string;
  preview?: DesignPreview & { node: string };
  onPreview: (node: string, alloc: Record<string, number>) => void;
  onCommand: (cmd: { kind: 'designWeapon'; node: string; name: string; alloc: Record<string, number> } | { kind: 'deleteDesign'; id: number }) => void;
  narrow: boolean;
  status?: string;
};

export function DesignBureau({ nodes, designs, initial, preview, onPreview, onCommand, status }: Props) {
  // 土台になる節: 研究し終えた兵器の木の節で、設計の分類がある種類
  const bases = useMemo(() => nodes.filter((n) => n.state === 'done' && n.tree !== 'industry' && baseUnit(n.key) && classOf(baseUnit(n.key)!)), [nodes]);
  const [node, setNode] = useState<string | undefined>(initial && bases.some((b) => b.key === initial) ? initial : undefined);
  const unit = node ? baseUnit(node) : undefined;
  const cls = unit ? classOf(unit) : undefined;
  const items = useMemo(() => (cls ? Object.entries(cls[1].items).filter(([, it]) => !it.only || it.only.includes(unit!)) : []), [cls, unit]);
  const [alloc, setAlloc] = useState<Record<string, number>>({});
  const [name, setName] = useState('');
  useEffect(() => {
    if (!node) return;
    const a = Object.fromEntries(items.map(([k]) => [k, 1]));
    setAlloc(a);
    setName(`${TECH.get(node)?.name ?? ''} 改`);
    onPreview(node, a);
  }, [node]);
  const set = (k: string, v: number) => {
    const a = { ...alloc, [k]: v };
    setAlloc(a);
    if (node) onPreview(node, a);
  };
  const p = preview && preview.node === node ? preview : undefined;
  const mine = designs;
  const perType = unit ? designs.filter((d) => d.unit === unit).length : 0;

  return (
    <div className="bureau">
      <section className="bureau-bases" aria-label="設計の土台">
        <h3 className="small muted">土台 (研究し終えた型)</h3>
        {bases.length === 0 && <p className="small muted">研究し終えた兵器の型がない</p>}
        <div className="bureau-list">
          {bases.map((b) => (
            <button key={b.key} className={`bureau-base ${node === b.key ? 'on' : ''}`} aria-pressed={node === b.key} onClick={() => setNode(b.key)}>
              <i style={maskStyle(unitIconByKey(baseUnit(b.key)), 'currentColor')} />
              <span>{b.name}</span>
            </button>
          ))}
        </div>
        {mine.length > 0 && (
          <>
            <h3 className="small muted">自分の設計</h3>
            <ul className="bureau-designs">
              {mine.map((d) => (
                <li key={d.id}>
                  <b>{d.name}</b> <span className="small muted">{unitTypeByKey[d.unit]?.name}・重さ {d.weight}</span> <span className={`small ${d.ready ? '' : 'amber'}`}>{d.ready ? '生産できる' : `試作 残り ${d.daysLeft} 日`}</span>
                  <button className="small-btn" onClick={() => onCommand({ kind: 'deleteDesign', id: d.id })}>
                    消す
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="bureau-edit" aria-label="割り振り">
        {!node || !cls ? (
          <p className="muted">左から土台の型を選ぶ。設計点を項目に割り振り、名前をつけると、試作 {designTable.prototypeDays} 日のあと生産の列に入れられる。種類ごとに {designTable.maxPerType} つまで。</p>
        ) : (
          <>
            <label className="bureau-name">
              名前
              <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="small">
              設計点 <b className="num">{p ? `${p.used} / ${p.points}` : '…'}</b>
              <span className="muted"> (合計は {p ? Math.ceil(p.points * designTable.minShareOfPoints) : '…'} 以上)</span>
              {'　'}重さ <b className={`num ${p && p.weight > p.weightLimit ? 'warn' : p && p.weight > p.weightLimit / 2 ? 'amber' : ''}`}>{p ? `${p.weight} / ${p.weightLimit}` : '…'}</b>
              {p && p.weight > p.weightLimit / 2 && p.weight <= p.weightLimit && <span className="small amber"> 上限の半分を超えると速さが下がる</span>}
            </p>
            {p && p.used > 0 && (
              <span className="bureau-bar" aria-hidden>
                <span style={{ width: `${Math.min(100, (p.used * 100) / Math.max(1, p.points))}%` }} />
              </span>
            )}
            <div className="bureau-sliders">
              {items.map(([k, it]) => {
                const cap = p?.caps[k] ?? designTable.defaultCap;
                return (
                  <label key={k} className="bureau-slider">
                    <span>
                      {ITEM_NAME[k] ?? k} <span className="muted small">(重さ {it.weight}・{cap} 段まで)</span>
                    </span>
                    <input type="range" min={1} max={Math.min(designTable.maxStep, cap)} step={1} value={alloc[k] ?? 1} onChange={(e) => set(k, Number(e.target.value))} aria-label={ITEM_NAME[k] ?? k} />
                    <b className="num">{alloc[k] ?? 1}</b>
                  </label>
                );
              })}
            </div>
            {p?.reason && <p className="small warn">{jp(p.reason)}</p>}
            {perType >= designTable.maxPerType && <p className="small warn">この種類の設計はもう {designTable.maxPerType} つある (消すと作れる)</p>}
            <button className="primary big" disabled={!p?.ok || !name.trim()} onClick={() => onCommand({ kind: 'designWeapon', node, name: name.trim(), alloc })}>
              設計する (試作 {designTable.prototypeDays} 日)
            </button>
            {status && <p className="small warn">{status}</p>}
            {p?.def && <UnitStats def={{ ...p.def, name: name || p.def.name }} />}
          </>
        )}
      </section>
    </div>
  );
}
