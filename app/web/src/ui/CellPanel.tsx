// 選んだマスと、その国の情報 (STAGE1 S1-13: 首都・戦争の相手・宣戦布告 (確認つき))
import { useState, type ReactNode } from 'react';
import { terrains } from '@game/data';
import type { CountryView } from '../worker/protocol';
import { Face, Flag } from './FlagFace';
import { PlaceBox } from './RealmBits';
import { ProtectorateBox } from './Stage6Bits';
import type { UiCommand } from '../worker/protocol';
import { bigNum } from './numText';

const SITE_NAME = ['', '町', '都市', '首都'];

export type CellValues = { terrain: number; site: number; owner: number; controller: number };

type Props = {
  col: number;
  row: number;
  values: CellValues;
  countries: CountryView[];
  player?: CountryView;
  /** 建国の保護の残り (週)。保護の間は宣戦の確認に一言足す */
  protectionWeeks?: number;
  /** 宣戦できない理由 (sim の cannotDeclareWar)。null = できる */
  warBlocked?: string | null;
  /** その国の領土のマス数・部隊の数 */
  stats?: { territory: number; units: number; cap: number; upkeep?: number };
  onDeclareWar: (target: number) => void;
  /** 講和を申し入れる (戦争中の相手だけ) */
  onProposePeace?: (target: number) => void;
  onClose: () => void;
  /** 開発用: この国を遊ぶ人の国にする */
  onDevPlay?: (country: number) => void;
  /** 自分の国のマスのときの建設 (S2-12) */
  children?: ReactNode;
  /** 選んだマスの番号と、自国の都市・町なら地名・遷都できるか (Worker の buildOptions の place。11/16) */
  hex?: number;
  place?: { name: string; site: number; isCapital: boolean; moveBlock: string | null };
  onCmd?: (cmd: UiCommand) => void;
};

export function CellPanel({ col, row, values, countries, player, protectionWeeks, warBlocked, stats, onDeclareWar, onProposePeace, onClose, onDevPlay, children, hex, place, onCmd }: Props) {
  const [confirm, setConfirm] = useState(false);
  const byId = (id: number) => countries.find((c) => c.id === id);
  const owner = byId(values.owner);
  const ctrl = byId(values.controller);
  const shown = ctrl ?? owner;
  const atWar = !!(player && shown && player.atWarWith.includes(shown.id));
  const canDeclare = !!(player && shown && shown.alive && shown.id !== player.id && !atWar);
  const wars = shown?.atWarWith.map((id) => byId(id)?.name).filter(Boolean) ?? [];

  return (
    <section className="panel" aria-label="選んだ場所">
      <header className="panel-head">
        <h2>
          {SITE_NAME[values.site] || terrains[values.terrain]?.name || '—'}
          {place && <span className="muted"> {place.name}</span>}
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <dl>
        <dt>地形</dt>
        <dd>{terrains[values.terrain]?.name}</dd>
        <dt>持ち主</dt>
        <dd>
          {owner?.flag && <Flag flag={owner.flag} width={20} />} {owner?.name ?? '無主地'}
        </dd>
        {owner?.leader && (
          <>
            <dt>指導者</dt>
            <dd className="leader-dd">
              <Face face={owner.leader.face} size={22} /> {owner.leader.name}
            </dd>
          </>
        )}
        {owner?.wmd ? (
          <>
            <dt>灰燼弾</dt>
            <dd>
              <span className="wmd-dot" aria-hidden /> {owner.wmd} 発
            </dd>
          </>
        ) : null}
        {owner?.wmdHeavy ? (
          <>
            <dt>天焼弾</dt>
            <dd>
              <span className="wmd-dot" aria-hidden /> {owner.wmdHeavy} 発
            </dd>
          </>
        ) : null}
        {values.controller !== values.owner && (
          <>
            <dt>支配</dt>
            <dd>
              {ctrl?.flag && <Flag flag={ctrl.flag} width={20} />} {ctrl?.name ?? '—'}
            </dd>
          </>
        )}
        {shown && (
          <>
            <dt>首都</dt>
            <dd>{shown.capitalName}</dd>
            {stats && (
              <>
                <dt>領土</dt>
                <dd className="num">{bigNum(stats.territory)} マス</dd>
                <dt>部隊</dt>
                <dd className="num">
                  {stats.units}
                  {stats.upkeep !== undefined && <span className="muted"> ・維持 お金 {bigNum(stats.upkeep)}/日</span>}
                </dd>
              </>
            )}
            <dt>戦争</dt>
            <dd>{wars.length ? wars.join('、') : 'なし'}</dd>
          </>
        )}
        <dt>位置</dt>
        <dd className="num">
          {col}, {row}
        </dd>
      </dl>
      {canDeclare && !confirm && (
        <div className="btn-row">
          <button className="danger-btn" disabled={!!warBlocked} onClick={() => setConfirm(true)}>
            宣戦布告
          </button>
        </div>
      )}
      {canDeclare && warBlocked && <p className="muted small">{warBlocked}</p>}
      {atWar && shown && onProposePeace && (
        <div className="btn-row">
          <button onClick={() => onProposePeace(shown.id)}>講和を申し入れる</button>
        </div>
      )}
      {confirm && shown && (
        <div className="confirm-inline" role="alertdialog" aria-label="宣戦の確認">
          <p>{shown.name}に宣戦を布告する。</p>
          {protectionWeeks !== undefined && protectionWeeks > 0 && <p className="warn">宣戦すると建国の保護が消えます。</p>}
          {shown.wmd ? <p className="warn">相手は灰燼弾を持っています ({shown.wmd} 発)。</p> : null}
          {shown.wmdHeavy ? <p className="warn">相手は天焼弾を持っています ({shown.wmdHeavy} 発)。</p> : null}
          <div className="btn-row">
            <button onClick={() => setConfirm(false)}>やめる</button>
            <button
              className="danger-btn"
              onClick={() => {
                onDeclareWar(shown.id);
                setConfirm(false);
              }}
            >
              宣戦を布告する
            </button>
          </div>
        </div>
      )}
      {place && onCmd && hex !== undefined && player && values.owner === player.id && (
        <PlaceBox key={hex} place={place} onName={(name) => onCmd({ kind: 'namePlace', hex, name })} onMove={() => onCmd({ kind: 'moveCapital', hex })} />
      )}
      {place && !place.isCapital && onCmd && hex !== undefined && player && values.owner === player.id && <ProtectorateBox key={`p${hex}`} hex={hex} onCmd={onCmd} />}
      {children}
      {onDevPlay && shown && shown.alive && shown.id !== player?.id && (
        <div className="btn-row">
          <button onClick={() => onDevPlay(shown.id)}>開発: この国を動かす</button>
        </div>
      )}
    </section>
  );
}
