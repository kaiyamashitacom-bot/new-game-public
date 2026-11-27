// スマホは画面の向きのロックが縦のままでも、はじめから横画面で遊ぶ (11/16 ユーザー「横画面にして下さいを画面ロックでも初期で横画面」)。
// しくみ: スマホでは外の頁がゲームを同じ頁の iframe に入れ、端末が縦のときはその iframe を 90 度回して画面いっぱいに出す。
//   - 中のゲームから見ると、いつも横長の画面 (812×375 など)。CSS の @media・matchMedia・地図の座標は横画面のときとまったく同じに動く
//   - 押す・なぞる・つまむの位置は、ブラウザが回した iframe の中の座標に直して渡す (地図の input.ts は何も変えない)
//   - 本当に横にしたら回さずに出す (iframe はそのまま。ゲームは読み込み直さない)
//   - 「縦のまま遊ぶ」を選んだ人 (localStorage) は iframe を使わず、いままでどおり縦で出す。PC・タブレットは今のまま
// 回す向き: 時計回りに 90 度 (端末を左に倒す = 上の辺を左へ向けると、そのまま読める)。
export const PORTRAIT_OK_KEY = 'stormring.portraitOk';
/**
 * 横画面を強いる (11/16 ユーザー「横をとりあえず強制」)。true のあいだは「縦のまま遊ぶ」を出さず、前に選んだ人も横に回す。
 * 11/16 夕方に false に戻した (ユーザー「縦が良かったって人もいたから選べるようにして」): はじめは横に回し、
 * タイトル画面と設定の「画面の向き」で縦のまま遊ぶも選べる (選んだ印は localStorage)
 */
export const FORCE_LANDSCAPE = false;

/** 「縦のまま遊ぶ」を選んでいるか */
export function readPortraitOk(): boolean {
  if (FORCE_LANDSCAPE) return false;
  try {
    return localStorage.getItem(PORTRAIT_OK_KEY) === '1';
  } catch {
    return false;
  }
}

/** 「縦のまま遊ぶ」を変えて、外の頁から読み込み直す (回す・回さないは読み込みのときに決めるので) */
export function setPortraitOk(on: boolean): void {
  try {
    if (on) localStorage.setItem(PORTRAIT_OK_KEY, '1');
    else localStorage.removeItem(PORTRAIT_OK_KEY);
  } catch {
    /* 保存できなければ今のまま */
  }
  try {
    (window.top ?? window).location.reload();
  } catch {
    location.reload();
  }
}

/** スマホか (指で触る端末で、画面の短い辺が 600 以下。タブレットと PC は入らない) */
export function isPhone(w: Pick<Window, 'matchMedia' | 'screen'> = window): boolean {
  const s = w.screen;
  return w.matchMedia('(pointer: coarse)').matches && Math.min(s.width, s.height) <= 600;
}

/** この頁が外の頁の iframe の中か (回すための入れ物の中) */
export function isFramed(): boolean {
  try {
    return window.top !== window.self && window.top?.document.documentElement.dataset.rotHost === '1';
  } catch {
    return false;
  }
}

/** 外の頁が入れ物になるか: スマホで、縦のまま遊ぶを選んでいない。?noframe で止められる (確かめ用) */
export function shouldHost(): boolean {
  if (window.top !== window.self) return false;
  if (new URLSearchParams(location.search).has('noframe')) return false;
  return isPhone() && !readPortraitOk();
}

export type Box = { left: number; top: number; width: number; height: number; rotate: boolean };
export type Insets = { top: number; right: number; bottom: number; left: number };

/**
 * 入れ物の置き方。縦 (高さ > 幅) なら回す: 回したあとの幅 = 画面の高さ、高さ = 画面の幅 (切り欠きなどの安全な余白は除く)。
 * 時計回り 90 度・回す中心は左上なので、左上を画面の右上 (右の余白の内側) に置く
 */
export function frameBox(w: number, h: number, inset: Insets): Box {
  const iw = Math.max(0, w - inset.left - inset.right);
  const ih = Math.max(0, h - inset.top - inset.bottom);
  if (h > w) return { left: inset.left + iw, top: inset.top, width: ih, height: iw, rotate: true };
  return { left: inset.left, top: inset.top, width: iw, height: ih, rotate: false };
}

/** 外の頁: ゲームを iframe に入れて、縦なら回す。ゲームはこの頁では動かさない */
export function hostRotated(): void {
  const root = document.documentElement;
  root.dataset.rotHost = '1';
  const style = document.createElement('style');
  style.textContent = `
html, body { margin: 0; height: 100%; overflow: hidden; background: #0e131a; overscroll-behavior: none; touch-action: none; }
#root { display: none; }
.rot-probe { position: fixed; inset: 0; visibility: hidden; pointer-events: none;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
.rot-frame { position: fixed; border: 0; margin: 0; padding: 0; display: block; transform-origin: 0 0; background: #0e131a; }
`;
  document.head.appendChild(style);
  const probe = document.createElement('div');
  probe.className = 'rot-probe';
  document.body.appendChild(probe);
  const frame = document.createElement('iframe');
  frame.className = 'rot-frame';
  frame.title = '嵐の環';
  frame.setAttribute('allow', 'clipboard-read; clipboard-write; fullscreen; screen-wake-lock; web-share');
  // 招待の鍵 (#...) も中へ渡す。外の頁の URL からは消す (中のゲームも読んだら消す。読み込み直しで同じ招待を使わない)
  frame.src = location.href;
  document.body.appendChild(frame);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);

  const place = () => {
    const cs = getComputedStyle(probe);
    const inset = {
      top: parseFloat(cs.paddingTop) || 0,
      right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
    };
    const vv = window.visualViewport;
    const w = Math.round(vv?.width ?? innerWidth);
    const h = Math.round(vv?.height ?? innerHeight);
    const b = frameBox(w, h, inset);
    frame.style.left = `${b.left}px`;
    frame.style.top = `${b.top}px`;
    frame.style.width = `${b.width}px`;
    frame.style.height = `${b.height}px`;
    frame.style.transform = b.rotate ? 'rotate(90deg)' : 'none';
    root.dataset.rotated = b.rotate ? '1' : '0';
  };
  place();
  window.addEventListener('resize', place);
  window.addEventListener('orientationchange', () => setTimeout(place, 50));
  window.visualViewport?.addEventListener('resize', place);
  // 中の頁が別の URL へ移ったら (この端末だけで遊ぶ・サーバーにつなぐ など)、外の頁の URL もそろえる (読み込み直しで同じ所に戻る)
  frame.addEventListener('load', () => {
    try {
      const l = frame.contentWindow?.location;
      if (l && l.origin === location.origin) history.replaceState(null, '', l.pathname + l.search);
      frame.contentWindow?.focus();
    } catch {
      /* 同じ頁でなければ何もしない */
    }
  });
}

/**
 * 中の頁: 通知の許可と登録は外の頁 (いちばん上の頁) のものを使う。iframe の中からは許可を聞けないブラウザがあるので。
 * 同じ頁なので外の Notification・serviceWorker をそのまま借りる (借りられなければ何もしない)
 */
export function borrowTopApis(): void {
  try {
    const top = window.top as (Window & typeof globalThis) | null;
    if (!top || top === window.self) return;
    if ('Notification' in top)
      Object.defineProperty(window, 'Notification', { configurable: true, value: top.Notification });
    if ('PushManager' in top)
      Object.defineProperty(window, 'PushManager', { configurable: true, value: top.PushManager });
    if ('serviceWorker' in top.navigator)
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        get: () => top.navigator.serviceWorker,
      });
  } catch {
    /* 借りられなければ iframe の中のまま */
  }
}
