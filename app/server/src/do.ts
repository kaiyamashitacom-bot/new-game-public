// Cloudflare の Durable Object (Q10。世界は 1 つ = DO 1 つ)。サーバー部
// - 保存は DO の SQLite (store.do.ts)、写しは自前のバイト列 + CompressionStream (codec.web.ts)
// - WebSocket は寝る形の API (ctx.acceptWebSocket)。だれかつないでいる間は setTimeout で刻み、だれもいない間は DO のアラーム
// - 起動のときの作り直しは 30 秒の中に: いまの写しから読み (replayLimit)、写しは先に解いておく (warmForOpen)
// - 開発用のログインは入れない (入り方は招待リンク + 端末の鍵だけ)。Node の部品を使わない
import { generateWorldFromData } from '@game/worldgen';
import { prepareWorld } from '@game/sim';
import mapGz from '../../packages/data/world/map.bin.gz';
import { gunzipAsync, webCodec } from './codec.web';
import { InviteAuth } from './invite';
import { WebPush } from './push';
import type { Alarm, Clock } from './ports';
import { WorldRoom } from './room';
import { DoStore, type DoStorageLike } from './store.do';
import { IDLE_WAKE_MS } from './clock';

/** DO の ctx の使う所だけ */
export interface DoState {
  storage: DoStorageLike & { setAlarm(at: number): unknown; deleteAlarm(): unknown; deleteAll(): unknown };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: CfWebSocket): void;
  getWebSockets(): CfWebSocket[];
  /** DO を作り直す (Cloudflare の ctx.abort。毎日の作り直し 11/19) */
  abort?(reason?: string): void;
}
export type WorldEnv = {
  /** 最初の管理する人の名前 (端末がまだないとき、招待をログに出す。wrangler tail で見る) */
  ADMIN_LABEL?: string;
  /** 変えて置き直すと、管理する人の最初の招待を作り直す (使われていない間だけ) */
  ADMIN_INVITE?: string;
  /** 世界の種 (はじめて作るときだけ) */
  SEED?: string;
  /**
   * 世界の作り直しの番号 (ユーザーの決定 11/13 00:3x)。保存してある番号より大きい番号で起きたら、保存を全部消して
   * (世界・命令・写し・アカウント・通知の購読・アラーム) 新しい世界を作る。元には戻せない
   */
  WORLD_RESET?: string;
  /** ブラウザ通知の VAPID の sub (画面を置く所の https の URL)。なければ ALLOWED_ORIGINS の 1 つ目 */
  VAPID_SUBJECT?: string;
  ALLOWED_ORIGINS?: string;
};

/**
 * 起動のとき、まるごとの写しからやり直す刻みの上限 (これより離れていればいまの写しを使う)。
 * 11/16: 世界が育って 1 刻みが重くなり、600 では 425 刻みのやり直しだけで DO の計算時間の上限 (30 秒) を越え、
 * 起動できなくなった。いまの写しがまるごとより新しければ、いつもいまの写し (指紋を確かめて) を使う
 */
export const DO_REPLAY_LIMIT = 0;
/** 保存の meta: いまの世界の作り直しの番号 */
export const RESET_KEY = 'worldReset';
/** setTimeout で刻むのは、この先までの予定だけ (先の予定は DO のアラーム) */
const TIMER_WITHIN_MS = 60_000;

const clock: Clock = { now: () => Date.now() };

export class WorldDO {
  room!: WorldRoom;
  store!: DoStore;
  private handlers = new Map<CfWebSocket, { onMessage(text: string): void; onClose(): void }>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private alarmAt = 0;
  /** 解いた地図 (新しい世界を作るときだけ。作ったら捨てる) */
  private map: Uint8Array | undefined;
  private async loadMap(): Promise<void> {
    this.map ??= await gunzipAsync(new Uint8Array(mapGz));
  }
  /** 起動にかかった時間 (ミリ秒。/health で見る) */
  startMs = 0;
  /** 画面と同じ出どころ (はじめてつないできた要求から。通知の VAPID の sub に使う) */
  private origin = '';

  constructor(
    private readonly ctx: DoState,
    private readonly env: WorldEnv,
  ) {
    void ctx.blockConcurrencyWhile(() => this.start());
  }

  private readonly alarmPort: Alarm = {
    set: (at, fn) => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
      const now = Date.now();
      if (this.handlers.size > 0 && at - now <= TIMER_WITHIN_MS) {
        this.timer = setTimeout(fn, Math.max(0, at - now));
        // 落ちたときの備え: アラームも先に 1 つ置く (書くのは数分に 1 回)
        if (this.alarmAt < now + IDLE_WAKE_MS / 2) this.setAlarm(now + IDLE_WAKE_MS);
      } else this.setAlarm(at);
    },
    clear: () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
      this.alarmAt = 0;
      void this.ctx.storage.deleteAlarm();
    },
  };
  private setAlarm(at: number) {
    if (at === this.alarmAt) return;
    this.alarmAt = at;
    void this.ctx.storage.setAlarm(at);
  }

  async start(): Promise<void> {
    const t0 = Date.now();
    this.store = new DoStore(this.ctx.storage);
    const reset = await this.checkReset();
    if (reset) this.store = new DoStore(this.ctx.storage); // 消したあとの空の保存 (表を作り直す)
    await this.store.warmForOpen();
    if (!this.store.getMeta('clock')) await this.loadMap();
    const accounts = new InviteAuth({ store: this.store, clock });
    this.room = new WorldRoom({
      codec: webCodec,
      clock,
      alarm: this.alarmPort,
      store: this.store,
      accounts,
      push: new WebPush({
        store: this.store,
        clock,
        subject: () =>
          this.env.VAPID_SUBJECT ||
          (this.env.ALLOWED_ORIGINS ?? '').split(',')[0].trim() ||
          this.origin ||
          'https://stormring.invalid',
        fetch: (url, init) => fetch(url, { ...init, body: init.body as BodyInit }),
        log: (t) => console.log(t),
      }),
      away: true,
      replayLimit: DO_REPLAY_LIMIT,
      seed: Number(this.env.SEED ?? '1'),
      makeWorld: (seed) => {
        if (!this.map) throw new Error('地図がない (先に loadMap)');
        const w = generateWorldFromData(this.map, seed);
        prepareWorld(w);
        return w;
      },
      log: (t) => console.log(t),
      // 世界の拡張 (帯を足す) はなくした (ユーザーの決定 11/16 22:2x)。grow を渡さない
    });
    this.room.open();
    this.map = undefined;
    this.store.clearWarm();
    if (this.env.ADMIN_LABEL) {
      const first = accounts.ensureAdmin(this.env.ADMIN_LABEL, this.env.ADMIN_INVITE || '1');
      if (first) console.log(`管理する人「${this.env.ADMIN_LABEL}」への招待: #invite=${first.token}`);
    }
    // 寝ていた間のつなぎ (前の DO の物) は、つなぎ直してもらう (画面は端末の鍵でまた入る)
    for (const ws of this.ctx.getWebSockets()) if (!this.handlers.has(ws)) ws.close(4002, 'reconnect');
    if (reset) {
      this.store.setMeta(RESET_KEY, reset);
      console.log(`世界を作り直した (WORLD_RESET=${reset})`);
    }
    this.startMs = Date.now() - t0;
    console.log(`起動 ${this.startMs} ms (刻み ${this.room.world.tick})`);
  }

  /**
   * 作り直しの番号を見る。消したら新しい番号を返す (保存は起動のあとで書く)。消さないときは null。
   * - 保存に番号がない (今までの世界・まっさらな世界): 消さずに、いまの番号を書くだけ
   * - 保存の番号より大きい: 全部消す。同じか小さい (寝て起きた・置き直した直後の古い版): 消さない
   */
  private async checkReset(): Promise<string | null> {
    const want = (this.env.WORLD_RESET ?? '').trim();
    if (!want) return null;
    const had = this.store.getMeta(RESET_KEY);
    if (had === undefined) {
      this.store.setMeta(RESET_KEY, want);
      return null;
    }
    if (!(Number(want) > Number(had))) return null;
    console.log(`世界を消す (WORLD_RESET ${had} → ${want})`);
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    this.alarmAt = 0;
    return want;
  }

  async fetch(req: Request): Promise<Response> {
    // 毎日の作り直し (11/19 ユーザー「毎日午前10時にサーバーを再起動させる」)。Worker の決まった時刻 (wrangler.toml の
    // [triggers] crons) からだけ来る (外からの /restart は Worker が画面のファイルへ回すので、ここには届かない)
    if (new URL(req.url).pathname === '/restart') return this.restart();
    this.origin ||= new URL(req.url).origin;
    if (req.headers.get('upgrade') !== 'websocket') {
      const r = this.room;
      const sql = new URL(req.url).searchParams.has('sql') ? this.store.sqlStats() : undefined;
      return new Response(
        JSON.stringify({
          tick: r.world.tick,
          sessions: r.sessionCount,
          halted: r.halted,
          startMs: this.startMs,
          ...(sql ? { sql } : {}),
        }),
        { headers: { 'content-type': 'application/json; charset=utf-8' } },
      );
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const h = this.room.connect(
      {
        // 閉じたあとの send・close は投げる (DO が落ちて書きかけが消える) ので、黙って捨てる
        send: (f) => {
          try {
            server.send(f);
          } catch {
            /* 閉じたつなぎ */
          }
        },
        close: (c, r) => {
          try {
            server.close(c, r);
          } catch {
            /* もう閉じている */
          }
        },
      },
      { remoteAddress: req.headers.get('cf-connecting-ip') ?? '' },
    );
    this.handlers.set(server, h);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: CfWebSocket, msg: string | ArrayBuffer): Promise<void> {
    const h = this.handlers.get(ws);
    if (!h) return ws.close(4002, 'reconnect');
    const text = typeof msg === 'string' ? msg : new TextDecoder().decode(msg);
    // 写しから戻す (管理する人): 圧縮したまるごとの写しを先に解く
    // 世界を作り直す (管理する人): 地図を先に解く (新しい世界を作るのは同期)
    if (text.includes('"resetWorld"')) {
      await this.loadMap();
      h.onMessage(text);
      this.map = undefined;
      return;
    }
    if (text.includes('"restore"')) {
      try {
        const m = JSON.parse(text) as { type?: string; op?: string; id?: number };
        if (m.type === 'admin' && m.op === 'restore') await this.store.warm([Number(m.id)]);
      } catch {
        // 読めない知らせは room が答える
      }
    }
    h.onMessage(text);
    this.store.clearWarm();
  }

  async webSocketClose(ws: CfWebSocket): Promise<void> {
    this.handlers.get(ws)?.onClose();
    this.handlers.delete(ws);
  }
  async webSocketError(ws: CfWebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }

  /**
   * いまの写しを書いてつないでいる人を閉じ (画面は 2 秒あとに自分でつなぎ直す)、1 秒あとのアラームを置いてから DO を作り直す。
   * 起き直すと写しから読み直して続きを動かす (だれもつながなくても、アラームで起きる)
   */
  async restart(): Promise<Response> {
    const tick = this.room.world.tick;
    console.log(`[room] 毎日の作り直し: 刻み ${tick}`);
    this.room.close();
    await this.store.idle();
    this.alarmAt = Date.now() + 1000;
    await this.ctx.storage.setAlarm(this.alarmAt);
    if (this.ctx.abort) setTimeout(() => this.ctx.abort!('毎日の作り直し'), 0);
    return new Response(JSON.stringify({ restarted: tick }), {
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  /** DO のアラーム: 予定の時刻に起きる */
  async alarm(): Promise<void> {
    this.alarmAt = 0;
    this.room.wake();
  }
}
