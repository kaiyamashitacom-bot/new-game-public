// 選んだ部隊の一覧 (STAGE1 S1-06・S1-13)。命令のボタン (移動・攻撃は押したあと地図で場所を選ぶ)。
import { useState } from 'react';
import { DisbandBox } from './RealmBits';
import { IconLabel } from './Icon';
import { unitDefs, veterancyTable } from '@game/data';
import { UnitStats } from './UnitStatsCard';
import { paceText } from './unitStats';
import { shapeTintFor } from '../map/UnitLayer';
import type { CountryView, UnitInfo } from '../worker/protocol';
import { unitIconUrl } from './unitIcons';

const iconUrl = unitIconUrl;
const hexColor = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

const ORDER_NAME: Record<UnitInfo['order'], string> = { idle: '待機', move: '移動', attack: '攻撃', hold: '守る', sea: '海上移動' };

const pct = (v: number) => Math.round(v / 1000);

type Props = {
  units: UnitInfo[];
  countries: CountryView[];
  onClose: () => void;
  onOrder?: (kind: 'move' | 'attack' | 'hold') => void;
  /** いま待っている命令 (地図を押すと出る) */
  orderMode?: 'move' | 'attack';
  /** 訓練を始める (true) / やめる (false)。自分の部隊のときだけ (S2-19) */
  onTrain?: (on: boolean) => void;
  /** 留守のとき (段階 3a S3-08) の欄 */
  away?: React.ReactNode;
  /** 分ける (11/14): 選ぶ部隊をしぼる (重なった部隊の一部だけを動かす)。合わせる・1 か所に集める */
  onSelect?: (ids: number[]) => void;
  onMerge?: (ids: number[]) => void;
  onGather?: (ids: number[], hex: number) => void;
  /** 解散 (11/16、sim の disbandUnits)。自分の部隊だけ */
  onDisband?: (ids: number[]) => void;
};

const RANKS = veterancyTable.ranks;
/** 段の名前と、次の段までの経験 (自分の部隊だけ経験の数を出す。敵は段だけ) */
function rankText(u: UnitInfo): string {
  const r = RANKS[u.rank]?.name ?? '';
  if (u.exp === undefined) return r;
  const next = RANKS[u.rank + 1];
  return next ? `${r} ${u.exp}/${next.from}` : `${r} ${u.exp}`;
}

export function UnitPanel({ units, countries, onClose, onOrder, orderMode, onTrain, away, onSelect, onMerge, onGather, onDisband }: Props) {
  const country = countries.find((c) => c.id === units[0]?.country);
  const [showStats, setShowStats] = useState(false);
  // 選んだ部隊の種類ごと (表の順)
  const types = [...new Set(units.map((u) => u.type))].sort((a, b) => a - b);
  return (
    <section className="panel" aria-label="選んだ部隊">
      <header className="panel-head">
        <h2>
          {country?.name ?? '—'} <span className="muted">部隊 {units.length}</span>
          {units.some((u) => u.volunteer) && (
            <span className="vol-tag" title="義勇軍: 送った国の部隊を、この国が動かす (送った国は戻すだけ)">
              義勇 ({[...new Set(units.flatMap((u) => (u.volunteer ? [u.volunteer] : [])))].map((id) => countries.find((c) => c.id === id)?.name ?? `国 ${id}`).join('・')})
            </span>
          )}
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <table className="unit-table">
        <thead>
          <tr>
            <th>種類</th>
            <th className="num">兵力</th>
            <th className="num">結束</th>
            <th className="num">補給</th>
            <th className="num" title="マス/日。動いているときは次の 1 歩、止まっているときはこのマスから">はやさ</th>
            <th>命令</th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.id}>
              <td>
                {unitDefs[u.type]?.name ?? '—'}
                <span className={`rank-tag r${u.rank}`}>{rankText(u)}</span>
                {u.training && <span className="muted small"> 訓練中</span>}
              </td>
              <td className="num">
                <Bar value={pct(u.strength)} kind="str" />
              </td>
              <td className="num">
                <Bar value={pct(u.org)} kind="org" />
              </td>
              <td className={`num ${u.supply < 400 ? 'low' : ''}`}>{Math.round(u.supply / 10)}%</td>
              <td className="num">{paceText(u.pace, u.next >= 0)}</td>
              <td>{u.regrouping ? '立て直し' : ORDER_NAME[u.order]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* 横向き: 3 列 (札 48 / 名前・段・バー / 命令と補給、1 行 54。見た目部 8 章) */}
      <ul className="unit-rows" aria-label="部隊の一覧">
        {units.map((u) => {
          const c = countries.find((x) => x.id === u.country);
          const url = iconUrl(u.type);
          const sup = Math.round(u.supply / 10);
          return (
            <li key={u.id}>
              <span className="u-chip" style={{ background: c ? hexColor(c.color) : '#555' }}>
                {url && <i style={{ WebkitMaskImage: `url(${JSON.stringify(url)})`, maskImage: `url(${JSON.stringify(url)})`, background: hexColor(shapeTintFor(c?.color ?? 0x555555)) }} />}
              </span>
              <span className="u-mid">
                <span className="u-name">
                  {unitDefs[u.type]?.name ?? '—'}
                  <span className={`rank-tag r${u.rank}`}>{RANKS[u.rank]?.name ?? ''}</span>
                </span>
                <span className="u-bars">
                  <span className="bar bar-str" title={`兵力 ${pct(u.strength)}%`}>
                    <span style={{ width: `${pct(u.strength)}%` }} />
                  </span>
                  <span className="bar bar-org" title={`結束 ${pct(u.org)}%`}>
                    <span style={{ width: `${pct(u.org)}%` }} />
                  </span>
                </span>
              </span>
              <span className="u-right">
                <span>{u.regrouping ? '立て直し' : ORDER_NAME[u.order]}</span>
                <span className={sup < 40 ? 'low' : sup < 70 ? 'mid' : 'ok'}>補給 {sup}%</span>
              </span>
            </li>
          );
        })}
      </ul>
      <SupplyBox units={units} />
      <button className="stats-toggle" aria-expanded={showStats} onClick={() => setShowStats((v) => !v)}>
        {showStats ? '種類ごとの数値を閉じる' : '種類ごとの数値 (速さ・攻め・守り・装甲)'}
      </button>
      {showStats &&
        types.map((t) => {
          const def = unitDefs[t];
          if (!def) return null;
          const us = units.filter((u) => u.type === t);
          const avg = (f: (u: UnitInfo) => number) => Math.round(us.reduce((a, u) => a + f(u), 0) / us.length);
          const sup = avg((u) => u.supplyMul ?? 1000);
          const str = avg((u) => u.strength / 100);
          const rk = Math.round(us.reduce((a, u) => a + RANKS[u.rank].mul * 1000, 0) / us.length);
          const mods = [
            { label: '経験の段 → 攻め・守り', value: `×${(rk / 1000).toFixed(2)}`, bad: rk < 1000 },
            { label: '兵力 → 打撃', value: `×${(str / 1000).toFixed(2)}`, bad: str < 1000 },
            { label: '補給 → 攻め・守り', value: `×${(sup / 1000).toFixed(2)}`, bad: sup < 1000 },
          ];
          return <UnitStats key={t} def={def} mods={mods} />;
        })}
      {onSelect && units.length > 1 && <SplitBar units={units} onSelect={onSelect} onMerge={onMerge} onGather={onGather} />}
      {onOrder && (
        <div className="btn-row">
          <button className={orderMode === 'move' ? 'on' : ''} aria-pressed={orderMode === 'move'} onClick={() => onOrder('move')}>
            <IconLabel name="move">移動</IconLabel>
          </button>
          <button className={orderMode === 'attack' ? 'on' : ''} aria-pressed={orderMode === 'attack'} onClick={() => onOrder('attack')}>
            <IconLabel name="attack">攻撃</IconLabel>
          </button>
          <button onClick={() => onOrder('hold')}>
            <IconLabel name="hold">守る</IconLabel>
          </button>
        </div>
      )}
      {onTrain && <TrainRow units={units} onTrain={onTrain} />}
      {onDisband && (() => {
        const mine = units.filter((u) => u.exp !== undefined); // 自分の部隊 (経験が見える物)
        const back = mine.reduce((a, u) => a + Math.floor((unitDefs[u.type]?.manpower ?? 0) / 2), 0);
        return <DisbandBox count={mine.length} what="部隊" manpower={back} onDisband={() => onDisband(mine.map((u) => u.id))} />;
      })()}
      {away}
    </section>
  );
}

/**
 * 分ける・くっつける (11/14 ユーザー「部隊が集まって8とかのやつを分けたりくっつけたい」)。
 * 分ける = 選ぶ部隊をしぼって (半分・1 つ・種類・1 つずつ外す)、そのまま「移動」で別のマスへ。
 * 集める = 選んだ部隊を、いちばん多くいるマスへ動かす。合わせる = 同じマスの同じ種類の弱った部隊を 100% まで詰める (sim の mergeUnits)
 */
function SplitBar({ units, onSelect, onMerge, onGather }: { units: UnitInfo[]; onSelect: (ids: number[]) => void; onMerge?: (ids: number[]) => void; onGather?: (ids: number[], hex: number) => void }) {
  const ids = units.map((u) => u.id);
  const types = [...new Set(units.map((u) => u.type))].sort((a, b) => a - b);
  const byHex = new Map<number, number>();
  for (const u of units) byHex.set(u.hex, (byHex.get(u.hex) ?? 0) + 1);
  const most = [...byHex].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  // 合わせられる組 (同じマス・同じ種類で 2 つ以上、どれかが 100% でない)
  const groups = new Map<string, UnitInfo[]>();
  for (const u of units) groups.set(`${u.hex}/${u.type}`, [...(groups.get(`${u.hex}/${u.type}`) ?? []), u]);
  const canMerge = [...groups.values()].some((g) => g.length >= 2 && g.some((u) => u.strength < 100000));
  const [open, setOpen] = useState(false);
  return (
    <div className="split-bar">
      <div className="btn-row wrap">
        <button className="small-btn" onClick={() => onSelect(ids.slice(0, Math.ceil(ids.length / 2)))}>
          半分に分ける ({Math.ceil(ids.length / 2)})
        </button>
        <button className="small-btn" onClick={() => onSelect(ids.slice(0, 1))}>
          1 つだけ
        </button>
        {types.length > 1 &&
          types.map((t) => (
            <button key={t} className="small-btn" onClick={() => onSelect(units.filter((u) => u.type === t).map((u) => u.id))}>
              {unitDefs[t]?.name ?? '—'}だけ ({units.filter((u) => u.type === t).length})
            </button>
          ))}
        <button className="small-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? '選ぶのを閉じる' : '1 つずつ選ぶ'}
        </button>
        {onGather && byHex.size > 1 && most && (
          <button className="small-btn" onClick={() => onGather(ids, most[0])}>
            1 か所に集める
          </button>
        )}
        {onMerge && canMerge && (
          <button className="small-btn" onClick={() => onMerge(ids)}>
            弱った部隊を合わせる
          </button>
        )}
      </div>
      {open && (
        <ul className="split-list">
          {units.map((u) => (
            <li key={u.id}>
              <span>
                {unitDefs[u.type]?.name ?? '—'} <span className="muted small">兵力 {pct(u.strength)}%</span>
              </span>
              <button className="small-btn" aria-label="この部隊を選びから外す" onClick={() => onSelect(ids.filter((x) => x !== u.id))}>
                外す
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">しぼったあと「移動」で別のマスへ動かすと分かれます。</p>
    </div>
  );
}

const PART_NAME = { food: '糧食', fuel: '燃料', ammo: '弾薬' } as const;
/** 運ぶ形の補給 (S2-06): 届いた量の足り具合と携行の残り日数 (自分の部隊だけ)、尽きて止まっている部隊 */
function SupplyBox({ units }: { units: UnitInfo[] }) {
  const mine = units.filter((u) => u.parts);
  if (!mine.length) return null;
  const keys = ['food', 'fuel', 'ammo'] as const;
  const avg = (k: (typeof keys)[number]) => {
    const xs = mine.map((u) => u.parts![k]).filter((v) => v >= 0);
    return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length / 10) : -1;
  };
  const minDays = (k: (typeof keys)[number]) => {
    const xs = mine.map((u) => u.carryDays?.[k] ?? -1).filter((v) => v >= 0);
    return xs.length ? Math.min(...xs) : -1;
  };
  const halted = keys.map((k) => [k, mine.filter((u) => u.halted === k).length] as const).filter(([, n]) => n > 0);
  return (
    <div className="supply-box">
      <p className="small">
        <span className="muted">届いた量 </span>
        {keys
          .filter((k) => avg(k) >= 0)
          .map((k) => (
            <span key={k} className={avg(k) < 30 ? 'neg' : avg(k) < 70 ? 'amber' : ''}>
              {PART_NAME[k]} {avg(k)}%{' '}
            </span>
          ))}
      </p>
      <p className="small">
        <span className="muted">携行の残り </span>
        {keys
          .filter((k) => minDays(k) >= 0)
          .map((k) => (
            <span key={k} className={minDays(k) <= 3 ? 'neg' : ''}>
              {PART_NAME[k]} {minDays(k)} 日{' '}
            </span>
          ))}
      </p>
      {mine.some((u) => u.unreached) && (
        <p className="small amber">
          補給が届かない所 {mine.filter((u) => u.unreached).length} 部隊 (携行 あと {Math.min(...mine.filter((u) => u.unreached).map((u) => u.carryDays?.food ?? 0))} 日)。届く所 (重ね表示「補給」の緑) へ動かすと戻る
        </p>
      )}
      {halted.map(([k, n]) => (
        <p key={k} className="small neg">
          {PART_NAME[k]}が尽きて止まっている {n} 部隊
        </p>
      ))}
    </div>
  );
}

function Bar({ value, kind }: { value: number; kind: 'str' | 'org' }) {
  return (
    <span className="bar-cell">
      <span className={`bar bar-${kind}`}>
        <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </span>
      {value}%
    </span>
  );
}

/** 訓練 (S2-19): 平和な間だけ。押せないときは sim の cannotTrain の理由をそのまま */
function TrainRow({ units, onTrain }: { units: UnitInfo[]; onTrain: (on: boolean) => void }) {
  const mine = units.filter((u) => u.exp !== undefined);
  if (!mine.length) return null;
  const allTraining = mine.every((u) => u.training);
  const block = mine.find((u) => !u.training && u.trainBlock)?.trainBlock;
  const cost = veterancyTable.train.costPerDay;
  return (
    <div className="train-row">
      <button disabled={!allTraining && !!block} onClick={() => onTrain(!allTraining)}>
        {allTraining ? '訓練をやめる' : '訓練する'}
      </button>
      <span className="muted small">
        {block && !allTraining ? block : `${veterancyTable.ranks[1].name}の終わり (${veterancyTable.train.maxExp}) まで・1 日 お金 ${cost.money}・弾薬 ${cost.ammo}`}
      </span>
    </div>
  );
}
