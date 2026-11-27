// 保存の差し口: 手元の SQLite のファイル (Node の node:sqlite)。書くのはこのファイルの中だけ。
import { DatabaseSync } from 'node:sqlite';
import type {
  ArchiveRow,
  CommandRow,
  PlayerRow,
  ServerLogRow,
  SnapshotHead,
  SnapshotKind,
  SnapshotRow,
  Store,
} from './ports';

export class SqliteStore implements Store {
  private db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    // 同じ保存を 2 つのサーバーで開かない (検証部 V4): ひとりじめのロックを取って、閉じるまで持つ
    try {
      this.db.exec('PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;');
    } catch (e) {
      this.db.close();
      throw new Error(`ほかのサーバーが同じ保存を使っている: ${path}`, { cause: e });
    }
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, tick INTEGER NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS snapshots_kind_tick ON snapshots (kind, tick);
      CREATE TABLE IF NOT EXISTS commands (seq INTEGER PRIMARY KEY, tick INTEGER NOT NULL, country INTEGER NOT NULL, player TEXT NOT NULL, cmd TEXT NOT NULL, received_at INTEGER NOT NULL, role TEXT);
      CREATE INDEX IF NOT EXISTS commands_tick ON commands (tick);
      CREATE TABLE IF NOT EXISTS players (name TEXT PRIMARY KEY, country INTEGER NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS server_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, tick INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS archive (kind TEXT NOT NULL, nation INTEGER NOT NULL, key INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (kind, nation, key));
    `);
  }

  getMeta(key: string) {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      { value: string } | undefined;
    return r?.value;
  }
  setMeta(key: string, value: string) {
    this.db
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, value);
  }
  putSnapshot(s: SnapshotRow) {
    this.db
      .prepare('INSERT INTO snapshots (kind, tick, hash, created_at, data) VALUES (?, ?, ?, ?, ?)')
      .run(s.kind, s.tick, s.hash, s.createdAt, s.data);
  }
  listSnapshots(kind: SnapshotKind): SnapshotHead[] {
    const rows = this.db
      .prepare(
        'SELECT id, kind, tick, hash, created_at FROM snapshots WHERE kind = ? ORDER BY tick DESC, id DESC',
      )
      .all(kind) as { id: number; kind: SnapshotKind; tick: number; hash: string; created_at: number }[];
    return rows.map((r) => ({ id: r.id, kind: r.kind, tick: r.tick, hash: r.hash, createdAt: r.created_at }));
  }
  getSnapshot(id: number): SnapshotRow | undefined {
    const r = this.db
      .prepare('SELECT id, kind, tick, hash, created_at, data FROM snapshots WHERE id = ?')
      .get(id) as
      | { id: number; kind: SnapshotKind; tick: number; hash: string; created_at: number; data: Uint8Array }
      | undefined;
    return r && { id: r.id, kind: r.kind, tick: r.tick, hash: r.hash, createdAt: r.created_at, data: r.data };
  }
  deleteSnapshot(id: number) {
    this.db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);
  }
  putCommand(c: CommandRow) {
    this.db
      .prepare(
        'INSERT INTO commands (seq, tick, country, player, cmd, received_at, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(c.seq, c.tick, c.country, c.player, c.cmd, c.receivedAt, c.role ?? null);
  }
  commandsFrom(tick: number): CommandRow[] {
    const rows = this.db
      .prepare(
        // 11/16: ORDER BY seq だと表をまるごと読むので、刻みの索引で読んで seq の順は下で並べる
        'SELECT seq, tick, country, player, cmd, received_at, role FROM commands WHERE tick >= ? ORDER BY tick, seq',
      )
      .all(tick) as {
      seq: number;
      tick: number;
      country: number;
      player: string;
      cmd: string;
      received_at: number;
      role: string | null;
    }[];
    rows.sort((a, b) => a.seq - b.seq);
    return rows.map((r) => ({
      seq: r.seq,
      tick: r.tick,
      country: r.country,
      player: r.player,
      cmd: r.cmd,
      receivedAt: r.received_at,
      ...(r.role ? { role: r.role as 'server' | 'admin' } : {}),
    }));
  }
  deleteCommandsBefore(tick: number) {
    this.db.prepare('DELETE FROM commands WHERE tick < ?').run(tick);
  }
  deleteCommandsFrom(tick: number) {
    this.db.prepare('DELETE FROM commands WHERE tick >= ?').run(tick);
  }
  getPlayers(): PlayerRow[] {
    const rows = this.db
      .prepare('SELECT name, country, created_at, last_seen_at FROM players ORDER BY name')
      .all() as {
      name: string;
      country: number;
      created_at: number;
      last_seen_at: number;
    }[];
    return rows.map((r) => ({
      name: r.name,
      country: r.country,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
    }));
  }
  putPlayer(p: PlayerRow) {
    this.db
      .prepare(
        'INSERT INTO players (name, country, created_at, last_seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET country = excluded.country, last_seen_at = excluded.last_seen_at',
      )
      .run(p.name, p.country, p.createdAt, p.lastSeenAt);
  }
  putServerLog(e: ServerLogRow) {
    this.db
      .prepare('INSERT INTO server_log (at, tick, kind, text) VALUES (?, ?, ?, ?)')
      .run(e.at, e.tick, e.kind, e.text);
  }
  serverLog(): ServerLogRow[] {
    return this.db.prepare('SELECT at, tick, kind, text FROM server_log ORDER BY id').all() as ServerLogRow[];
  }
  putArchive(a: ArchiveRow) {
    this.db
      .prepare('INSERT OR REPLACE INTO archive (kind, nation, key, data) VALUES (?, ?, ?, ?)')
      .run(a.kind, a.nation, a.key, a.data);
  }
  listArchive(kind: string, nation: number, from: number, to: number): ArchiveRow[] {
    const rows = this.db
      .prepare(
        'SELECT kind, nation, key, data FROM archive WHERE kind = ? AND nation = ? AND key >= ? AND key <= ? ORDER BY key',
      )
      .all(kind, nation, from, to) as { kind: string; nation: number; key: number; data: Uint8Array }[];
    return rows.map((r) => ({ kind: r.kind, nation: r.nation, key: r.key, data: new Uint8Array(r.data) }));
  }
  resetAll(keepMeta: string[]) {
    this.transaction(() => {
      const keep = new Set(keepMeta);
      for (const r of this.db.prepare('SELECT key FROM meta').all() as { key: string }[])
        if (!keep.has(r.key)) this.db.prepare('DELETE FROM meta WHERE key = ?').run(r.key);
      this.db.exec('DELETE FROM snapshots; DELETE FROM commands; DELETE FROM players; DELETE FROM archive;');
    });
  }
  transaction(fn: () => void) {
    if (this.depth > 0) return fn();
    this.depth++;
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  close() {
    this.db.close();
  }
}
