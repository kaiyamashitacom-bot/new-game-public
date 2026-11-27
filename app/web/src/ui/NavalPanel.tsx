// 艦・航空団のパネル (段階 2b S2-26)。地図で艦の札・空港の数の丸を押すと出る。
// 艦: 動かす (地図で海のマス)・積む (となりの陸の部隊、輸送船団だけ)・上陸 (浅い海から、となりの陸)。
// 航空団: 任務を選ぶ → 地図で場所 (空域 = 区画) を押す。任務をやめる・基地を移す。だめな理由は sim の答え (commandResult)。
import { useState } from 'react';
import { techTable, unitTypeByKey } from '@game/data';
import type { ShipView, WingView } from '../worker/protocol';
import { DisbandBox } from './RealmBits';
import type { SeaZoneView } from '@game/sim';
import { seaLine } from './SeaControlCard';

const TECH_NAME = new Map(techTable.nodes.map((n) => [n.key, n.name]));
const ORDER: Record<string, string> = { idle: '待機', move: '移動', port: '港へ戻る (修理)', land: '上陸' };
export const MISSION_NAME: Record<string, string> = {
  superiority: '制空', intercept: '迎え撃ち', support: '地上の支援', strategic: '戦略爆撃', naval: '艦を撃つ', transport: '空の補給', recon: '偵察',
};
/** 種類ごとのおもな任務 (ほかは sim が理由つきで断る) */
const MISSIONS_OF: Record<string, string[]> = {
  fighter: ['superiority', 'intercept'], jetFighter: ['superiority', 'intercept'], carrierAir: ['superiority', 'naval', 'support'],
  tacBomber: ['support', 'naval', 'strategic'], jetBomber: ['support', 'strategic', 'naval'], rotorAttack: ['support'], heavyBomber: ['strategic'],
  transportAir: ['transport'], rotorTransport: ['transport'], reconAir: ['recon'],
};
/**
 * 地図で選ぶ物。空挺 (11/14): paraZone = まず空域 (区画) を押す → paraHex = その空域へ寄って、中の降りるマスを押す
 * (ids = 輸送機の団、units = 降ろす空挺、zone = 選んだ空域)
 */
export type NavalPick = { kind: 'shipMove' | 'shipLand' | 'airMission' | 'airBase' | 'flightMission' | 'launchSat' | 'launchIcbm' | 'satWatch' | 'paraZone' | 'paraHex'; ids: number[]; mission?: string; units?: number[]; zone?: number };
const nameOf = (unitKey: string, model?: string) => (model ? (TECH_NAME.get(model) ?? model) : unitTypeByKey[unitKey]?.name ?? unitKey);

type Props = {
  ships?: ShipView[];
  wings?: WingView[];
  mine: boolean;
  place: (hex: number) => string;
  zoneControl: (zone: number) => number | undefined;
  /** 艦のいる海の区画の制海 (S6-01、sim の seaZonesView。艦のいない区画は undefined) */
  seaAt?: (hex: number) => SeaZoneView | undefined;
  pick?: NavalPick;
  onPick: (p: NavalPick | undefined) => void;
  onLoad: (shipId: number) => void;
  loadable: number;
  onStopMission: (ids: number[]) => void;
  onClose: () => void;
  /** 灰燼弾を持っているとき、重爆撃機・噴進爆撃機の団から使う (S2-29) */
  onWmd?: (wingId: number) => void;
  /** 同じマスの同じ種類の艦を合わせる (sim の mergeShips) */
  onMerge?: (shipIds: number[]) => void;
  /** 輸送機の団の基地にいる自国の空挺の部隊 (降ろせる物) */
  paraAt?: (wing: WingView) => number[];
  /** 解散 (11/16、sim の disbandUnits) */
  onDisband?: (what: 'ships' | 'wings', ids: number[]) => void;
};

export function NavalPanel({ ships, wings, mine, place, zoneControl, seaAt, pick, onPick, onLoad, loadable, onStopMission, onClose, onWmd, onMerge, paraAt, onDisband }: Props) {
  const toggle = (p: NavalPick) => onPick(pick && pick.kind === p.kind && pick.mission === p.mission ? undefined : p);
  const on = (kind: NavalPick['kind'], mission?: string) => !!pick && pick.kind === kind && pick.mission === mission;
  if (ships?.length) return <ShipPanel ships={ships} mine={mine} place={place} sea={seaAt?.(ships[0].hex)} toggle={toggle} on={on} onLoad={onLoad} loadable={loadable} onMerge={onMerge} onClose={onClose} onDisband={onDisband && ((ids) => onDisband('ships', ids))} />;
  if (!wings?.length) return null;
  return <WingPanel wings={wings} mine={mine} place={place} zoneControl={zoneControl} pick={pick} toggle={toggle} on={on} onStopMission={onStopMission} onClose={onClose} onWmd={onWmd} paraAt={paraAt} onPick={onPick} onDisband={onDisband && ((ids) => onDisband('wings', ids))} />;
}

/**
 * 艦 (11/14 ユーザー「船のスタックも解消して」): 同じマスの艦を 1 隻ずつ選べる (はじめは全部)。
 * 動かす・積む・上陸は選んだ艦だけ。分ける = 選んだ艦だけ動かす。合わせる = 同じ種類の弱った艦を 100% まで詰める
 */
function ShipPanel({ ships, mine, place, sea, toggle, on, onLoad, loadable, onMerge, onClose, onDisband }: {
  ships: ShipView[]; mine: boolean; place: (hex: number) => string; sea?: SeaZoneView; toggle: (p: NavalPick) => void; on: (kind: NavalPick['kind'], mission?: string) => boolean;
  onLoad: (shipId: number) => void; loadable: number; onMerge?: (shipIds: number[]) => void; onClose: () => void; onDisband?: (ids: number[]) => void;
}) {
  const [off, setOff] = useState<Set<number>>(new Set());
  const chosen = ships.filter((s) => !off.has(s.id));
  const ids = chosen.map((s) => s.id);
  const convoy = chosen.find((s) => s.unitKey === 'convoy');
  const keyOf = (s: ShipView) => `${s.unitKey}/${s.model ?? ''}`;
  const pickOnly = (keep: ShipView[]) => setOff(new Set(ships.filter((s) => !keep.includes(s)).map((s) => s.id)));
  // 合わせられる組: 同じ種類・同じ型で 100% でない艦が 2 隻以上 (100% の艦は受け取れない。積み荷・退却などの細かい理由は sim が答える)
  const groups = new Map<string, ShipView[]>();
  for (const s of chosen) if (s.strength < 100) groups.set(keyOf(s), [...(groups.get(keyOf(s)) ?? []), s]);
  const mergeable = [...groups.values()].filter((g) => g.length > 1).flat();
  const kinds = [...new Set(ships.map(keyOf))];
  return (
    <aside className="panel naval-panel">
      <div className="panel-head">
        <h2>艦 {ships.length}{ships.length > 1 && chosen.length !== ships.length ? ` (選んだ ${chosen.length})` : ''}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      <p className="small muted">{place(ships[0].hex)}</p>
      <p className="small">この海: {seaLine(sea)}</p>
      {mine && ships.length > 1 && (
        <div className="naval-btns" role="group" aria-label="艦を選ぶ">
          <button className="small-btn" onClick={() => setOff(new Set())}>全部</button>
          <button className="small-btn" onClick={() => pickOnly(ships.slice(0, Math.ceil(ships.length / 2)))}>半分</button>
          <button className="small-btn" onClick={() => pickOnly([ships[0]])}>1 隻だけ</button>
          {kinds.length > 1 &&
            kinds.map((k) => {
              const g = ships.filter((s) => keyOf(s) === k);
              return (
                <button key={k} className="small-btn" onClick={() => pickOnly(g)}>
                  {nameOf(g[0].unitKey, g[0].model)}だけ
                </button>
              );
            })}
        </div>
      )}
      <ul className="naval-list">
        {ships.map((s) => (
          <li key={s.id} className={off.has(s.id) ? 'off' : ''}>
            <b>
              {mine && ships.length > 1 && (
                <input
                  type="checkbox"
                  checked={!off.has(s.id)}
                  aria-label={`${nameOf(s.unitKey, s.model)}を選ぶ`}
                  onChange={() => {
                    const n = new Set(off);
                    if (n.has(s.id)) n.delete(s.id);
                    else n.add(s.id);
                    setOff(n);
                  }}
                />
              )}
              {nameOf(s.unitKey, s.model)}
            </b>
            <span className="num small">兵力 {s.strength}%</span>
            <span className="small muted">
              {s.retreating ? '退いている' : (ORDER[s.order] ?? s.order)}
              {s.target >= 0 ? ` → ${place(s.target)}` : ''}
              {s.cargo.length ? `・積んだ部隊 ${s.cargo.length}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {mine && (
        <div className="naval-btns">
          <button className={`small-btn ${on('shipMove') ? 'on' : ''}`} aria-pressed={on('shipMove')} disabled={!ids.length} onClick={() => toggle({ kind: 'shipMove', ids })}>
            {on('shipMove') ? '地図で海のマスを押す…' : ids.length < ships.length ? `選んだ ${ids.length} 隻を動かす` : '動かす'}
          </button>
          {convoy && (
            <button className="small-btn" disabled={!loadable} onClick={() => onLoad(convoy.id)}>
              積む (となりの陸の部隊 {loadable})
            </button>
          )}
          {convoy && convoy.cargo.length > 0 && (
            <button className={`small-btn ${on('shipLand') ? 'on' : ''}`} aria-pressed={on('shipLand')} onClick={() => toggle({ kind: 'shipLand', ids: [convoy.id] })}>
              {on('shipLand') ? '地図で上陸するマスを押す…' : '上陸'}
            </button>
          )}
          {onMerge && mergeable.length > 1 && (
            <button className="small-btn" onClick={() => onMerge(mergeable.map((s) => s.id))} title="同じ種類の弱った艦を 100% まで詰める。兵力が 0 になった艦は消える">
              弱った艦を合わせる ({mergeable.length} 隻)
            </button>
          )}
        </div>
      )}
      {mine && onDisband && (
        <DisbandBox count={chosen.length} what="艦" manpower={chosen.reduce((a, s) => a + Math.floor((unitTypeByKey[s.unitKey]?.manpower ?? 0) / 2), 0)} onDisband={() => onDisband(ids)} />
      )}
      {mine && (
        <p className="small muted">
          海でつながったマスへ動く。上陸は浅い海のマスから、となりの陸へ。{ships.length > 1 ? '選んだ艦だけ動かすと分かれる。同じマスに集めると 1 つの札にまとまる。' : ''}
        </p>
      )}
    </aside>
  );
}

/** 航空団: 団を 1 つずつ選べる (はじめは全部)。任務・基地は選んだ団だけに出す */
function WingPanel({ wings, mine, place, zoneControl, pick, toggle, on, onStopMission, onClose, onWmd, paraAt, onPick, onDisband }: {
  wings: WingView[]; mine: boolean; place: (hex: number) => string; zoneControl: (zone: number) => number | undefined; pick?: NavalPick;
  toggle: (p: NavalPick) => void; on: (kind: NavalPick['kind'], mission?: string) => boolean; onStopMission: (ids: number[]) => void; onClose: () => void; onWmd?: (wingId: number) => void;
  paraAt?: (wing: WingView) => number[]; onPick: (p: NavalPick | undefined) => void; onDisband?: (ids: number[]) => void;
}) {
  const [off, setOff] = useState<Set<number>>(new Set());
  const chosen = wings.filter((w) => !off.has(w.id));
  const ids = chosen.map((w) => w.id);
  const kinds = [...new Set(chosen.flatMap((w) => MISSIONS_OF[w.unitKey] ?? Object.keys(MISSION_NAME)))];
  return (
    <aside className="panel naval-panel">
      <div className="panel-head">
        <h2>航空団 {wings.length}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      <p className="small muted">{wings[0].carrier >= 0 ? '空母の上' : place(wings[0].base)}</p>
      <ul className="naval-list">
        {wings.map((w) => {
          const c = w.mission ? zoneControl(w.mission.zone) : undefined;
          return (
            <li key={w.id} className={off.has(w.id) ? 'off' : ''}>
              <b>
                {mine && wings.length > 1 && (
                  <input
                    type="checkbox"
                    checked={!off.has(w.id)}
                    aria-label={`${nameOf(w.unitKey, w.model)}を選ぶ`}
                    onChange={() => {
                      const n = new Set(off);
                      if (n.has(w.id)) n.delete(w.id);
                      else n.add(w.id);
                      setOff(n);
                    }}
                  />
                )}
                {nameOf(w.unitKey, w.model)}
              </b>
              <span className="num small">兵力 {w.strength}%</span>
              <span className="small muted">
                {w.resting ? '補充中' : w.mission ? `${MISSION_NAME[w.mission.kind] ?? w.mission.kind} (${place(w.mission.hex)} の空域${c !== undefined ? `・制空 ${Math.round(c / 10)}%` : ''})` : '基地で待機'}
              </span>
            </li>
          );
        })}
      </ul>
      {mine && (
        <>
          <p className="small">{wings.length > 1 ? `選んだ ${chosen.length} 団に、` : ''}任務を選んで、地図で空域 (区画) のマスを押す</p>
          <div className="naval-btns">
            {kinds.map((k) => (
              <button key={k} className={`small-btn ${on('airMission', k) ? 'on' : ''}`} aria-pressed={on('airMission', k)} onClick={() => toggle({ kind: 'airMission', ids, mission: k })}>
                {on('airMission', k) ? `${MISSION_NAME[k]}: 地図を押す…` : MISSION_NAME[k] ?? k}
              </button>
            ))}
          </div>
          <div className="naval-btns">
            {chosen.some((w) => w.mission) && (
              <button className="small-btn" onClick={() => onStopMission(ids)}>
                任務をやめる
              </button>
            )}
            <button className={`small-btn ${on('airBase') ? 'on' : ''}`} aria-pressed={on('airBase')} disabled={!ids.length} onClick={() => toggle({ kind: 'airBase', ids })}>
              {on('airBase') ? '地図で空港を押す…' : '基地を移す'}
            </button>
          </div>
          {paraAt && (() => {
            // 空挺を降ろす (11/14): 選んだ中の輸送機の団 1 つ。まず空域 → その中のマス
            const t = chosen.find((w) => (w.unitKey === 'transportAir' || w.unitKey === 'rotorTransport') && w.carrier < 0);
            if (!t) return null;
            const units = paraAt(t);
            const going = pick && (pick.kind === 'paraZone' || pick.kind === 'paraHex') && pick.ids[0] === t.id;
            return (
              <div className="naval-btns">
                <button
                  className={`small-btn ${going ? 'on' : ''}`}
                  aria-pressed={!!going}
                  disabled={!units.length || t.resting}
                  onClick={() => onPick(going ? undefined : { kind: 'paraZone', ids: [t.id], units })}
                >
                  {going
                    ? pick!.kind === 'paraZone'
                      ? '空挺: 地図で空域 (区画) を押す…'
                      : '空挺: 空域の中の降りるマスを押す…'
                    : `空挺を降ろす (基地に ${units.length} 部隊)`}
                </button>
                {going && pick!.kind === 'paraHex' && (
                  <button className="small-btn" onClick={() => onPick({ kind: 'paraZone', ids: [t.id], units })}>
                    空域を選び直す
                  </button>
                )}
              </div>
            );
          })()}
          {onWmd && chosen.some((w) => w.unitKey === 'heavyBomber' || w.unitKey === 'jetBomber') && (
            <div className="away-btns">
              <button className="small-btn danger-btn" onClick={() => onWmd(chosen.find((w) => w.unitKey === 'heavyBomber' || w.unitKey === 'jetBomber')!.id)}>
                灰燼弾を使う…
              </button>
            </div>
          )}
          {onDisband && (
            <DisbandBox count={chosen.length} what="航空団" manpower={chosen.reduce((a, w) => a + Math.floor((unitTypeByKey[w.unitKey]?.manpower ?? 0) / 2), 0)} onDisband={() => onDisband(ids)} />
          )}
          <p className="small muted">
            迎え撃ちは自国の空域だけ。空港の空きは 6 (小さな飛行場は 2)。
            {chosen.some((w) => w.unitKey === 'transportAir' || w.unitKey === 'rotorTransport') ? '空挺は輸送機の基地のマスにいる部隊が降りる (敵の部隊のいるマスには降りられない。降りると結束 −30)。' : ''}
          </p>
        </>
      )}
    </aside>
  );
}
