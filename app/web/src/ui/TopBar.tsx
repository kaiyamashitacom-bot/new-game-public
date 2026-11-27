// 上の帯: 国の色・国名・日付・時間の速さ (STAGE1 S1-07・S1-13)。緊張度・通知・保護の残りはあとで足す。
import type { ReactNode } from 'react';
import { plain } from '@game/data';
import { formatDate, SPEEDS, type Speed } from './calendar';
import type { NetState } from '../store/serverClient';
import { Face, Flag, type FlagLook } from './FlagFace';
import { NetMark } from './NetMark';

type Props = {
  tick: number;
  speed: number;
  onSpeed: (s: Speed) => void;
  countryName?: string;
  countryColor?: number;
  /** 建国した国の旗と指導者 (あれば色の四角の代わりに旗、横に顔) */
  flag?: FlagLook;
  leader?: { name: string; face: number[] };
  status?: string;
  /** 世界の緊張度 0〜100000 */
  tension?: number;
  /** 建国の保護の残り (か月)。保護の間だけ出す */
  protectionWeeks?: number;
  onLog?: () => void;
  /** 研究の画面を開く (段階 2b) */
  onResearch?: () => void;
  researchOn?: boolean;
  /** 朝刊・年表 (段階 3a) */
  onNews?: () => void;
  /** 相場 (段階 4 S4-11) */
  onMarket?: () => void;
  /** 外交 (段階 4 S4-13)。diploCount = 届いた提案と参戦の呼びかけの数 */
  onDiplo?: () => void;
  diploOn?: boolean;
  diploCount?: number;
  logCount?: number;
  onSave?: () => void;
  /** 管理の画面 (サーバーの世界の管理する人だけ、S3-05) */
  onAdmin?: () => void;
  adminOn?: boolean;
  /** ギフトコードを使う (サーバーの世界) */
  onCode?: () => void;
  /** サーバーの世界の速さ (×1 でないときだけ印) */
  worldSpeed?: number;
  /** 設定 (端末・通知。サーバーの世界) */
  onSettings?: () => void;
  /** 資源の列など、緊張度の前に置く物 (横向きでは帯の右へ) */
  extra?: ReactNode;
  /** サーバーにつないでいるとき: つながりの印 (S3-16)。速さのボタンは出さない (世界は現実の時計で進む) */
  net?: NetState;
};

const LABEL: Record<Speed, string> = { 0: '止める', 1: '×1', 5: '×5', 20: '×20', 80: '×80' };

export function TopBar({ tick, speed, onSpeed, countryName, countryColor, flag, leader, status, tension, protectionWeeks, onLog, logCount, onSave, extra, net, onResearch, researchOn, onNews, onMarket, onDiplo, diploOn, diploCount, onAdmin, adminOn, onCode, worldSpeed, onSettings }: Props) {
  const t = tension === undefined ? undefined : Math.round(tension / 1000);
  return (
    <header className="topbar">
      {countryName ? (
        <span className="country">
          {flag ? (
            <Flag flag={flag} width={24} />
          ) : (
            <span className="flag" style={{ background: `#${(countryColor ?? 0x888888).toString(16).padStart(6, '0')}` }} />
          )}
          {leader && (
            <span className="tb-face" title={`指導者 ${leader.name}`}>
              <Face face={leader.face} size={26} />
            </span>
          )}
          <span className="country-name">{countryName}</span>
        </span>
      ) : (
        <span className="title">嵐の環</span>
      )}
      <span className="date num">
        {/* 年号は横向きのスマホでは隠す (見た目部 8 章) */}
        <span className="era">{plain.calendar.era} </span>
        {formatDate(tick).slice(plain.calendar.era.length + 1)}
      </span>
      {net ? (
        <NetMark net={net} />
      ) : (
        <div className="speed" role="group" aria-label="時間の速さ">
          {SPEEDS.map((s) => (
            <button key={s} className={s === speed ? 'on' : ''} aria-pressed={s === speed} onClick={() => onSpeed(s)}>
              {s === 0 ? <PauseIcon /> : LABEL[s]}
            </button>
          ))}
        </div>
      )}
      {net && worldSpeed !== undefined && worldSpeed !== 1 && (
        <span className={`world-speed ${worldSpeed > 1 ? 'fast' : 'slow'}`} title={`世界の速さ ×${worldSpeed} (現実 1 時間でゲーム ${worldSpeed === 0.5 ? '半月' : `${worldSpeed} か月`})`} aria-label={`世界の速さ ×${worldSpeed}`}>
          ×{worldSpeed}
        </span>
      )}
      <span className="tb-gap" />
      {extra}
      {t !== undefined && (
        <span className="tension" title="世界の緊張度" aria-label={`世界の緊張度 ${t}`}>
          <span className="muted small">緊張</span>
          <span className="meter">
            <span style={{ width: `${Math.min(100, t)}%`, background: t >= 60 ? 'var(--danger)' : t >= 30 ? '#c98a3a' : '#7a8a6a' }} />
          </span>
          <span className="num small">{t}</span>
        </span>
      )}
      {protectionWeeks !== undefined && protectionWeeks > 0 && <span className="protect small">保護 残り {protectionWeeks} か月</span>}
      {onLog && (
        <button className="log-btn" onClick={onLog} aria-label="世界の記録">
          記録{logCount ? <span className="badge">{Math.min(99, logCount)}</span> : null}
        </button>
      )}
      {onNews && (
        <button className="log-btn" onClick={onNews}>
          朝刊
        </button>
      )}
      {onDiplo && (
        <button className={`log-btn ${diploOn ? 'on' : ''}`} onClick={onDiplo} aria-pressed={!!diploOn} aria-label={`外交${diploCount ? ` (届いた ${diploCount})` : ''}`}>
          外交{diploCount ? <span className="badge">{Math.min(99, diploCount)}</span> : null}
        </button>
      )}
      {onMarket && (
        <button className="log-btn" onClick={onMarket}>
          相場
        </button>
      )}
      {onResearch && (
        <button className={`log-btn ${researchOn ? 'on' : ''}`} onClick={onResearch} aria-pressed={!!researchOn}>
          研究
        </button>
      )}
      {onCode && (
        <button className="log-btn" onClick={onCode}>
          コード
        </button>
      )}
      {onSettings && (
        <button className="log-btn" onClick={onSettings}>
          設定
        </button>
      )}
      {onAdmin && (
        <button className={`log-btn ${adminOn ? 'on' : ''}`} onClick={onAdmin} aria-pressed={!!adminOn}>
          管理
        </button>
      )}
      {onSave && (
        <button className="log-btn" onClick={onSave}>
          保存
        </button>
      )}
      {status && <span className="status">{status}</span>}
    </header>
  );
}

function PauseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-label="止める">
      <rect x="2" y="1" width="3" height="10" fill="currentColor" />
      <rect x="7" y="1" width="3" height="10" fill="currentColor" />
    </svg>
  );
}
