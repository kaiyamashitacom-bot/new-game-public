// 入り方: 招待リンク + 端末の鍵 (Q11、app/server PROTOCOL 20 章)。
// - 招待のリンクは `…#invite=inv_…` (端末を足すリンクは add_…)。`#` の後ろはサーバーの記録に残らない。読んだらアドレスから消す
// - 招待で入ると、サーバーが welcome の前に deviceKey { key } を 1 回だけ送る。鍵はこの端末の IndexedDB に残し、次から hello の token で入る
//   (サーバーは鍵のハッシュしか持たない)。IndexedDB が使えない (プライベートな窓など) ときは localStorage に
// - 鍵はサーバーの行き先ごと (手元の 8787 と本番を混ぜない)

export type DeviceKey = { key: string; player: string; label: string; device: string };

/** アドレスの `#invite=…` を読む (inv_ / add_ だけ) */
export function readInvite(hash: string): string | undefined {
  const m = /(?:^#|&)invite=([A-Za-z0-9_-]+)/.exec(hash);
  const t = m?.[1];
  return t && /^(inv|add)_[A-Za-z0-9_-]{20,}$/.test(t) ? t : undefined;
}

/**
 * 貼られた文字から招待の鍵を取り出す (ホーム画面のアプリは Safari と保存場所が別なので、リンクを貼って入る)。
 * リンクを丸ごと (…#invite=inv_…) でも、inv_… / add_… の文字だけでもよい。確かめは readInvite と同じ
 */
export function inviteFromText(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const h = t.indexOf('#');
  if (h >= 0) return readInvite(t.slice(h));
  const q = /invite=([A-Za-z0-9_-]+)/.exec(t);
  return readInvite(`#invite=${q ? q[1] : t}`);
}

/** 招待・端末を足すリンク: いまのページ (サーバーの行き先 ?server= は残し、開発用の name・debug は外す) + #invite= */
export function inviteLink(token: string, href: string): string {
  const u = new URL(href);
  u.searchParams.delete('name');
  u.searchParams.delete('debug');
  u.hash = `invite=${token}`;
  return u.toString();
}

const DB = 'kai-keys';
const STORE = 'keys';
const LS = (server: string) => `kai-key:${server}`;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((res, rej) => {
      const q = f(db.transaction(STORE, mode).objectStore(STORE));
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  } finally {
    db.close();
  }
}

export async function loadKey(server: string): Promise<DeviceKey | undefined> {
  try {
    const k = (await tx('readonly', (s) => s.get(server))) as DeviceKey | undefined;
    if (k?.key) return k;
  } catch {
    /* IndexedDB が使えない */
  }
  try {
    const s = localStorage.getItem(LS(server));
    return s ? (JSON.parse(s) as DeviceKey) : undefined;
  } catch {
    return undefined;
  }
}

export async function saveKey(server: string, k: DeviceKey): Promise<void> {
  try {
    await tx('readwrite', (s) => s.put(k, server));
    return;
  } catch {
    /* IndexedDB が使えない */
  }
  try {
    localStorage.setItem(LS(server), JSON.stringify(k));
  } catch {
    /* 残せない: この窓を閉じるまでは使える */
  }
}

export async function dropKey(server: string): Promise<void> {
  try {
    await tx('readwrite', (s) => s.delete(server));
  } catch {
    /* IndexedDB が使えない */
  }
  try {
    localStorage.removeItem(LS(server));
  } catch {
    /* なし */
  }
}
