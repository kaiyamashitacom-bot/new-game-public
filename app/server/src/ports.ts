// 世界の部屋の「差し口」(STAGE3 S3-01)。置き場所 (Q10) に左右されないよう、外とのつながりはこの 4 つだけ。
// 手元 (localhost) は Node の時計・setTimeout・SQLite のファイル・自作の ws。Cloudflare などの差し口は 3b (作らない)。

/** 現実の時刻 (ミリ秒) */
export interface Clock {
  now(): number;
}

/** 次に起きる時刻。set し直すと前の予約は消える (Durable Object のアラームと同じ 1 つだけ) */
export interface Alarm {
  set(at: number, fn: () => void): void;
  clear(): void;
}

/**
 * 写しと送る物の形の差し口 (置き場所で替わる: Node は node:v8 + node:zlib、Workers なら CompressionStream など)
 */
export interface Codec {
  /** 世界の写し (sim の serialize の形) をバイト列に / 戻す */
  encodeWorld(world: import('@game/sim').World): Uint8Array;
  decodeWorld(data: Uint8Array): import('@game/sim').World;
  /** 送る 1 通を gzip (同期。手元の Node だけ。ないときは送る 1 通を圧縮しない) */
  gzip?(data: Uint8Array): Uint8Array;
  /** 同期の gzip がないとき (Cloudflare の CompressionStream): 国境の写しなど、急がない物を gzip */
  gzipAsync?(data: Uint8Array): Promise<Uint8Array>;
}

/** つないでいる 1 本 (ブラウザ 1 つ) */
export interface Conn {
  /** 送る (バイト列は wire.ts の形) */
  send(frame: Uint8Array): void;
  close(code?: number, reason?: string): void;
}

/** つないできた所の情報 (開発用のログインが localhost だけで使えるかを決める) */
export type ConnInfo = {
  /** 相手のアドレス (127.0.0.1・::1・LAN のアドレスなど) */
  remoteAddress: string;
};

/** 入り方の答え。device = 端末の番号 (外すときに使う)、deviceKey = 招待で入ったときだけ、新しい端末の鍵 (画面が端末に残す) */
export type AuthResult = { player: string; device?: string; deviceKey?: string } | { reject: string };

/**
 * ログインの差し口 (S3-05)。hello を見て、遊ぶ人の名前を返すか断る。null = この入り方の hello ではない (次の入り方へ)。
 * 入り方: 招待リンク + 端末の鍵 (invite.ts、Q11) / 開発用 (手元だけ。main.local から渡す)。あとでパスキーを並べて足せる
 */
export interface Auth {
  authenticate(
    hello: { devName?: string; token?: string; invite?: string },
    info: ConnInfo,
  ): AuthResult | null;
}

/** 保存の差し口 (S3-03)。中身は同期 (Node の SQLite も Durable Object の SQLite も同期で使える) */
export interface Store {
  getMeta(key: string): string | undefined;
  setMeta(key: string, value: string): void;
  /** 写し (kind = day: いまの 1 つ / full: まるごと)。data は codec.ts の形 */
  putSnapshot(s: SnapshotRow): void;
  /** kind の写しのうち、刻みの大きい順 */
  listSnapshots(kind: SnapshotKind): SnapshotHead[];
  getSnapshot(id: number): SnapshotRow | undefined;
  deleteSnapshot(id: number): void;
  /** 命令の記録 */
  putCommand(c: CommandRow): void;
  /** tick 以上の命令 (通し番号の順) */
  commandsFrom(tick: number): CommandRow[];
  /** tick より前の命令を消す */
  deleteCommandsBefore(tick: number): void;
  /** tick 以上の命令を消す (管理する人が写しから戻したとき) */
  deleteCommandsFrom(tick: number): void;
  /** 遊ぶ人 → 国 */
  getPlayers(): PlayerRow[];
  putPlayer(p: PlayerRow): void;
  /** サーバーの出来事 (通信途絶・作り直しの失敗など。sim の世界の記録とは別) */
  putServerLog(e: ServerLogRow): void;
  serverLog(): ServerLogRow[];
  /** 朝刊の号・国境の差分 (S3-11・S3-13)。(kind, nation, key) で 1 つ (同じなら書きかえ) */
  putArchive(a: ArchiveRow): void;
  /** kind・nation の key が from〜to (両方含む) の物を key の順に */
  listArchive(kind: string, nation: number, from: number, to: number): ArchiveRow[];
  /**
   * 世界を作り直す (管理する人の resetWorld): 写し・命令・遊ぶ人・朝刊と国境の記録・meta を消す。
   * keepMeta の meta とサーバーの出来事 (server_log) は残す
   */
  resetAll(keepMeta: string[]): void;
  /** いくつかの書き込みをまとめて 1 回に (途中で落ちても半分だけ書かれない) */
  transaction(fn: () => void): void;
  close(): void;
}

export type SnapshotKind = 'day' | 'full';
export type SnapshotHead = { id: number; kind: SnapshotKind; tick: number; hash: string; createdAt: number };
export type SnapshotRow = SnapshotHead & { data: Uint8Array };
export type CommandRow = {
  /** サーバーの通し番号 (届いた順。sim の seq にもこれを渡す) */
  seq: number;
  /** 当てる刻み */
  tick: number;
  country: number;
  player: string;
  /** sim の Command を JSON にしたもの */
  cmd: string;
  /** サーバーが出した命令 ('server') / 管理する人の命令 ('admin')。遊ぶ人の命令はなし (sim の CommandEnvelope.role) */
  role?: 'server' | 'admin';
  receivedAt: number;
};
export type PlayerRow = { name: string; country: number; createdAt: number; lastSeenAt: number };
export type ServerLogRow = { at: number; tick: number; kind: string; text: string };
/**
 * kind: 'edition' (朝刊の号の JSON、nation = 国、key = 号の終わりの刻み) / 'owners' (その日の国境の差分 encodeDiff、nation 0、key = 日) /
 * 'ownersBase' (30 日ごとの持ち主の写し Uint16 を gzip、nation 0、key = 日)
 */
export type ArchiveRow = { kind: string; nation: number; key: number; data: Uint8Array };
