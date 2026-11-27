// 上空モードのパネル (11/13 ユーザー「上空モード」「上空で戦闘」「編隊を組んで飛ばしたい」)。
// - 空中戦: 自国が入っている所と見えている所。国ごとの団の数・兵力・制空。押すとその空へ
// - 編隊: 任務をまとめて出す (戦闘機と爆撃機がまじる編隊では、戦闘機は同じ空域の制空 = 護衛。sim の flightMission)
// - 航空団: 選んで編隊を組む / そのまま任務を出す
// 任務を選んだら、地図で目標のマスを押す (App の navalPick の押し先)。数は sim の答えのまま
import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { unitTypeByKey } from '@game/data';
import type { AirFightView, CountryView, FormationView, IcbmFlightView, OrbitView, SatPublicView, WingView } from '../worker/protocol';
import { realSpan } from './timeText';
import { MISSION_NAME, type NavalPick } from './NavalPanel';

/** 種類ごとのおもな任務 (NavalPanel と同じ) */
const MISSIONS_OF: Record<string, string[]> = {
  fighter: ['superiority', 'intercept'], jetFighter: ['superiority', 'intercept'], carrierAir: ['superiority', 'naval', 'support'],
  tacBomber: ['support', 'naval', 'strategic'], jetBomber: ['support', 'strategic', 'naval'], rotorAttack: ['support'], heavyBomber: ['strategic'],
  transportAir: ['transport'], rotorTransport: ['transport'], reconAir: ['recon'],
};
const ORDER = ['superiority', 'intercept', 'support', 'strategic', 'naval', 'transport', 'recon'];
const FIGHTERS = new Set(['fighter', 'jetFighter', 'carrierAir']);

type Props = {
  me: number;
  wings: WingView[];
  formations: FormationView[];
  fights: AirFightView[];
  countries: CountryView[];
  place: (hex: number) => string;
  pick?: NavalPick;
  onPick: (p: NavalPick | undefined) => void;
  onForm: (name: string, ids: number[]) => void;
  onDisband: (id: number) => void;
  onStop: (ids: number[]) => void;
  onJump: (hex: number) => void;
  onClose: () => void;
  /** 軌道 (S2-39): 自国の在庫・衛星・発射炉、全員の衛星、飛んでいる大陸間弾道ミサイル */
  orbit?: OrbitView;
  sats?: SatPublicView[];
  icbms?: IcbmFlightView[];
  tick?: number;
  msPerTick?: number;
  /** 空域の名前 (区画の真ん中のマス) */
  zonePlace?: (zone: number) => string;
  onAsat?: (site: number, sat: number) => void;
  onRetire?: (sat: number) => void;
  /** 大陸間弾道ミサイルの的を選んだあとの確かめ (App が地図で選んだ的を持つ) */
  icbmAsk?: { site: number; target: number; wmd: number; heavy?: number };
  /** 積み荷: なし・灰燼弾・天焼弾 (11/20) */
  onIcbm?: (load: 'none' | 'wmd' | 'heavy') => void;
  onIcbmCancel?: () => void;
};

const nameOf = (k: string) => unitTypeByKey[k]?.name ?? k;
const hexColor = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** 編隊に出せる任務: 戦闘機でない団がいれば その団の任務 (戦闘機は護衛)、戦闘機だけなら戦闘機の任務 */
function flightMissions(ws: WingView[]): string[] {
  const others = ws.filter((w) => !FIGHTERS.has(w.unitKey));
  const pool = others.length ? others : ws;
  const set = new Set(pool.flatMap((w) => MISSIONS_OF[w.unitKey] ?? []));
  if (others.length && ws.some((w) => FIGHTERS.has(w.unitKey))) set.add('superiority');
  return ORDER.filter((k) => set.has(k));
}

export function SkyPanel({ me, wings, formations, fights, countries, place, pick, onPick, onForm, onDisband, onStop, onJump, onClose, orbit, sats = [], icbms = [], tick = 0, msPerTick = 5000, zonePlace = (z) => `空域 ${z}`, onAsat, onRetire, icbmAsk, onIcbm, onIcbmCancel }: Props) {
  const [wmdStep, setWmdStep] = useState<0 | 1 | 2>(0); // 1 = 灰燼弾、2 = 天焼弾
  const mine = useMemo(() => wings.filter((w) => w.country === me), [wings, me]);
  const byId = useMemo(() => new Map(mine.map((w) => [w.id, w])), [mine]);
  const loose = mine.filter((w) => w.formation === undefined);
  const [chosen, setChosen] = useState<number[]>([]);
  const [name, setName] = useState('');
  const ch = chosen.filter((id) => byId.has(id));
  const cName = (id: number) => countries.find((c) => c.id === id)?.name ?? '—';
  const cColor = (id: number) => hexColor(countries.find((c) => c.id === id)?.color ?? 0x888888);
  const on = (kind: NavalPick['kind'], mission: string, ids: number[]) => !!pick && pick.kind === kind && pick.mission === mission && pick.ids.join() === ids.join();
  const toggle = (p: NavalPick) => onPick(on(p.kind, p.mission!, p.ids) ? undefined : p);
  const status = (w: WingView) => (w.resting ? '補充中' : w.mission ? `${MISSION_NAME[w.mission.kind] ?? w.mission.kind} (${place(w.mission.hex)})` : '基地で待機');

  return (
    <aside className="panel sky-panel" aria-label="上空">
      <div className="panel-head">
        <h2>
          <Icon name="sky" size={18} /> 上空
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="上空モードを閉じる">
          ×
        </button>
      </div>
      {pick && (
        <p className="sky-hint">
          {pick.kind === 'launchSat'
            ? '地図で衛星に見張らせる空域のマスを押す。24 刻み後から見えます'
            : pick.kind === 'satWatch'
              ? '地図で新しく見張る空域のマスを押す (次の 1 日の区切りから)'
              : pick.kind === 'launchIcbm'
                ? '地図で大陸間弾道ミサイルの的のマスを押す (40 マスより遠い所は自国の衛星の見張りが要る)'
                : `地図で目標のマスを押す (${MISSION_NAME[pick.mission ?? ''] ?? ''})。もう一度押すとやめる`}
        </p>
      )}
      {icbmAsk && (
        <div className="sky-ask" role="alertdialog" aria-label="大陸間弾道ミサイルの確かめ">
          <p>
            {place(icbmAsk.target)} に大陸間弾道ミサイルを 1 発撃ちます。着弾まで 12 刻み (現実 {realSpan(12 * msPerTick)})。相手の衛星の見張りと防空誘導弾がそろっていると止められます。
          </p>
          {wmdStep === 0 ? (
            <div className="btn-row wrap">
              <button className="primary" onClick={() => onIcbm?.('none')}>
                撃つ
              </button>
              {icbmAsk.wmd > 0 && (
                <button className="danger-btn" onClick={() => setWmdStep(1)}>
                  灰燼弾を積む…
                </button>
              )}
              {(icbmAsk.heavy ?? 0) > 0 && (
                <button className="danger-btn" onClick={() => setWmdStep(2)}>
                  天焼弾を積む…
                </button>
              )}
              <button onClick={() => onIcbmCancel?.()}>やめる</button>
            </div>
          ) : (
            <div className="btn-row wrap">
              <p className="small">
                {wmdStep === 2 ? '天焼弾を積みます。まわり 10 マスが長く荒れ地になり、世界じゅうが敵になります。止めるには相手の防空誘導弾が 6 つ要ります。本当に撃ちますか。' : '灰燼弾を積みます。落ちた所は荒れ地になり、世界じゅうが敵になります。本当に撃ちますか。'}
              </p>
              <button
                className="danger-btn"
                onClick={() => {
                  const load = wmdStep === 2 ? 'heavy' : 'wmd';
                  setWmdStep(0);
                  onIcbm?.(load);
                }}
              >
                {wmdStep === 2 ? '天焼弾' : '灰燼弾'}を積んで撃つ
              </button>
              <button
                onClick={() => {
                  setWmdStep(0);
                  onIcbmCancel?.();
                }}
              >
                やめる
              </button>
            </div>
          )}
        </div>
      )}
      {!!icbms.length && (
        <section>
          <h3>飛んでいる大陸間弾道ミサイル <span className="sky-count">{icbms.length}</span></h3>
          {icbms.map((x) => (
            <button key={x.id} className={`sky-icbm ${x.mine ? '' : 'in'}`} onClick={() => onJump(x.target)}>
              {x.mine ? '自国 → ' : `${cName(x.from)} から → `}
              {place(x.target)}・着弾まで 現実 {realSpan(Math.max(0, x.land - tick) * msPerTick)}
            </button>
          ))}
        </section>
      )}

      <section>
        <h3>空中戦 {fights.length ? <span className="sky-count">{fights.length}</span> : null}</h3>
        {!fights.length && <p className="muted small">いま空中戦はありません。戦争の相手と同じ空域に任務を出すと起きます。</p>}
        {fights.map((f) => {
          // 兵力は団ごとの平均 % (sim の strength は団の兵力 % の合計)。バーは団の数 × 平均 = 合計の比
          const total = Math.max(1, ...f.sides.map((s) => s.strength));
          return (
            <button key={f.zone} className="sky-fight" onClick={() => onJump(f.hex)} aria-label={`${place(f.hex)} の空中戦へ`}>
              <span className="sky-fight-head">✕ {place(f.hex)} の空</span>
              {f.sides.map((s) => (
                <span key={s.country} className={`sky-side ${s.country === me ? 'me' : ''}`}>
                  <span className="sky-dot" style={{ background: cColor(s.country) }} />
                  <span className="sky-side-name">{s.country === me ? '自国' : cName(s.country)}</span>
                  <span className="sky-bar">
                    <span style={{ width: `${Math.round((s.strength * 100) / total)}%`, background: cColor(s.country) }} />
                  </span>
                  <span className="num small">
                    {s.wings} 団・平均兵力 {Math.round(s.strength / Math.max(1, s.wings))}%・制空 {Math.round(s.control / 10)}%
                  </span>
                </span>
              ))}
            </button>
          );
        })}
      </section>

      <section>
        <h3>編隊</h3>
        {!formations.length && <p className="muted small">下の航空団を 2 つ以上選んで「編隊を組む」。爆撃機と戦闘機を組むと、戦闘機が護衛に付きます。</p>}
        {formations.map((f) => {
          const ws = f.wings.map((id) => byId.get(id)).filter((w): w is WingView => !!w);
          const ms = flightMissions(ws);
          const ids = [f.id];
          return (
            <div key={f.id} className="sky-flight">
              <div className="sky-flight-head">
                <b>{f.name}</b>
                <span className="muted small">{ws.length} 団</span>
              </div>
              <ul className="sky-wings">
                {ws.map((w) => (
                  <li key={w.id}>
                    {nameOf(w.unitKey)} <span className="muted">{w.strength}%・{status(w)}</span>
                  </li>
                ))}
              </ul>
              <div className="btn-row wrap">
                {ms.map((k) => (
                  <button key={k} className={`small-btn ${on('flightMission', k, ids) ? 'on' : ''}`} aria-pressed={on('flightMission', k, ids)} onClick={() => toggle({ kind: 'flightMission', ids, mission: k })}>
                    {MISSION_NAME[k]}
                  </button>
                ))}
                {ws.some((w) => w.mission) && (
                  <button className="small-btn" onClick={() => onStop(ws.map((w) => w.id))}>
                    任務をやめる
                  </button>
                )}
                <button className="small-btn" onClick={() => onDisband(f.id)}>
                  編隊を解く
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section>
        <h3>航空団</h3>
        {!mine.length && <p className="muted small">航空団がありません。空港を建て、生産の「空 (空港)」で作ります。</p>}
        {!!loose.length && (
          <ul className="sky-pick">
            {loose.map((w) => (
              <li key={w.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={ch.includes(w.id)}
                    onChange={(e) => setChosen((c) => (e.target.checked ? [...c, w.id] : c.filter((x) => x !== w.id)))}
                  />
                  <span>
                    {nameOf(w.unitKey)} <span className="muted small">{w.strength}%・{status(w)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {mine.length > 0 && !loose.length && <p className="muted small">どの航空団も編隊に入っています。</p>}
        {ch.length >= 2 && (
          <div className="sky-form">
            <input value={name} maxLength={16} placeholder="編隊の名前 (なくてもよい)" aria-label="編隊の名前" onChange={(e) => setName(e.target.value)} />
            <button
              className="primary"
              disabled={ch.length > 8}
              onClick={() => {
                onForm(name, ch);
                setChosen([]);
                setName('');
              }}
            >
              編隊を組む ({ch.length} 団)
            </button>
            {ch.length > 8 && <span className="muted small">編隊は 8 団まで</span>}
          </div>
        )}
        {ch.length >= 1 && (
          <div className="btn-row wrap">
            {ORDER.filter((k) => ch.some((id) => (MISSIONS_OF[byId.get(id)!.unitKey] ?? []).includes(k))).map((k) => (
              <button key={k} className={`small-btn ${on('airMission', k, ch) ? 'on' : ''}`} aria-pressed={on('airMission', k, ch)} onClick={() => toggle({ kind: 'airMission', ids: ch, mission: k })}>
                {MISSION_NAME[k]}
              </button>
            ))}
          </div>
        )}
      </section>

      <OrbitSection
        me={me}
        orbit={orbit}
        sats={sats}
        countries={countries}
        place={place}
        zonePlace={zonePlace}
        pick={pick}
        onPick={onPick}
        onAsat={onAsat}
        onRetire={onRetire}
      />
    </aside>
  );
}

/** 軌道 (S2-39): ミサイル発射炉・在庫・自国の衛星・敵の衛星 (戦争の相手は落とせる) */
function OrbitSection({ me, orbit, sats, countries, place, zonePlace, pick, onPick, onAsat, onRetire }: {
  me: number; orbit?: OrbitView; sats: SatPublicView[]; countries: CountryView[]; place: (hex: number) => string; zonePlace: (zone: number) => string;
  pick?: NavalPick; onPick: (p: NavalPick | undefined) => void; onAsat?: (site: number, sat: number) => void; onRetire?: (sat: number) => void;
}) {
  const meC = countries.find((c) => c.id === me);
  const foes = sats.filter((x) => x.country !== me);
  if (!orbit || (!orbit.sites.length && !orbit.satellites.length && !orbit.stock.sat && !orbit.stock.icbm && !orbit.stock.asat && !foes.length)) {
    return (
      <section>
        <h3>軌道</h3>
        <p className="muted small">新時代の研究「軌道への打ち上げ」でミサイル発射炉 (2 マス) と軍事衛星、「大陸間弾道ミサイル」で弾、防衛の木の「軌道の守り」で衛星落としと迎え撃ち。</p>
        {!!foes.length && <EnemySats foes={foes} countries={countries} zonePlace={zonePlace} />}
      </section>
    );
  }
  const st = orbit.stock, mx = orbit.stockMax;
  const ready = orbit.sites.find((x) => !x.firedToday && !x.reason);
  const on = (kind: NavalPick['kind'], id: number) => !!pick && pick.kind === kind && pick.ids[0] === id;
  const toggle = (p: NavalPick) => onPick(on(p.kind, p.ids[0]) ? undefined : p);
  const atWar = new Set(meC?.atWarWith ?? []);
  return (
    <section>
      <h3>軌道</h3>
      <p className="small">
        在庫: 衛星 {st.sat}/{mx.sat}・大陸間弾道ミサイル {st.icbm}/{mx.icbm}・衛星落とし {st.asat}/{mx.asat}・軌道 {orbit.satellites.length}/{orbit.orbitMax}
      </p>
      {!orbit.sites.length && <p className="muted small">ミサイル発射炉がありません。平地・砂漠・凍土の本土の 2 マスに建てます (1 国 3 つまで)。</p>}
      {orbit.sites.map((x) => (
        <div key={x.hex} className="sky-flight">
          <div className="sky-flight-head">
            <b>ミサイル発射炉 {place(x.hex)}</b>
            <span className="muted small">働き {x.launchWork}%{x.firedToday ? '・きょうは撃った' : ''}</span>
          </div>
          {x.reason && <p className="muted small">{x.reason}</p>}
          <div className="btn-row wrap">
            <button className={`small-btn ${on('launchSat', x.hex) ? 'on' : ''}`} disabled={!!x.reason || x.firedToday || st.sat <= 0} onClick={() => toggle({ kind: 'launchSat', ids: [x.hex] })}>
              衛星を打ち上げる
            </button>
            <button className={`small-btn ${on('launchIcbm', x.hex) ? 'on' : ''}`} disabled={!!x.reason || x.firedToday || st.icbm <= 0} onClick={() => toggle({ kind: 'launchIcbm', ids: [x.hex] })}>
              大陸間弾道ミサイルを撃つ
            </button>
          </div>
        </div>
      ))}
      {!!orbit.satellites.length && (
        <ul className="sky-wings">
          {orbit.satellites.map((x) => (
            <li key={x.id} className="sky-sat">
              <span>
                衛星 {x.id}・{zonePlace(x.zone)}
                {x.nextZone !== null ? ` → ${zonePlace(x.nextZone)} (次の 1 日から)` : ''}
                <span className="muted small">{x.working ? '・見張り中' : x.unpaid ? '・維持が払えず止まっている' : '・軌道へ向かっている'}</span>
              </span>
              <span className="btn-row wrap">
                <button className={`small-btn ${on('satWatch', x.id) ? 'on' : ''}`} disabled={x.watchChangedToday} onClick={() => toggle({ kind: 'satWatch', ids: [x.id] })}>
                  見張る所を変える
                </button>
                <button className="small-btn" onClick={() => onRetire?.(x.id)}>
                  外す
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!foes.length && <EnemySats foes={foes} countries={countries} zonePlace={zonePlace} canShoot={(c) => atWar.has(c) && st.asat > 0 && !!ready} onShoot={(sat) => ready && onAsat?.(ready.hex, sat)} />}
    </section>
  );
}

function EnemySats({ foes, countries, zonePlace, canShoot, onShoot }: { foes: SatPublicView[]; countries: CountryView[]; zonePlace: (zone: number) => string; canShoot?: (country: number) => boolean; onShoot?: (sat: number) => void }) {
  return (
    <>
      <p className="small muted">ほかの国の衛星 (公開)</p>
      <ul className="sky-wings">
        {foes.flatMap((f) =>
          f.sats.map((x) => (
            <li key={x.id} className="sky-sat">
              <span>
                <span className="sky-dot" style={{ background: hexColor(countries.find((c) => c.id === f.country)?.color ?? 0x888888), display: 'inline-block', marginRight: 6 }} />
                {countries.find((c) => c.id === f.country)?.name ?? '—'}の衛星・{zonePlace(x.zone)}
              </span>
              {canShoot?.(f.country) && (
                <button className="small-btn danger-btn" onClick={() => onShoot?.(x.id)}>
                  衛星を落とす
                </button>
              )}
            </li>
          )),
        )}
      </ul>
    </>
  );
}
