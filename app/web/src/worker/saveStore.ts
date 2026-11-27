// 端末への保存 (STAGE1 S1-14)。IndexedDB に「手動の 1 枠」と「自動セーブ」の 2 つを置く。Worker の中で使う。
import { SAVE_VERSION, oldestReadableVersion, type SaveData } from '@game/sim';

export type SaveSlot = 'manual' | 'auto';
/** bad: 読もうとして読めなかった理由 (前の版・指紋がちがう)。付いた枠は「続きから」に使わない (検証部 N14) */
export type SaveRecord = { slot: SaveSlot; data: SaveData; hash: string; tick: number; savedAt: number; bytes: number; bad?: string };
export type SaveMeta = Omit<SaveRecord, 'data'>;

const DB = 'new-game';
const STORE = 'saves';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'slot' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? req.error);
        };
      }),
  );
}

export function putSave(rec: SaveRecord): Promise<unknown> {
  return run('readwrite', (s) => s.put(rec));
}

export function getSave(slot: SaveSlot): Promise<SaveRecord | undefined> {
  return run('readonly', (s) => s.get(slot) as IDBRequest<SaveRecord | undefined>);
}

/** 読めない理由 (前の版か、読もうとして読めなかった印) */
function badReason(r: SaveRecord): string | undefined {
  // 読み替えのある古い版 (sim の upgradeSave) は読める。11/13 版 5 (防衛の木) で版 4 の保存が読めなくなっていた
  const v = r.data?.version;
  if (typeof v !== 'number' || v > SAVE_VERSION || v < oldestReadableVersion(SAVE_VERSION)) return 'この保存は前の版です';
  return r.bad;
}

/** 2 つの枠のうち「続きから」に使う方の見出し (中身は読まない)。読める枠の新しい方。どちらも読めなければ新しい方に理由を付けて */
export async function latestMeta(): Promise<SaveMeta | undefined> {
  const all = await Promise.all([getSave('manual'), getSave('auto')]);
  const recs = all.filter((r): r is SaveRecord => !!r).sort((a, b) => b.savedAt - a.savedAt);
  const pick = recs.find((r) => !badReason(r)) ?? recs[0];
  if (!pick) return undefined;
  const { data: _data, ...meta } = pick;
  void _data;
  return { ...meta, bad: badReason(pick) };
}

/** 読めなかった枠に印を付ける (次から「続きから」に使わない) */
export async function markBad(slot: SaveSlot, reason: string): Promise<void> {
  const rec = await getSave(slot);
  if (rec) await putSave({ ...rec, bad: reason });
}
