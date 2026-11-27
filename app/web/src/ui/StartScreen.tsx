// はじめの画面 (STAGE1 S1-13): 「新しい世界」(種の数字を入れられる) / 「続きから」
import { useEffect, useState } from 'react';
import { OrientationSetting } from './OrientationSetting';
import { formatDate } from './calendar';
import { SplashArt } from './SplashArt';
import { BGM_CREDIT, BGM_SITE } from './bgm';
import { INTRO_KEY, INTRO_MS, shouldPlayIntro } from './splashScene';
import { effectsOn, reducedMotion } from './sound';

function introSeen(): boolean {
  try {
    return localStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

type Props = {
  canContinue: boolean;
  /** 保存した世界の日付 (刻み) */
  continueTick?: number;
  onNew: (seed: number) => void;
  onContinue: () => void;
  /** 保存はあるが読めない理由 (前の版など。検証部 N14) */
  unreadable?: string;
  /** 作っている途中・エラーなどの一言 */
  status?: string;
};

export function StartScreen({ canContinue, continueTick, unreadable, onNew, onContinue, status }: Props) {
  const [seed, setSeed] = useState('');
  const seedNum = seed.trim() === '' ? undefined : Number(seed);
  const seedOk =
    seedNum === undefined || (Number.isInteger(seedNum) && seedNum >= 0 && seedNum <= 2 ** 31 - 1);
  const [intro, skip] = useIntro(true);
  return (
    <SplashFrame intro={intro} onSkip={skip}>
      <div className="start-card">
        <h1 className="game-title">嵐の環</h1>
        <p className="game-sub">Stormring</p>
        <p className="muted">架空の世界。平和から始まり、やがて戦争へ。</p>
        <button
          className="primary"
          disabled={!seedOk}
          onClick={() => onNew(seedNum ?? Math.floor(Math.random() * 1_000_000))}
        >
          新しい世界
        </button>
        <label className="field">
          <span>世界の種 (地図は同じで、国の性格や歴史が変わる。空なら自動)</span>
          <input
            inputMode="numeric"
            value={seed}
            onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="例: 1931"
          />
        </label>
        <button disabled={!canContinue} onClick={onContinue}>
          続きから{canContinue && continueTick !== undefined ? ` (${formatDate(continueTick, false)})` : ''}
        </button>
        {!canContinue && (
          <p className="muted small">
            {unreadable
              ? `${unreadable}。新しい世界から始めてください (次に自動セーブされると置きかわる)。`
              : '保存した世界はありません。'}
          </p>
        )}
        {status && !(unreadable && status.endsWith(unreadable)) && (
          <p className="small" role="status">
            {status}
          </p>
        )}
        <OrientationSetting />
        <ServerJoin />
        <p className="muted small build-id">
          <a href={BGM_SITE} target="_blank" rel="noopener noreferrer">
            {BGM_CREDIT}
          </a>
          {' · '}版 {__BUILD_ID__}
        </p>
      </div>
    </SplashFrame>
  );
}

/**
 * 出だしの画面 (題だけ大きく 1.8 秒) を出すか。はじめて開いたときだけ (端末の「動きを減らす」・演出を切ったときは出さない)。
 * on = false なら出さない。返す [出しているか, 飛ばす]
 */
export function useIntro(on: boolean): [boolean, () => void] {
  const [intro, setIntro] = useState(
    () => on && shouldPlayIntro(introSeen(), !reducedMotion() && effectsOn()),
  );
  useEffect(() => {
    if (!intro) return;
    try {
      localStorage.setItem(INTRO_KEY, '1');
    } catch {
      /* 覚えられなくても続ける */
    }
    const t = setTimeout(() => setIntro(false), INTRO_MS);
    return () => clearTimeout(t);
  }, [intro]);
  return [intro, () => setIntro(false)];
}

/**
 * 起動時の絵を後ろに敷いた枠 (11/16「起動時のイラスト」)。この端末だけのはじめの画面と、サーバーの入口 (登録・つないでいる) の両方で使う。
 * 中身は .start-card を 1 つ。出だしの画面のあいだは中身を隠す
 */
export function SplashFrame({
  intro,
  onSkip,
  children,
}: {
  intro: boolean;
  onSkip: () => void;
  children: React.ReactNode;
}) {
  const [still] = useState(() => !effectsOn());
  return (
    <div className="start-screen">
      <SplashArt still={still} />
      {intro && (
        <button className="sr-intro" onClick={onSkip} aria-label="出だしを飛ばす">
          <span className="sr-intro-box">
            <span className="sr-intro-title">嵐の環</span>
            <span className="sr-intro-sub">STORMRING</span>
            <span className="sr-intro-skip">押すと始まる</span>
          </span>
        </button>
      )}
      <div className="start-scroll">
        <div className={'sr-body' + (intro ? ' sr-hidden' : '')} aria-hidden={intro || undefined}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** 開発用: 手元のサーバーにつなぐ (段階 3a。名前だけの開発用ログイン、localhost のときだけ。本物のログインは 3b) */
function ServerJoin() {
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem('kai-dev-name') ?? '';
    } catch {
      return '';
    }
  });
  const ok = [...name.trim()].length >= 1 && [...name.trim()].length <= 16;
  return (
    <details className="server-join">
      <summary className="muted small">開発用: 手元のサーバーにつなぐ</summary>
      <label className="field">
        <span>名前 1〜16 字 (合言葉なし)</span>
        <input
          value={name}
          maxLength={16}
          onChange={(e) => setName(e.target.value)}
          placeholder="例: あきら"
        />
      </label>
      <button
        disabled={!ok}
        onClick={() => {
          try {
            localStorage.setItem('kai-dev-name', name.trim());
          } catch {
            /* 保存できなくても続ける */
          }
          const u = new URL(location.href);
          u.searchParams.set('server', '1');
          u.searchParams.set('name', name.trim());
          location.href = u.toString();
        }}
      >
        サーバーにつなぐ
      </button>
      <p className="muted small">
        先に `cd app && npm run server` (ws://{'{'}この端末{'}'}:8787)。
      </p>
    </details>
  );
}
