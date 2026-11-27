// 本物の入り方 (Q11 ユーザーの決定、11/12 23:4x): 招待リンク + 端末の鍵。サーバー部
// - 管理する人が人ごとに管理用の名前を付けて招待を作る (1 回きり・期限つき、既定 7 日。取り消せる)
// - 招待を開いた端末に長い秘密の鍵 (乱数 256 ビット) を渡す。保存するのは鍵のハッシュ (SHA-256) だけ
// - 入っている端末から「端末を足すリンク」(1 回きり・15 分)
// - 合言葉は預からない。外のサービスもお金も使わない。入り方は Auth の差し口なので、あとでパスキーを並べて足せる
// 置き場所に左右されない (Node の部品を使わない。乱数は globalThis.crypto.getRandomValues)
import type { Auth, Clock, ConnInfo, Store } from './ports';
import { sha256Hex } from './sha256';

export const INVITE_DAYS_DEFAULT = 7;
export const INVITE_DAYS_MAX = 30;
/** 端末を足すリンクの期限 */
export const ADD_DEVICE_MS = 15 * 60 * 1000;
/** 1 人の端末の上限 */
export const MAX_DEVICES = 10;
/** 使われていないリンクの上限 (世界全体) */
export const MAX_LINKS = 100;
/** 鍵の長さ (バイト)。256 ビット */
export const KEY_BYTES = 32;
const DAY_MS = 24 * 3600 * 1000;

export type Device = {
  id: string;
  hash: string;
  addedAt: number;
  lastSeenAt: number;
  via: 'invite' | 'addDevice';
};
export type Person = {
  id: string;
  /** 管理用の名前 (管理する人だけが変えられる) */
  label: string;
  admin?: boolean;
  createdAt: number;
  lastSeenAt: number;
  devices: Device[];
};
export type Link = {
  id: string;
  hash: string;
  kind: 'invite' | 'addDevice';
  /** この人の端末になる (新しい人への招待は、使ったときに人を作る) */
  person?: string;
  /** 新しい人への招待: 管理用の名前 */
  label?: string;
  /** 最初の管理する人の招待 (起動の設定から) */
  admin?: boolean;
  createdAt: number;
  expiresAt: number;
  by: string;
};
type Accounts = { people: Person[]; links: Link[]; next: number; adminNonce?: string };

/** 管理の一覧の 1 人 (ハッシュは出さない) */
export type PersonView = {
  id: string;
  player: string;
  label: string;
  admin: boolean;
  createdAt: number;
  lastSeenAt: number;
  devices: { id: string; addedAt: number; lastSeenAt: number; via: Device['via'] }[];
};
export type LinkView = Omit<Link, 'hash'>;
/** 作ったリンク (鍵はこのときだけ返す。サーバーは持たない) */
export type NewLink = LinkView & { token: string };

export type Random = (n: number) => Uint8Array;
const webRandom: Random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function base64url(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    const len = Math.min(3, b.length - i);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (len > 1) s += B64[(n >> 6) & 63];
    if (len > 2) s += B64[n & 63];
  }
  return s;
}
const TOKEN = /^(key|inv|add)_[A-Za-z0-9_-]{43}$/;

/** 管理用の名前: 1〜16 文字、空白だけはだめ、制御文字なし */
export function cleanLabel(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.normalize('NFC').trim();
  if (!t || [...t].length > 16) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

/** 遊ぶ人の名前 (命令の記録・国の持ち主に使う。管理用の名前を変えても変わらない) */
export const playerOf = (personId: string) => `p:${personId}`;

export class InviteAuth implements Auth {
  private data: Accounts;
  private readonly random: Random;
  constructor(private readonly o: { store: Store; clock: Clock; random?: Random }) {
    this.random = o.random ?? webRandom;
    const raw = o.store.getMeta('accounts');
    this.data = raw ? (JSON.parse(raw) as Accounts) : { people: [], links: [], next: 1 };
  }

  private save(): void {
    this.o.store.setMeta('accounts', JSON.stringify(this.data));
  }
  private newId(prefix: string): string {
    return `${prefix}${this.data.next++}`;
  }
  private newToken(kind: 'key' | 'inv' | 'add'): { token: string; hash: string } {
    const token = `${kind}_${base64url(this.random(KEY_BYTES))}`;
    return { token, hash: sha256Hex(token) };
  }
  /** 期限の切れたリンクを捨てる */
  private prune(now: number): void {
    const before = this.data.links.length;
    this.data.links = this.data.links.filter((l) => l.expiresAt > now);
    if (this.data.links.length !== before) this.save();
  }
  private person(id: string): Person | undefined {
    return this.data.people.find((p) => p.id === id);
  }
  private personOf(player: string | undefined): Person | undefined {
    return player?.startsWith('p:') ? this.person(player.slice(2)) : undefined;
  }

  /**
   * hello を見る。token = 端末の鍵、invite = 招待か端末を足すリンクの鍵。どちらもなければ null (ほかの入り方へ回す)。
   * 招待で入ったときは、新しい端末の鍵 deviceKey を返す (画面はこれを端末に残し、次から token で入る)
   */
  authenticate(
    hello: { devName?: string; token?: string; invite?: string },
    info: ConnInfo,
  ): { player: string; device: string; deviceKey?: string } | { reject: string } | null {
    void info;
    const now = this.o.clock.now();
    if (typeof hello.invite === 'string' && hello.invite) return this.redeem(hello.invite, now);
    if (typeof hello.token !== 'string' || !hello.token) return null;
    if (!TOKEN.test(hello.token) || !hello.token.startsWith('key_')) return { reject: '端末の鍵が読めない' };
    const hash = sha256Hex(hello.token);
    for (const p of this.data.people)
      for (const d of p.devices)
        if (d.hash === hash) {
          d.lastSeenAt = now;
          p.lastSeenAt = now;
          this.save();
          return { player: playerOf(p.id), device: d.id };
        }
    return { reject: 'この端末の鍵は使えない (外された)' };
  }

  private redeem(
    token: string,
    now: number,
  ): { player: string; device: string; deviceKey: string } | { reject: string } {
    const bad = { reject: 'このリンクは使えない (使用済み・期限切れ・取り消し)' };
    if (!TOKEN.test(token) || token.startsWith('key_')) return bad;
    this.prune(now);
    const hash = sha256Hex(token);
    const link = this.data.links.find((l) => l.hash === hash);
    if (!link) return bad;
    let p = link.person ? this.person(link.person) : undefined;
    if (link.person && !p) return bad;
    if (p && p.devices.length >= MAX_DEVICES) return { reject: `端末は 1 人 ${MAX_DEVICES} 台まで` };
    this.data.links = this.data.links.filter((l) => l !== link); // 1 回きり
    if (!p) {
      p = {
        id: this.newId('u'),
        label: this.uniqueLabel(link.label ?? '名前なし'),
        createdAt: now,
        lastSeenAt: now,
        devices: [],
      };
      if (link.admin) p.admin = true;
      this.data.people.push(p);
    }
    const key = this.newToken('key');
    const d: Device = {
      id: this.newId('d'),
      hash: key.hash,
      addedAt: now,
      lastSeenAt: now,
      via: link.kind,
    };
    p.devices.push(d);
    p.lastSeenAt = now;
    this.save();
    return { player: playerOf(p.id), device: d.id, deviceKey: key.token };
  }

  private uniqueLabel(label: string, except?: string): string {
    const used = new Set(this.data.people.filter((p) => p.id !== except).map((p) => p.label));
    if (!used.has(label)) return label;
    for (let i = 2; ; i++) if (!used.has(`${label}${i}`)) return `${label}${i}`;
  }

  /** 世界を作り直したとき: 管理する人だけ (端末の鍵ごと) 残し、ほかの人と使われていないリンクは消す */
  keepAdminsOnly(): void {
    this.data.people = this.data.people.filter((p) => p.admin);
    this.data.links = [];
    this.save();
  }

  isAdmin(player: string | undefined): boolean {
    return !!this.personOf(player)?.admin;
  }
  labelOf(player: string): string | undefined {
    return this.personOf(player)?.label;
  }
  /** この入り方の人か (端末を足せる) */
  has(player: string | undefined): boolean {
    return !!this.personOf(player);
  }

  /**
   * 最初の管理する人 (起動の設定)。管理する人がまだいない、または端末が 1 台もないときだけ、その人への招待を作って返す
   * (起動した人だけが見る。前に作った使っていない招待は取り消す)
   */
  /**
   * 管理する人の最初の招待。nonce を渡すと (Cloudflare の DO)、まだ使われていない招待が残っていて nonce が前と同じなら作り直さない
   * (DO は寝て起きるたびにここを通るので、毎回作り直すと渡したリンクが使えなくなる)。nonce を変えて置き直すと作り直す。
   * nonce なし (手元の Node) は前のとおり、起動のたびに作り直す
   */
  ensureAdmin(label: string, nonce?: string): NewLink | null {
    const name = cleanLabel(label);
    if (!name) throw new Error('管理する人の名前を 1〜16 文字で');
    const now = this.o.clock.now();
    this.prune(now);
    const admin = this.data.people.find((p) => p.admin);
    if (admin && admin.devices.length) return null;
    const isAdminLink = (l: Link) => l.kind === 'invite' && (l.admin || (admin && l.person === admin.id));
    if (nonce !== undefined && this.data.adminNonce === nonce && this.data.links.some(isAdminLink))
      return null;
    this.data.links = this.data.links.filter((l) => !isAdminLink(l));
    if (nonce !== undefined) this.data.adminNonce = nonce;
    return this.makeLink(now, 'invite', 'server', {
      ...(admin ? { person: admin.id } : { label: name, admin: true }),
      expiresAt: now + INVITE_DAYS_DEFAULT * DAY_MS,
    });
  }

  private makeLink(
    now: number,
    kind: Link['kind'],
    by: string,
    o: { person?: string; label?: string; admin?: boolean; expiresAt: number },
  ): NewLink {
    const t = this.newToken(kind === 'invite' ? 'inv' : 'add');
    const link: Link = { id: this.newId('l'), hash: t.hash, kind, createdAt: now, by, ...o };
    this.data.links.push(link);
    this.save();
    const { hash: _h, ...view } = link;
    void _h;
    return { ...view, token: t.token };
  }

  /** 招待を作る (管理する人)。person を渡すと、その人の端末を足す招待 (端末をみな失ったとき) */
  createInvite(by: string, o: { label?: unknown; person?: unknown; days?: unknown }): NewLink | string {
    const now = this.o.clock.now();
    this.prune(now);
    if (this.data.links.length >= MAX_LINKS)
      return `使っていないリンクが ${MAX_LINKS} 本ある (取り消してから)`;
    const days = o.days === undefined ? INVITE_DAYS_DEFAULT : Number(o.days);
    if (!(Number.isInteger(days) && days >= 1 && days <= INVITE_DAYS_MAX))
      return `期限は 1〜${INVITE_DAYS_MAX} 日`;
    const expiresAt = now + days * DAY_MS;
    if (o.person !== undefined) {
      const p = this.person(String(o.person));
      if (!p) return 'その人はいない';
      return this.makeLink(now, 'invite', by, { person: p.id, expiresAt });
    }
    const label = cleanLabel(o.label);
    if (!label) return '管理用の名前を 1〜16 文字で';
    if (this.data.people.some((p) => p.label === label) || this.data.links.some((l) => l.label === label))
      return 'その名前はもう使っている';
    return this.makeLink(now, 'invite', by, { label, expiresAt });
  }

  /** 入っている端末から「端末を足すリンク」(1 回きり・15 分) */
  addDeviceLink(player: string): NewLink | string {
    const p = this.personOf(player);
    if (!p) return 'この入り方では端末を足せない';
    if (p.devices.length >= MAX_DEVICES) return `端末は 1 人 ${MAX_DEVICES} 台まで`;
    const now = this.o.clock.now();
    this.prune(now);
    // 同じ人の前の「端末を足すリンク」は取り消す (使えるのはいつも 1 本)
    this.data.links = this.data.links.filter((l) => !(l.kind === 'addDevice' && l.person === p.id));
    return this.makeLink(now, 'addDevice', player, { person: p.id, expiresAt: now + ADD_DEVICE_MS });
  }

  cancelLink(id: unknown): string | null {
    const n = this.data.links.length;
    this.data.links = this.data.links.filter((l) => l.id !== id);
    if (this.data.links.length === n) return 'そのリンクはない';
    this.save();
    return null;
  }

  /** 端末を外す (その鍵ではもう入れない) */
  removeDevice(person: unknown, device: unknown): string | null {
    const p = this.person(String(person));
    if (!p) return 'その人はいない';
    const n = p.devices.length;
    p.devices = p.devices.filter((d) => d.id !== device);
    if (p.devices.length === n) return 'その端末はない';
    this.save();
    return null;
  }

  /** 人ごと外す (端末も招待も)。国は残る (つないでこないので留守と同じ) */
  removePerson(person: unknown, by: string): string | null {
    const p = this.person(String(person));
    if (!p) return 'その人はいない';
    if (playerOf(p.id) === by) return '自分は外せない';
    this.data.people = this.data.people.filter((x) => x !== p);
    this.data.links = this.data.links.filter((l) => l.person !== p.id);
    this.save();
    return null;
  }

  rename(person: unknown, label: unknown): string | null {
    const p = this.person(String(person));
    if (!p) return 'その人はいない';
    const name = cleanLabel(label);
    if (!name) return '管理用の名前を 1〜16 文字で';
    if (this.data.people.some((x) => x !== p && x.label === name)) return 'その名前はもう使っている';
    p.label = name;
    this.save();
    return null;
  }

  people(): PersonView[] {
    return this.data.people.map((p) => ({
      id: p.id,
      player: playerOf(p.id),
      label: p.label,
      admin: !!p.admin,
      createdAt: p.createdAt,
      lastSeenAt: p.lastSeenAt,
      devices: p.devices.map((d) => ({ id: d.id, addedAt: d.addedAt, lastSeenAt: d.lastSeenAt, via: d.via })),
    }));
  }

  /** 使われていないリンク (鍵もハッシュも出さない) */
  links(): LinkView[] {
    this.prune(this.o.clock.now());
    return this.data.links.map(({ hash: _h, ...v }) => (void _h, v));
  }
}
