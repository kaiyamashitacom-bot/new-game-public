// 軍隊の欄 (11/13 ユーザー「軍隊のらんをつくって」): 自国の陸・海・空の部隊の全部を 1 つの欄で。
// - 陸: 軍 (留守の指示の軍) ごとにまとめ、軍に入っていない部隊は種類ごと。絞り込み (戦闘中・弱っている・待機)
// - 海: 艦 (sim の shipsView)、空: 航空団と編隊 (wingsView・formations)
// - 行を押すと地図をその部隊へ動かして選ぶ。軍の見出しの「まとめて選ぶ」で軍の全部を選ぶ
// 数は sim の答えのまま (Worker / サーバーの armyList・naval)
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { unitDefs, unitTypeByKey, veterancyTable } from '@game/data';
import type { ArmyUnitView, AwayStateView, CountryView, FormationView, LedgerView, ShipView, WingView } from '../worker/protocol';
import { unitIconUrl } from './unitIcons';
import { shapeTintFor } from '../map/UnitLayer';
import { MISSION_NAME } from './NavalPanel';
import { bigNum } from './numText';

export type ArmyTab = 'land' | 'sea' | 'air' | 'prod';
type Tab = ArmyTab;
type Filter = 'all' | 'battle' | 'weak' | 'idle';

type Props = {
  me: CountryView;
  units: ArmyUnitView[] | undefined;
  ships: ShipView[];
  wings: WingView[];
  formations: FormationView[];
  away?: AwayStateView;
  ledger?: LedgerView;
  place: (hex: number) => string;
  onPickUnits: (ids: number[], hex: number) => void;
  onJump: (hex: number) => void;
  onSky?: () => void;
  onClose: () => void;
  /** 生産のタブの中身 (帳簿の生産と同じ ProdTab を App が作って渡す) と、開いたとき (見積もりを聞く) */
  prod?: ReactNode;
  onOpenProd?: () => void;
  /** はじめに開くタブ (下のボタンの「生産」は prod) と、タブを変えたとき (App が覚える) */
  tab?: ArmyTab;
  onTab?: (t: ArmyTab) => void;
};

const RANKS = veterancyTable.ranks;
const pct = (v: number) => Math.round(v / 1000);
const hexColor = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const ORDER: Record<string, string> = { idle: '待機', move: '移動', attack: '攻撃', hold: '守る', sea: '海の上' };
const weak = (u: ArmyUnitView) => u.strength < 50000 || u.supply < 400 || u.org < 30000;

function status(u: ArmyUnitView): { text: string; cls: string } {
  if (u.inBattle) return { text: '戦闘中', cls: 'bad' };
  if (u.regrouping) return { text: '立て直し', cls: 'mid' };
  if (u.delegate) return { text: '任せ中', cls: 'ok' };
  if (u.training) return { text: '訓練中', cls: 'ok' };
  return { text: ORDER[u.order] ?? u.order, cls: u.order === 'idle' ? '' : 'ok' };
}

export function ArmyPanel({ me, units, ships, wings, formations, away, ledger, place, onPickUnits, onJump, onSky, onClose, prod, onOpenProd, tab: tab0, onTab }: Props) {
  const [tab, setTab0] = useState<Tab>(tab0 ?? 'land');
  const setTab = (t: Tab) => {
    setTab0(t);
    onTab?.(t);
    if (t === 'prod') onOpenProd?.();
  };
  useEffect(() => {
    if (tab0) setTab0(tab0);
    if (tab0 === 'prod') onOpenProd?.();
    // tab0 が変わったときだけ (onOpenProd は毎回変わるので入れない)
  }, [tab0]);
  const [filter, setFilter] = useState<Filter>('all');
  const myShips = ships.filter((s) => s.country === me.id);
  const myWings = wings.filter((w) => w.country === me.id);
  const list = units ?? [];
  const shown = list.filter((u) => (filter === 'battle' ? u.inBattle : filter === 'weak' ? weak(u) : filter === 'idle' ? u.order === 'idle' && !u.inBattle && !u.delegate : true));
  // 軍ごと → 軍に入っていない部隊は種類ごと
  const groups = useMemo(() => {
    const armies = away?.armies ?? [];
    const inArmy = new Map<number, number>();
    for (const a of armies) for (const id of a.units) inArmy.set(id, a.id);
    const out: { key: string; name: string; units: ArmyUnitView[] }[] = [];
    for (const a of armies) {
      const us = shown.filter((u) => inArmy.get(u.id) === a.id);
      if (us.length) out.push({ key: `a${a.id}`, name: a.name, units: us });
    }
    const loose = shown.filter((u) => !inArmy.has(u.id));
    const byType = new Map<number, ArmyUnitView[]>();
    for (const u of loose) byType.set(u.type, [...(byType.get(u.type) ?? []), u]);
    for (const [t, us] of [...byType].sort((a, b) => a[0] - b[0])) out.push({ key: `t${t}`, name: unitDefs[t]?.name ?? '—', units: us });
    return out;
  }, [shown, away]);
  const nBattle = list.filter((u) => u.inBattle).length;
  const nWeak = list.filter(weak).length;
  const army = ledger?.army;

  return (
    <section className="panel army-panel" aria-label="軍隊">
      <header className="panel-head">
        <h2>
          軍隊 <span className="muted small">陸 {list.length}・海 {myShips.length}・空 {myWings.length}</span>
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      {army && (
        <p className={`small am-upkeep ${army.paid < 1000 ? 'bad' : ''}`}>
          1 日の維持 お金 {bigNum(army.upkeep)} / 収入 {bigNum(army.income)}
          {army.paid < 1000 ? `・払えた ${Math.round(army.paid / 10)}%${army.lowDays ? ` (${army.lowDays} 日続いている。30 日で解散が始まる)` : ''}` : ''}
        </p>
      )}
      <div className="seg" role="group" aria-label="軍隊の種類">
        {(
          [
            ['land', `陸 ${list.length}`],
            ['sea', `海 ${myShips.length}`],
            ['air', `空 ${myWings.length}`],
            ...(prod ? ([['prod', '生産']] as [Tab, string][]) : []),
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>
            <Icon name={k === 'land' ? 'land' : k === 'sea' ? 'sea' : k === 'air' ? 'sky' : 'production'} size={18} />
            {label}
          </button>
        ))}
      </div>

      {tab === 'land' && (
        <>
          <div className="am-filter" role="group" aria-label="絞り込み">
            {(
              [
                ['all', '全部'],
                ['battle', `戦闘中 ${nBattle}`],
                ['weak', `弱っている ${nWeak}`],
                ['idle', '待機'],
              ] as [Filter, string][]
            ).map(([k, label]) => (
              <button key={k} className={`small-btn ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </div>
          {!units && <p className="muted small">読み込み中…</p>}
          {units && !shown.length && <p className="muted small">{list.length ? '当てはまる部隊はありません。' : '陸の部隊がありません。下のボタンの「生産」で作ります。'}</p>}
          {groups.map((g) => {
            const avg = Math.round(g.units.reduce((a, u) => a + u.strength, 0) / g.units.length / 1000);
            return (
              <div key={g.key} className="am-group">
                <div className="am-head">
                  <b>{g.name}</b>
                  <span className="muted small">
                    {g.units.length} 部隊・平均兵力 {avg}%
                  </span>
                  <button className="small-btn" onClick={() => onPickUnits(g.units.map((u) => u.id), g.units[0].hex)}>
                    まとめて選ぶ
                  </button>
                </div>
                <ul className="am-rows">
                  {g.units.map((u) => {
                    const url = unitIconUrl(u.type);
                    const st = status(u);
                    const sup = Math.round(u.supply / 10);
                    return (
                      <li key={u.id}>
                        <button className="am-row" onClick={() => onPickUnits([u.id], u.hex)} aria-label={`${unitDefs[u.type]?.name ?? ''} ${place(u.hex)} へ`}>
                          <span className="u-chip am-chip" style={{ background: hexColor(me.color) }}>
                            {url && <i style={{ WebkitMaskImage: `url(${JSON.stringify(url)})`, maskImage: `url(${JSON.stringify(url)})`, background: hexColor(shapeTintFor(me.color)) }} />}
                          </span>
                          <span className="am-mid">
                            <span className="am-name">
                              {unitDefs[u.type]?.name ?? '—'}
                              <span className={`rank-tag r${u.rank}`}>{RANKS[u.rank]?.name ?? ''}</span>
                            </span>
                            <span className="am-bars">
                              <span className="bar bar-str" title={`兵力 ${pct(u.strength)}%`}>
                                <span style={{ width: `${pct(u.strength)}%` }} />
                              </span>
                              <span className="bar bar-org" title={`結束 ${pct(u.org)}%`}>
                                <span style={{ width: `${pct(u.org)}%` }} />
                              </span>
                            </span>
                          </span>
                          <span className="am-right">
                            <span className={st.cls}>{st.text}</span>
                            <span className={sup < 40 ? 'bad' : sup < 70 ? 'mid' : 'ok'}>補給 {sup}%</span>
                            <span className="muted">{place(u.hex)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </>
      )}

      {tab === 'sea' && (
        <>
          {!myShips.length && <p className="muted small">艦がありません。海に面した所に造船所を建て、「生産」の「海 (造船所)」で作ります。</p>}
          <ul className="am-rows">
            {myShips.map((s) => (
              <li key={s.id}>
                <button className="am-row" onClick={() => onJump(s.hex)}>
                  <span className="am-mid">
                    <span className="am-name">{unitTypeByKey[s.unitKey]?.name ?? s.unitKey}</span>
                    <span className="am-bars">
                      <span className="bar bar-str" title={`兵力 ${s.strength}%`}>
                        <span style={{ width: `${s.strength}%` }} />
                      </span>
                    </span>
                  </span>
                  <span className="am-right">
                    <span className={s.retreating ? 'mid' : s.order === 'idle' ? '' : 'ok'}>{s.retreating ? '港へ戻る' : ({ idle: '待機', move: '移動', port: '港へ戻る', land: '上陸' } as Record<string, string>)[s.order] ?? s.order}</span>
                    {s.cargo.length > 0 && <span className="muted">積んでいる {s.cargo.length}</span>}
                    <span className="muted">{place(s.hex)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {tab === 'prod' && prod}

      {tab === 'air' && (
        <>
          {!myWings.length && <p className="muted small">航空団がありません。空港を建て、「生産」の「空 (空港)」で作ります。</p>}
          {onSky && myWings.length > 0 && (
            <button className="small-btn am-sky" onClick={onSky}>
              上空モードで編隊・任務を出す
            </button>
          )}
          {formations.map((f) => (
            <p key={f.id} className="small">
              <b>編隊 {f.name}</b> <span className="muted">{f.wings.length} 団</span>
            </p>
          ))}
          <ul className="am-rows">
            {myWings.map((w) => (
              <li key={w.id}>
                <button className="am-row" onClick={() => onJump(w.mission?.hex ?? w.base)}>
                  <span className="am-mid">
                    <span className="am-name">
                      {unitTypeByKey[w.unitKey]?.name ?? w.unitKey}
                      {w.formation !== undefined && <span className="muted small"> ・{formations.find((f) => f.id === w.formation)?.name ?? '編隊'}</span>}
                    </span>
                    <span className="am-bars">
                      <span className="bar bar-str" title={`兵力 ${w.strength}%`}>
                        <span style={{ width: `${w.strength}%` }} />
                      </span>
                    </span>
                  </span>
                  <span className="am-right">
                    <span className={w.resting ? 'mid' : w.mission ? 'ok' : ''}>{w.resting ? '補充中' : w.mission ? (MISSION_NAME[w.mission.kind] ?? w.mission.kind) : '基地で待機'}</span>
                    <span className="muted">{place(w.mission?.hex ?? w.base)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
