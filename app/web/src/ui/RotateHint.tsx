// 横画面を基本にする (11/13 ユーザー「デフォルト横画面」)。11/16 からスマホは縦向きのロックでも回して横画面で出す (orientation.ts)。
// この案内が出るのは、回す入れ物を使わないとき (?noframe や、縦のまま遊ぶを選んだあと設定で戻したときの読み込み前) だけ。
// - 縦向きのスマホでは「横にしてください」を画面いっぱいに出す。「縦のまま遊ぶ」を押すと、この端末ではもう出さない (localStorage)
// - 出せる所 (Android のホーム画面から開いた時など) では、はじめて触ったときに screen.orientation.lock('landscape') を試す。
//   iPhone の Safari は向きを固定できないので、案内だけ (ホーム画面の manifest も orientation: landscape)
import { useEffect, useState } from 'react';
import { FORCE_LANDSCAPE, PORTRAIT_OK_KEY as KEY } from './orientation';
const QUERY = '(orientation: portrait) and (max-width: 600px)';

function readOk(): boolean {
  if (FORCE_LANDSCAPE) return false; // 横を強いるあいだは「縦のまま遊ぶ」を覚えていても出す
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function RotateHint() {
  const [portrait, setPortrait] = useState(() => window.matchMedia(QUERY).matches);
  const [ok, setOk] = useState(readOk);
  useEffect(() => {
    const m = window.matchMedia(QUERY);
    const f = () => setPortrait(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  useEffect(() => {
    // はじめて触ったときに横に固定を試す (できない端末では何もしない)
    const tryLock = () => {
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      o?.lock?.('landscape').catch(() => {});
    };
    window.addEventListener('pointerdown', tryLock, { once: true });
    return () => window.removeEventListener('pointerdown', tryLock);
  }, []);
  if (!portrait || ok) return null;
  return (
    <div className="rotate-hint" role="dialog" aria-label="横向きにしてください">
      <div className="rotate-phone" aria-hidden="true" />
      <p className="rotate-title">スマホを横にしてください</p>
      <p className="rotate-text">
        嵐の環は横画面で遊ぶ作りです。横にならないときは、コントロールセンターの「画面縦向きのロック」を切ってください。
      </p>
      {!FORCE_LANDSCAPE && (
        <button
          onClick={() => {
            try {
              localStorage.setItem(KEY, '1');
            } catch {
              /* 保存できなくても今は閉じる */
            }
            setOk(true);
          }}
        >
          縦のまま遊ぶ
        </button>
      )}
    </div>
  );
}
