// 保存の差し口: Cloudflare の Durable Object の SQLite (ctx.storage.sql、Q10)。表の形は store.sqlite.ts とほぼ同じ。サーバー部
// - 写しは 1 MB ずつの行に分ける (1 行の大きさの上限より小さく)。書くときはまず圧縮しないまま (同期で、落ちても残る)、
//   すぐあとに CompressionStream で gzip して書きかえる (非同期)。圧縮した写しを読むには、先に warm で解いておく
// - Node の部品を使わない。試験は node:sqlite を同じ形に包んで使う (test/doSql.ts)
import { gunzipAsync, gzipAsync } from './codec.web';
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

/** ctx.storage.sql の使う所だけ (exec の答えは行の配列にできる) */
export interface SqlLike {
  exec(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): Record<string, unknown>[]; readonly rowsRead?: number; readonly rowsWritten?: number };
}

/**
 * 問い合わせごとの読んだ行・書いた行の数 (11/16 Cloudflare の「SQL の行の読み」が 1 日 359 万行と多いので、どこかを数える)。
 * DO の中の覚え (落ちると消える) を、写しを書くたび (10 分ごと) に meta の sqlStats へ足し込む。/health?sql で見る
 */
export type SqlStat = { n: number; read: number; written: number };
const STATS_KEY = 'sqlStats';
let pending: Record<string, SqlStat> = {};
function note(q: string, c: { rowsRead?: number; rowsWritten?: number }) {
  const k = q.replace(/\s+/g, ' ').slice(0, 72);
  const s = (pending[k] ??= { n: 0, read: 0, written: 0 });
  s.n++;
  s.read += c.rowsRead ?? 0;
  s.written += c.rowsWritten ?? 0;
}
/** ctx.storage の使う所だけ */
export interface DoStorageLike {
  sql: SqlLike;
  transactionSync<T>(fn: () => T): T;
}

/** 1 行に入れる写しの大きさ */
export const PART_BYTES = 1 << 20;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, tick INTEGER NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, enc INTEGER NOT NULL, size INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS snapshots_kind_tick ON snapshots (kind, tick)',
  'CREATE TABLE IF NOT EXISTS snapshot_parts (id INTEGER NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, part))',
  'CREATE TABLE IF NOT EXISTS commands (seq INTEGER PRIMARY KEY, tick INTEGER NOT NULL, country INTEGER NOT NULL, player TEXT NOT NULL, cmd TEXT NOT NULL, received_at INTEGER NOT NULL, role TEXT)',
  'CREATE INDEX IF NOT EXISTS commands_tick ON commands (tick)',
  'CREATE TABLE IF NOT EXISTS players (name TEXT PRIMARY KEY, country INTEGER NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS server_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, tick INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS archive (kind TEXT NOT NULL, nation INTEGER NOT NULL, key INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (kind, nation, key))',
];

/** SQLite の BLOB の答え (Cloudflare は ArrayBuffer、node:sqlite は Uint8Array) */
function bytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return new Uint8Array(v);
  if (v instanceof ArrayBuffer) return new Uint8Array(v.slice(0));
  throw new Error('BLOB でない');
}
/** BLOB を渡す形 (Cloudflare は ArrayBuffer を受ける) */
const blob = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

export class DoStore implements Store {
  private readonly sql: SqlLike;
  private depth = 0;
  /** 解いた写し (warm) */
  private warmed = new Map<number, Uint8Array>();
  private compressing: Promise<void> = Promise.resolve();

  constructor(private readonly storage: DoStorageLike) {
    const raw = storage.sql;
    // 数えながら流す (toArray のあとに rowsRead が決まる)
    this.sql = {
      exec: (q: string, ...b: unknown[]) => {
        const c = raw.exec(q, ...b);
        const rows = c.toArray();
        note(q, c);
        return { toArray: () => rows };
      },
    };
    note('(DO の起動)', {});
    for (const q of SCHEMA) this.sql.exec(q);
  }

  private rows(q: string, ...b: unknown[]) {
    return this.sql.exec(q, ...b).toArray();
  }

  /** 数えた分を meta へ足し込む (写しを書くときに呼ぶ) */
  flushStats(): void {
    const add = pending;
    pending = {};
    const raw = this.rows('SELECT value FROM meta WHERE key = ?', STATS_KEY)[0];
    const all = raw
      ? (JSON.parse(String(raw.value)) as { since: number; q: Record<string, SqlStat> })
      : { since: Date.now(), q: {} };
    for (const [k, v] of Object.entries(add)) {
      const s = (all.q[k] ??= { n: 0, read: 0, written: 0 });
      s.n += v.n;
      s.read += v.read;
      s.written += v.written;
    }
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      STATS_KEY,
      JSON.stringify(all),
    );
  }
  /** /health?sql: 足し込んだ分 + まだの分 (読んだ行の多い順) */
  sqlStats(): { since: number; q: [string, SqlStat][] } {
    const raw = this.rows('SELECT value FROM meta WHERE key = ?', STATS_KEY)[0];
    const all = raw
      ? (JSON.parse(String(raw.value)) as { since: number; q: Record<string, SqlStat> })
      : { since: Date.now(), q: {} };
    const q = { ...all.q };
    for (const [k, v] of Object.entries(pending)) {
      const s = (q[k] = { ...(q[k] ?? { n: 0, read: 0, written: 0 }) });
      s.n += v.n;
      s.read += v.read;
      s.written += v.written;
    }
    return { since: all.since, q: Object.entries(q).sort((a, b) => b[1].read - a[1].read) };
  }

  getMeta(key: string) {
    const r = this.rows('SELECT value FROM meta WHERE key = ?', key)[0];
    return r ? String(r.value) : undefined;
  }
  setMeta(key: string, value: string) {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  putSnapshot(s: SnapshotRow) {
    this.transaction(() => {
      this.sql.exec(
        'INSERT INTO snapshots (kind, tick, hash, created_at, enc, size) VALUES (?, ?, ?, ?, 0, ?)',
        s.kind,
        s.tick,
        s.hash,
        s.createdAt,
        s.data.length,
      );
      const id = Number(this.rows('SELECT last_insert_rowid() AS id')[0].id);
      this.putParts(id, s.data);
      this.compressLater(id);
      this.flushStats();
    });
  }
  private putParts(id: number, data: Uint8Array) {
    for (let p = 0, o = 0; o < data.length || p === 0; p++, o += PART_BYTES)
      this.sql.exec(
        'INSERT INTO snapshot_parts (id, part, data) VALUES (?, ?, ?)',
        id,
        p,
        blob(data.subarray(o, o + PART_BYTES)),
      );
  }
  private readParts(id: number): Uint8Array {
    const parts = this.rows('SELECT data FROM snapshot_parts WHERE id = ? ORDER BY part', id).map((r) =>
      bytes(r.data),
    );
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  private head(id: number) {
    return this.rows('SELECT id, kind, tick, hash, created_at, enc FROM snapshots WHERE id = ?', id)[0];
  }

  /** 書いたばかりの (圧縮していない) 写しを、あとで gzip して書きかえる */
  private compressLater(id: number) {
    this.compressing = this.compressing.then(async () => {
      const h = this.head(id);
      if (!h || Number(h.enc) !== 0) return;
      const z = await gzipAsync(this.readParts(id));
      this.storage.transactionSync(() => {
        if (!this.head(id)) return; // そのあいだに消えた
        this.sql.exec('DELETE FROM snapshot_parts WHERE id = ?', id);
        this.putParts(id, z);
        this.sql.exec('UPDATE snapshots SET enc = 1, size = ? WHERE id = ?', z.length, id);
      });
    });
    this.compressing = this.compressing.catch(() => {}); // 圧縮できなくても、圧縮しないまま残る
  }
  /** 圧縮の書きかえがみな済むまで待つ (試験・閉じる前) */
  idle(): Promise<void> {
    return this.compressing;
  }

  listSnapshots(kind: SnapshotKind): SnapshotHead[] {
    return this.rows(
      'SELECT id, kind, tick, hash, created_at FROM snapshots WHERE kind = ? ORDER BY tick DESC, id DESC',
      kind,
    ).map((r) => ({
      id: Number(r.id),
      kind: r.kind as SnapshotKind,
      tick: Number(r.tick),
      hash: String(r.hash),
      createdAt: Number(r.created_at),
    }));
  }
  getSnapshot(id: number): SnapshotRow | undefined {
    const h = this.head(id);
    if (!h) return undefined;
    let data: Uint8Array;
    if (Number(h.enc) === 0) data = this.readParts(id);
    else {
      const w = this.warmed.get(id);
      if (!w) throw new Error(`写し ${id} は圧縮したまま (先に warm で解く)`);
      data = w;
    }
    return {
      id,
      kind: h.kind as SnapshotKind,
      tick: Number(h.tick),
      hash: String(h.hash),
      createdAt: Number(h.created_at),
      data,
    };
  }
  /** 圧縮した写しを解いておく (getSnapshot は同期なので、読む前に) */
  async warm(ids: number[]): Promise<void> {
    await this.compressing;
    for (const id of ids) {
      const h = this.head(id);
      if (h && Number(h.enc) === 1 && !this.warmed.has(id))
        this.warmed.set(id, await gunzipAsync(this.readParts(id)));
    }
  }
  /** 起動のときに読む写し (いまの写し・まるごとの写しのうち新しい物・刻みのいちばん大きい物) を解く */
  warmForOpen(): Promise<void> {
    const days = this.listSnapshots('day');
    const fulls = this.listSnapshots('full');
    const day = days[0];
    const full = fulls.find((f) => !day || f.tick <= day.tick) ?? fulls[0];
    const top = [...days, ...fulls].sort((a, b) => b.tick - a.tick)[0];
    return this.warm([day?.id, full?.id, top?.id].filter((x): x is number => x !== undefined));
  }
  /** 解いた写しを捨てる (起動のあと。12 MB ほどずつあるので持ち続けない) */
  clearWarm(): void {
    this.warmed.clear();
  }
  deleteSnapshot(id: number) {
    this.transaction(() => {
      this.sql.exec('DELETE FROM snapshot_parts WHERE id = ?', id);
      this.sql.exec('DELETE FROM snapshots WHERE id = ?', id);
    });
    this.warmed.delete(id);
  }

  putCommand(c: CommandRow) {
    this.sql.exec(
      'INSERT INTO commands (seq, tick, country, player, cmd, received_at, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      c.seq,
      c.tick,
      c.country,
      c.player,
      c.cmd,
      c.receivedAt,
      c.role ?? null,
    );
  }
  commandsFrom(tick: number): CommandRow[] {
    // 11/16: ORDER BY seq だと表をまるごと読む (起動のたびに 7,700 行)。刻みの索引で読んで、seq の順は JS で並べる
    return this.rows(
      'SELECT seq, tick, country, player, cmd, received_at, role FROM commands WHERE tick >= ? ORDER BY tick, seq',
      tick,
    )
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .map((r) => ({
        seq: Number(r.seq),
        tick: Number(r.tick),
        country: Number(r.country),
        player: String(r.player),
        cmd: String(r.cmd),
        receivedAt: Number(r.received_at),
        ...(r.role ? { role: r.role as 'server' | 'admin' } : {}),
      }));
  }
  deleteCommandsBefore(tick: number) {
    this.sql.exec('DELETE FROM commands WHERE tick < ?', tick);
  }
  deleteCommandsFrom(tick: number) {
    this.sql.exec('DELETE FROM commands WHERE tick >= ?', tick);
  }
  getPlayers(): PlayerRow[] {
    return this.rows('SELECT name, country, created_at, last_seen_at FROM players ORDER BY name').map(
      (r) => ({
        name: String(r.name),
        country: Number(r.country),
        createdAt: Number(r.created_at),
        lastSeenAt: Number(r.last_seen_at),
      }),
    );
  }
  putPlayer(p: PlayerRow) {
    this.sql.exec(
      'INSERT INTO players (name, country, created_at, last_seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET country = excluded.country, last_seen_at = excluded.last_seen_at',
      p.name,
      p.country,
      p.createdAt,
      p.lastSeenAt,
    );
  }
  putServerLog(e: ServerLogRow) {
    this.sql.exec(
      'INSERT INTO server_log (at, tick, kind, text) VALUES (?, ?, ?, ?)',
      e.at,
      e.tick,
      e.kind,
      e.text,
    );
  }
  serverLog(): ServerLogRow[] {
    return this.rows('SELECT at, tick, kind, text FROM server_log ORDER BY id').map((r) => ({
      at: Number(r.at),
      tick: Number(r.tick),
      kind: String(r.kind),
      text: String(r.text),
    }));
  }
  putArchive(a: ArchiveRow) {
    this.sql.exec(
      'INSERT OR REPLACE INTO archive (kind, nation, key, data) VALUES (?, ?, ?, ?)',
      a.kind,
      a.nation,
      a.key,
      blob(a.data),
    );
  }
  listArchive(kind: string, nation: number, from: number, to: number): ArchiveRow[] {
    return this.rows(
      'SELECT kind, nation, key, data FROM archive WHERE kind = ? AND nation = ? AND key >= ? AND key <= ? ORDER BY key',
      kind,
      nation,
      from,
      to,
    ).map((r) => ({
      kind: String(r.kind),
      nation: Number(r.nation),
      key: Number(r.key),
      data: bytes(r.data),
    }));
  }
  resetAll(keepMeta: string[]) {
    this.transaction(() => {
      const keep = new Set(keepMeta);
      for (const r of this.rows('SELECT key FROM meta'))
        if (!keep.has(String(r.key))) this.sql.exec('DELETE FROM meta WHERE key = ?', String(r.key));
      for (const t of ['snapshot_parts', 'snapshots', 'commands', 'players', 'archive'])
        this.sql.exec(`DELETE FROM ${t}`);
    });
    this.warmed.clear();
  }
  /** まとめて 1 回に (Cloudflare は transactionSync。入れ子はそのまま中で) */
  transaction(fn: () => void) {
    if (this.depth > 0) return fn();
    this.depth++;
    try {
      this.storage.transactionSync(fn);
    } finally {
      this.depth--;
    }
  }
  close() {}
}
