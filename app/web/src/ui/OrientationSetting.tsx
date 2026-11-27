// 画面の向きの設定 (11/16 ユーザー「横画面にして下さいを画面ロックでも初期で横画面」)。スマホだけに出す。
// 横に回す (はじめから。縦向きのロックでも横画面) / 縦のまま遊ぶ。変えると頁を読み込み直す (回すかどうかは読み込みのときに決める)
import { useState } from 'react';
import { FORCE_LANDSCAPE, isFramed, isPhone, readPortraitOk, setPortraitOk } from './orientation';
import './orientation.css';

export function OrientationSetting({ note }: { note?: string }) {
  const [portrait] = useState(readPortraitOk);
  if (FORCE_LANDSCAPE || (!isFramed() && !isPhone())) return null; // 横を強いるあいだは選ばせない
  return (
    <div className="orient-set" role="group" aria-label="画面の向き">
      <span className="small">画面の向き</span>
      <div className="seg">
        <button
          className={!portrait ? 'on' : ''}
          aria-pressed={!portrait}
          onClick={() => portrait && setPortraitOk(false)}
        >
          横画面
        </button>
        <button
          className={portrait ? 'on' : ''}
          aria-pressed={portrait}
          onClick={() => !portrait && setPortraitOk(true)}
        >
          縦のまま遊ぶ
        </button>
      </div>
      <span className="small muted">
        {note ?? '横画面は、縦向きのロックのままでも横に回して出します。変えると読み込み直します。'}
      </span>
    </div>
  );
}
