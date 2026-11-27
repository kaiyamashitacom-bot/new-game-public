// 灰燼弾 (段階 2b S2-29、TO_DEV_UI 21:44)。帳簿の欄: 持っている数・作っている 1 発の進み・作れない理由・作る・解体。
// 使う画面: 1 段目「灰燼弾を使いますか。世界の国々は貴国を一斉に敵とします」→ 地図で狙うマス → 2 段目 (sim の cannotLaunchWmd の下見)。
// むごい場面はくわしく描かない (爆発の絵・人の絵は出さない)。
import { useState } from 'react';
import { wmdTable } from '@game/data';
import type { LedgerView } from '../worker/protocol';
import { bigNum } from './numText';

export function WmdBox({ wmd, onBuild, onDismantle }: { wmd: NonNullable<LedgerView['wmd']>; onBuild: (heavy?: boolean) => void; onDismantle: (heavy?: boolean) => void }) {
  const [confirm, setConfirm] = useState(false);
  // 研究で原理を開くまでは欄を出さない
  if (!wmd.count && wmd.building === null && !wmd.theory && !wmd.heavy?.count) return null;
  return (
    <>
    <div className="wmd-box">
      <h3>
        <span className="wmd-dot" aria-hidden /> 灰燼弾 <b className="num">{wmd.count}</b> / {wmd.max ?? wmdTable.maxPerCountry} 発
      </h3>
      {wmd.building !== null && <p className="small">作っている 1 発: {Math.floor(wmd.building / 10)}% (最低 {wmdTable.minDays} 日)</p>}
      <p className="small muted">
        1 発: 生産点 {bigNum(wmdTable.cost.production)}・光鉱 {wmdTable.cost.lumen}・お金 {bigNum(wmdTable.cost.money)}。持つと世界に知られる。使うと {wmdTable.hostilityYears} 年のあいだ世界の国々が一斉に敵になる。{wmdTable.useEveryYears > 0 ? `${wmdTable.useEveryYears} 年に 1 発まで。` : '続けて使える。'}
      </p>
      {wmd.reason && wmd.building === null && <p className="small amber">{wmd.reason}</p>}
      <div className="away-btns">
        <button className="small-btn" disabled={!!wmd.reason} onClick={() => onBuild()}>
          1 発作る
        </button>
        {wmd.count > 0 &&
          (confirm ? (
            <>
              <span className="small">1 発を解体する (戻らない)</span>
              <button className="small-btn" onClick={() => setConfirm(false)}>
                やめる
              </button>
              <button
                className="small-btn danger-btn"
                onClick={() => {
                  onDismantle();
                  setConfirm(false);
                }}
              >
                解体する
              </button>
            </>
          ) : (
            <button className="small-btn" onClick={() => setConfirm(true)}>
              解体
            </button>
          ))}
      </div>
      {wmd.count > 0 && <p className="small muted">使うのは、重爆撃機・噴進爆撃機の航空団のパネルか、地対地誘導弾旅団の部隊のパネルから。</p>}
    </div>
    {wmd.heavy && (wmd.heavy.tech || wmd.heavy.count > 0) && <HeavyBox h={wmd.heavy} onBuild={() => onBuild(true)} onDismantle={() => onDismantle(true)} />}
    </>
  );
}

/** 天焼弾 (11/20、近未来の木のいちばん最後)。灰燼弾 1 発を材料に作る */
function HeavyBox({ h, onBuild, onDismantle }: { h: NonNullable<NonNullable<LedgerView['wmd']>['heavy']>; onBuild: () => void; onDismantle: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const H = wmdTable.heavy;
  return (
    <div className="wmd-box">
      <h3>
        <span className="wmd-dot" aria-hidden /> 天焼弾 <b className="num">{h.count}</b> / {h.max} 発
      </h3>
      {h.building !== null && <p className="small">作っている 1 発: {Math.floor(h.building / 10)}% (最低 {H.minDays} 日)</p>}
      <p className="small muted">
        1 発: 灰燼弾 1 発・生産点 {bigNum(H.cost.production)}・光鉱 {H.cost.lumen}・お金 {bigNum(H.cost.money)}。まわり {H.ringRadius} マスが {H.wasteYears} 年荒れ地になり、{H.shockRadius} マスまで揺れる。使うと {H.hostilityYears} 年のあいだ世界の国々が一斉に敵になる。
      </p>
      {h.reason && h.building === null && <p className="small amber">{h.reason}</p>}
      <div className="away-btns">
        <button className="small-btn" disabled={!!h.reason} onClick={onBuild}>
          1 発作る
        </button>
        {h.count > 0 &&
          (confirm ? (
            <>
              <span className="small">1 発を解体する (材料の灰燼弾は戻らない)</span>
              <button className="small-btn" onClick={() => setConfirm(false)}>
                やめる
              </button>
              <button
                className="small-btn danger-btn"
                onClick={() => {
                  onDismantle();
                  setConfirm(false);
                }}
              >
                解体する
              </button>
            </>
          ) : (
            <button className="small-btn" onClick={() => setConfirm(true)}>
              解体
            </button>
          ))}
      </div>
      {h.count > 0 && <p className="small muted">使うのは灰燼弾と同じく、爆撃機・地対地誘導弾旅団のパネルか、ミサイル発射炉の大陸間弾道ミサイルから。</p>}
    </div>
  );
}

/** 使うときの確認 (2 段)。step 1 = 使うか、step 2 = 狙ったマスの下見の答え */
export function WmdConfirm({ step, reason, heavy, ash = 1, heavyCount = 0, onNext, onCancel }: { step: 1 | 2; reason?: string | null; heavy?: boolean; ash?: number; heavyCount?: number; onNext: (heavy: boolean) => void; onCancel: () => void }) {
  const name = heavy ? '天焼弾' : '灰燼弾';
  return (
    <div className="research-confirm" role="alertdialog" aria-label="灰燼弾・天焼弾を使う確認">
      <div>
        {step === 1 ? (
          <>
            <h3>{heavyCount > 0 ? (ash > 0 ? '灰燼弾か天焼弾を使いますか' : '天焼弾を使いますか') : '灰燼弾を使いますか'}</h3>
            <p>世界の国々は貴国を一斉に敵とします (灰燼弾 {wmdTable.hostilityYears} 年・天焼弾 {wmdTable.heavy.hostilityYears} 年)。狙ったまわりは長く荒れ地になります。</p>
          </>
        ) : (
          <>
            <h3>このマスに{name}を使いますか</h3>
            {reason === undefined ? <p className="muted">確かめている…</p> : reason ? <p className="warn">{reason}</p> : <p>届きます (迎え撃ちは落ちるときに決まる)。取り消せません。</p>}
          </>
        )}
        <div className="confirm-btns">
          <button className="small-btn" onClick={onCancel}>
            やめる
          </button>
          {step === 1 ? (
            <>
              {ash > 0 && (
                <button className="small-btn danger-btn" onClick={() => onNext(false)}>
                  灰燼弾で狙うマスを選ぶ
                </button>
              )}
              {heavyCount > 0 && (
                <button className="small-btn danger-btn" onClick={() => onNext(true)}>
                  天焼弾で狙うマスを選ぶ
                </button>
              )}
            </>
          ) : (
            <button className="small-btn danger-btn" disabled={reason !== null} onClick={() => onNext(!!heavy)}>
              使う
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
