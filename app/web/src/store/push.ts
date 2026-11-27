// ブラウザ通知 (Q9)。許可は「通知を受ける」を押したときだけ求める。service worker (public/sw.js) が Web Push を受けて出す。
// サーバーとの形 (app/server PROTOCOL 22 章):
//   → { type: 'push', op: 'key' }                        ← { type: 'pushKey', key: VAPID の公開鍵 (base64url) }
//   → { type: 'push', op: 'subscribe', sub, kinds }      ← { type: 'pushState', subscribed, kinds }  (sub = PushSubscription.toJSON()。種類を変えるときも同じ sub で送り直す)
//   → { type: 'push', op: 'unsubscribe', endpoint }     → { type: 'push', op: 'test' } (サーバーから自分に試し)
//   届く中身は { title: '嵐の環', body, kind, tick } (sw.js)。サーバーが送るのは留守のあいだだけ (同じ種類は 30 分に 1 回)

/** 通知の種類 (設定で 1 つずつ入・切) */
export const PUSH_KINDS = [
  { key: 'attacked', name: '攻められた (宣戦・都市や首都を取られた・爆撃・上陸など)', on: true },
  { key: 'proposal', name: '提案が来た (講和の申し入れ・条約)', on: true },
  { key: 'notice', name: '更新の日の予告', on: true },
] as const;
export type PushKind = (typeof PUSH_KINDS)[number]['key'];

const KINDS_KEY = 'kai-push-kinds';

export function loadKinds(): PushKind[] {
  try {
    const s = localStorage.getItem(KINDS_KEY);
    if (s) return (JSON.parse(s) as string[]).filter((k): k is PushKind => PUSH_KINDS.some((x) => x.key === k));
  } catch {
    /* 読めない */
  }
  return PUSH_KINDS.filter((k) => k.on).map((k) => k.key);
}

export function saveKinds(k: PushKind[]): void {
  try {
    localStorage.setItem(KINDS_KEY, JSON.stringify(k));
  } catch {
    /* 残せない */
  }
}

/** この端末で通知を受けられるか。ios = iPhone・iPad でホーム画面から開いていない (追加すると受けられる) */
export type PushSupport = 'ok' | 'ios' | 'insecure' | 'none';

export function pushSupport(nav: Navigator = navigator, win: Window = window): PushSupport {
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = win.matchMedia?.('(display-mode: standalone)').matches || (nav as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return 'ios';
  if (!win.isSecureContext) return 'insecure';
  if (!('serviceWorker' in nav) || !('PushManager' in win) || !('Notification' in win)) return ios ? 'ios' : 'none';
  return 'ok';
}

/** base64url → Uint8Array (applicationServerKey) */
export function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function registerWorker(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('./');
  return (await reg?.pushManager.getSubscription()) ?? null;
}
