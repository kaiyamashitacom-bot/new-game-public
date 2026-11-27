// 保存の差し口: メモリ (試験用)。落ちたことにしても中身は残る (同じ物を次の部屋に渡せる)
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

export class MemoryStore implements Store {
  meta = new Map<string, string>();
  snaps = new Map<number, SnapshotRow>();
  cmds = new Map<number, CommandRow>();
  players = new Map<string, PlayerRow>();
  logs: ServerLogRow[] = [];
  archive = new Map<string, ArchiveRow>();
  private nextId = 1;

  getMeta(key: string) {
    return this.meta.get(key);
  }
  setMeta(key: string, value: string) {
    this.meta.set(key, value);
  }
  putSnapshot(s: SnapshotRow) {
    const id = this.nextId++;
    this.snaps.set(id, { ...s, id, data: s.data.slice() });
  }
  listSnapshots(kind: SnapshotKind): SnapshotHead[] {
    return [...this.snaps.values()]
      .filter((s) => s.kind === kind)
      .sort((a, b) => b.tick - a.tick || b.id - a.id)
      .map(({ id, kind: k, tick, hash, createdAt }) => ({ id, kind: k, tick, hash, createdAt }));
  }
  getSnapshot(id: number) {
    return this.snaps.get(id);
  }
  deleteSnapshot(id: number) {
    this.snaps.delete(id);
  }
  putCommand(c: CommandRow) {
    this.cmds.set(c.seq, { ...c });
  }
  commandsFrom(tick: number) {
    return [...this.cmds.values()].filter((c) => c.tick >= tick).sort((a, b) => a.seq - b.seq);
  }
  deleteCommandsBefore(tick: number) {
    for (const [k, c] of this.cmds) if (c.tick < tick) this.cmds.delete(k);
  }
  deleteCommandsFrom(tick: number) {
    for (const [k, c] of this.cmds) if (c.tick >= tick) this.cmds.delete(k);
  }
  getPlayers() {
    return [...this.players.values()].map((p) => ({ ...p }));
  }
  putPlayer(p: PlayerRow) {
    this.players.set(p.name, { ...p });
  }
  putServerLog(e: ServerLogRow) {
    this.logs.push({ ...e });
  }
  serverLog() {
    return this.logs.slice();
  }
  putArchive(a: ArchiveRow) {
    this.archive.set(`${a.kind}|${a.nation}|${a.key}`, { ...a, data: a.data.slice() });
  }
  listArchive(kind: string, nation: number, from: number, to: number) {
    return [...this.archive.values()]
      .filter((a) => a.kind === kind && a.nation === nation && a.key >= from && a.key <= to)
      .sort((a, b) => a.key - b.key);
  }
  resetAll(keepMeta: string[]) {
    for (const k of [...this.meta.keys()]) if (!keepMeta.includes(k)) this.meta.delete(k);
    this.snaps.clear();
    this.cmds.clear();
    this.players.clear();
    this.archive.clear();
  }
  transaction(fn: () => void) {
    fn();
  }
  close() {}
}
