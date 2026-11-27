// ブラウザ通知 (Q9 ユーザーの決定: Web Push)。サーバー部
// - VAPID の鍵 (ECDSA P-256) はサーバーで作って保存する (meta vapid)。外の通知のサービスは使わない
//   (送り先は、ブラウザが渡す購読の送り口 = ブラウザの作り手の受け口だけ)
// - 中身は RFC 8291 (aes128gcm) で暗号にし、RFC 8292 (VAPID) の印を付けて送る。WebCrypto だけ (Node の部品なし)
// - 送るのは留守の国だけ。同じ種類は 30 分に 1 回、1 人 1 日 30 回まで
import type { Clock, Store } from './ports';

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushKind = 'attacked' | 'proposal' | 'notice' | 'test';
export const PUSH_KINDS: readonly PushKind[] = ['attacked', 'proposal', 'notice'];
type SubRow = { sub: PushSub; kinds: PushKind[]; createdAt: number };
/** 1 人の購読 (端末) の上限 */
export const MAX_SUBS = 5;
export const SAME_KIND_MS = 30 * 60 * 1000;
export const PER_DAY = 30;
/** 送り口の行き先 (ブラウザの作り手の受け口だけ。ほかへは送らない) */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  'push.apple.com',
  'notify.windows.com',
];

export function pushHostOk(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return (
      u.protocol === 'https:' && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- 暗号の部品 (WebCrypto)
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
export function b64u(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string): Uint8Array {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
}
const cat = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle().importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await subtle().sign('HMAC', k, data as BufferSource));
}
/** HKDF (SHA-256): extract のあと、長さ len (32 まで) の 1 段の expand */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, cat(info, new Uint8Array([1])))).slice(0, len);
}

/** RFC 8291: 中身を購読の鍵で暗号に (aes128gcm の 1 つの記録) */
export async function encryptPayload(
  plain: Uint8Array,
  sub: PushSub,
  random: (n: number) => Uint8Array = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)),
): Promise<Uint8Array> {
  const ua = unb64u(sub.keys.p256dh);
  const auth = unb64u(sub.keys.auth);
  const as = (await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const asPub = new Uint8Array(await subtle().exportKey('raw', as.publicKey));
  const uaKey = await subtle().importKey(
    'raw',
    ua as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(
    await subtle().deriveBits({ name: 'ECDH', public: uaKey } as EcdhKeyDeriveParams, as.privateKey, 256),
  );
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = random(16);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle().importKey('raw', cek as BufferSource, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(
    await subtle().encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource },
      key,
      cat(plain, new Uint8Array([2])) as BufferSource,
    ),
  );
  const head = new Uint8Array(21 + asPub.length);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, 4096);
  head[20] = asPub.length;
  head.set(asPub, 21);
  return cat(head, ct);
}

/** VAPID の鍵 (保存の形) */
export type VapidKeys = { publicKey: string; privateJwk: JsonWebKey };

export async function makeVapidKeys(): Promise<VapidKeys> {
  const k = (await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  return {
    publicKey: b64u(new Uint8Array(await subtle().exportKey('raw', k.publicKey))),
    privateJwk: await subtle().exportKey('jwk', k.privateKey),
  };
}

/** RFC 8292: Authorization の値 (送り口の出どころ向けの JWT、12 時間) */
export async function vapidAuth(
  keys: VapidKeys,
  endpoint: string,
  subject: string,
  now: number,
): Promise<string> {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(
    enc.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const key = await subtle().importKey(
    'jwk',
    keys.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await subtle().sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      enc.encode(`${head}.${body}`) as BufferSource,
    ),
  );
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

// ---------------------------------------------------------------- 購読と送る決まり

export type PushOptions = {
  store: Store;
  clock: Clock;
  /** 送る道具。なければ送らない (手元はふだん送らない。--push のときだけ) */
  fetch?: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: Uint8Array },
  ) => Promise<{ status: number }>;
  /** VAPID の sub (画面を置く所の https の URL か mailto:)。送り口によっては正しい物でないと断られる */
  subject: string | (() => string);
  log?: (t: string) => void;
};

export class WebPush {
  private keys: Promise<VapidKeys> | undefined;
  private sentAt = new Map<string, number>();
  private day = new Map<string, { day: number; n: number }>();
  /** 送り終わるのを待つ (試験) */
  pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: PushOptions) {}

  /** VAPID の公開の鍵 (画面の applicationServerKey)。はじめて聞かれたときに作って保存する */
  publicKey(): Promise<string> {
    return this.vapid().then((k) => k.publicKey);
  }
  private vapid(): Promise<VapidKeys> {
    this.keys ??= (async () => {
      const raw = this.o.store.getMeta('vapid');
      if (raw) return JSON.parse(raw) as VapidKeys;
      const k = await makeVapidKeys();
      this.o.store.setMeta('vapid', JSON.stringify(k));
      return k;
    })();
    return this.keys;
  }

  private subs(player: string): SubRow[] {
    return JSON.parse(this.o.store.getMeta(`push:${player}`) || '[]') as SubRow[];
  }
  private saveSubs(player: string, rows: SubRow[]) {
    this.o.store.setMeta(`push:${player}`, JSON.stringify(rows));
  }
  state(player: string) {
    const rows = this.subs(player);
    return { subscribed: rows.length, kinds: rows[0]?.kinds ?? [...PUSH_KINDS] };
  }

  subscribe(player: string, sub: unknown, kinds?: unknown): string | null {
    const s = sub as PushSub;
    if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 1000 || !pushHostOk(s.endpoint))
      return '通知の送り口が使えない (ブラウザの通知の受け口だけ)';
    try {
      if (unb64u(String(s.keys?.p256dh)).length !== 65 || unb64u(String(s.keys?.auth)).length !== 16)
        return '通知の鍵が読めない';
    } catch {
      return '通知の鍵が読めない';
    }
    const ks = (Array.isArray(kinds) ? kinds : PUSH_KINDS).filter((k): k is PushKind =>
      (PUSH_KINDS as readonly string[]).includes(String(k)),
    );
    const rows = this.subs(player).filter((r) => r.sub.endpoint !== s.endpoint);
    rows.push({
      sub: { endpoint: s.endpoint, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) } },
      kinds: ks,
      createdAt: this.o.clock.now(),
    });
    this.saveSubs(player, rows.slice(-MAX_SUBS));
    return null;
  }
  unsubscribe(player: string, endpoint?: unknown): void {
    this.saveSubs(
      player,
      endpoint === undefined ? [] : this.subs(player).filter((r) => r.sub.endpoint !== endpoint),
    );
  }

  /** 知らせる (留守の人へ)。送らなかった理由か null */
  notify(player: string, kind: PushKind, title: string, body: string, tick: number): string | null {
    const rows = this.subs(player).filter((r) => kind === 'test' || r.kinds.includes(kind));
    if (!rows.length) return '購読がない';
    const now = this.o.clock.now();
    const k = `${player}:${kind}`;
    if (kind !== 'test' && now - (this.sentAt.get(k) ?? -Infinity) < SAME_KIND_MS)
      return '30 分の間に同じ知らせ';
    const today = Math.floor(now / 86_400_000);
    const d = this.day.get(player);
    const n = d && d.day === today ? d.n : 0;
    if (n >= PER_DAY) return '1 日の上限';
    this.sentAt.set(k, now);
    this.day.set(player, { day: today, n: n + 1 });
    const send = this.o.fetch;
    if (!send) return '送る道具がない (手元)';
    const payload = enc.encode(JSON.stringify({ title, body, kind, tick }));
    const job = (async () => {
      const keys = await this.vapid();
      for (const r of rows) {
        try {
          const res = await send(r.sub.endpoint, {
            method: 'POST',
            headers: {
              'Content-Encoding': 'aes128gcm',
              'Content-Type': 'application/octet-stream',
              TTL: '86400',
              Urgency: kind === 'attacked' ? 'high' : 'normal',
              Authorization: await vapidAuth(
                keys,
                r.sub.endpoint,
                typeof this.o.subject === 'function' ? this.o.subject() : this.o.subject,
                now,
              ),
            },
            body: await encryptPayload(payload, r.sub),
          });
          // 404・410 = 購読が切れた: 消す
          if (res.status === 404 || res.status === 410) this.unsubscribe(player, r.sub.endpoint);
          else if (res.status >= 400) this.o.log?.(`通知を送れなかった (${res.status})`);
        } catch (e) {
          this.o.log?.(`通知を送れなかった: ${(e as Error).message}`);
        }
      }
    })();
    this.pending = this.pending.then(() => job);
    return null;
  }
}

/** 世界の記録 1 つ → 国 c への知らせ (なければ undefined)。c は関わる国のうち主語でない方 */
export function pushKindFor(kind: string, countries: number[], c: number): PushKind | undefined {
  if (kind === 'updateNotice') return 'notice';
  if (!countries.includes(c) || countries[0] === c) return undefined;
  if (
    ['war', 'cityCaptured', 'capitalFallen', 'bombing', 'missile', 'wmd', 'landing', 'navalBattle'].includes(
      kind,
    )
  )
    return 'attacked';
  if (kind === 'peaceOffer' || kind === 'proposal') return 'proposal';
  return undefined;
}
