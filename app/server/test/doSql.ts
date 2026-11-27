// 試験用: node:sqlite を Cloudflare の ctx.storage (sql.exec・transactionSync・setAlarm) と同じ形に包む。サーバー部
import { DatabaseSync } from 'node:sqlite';
import type { DoStorageLike } from '../src/store.do';

export type FakeDoStorage = DoStorageLike & {
  db: DatabaseSync;
  alarmAt: number | null;
  setAlarm(at: number): void;
  deleteAlarm(): void;
  deleteAll(): void;
  rowsWritten: number;
};

export function fakeDoStorage(db = new DatabaseSync(':memory:')): FakeDoStorage {
  let depth = 0;
  const st: FakeDoStorage = {
    db,
    alarmAt: null,
    rowsWritten: 0,
    sql: {
      exec(q, ...b) {
        const args = b.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x)) as never[];
        const s = db.prepare(q);
        const rows = /^\s*(SELECT|.*RETURNING)/i.test(q) ? (s.all(...args) as Record<string, unknown>[]) : [];
        if (!rows.length && !/^\s*SELECT/i.test(q)) st.rowsWritten += Number(s.run(...args).changes);
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(fn: () => T): T {
      if (depth) return fn();
      depth++;
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
    setAlarm(at) {
      st.alarmAt = at;
    },
    deleteAlarm() {
      st.alarmAt = null;
    },
    /** 全部消す (表もなくなる。Cloudflare の deleteAll と同じ) */
    deleteAll() {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as {
        name: string;
      }[];
      for (const t of tables) db.exec(`DROP TABLE "${t.name}"`);
      st.alarmAt = null;
    },
  };
  return st;
}
