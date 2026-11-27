// 建設と防御物の配置 (STAGE2 S2-12)。マスを選ぶ → 建てられる物は明るく、置けない物は sim の理由をそのまま。費用・日数を出す。
// 防御物は 1 マス 1 つ (Q2)。すでにあるときは「壊して置きかえる」を確認つきで。道路・鉄道を引く (なぞる) はこのあと。
import { useState } from 'react';
import { fortsTable, stage2Tables } from '@game/data';
import type { BuildJobView, BuildOpt, TraceMode } from '../worker/protocol';
import { RES_NAME } from './ledger';
import { daysText, jobLeftText } from './timeText';
import type { ResKey } from '../worker/protocol';
import { bigNum } from './numText';

const B_NAME: Record<string, string> = Object.fromEntries(stage2Tables.buildings.map((b) => [b.key, b.name]));
const F_NAME: Record<string, string> = Object.fromEntries(stage2Tables.forts.map((f) => [f.key, f.name]));
/** まとめて置ける防御物 (1 マスの物。城門は防壁から作りかえる物なので入れない) */
const BULK_FORTS = stage2Tables.forts.filter((f) => f.shape === 'single' && f.key !== 'gate');
const B_BY_ID = Object.fromEntries(stage2Tables.buildings.map((b) => [b.id, b]));
const F_BY_ID = Object.fromEntries(stage2Tables.forts.map((f) => [f.id, f]));

const costText = (c: Record<string, number>) =>
  Object.entries(c)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${RES_NAME[k as ResKey] ?? k} ${bigNum(v)}`)
    .join('・') || '無料';

type Props = {
  hex: number;
  options?: { hex: number; buildings: BuildOpt[]; forts: BuildOpt[]; ammoShare?: number; tower?: { radius: number; built: boolean } };
  /** いまマスにある物 (InfraLayer.at) */
  here?: { building: number; buildingDamage: number; fort: number; fortHp: number };
  jobs: BuildJobView[];
  onBuild: (key: string, rot?: number, at?: number) => void;
  onFort: (key: string, rot?: number, at?: number) => void;
  /** 大きな建物の形の影を聞く (22:48: 指の下に影、「回す」で向き) */
  onPreview?: (key: string, what: 'building' | 'fort', rot: number) => void;
  /** 影の答え */
  preview?: { hex: number; key: string; rot: number; ok: boolean; reason?: string };
  /** 影を消す */
  onPreviewEnd?: () => void;
  onDemolish: (what: 'building' | 'fort') => void;
  onRepair: () => void;
  onCancel: (jobId: number) => void;
  /** なぞって置くを始める (道路・鉄道・1 マスの防御物をまとめて) */
  onTrace?: (mode: TraceMode) => void;
  /** 防壁を城門に作りかえる / 城門を防壁に戻す (23:13) */
  onGate?: (toGate: boolean) => void;
  /** 軍需工場の弾薬に回す割合 ‰ (setAmmoShare) */
  onAmmoShare?: (permille: number) => void;
  /** 置いている途中 (App が持つ。地図を押すと影のマス placing.hex が動く) */
  placing?: Placing;
  setPlacing?: (p: Placing | undefined) => void;
};

export type Placing = { key: string; what: 'building' | 'fort'; rot: number; rots: number; hex: number };

export function BuildSection({ hex, options, here, jobs, onBuild, onFort, onDemolish, onRepair, onCancel, onPreview, preview, onPreviewEnd, placing, setPlacing, onTrace, onGate, onAmmoShare }: Props) {
  const [tab, setTab] = useState<'building' | 'fort'>('building');
  const [replace, setReplace] = useState(false);
  const [razeBld, setRazeBld] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const startPlace = (o: BuildOpt, what: 'building' | 'fort') => {
    const p = { key: o.key, what, rot: o.rot ?? 0, rots: o.rots, hex };
    setPlacing?.(p);
    onPreview?.(p.key, p.what, p.rot);
  };
  const endPlace = () => {
    setPlacing?.(undefined);
    onPreviewEnd?.();
  };
  const pv = placing && preview && preview.hex === placing.hex && preview.key === placing.key && preview.rot === placing.rot ? preview : undefined;
  const mine = jobs.filter((j) => j.hex === hex || j.hexB === hex);
  const opts = options && options.hex === hex ? options : undefined;
  const bld = here?.building ? B_BY_ID[here.building] : undefined;
  const fort = here?.fort ? F_BY_ID[here.fort] : undefined;
  return (
    <div className="build-sec">
      <h3>このマスの建物</h3>
      <ul className="build-here">
        <li>
          <span className="muted">建物</span> {bld ? `${bld.name}${here!.buildingDamage ? ` (壊れ ${here!.buildingDamage}%)` : ''}` : 'なし'}
          {bld && here!.buildingDamage > 0 && (
            <button className="small-btn" onClick={onRepair}>
              直す
            </button>
          )}
          {bld && (
            <button className="small-btn" onClick={() => setRazeBld(true)}>
              壊す
            </button>
          )}
        </li>
        {opts?.ammoShare !== undefined && onAmmoShare && <AmmoShare value={opts.ammoShare} onChange={onAmmoShare} />}
        {opts?.tower && (
          <li className="small">
            <span className="muted">監視塔</span> {opts.tower.built ? `視界 ${opts.tower.radius} マス (地図に輪)` : `建てると視界 ${opts.tower.radius} マス`}
          </li>
        )}
        <li>
          <span className="muted">防御物</span> {fort ? `${fort.name} (耐久 ${Math.round((here!.fortHp * 100) / (fort.hp * fortsTable.hpScale))}%)` : 'なし'}
          {fort && onGate && (fort.key === 'wall' || fort.key === 'gate') && (
            <button className="small-btn" onClick={() => onGate(fort.key === 'wall')} title={fort.key === 'wall' ? 'お金 150・鉄 50・10 日' : '無料・5 日'}>
              {fort.key === 'wall' ? '城門にする' : '壁に戻す'}
            </button>
          )}
          {fort && (
            <button className="small-btn" onClick={() => setReplace(true)}>
              壊す
            </button>
          )}
        </li>
      </ul>
      {razeBld && bld && (
        <div className="confirm-inline" role="alertdialog" aria-label="建物を壊す">
          <p>
            {bld.name}を壊す。払った費用は戻らない{bld.key === 'lab' ? '。研究所が減ると研究の速さが下がり、数によっては研究の枠も減る (維持のお金と電力は軽くなる)' : ''}
            {bld.shape !== 'single' ? '。大きな建物はほかのマスもまとめて壊れる' : ''}。
          </p>
          <div className="btn-row">
            <button onClick={() => setRazeBld(false)}>やめる</button>
            <button
              className="danger-btn"
              onClick={() => {
                onDemolish('building');
                setRazeBld(false);
              }}
            >
              壊す
            </button>
          </div>
        </div>
      )}
      {replace && fort && (
        <div className="confirm-inline" role="alertdialog" aria-label="防御物を壊す">
          <p>{fort.name}を壊す。払った費用は戻らない。</p>
          <div className="btn-row">
            <button onClick={() => setReplace(false)}>やめる</button>
            <button
              className="danger-btn"
              onClick={() => {
                onDemolish('fort');
                setReplace(false);
              }}
            >
              壊す
            </button>
          </div>
        </div>
      )}
      {mine.length > 0 && (
        <ul className="job-list">
          {mine.map((j) => (
            <li key={j.id}>
              <span>
                {j.what === 'fort' ? F_NAME[j.key] : B_NAME[j.key] ?? j.key} 建設中{j.waiting ? ' (建設力の順番待ち)' : ''}
              </span>
              <span className="num">
                {j.waiting ? `${j.daysLeft} 日かかる (待っている)` : jobLeftText(j.daysLeft)}
              </span>
              <button className="small-btn" onClick={() => onCancel(j.id)}>
                取り消す
              </button>
            </li>
          ))}
        </ul>
      )}
      {onTrace && (
        <div className="trace-start" role="group" aria-label="なぞって置く">
          <button className="small-btn" onClick={() => onTrace('road')}>
            道路をなぞる
          </button>
          <button className="small-btn" onClick={() => onTrace('rail')}>
            鉄道をなぞる
          </button>
          <button className={`small-btn ${bulkOpen ? 'on' : ''}`} aria-expanded={bulkOpen} onClick={() => setBulkOpen((o) => !o)}>
            まとめて置く{bulkOpen ? ' ▴' : ' ▾'}
          </button>
          <button className="small-btn" onClick={() => onTrace('railRaze')} title="退くときに敵に使わせない (1 辺 1 日・費用なし)">
            鉄道を壊す
          </button>
          <button className="small-btn" onClick={() => onTrace('railFix')}>
            鉄道を直す
          </button>
          {bulkOpen && (
            <div className="bulk-forts" role="group" aria-label="まとめて置く防御物">
              <span className="small muted">なぞったマスに 1 つずつ (S2-33):</span>
              {BULK_FORTS.map((f) => (
                <button
                  key={f.key}
                  className="small-btn"
                  onClick={() => {
                    setBulkOpen(false);
                    onTrace({ fort: f.key });
                  }}
                >
                  {f.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="seg" role="group" aria-label="建てる物の種類">
        <button className={tab === 'building' ? 'on' : ''} aria-pressed={tab === 'building'} onClick={() => setTab('building')}>
          建物
        </button>
        <button className={tab === 'fort' ? 'on' : ''} aria-pressed={tab === 'fort'} onClick={() => setTab('fort')}>
          防御物
        </button>
      </div>
      {placing && (
        <div className="place-box" role="group" aria-label="大きな建物の向き">
          <p>
            <b>{placing.what === 'fort' ? F_NAME[placing.key] : B_NAME[placing.key]}</b> の向き {placing.rot + 1} / {placing.rots}
          </p>
          <p className={`small ${pv && !pv.ok ? 'warn' : 'muted'}`}>{!pv ? '調べている…' : pv.ok ? '地図の金色のマスに建つ' : pv.reason}</p>
          <p className="muted small">地図を押すと、影がそのマスへ動く。</p>
          <div className="btn-row">
            <button onClick={endPlace}>やめる</button>
            <button
              onClick={() => {
                const rot = (placing.rot + 1) % placing.rots;
                setPlacing?.({ ...placing, rot });
                onPreview?.(placing.key, placing.what, rot);
              }}
            >
              回す
            </button>
            <button
              className="primary"
              disabled={!pv?.ok}
              onClick={() => {
                if (placing.what === 'building') onBuild(placing.key, placing.rot, placing.hex);
                else onFort(placing.key, placing.rot, placing.hex);
                endPlace();
              }}
            >
              ここに建てる
            </button>
          </div>
        </div>
      )}
      {!opts ? (
        <p className="muted small">調べている…</p>
      ) : (
        <ul className="build-list">
          {(tab === 'building' ? opts.buildings : opts.forts).map((o) => (
            <li key={o.key}>
              <button
                className={o.ok ? '' : 'off'}
                // 大きな建物は、ここで置けなくても影を動かして別のマスを選べる
                disabled={!o.ok && o.rots <= 1}
                onClick={() => {
                  const what = tab === 'building' ? 'building' : 'fort';
                  if (o.rots > 1) startPlace(o, what);
                  else if (what === 'building') onBuild(o.key);
                  else onFort(o.key);
                }}
              >
                <b>{tab === 'building' ? B_NAME[o.key] ?? o.key : F_NAME[o.key] ?? o.key}</b>
                <span className="muted small">{o.ok ? `${costText(o.cost)}・${daysText(o.days)}` : o.reason}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 軍需工場ごとの弾薬の割合 (S2-04 setAmmoShare)。残りは部隊の生産に回る。10% きざみ、離したときに送る */
function AmmoShare({ value, onChange }: { value: number; onChange: (permille: number) => void }) {
  const [v, setV] = useState(value);
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setV(value);
  }
  return (
    <li className="ammo-share">
      <label>
        <span className="muted">弾薬に回す</span> <b className="num">{Math.round(v / 10)}%</b>
        <span className="muted small"> (残り {100 - Math.round(v / 10)}% は部隊の生産)</span>
        <input
          type="range"
          min={0}
          max={1000}
          step={100}
          value={v}
          aria-label="弾薬に回す割合"
          onChange={(e) => setV(Number(e.target.value))}
          onPointerUp={() => v !== value && onChange(v)}
          onKeyUp={() => v !== value && onChange(v)}
        />
      </label>
    </li>
  );
}
