// 手元のサーバーとの窓口 (段階 3a、STAGE3 S3-04・app/server/PROTOCOL.md)。SimClient と同じ send / on の形なので、
// 画面のほかの所は Worker かサーバーかを知らなくてよい。違い (PROTOCOL 4 章) はここで埋める:
//   - 命令に番号を付ける。速さ・セーブ・新しい世界・開発用は送らない (サーバーには無い)
//   - countries の isPlayer は「人が遊んでいる国」なので、自分の国 (welcome の country) だけを true に直す
//   - 自分の国があるときの map は「続きから」(reason 'load')、ないときは建国 ('new') として渡す
//   - infra の wall・tracePlan はサーバーが答える (18:3x から)。古いサーバーで wall が無ければ 0。shade は無い (地図は 8 の明るさ)
//   - 管理する人か: welcome のたびに admin status を聞く。adminState が来たら管理する人、「管理する人だけ」の error なら違う (その error は画面に出さない)
//   - 5 秒ごとに ping、1 秒を超えたら遅い、切れたら 2 秒あとに lastTick でつなぎ直す (つながりの印 S3-16)
import { decodeFrame } from '@game/server/wire';
import { applyDiff, dateOf, decodeDiff } from '@game/sim';
import type { FromWorker, ToWorker } from '../worker/protocol';
import { dropKey, loadKey, saveKey } from './deviceKey';
import { buildingPlan, type HexCheck } from '../ui/buildPlan';

/** まとめて送る命令の速さ (サーバーの上限 1 秒 20・1 刻み 40 に当たらないよう 1 秒 7 つ) */
const BATCH_PER_SEC = 7;

type Listener = (m: FromWorker) => void;
/** サーバーの REJECT.notAdmin (app/server/src/protocol.ts) */
const NOT_ADMIN = '管理する人だけ';
export type NetState = {
  state: 'connecting' | 'ok' | 'slow' | 'down' | 'stopped';
  rttMs?: number;
  player?: string;
  country?: number;
  reason?: string;
  /** 入れない: none = 鍵も招待もない / rejected = サーバーが断った (鍵が外された・招待が使用済みなど)。つなぎ直さない */
  auth?: 'none' | 'rejected';
};

/** 入り方 (Q11): invite = 招待か端末を足すリンクの鍵 / devName = 開発用のログイン (手元だけ)。端末の鍵は deviceKey.ts から読む */
export type ServerAuth = { invite?: string; devName?: string; wait?: boolean };

/** サーバーに送れる「聞くだけ」の知らせ (Worker と同じ形) */
const PASS = new Set(['chat', 'army', 'diplo', 'diploCheck', 'aidRoute', 'push', 'device', 'admin', 'giftCreate', 'giftList', 'giftRevoke', 'research', 'market', 'designPreview', 'refitOptions', 'wmdCheck', 'tracePlan', 'view', 'foundCheck', 'foundColors', 'takeOverCandidates', 'warCheck', 'countryStats', 'overlay', 'buildCheck', 'prodCheck', 'buildPreview', 'battleInfo']);

export class ServerClient {
  readonly mode = 'server' as const;
  private ws?: WebSocket;
  private listeners = new Set<Listener>();
  private netListeners = new Set<(s: NetState) => void>();
  private seq = 0;
  private lastTick = -1;
  private country = 0;
  private queue: Promise<void> = Promise.resolve();
  private pingTimer = 0;
  private pongWait = 0;
  private closed = false;
  private outbox: string[] = [];
  private hist: { world: never[]; nation: never[] } = { world: [], nation: [] };
  /** サーバーは留守の状態を最初の留守の命令まで送らない (検証部 H1)。届くまでは空の形を画面へ渡す (Worker の sendAway と同じ) */
  private gotAway = false;
  /** 管理する人かを聞いている (welcome のあとの admin status の答え待ち) */
  private adminProbe = false;
  /** 入り方: 端末の鍵 (読んだら)・招待 (使うまで)・つなぐ前の断りの文 */
  private token?: string;
  private keyRead = false;
  private invite?: string;
  private devName?: string;
  private usedToken = false;
  private authError = '';
  private started = false;
  /** まとめて送る命令の列 (建築のメニュー・道路・鉄道) と、1 マスの建物の見積もり (buildCheck の答えを貯める) */
  private cmdQueue: unknown[] = [];
  private cmdTimer = 0;
  private cmdSent: number[] = [];
  private bplan?: { key: string; raw: number[]; pace: 'rush' | 'normal' | 'slow'; asked: Set<number> };
  private bchecks = new Map<string, HexCheck>();
  private stock: Record<string, number> = {};
  /** 年表の早送り (PROTOCOL 15 章 owners): いまの持ち主・支配の写し (map と ownership から) と、早送りの状態 */
  private liveOwner?: Uint16Array;
  private liveCtrl?: Uint16Array;
  private replay?: { stop: boolean; pause: boolean; day: number };
  net: NetState = { state: 'connecting' };

  constructor(
    private url: string,
    auth: ServerAuth,
  ) {
    this.invite = auth.invite;
    this.devName = auth.devName;
    this.pingTimer = window.setInterval(() => this.ping(), 5000);
    if (!auth.wait) this.start();
  }

  /** 貼られた招待・端末を足すリンクで入り直す (「まだ登録されていない」・断られた画面から) */
  joinWith(token: string): void {
    this.invite = token;
    this.started = true;
    void this.connect();
  }

  /** つなぎ始める (招待の「この端末を登録」を押したあと) */
  start(): void {
    if (this.started) return;
    this.started = true;
    void this.connect();
  }

  private async connect(): Promise<void> {
    if (this.closed) return;
    if (!this.keyRead) {
      this.keyRead = true;
      this.token = (await loadKey(this.url))?.key;
    }
    // 招待が先 (端末を足すリンクを開いた端末は、前の鍵より新しい鍵にする)。アドレスに開発用の ?name= があればそれ (手元で人を替えて試す)、なければ鍵
    const hello = this.invite ? { invite: this.invite } : this.devName ? { devName: this.devName } : this.token ? { token: this.token } : undefined;
    if (!hello) {
      this.setNet({ state: 'down', auth: 'none', reason: '招待のリンクから入ってください' });
      return;
    }
    this.usedToken = 'token' in hello;
    this.authError = '';
    this.setNet({ state: this.net.state === 'down' ? 'down' : 'connecting' });
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', version: 1, lastTick: this.lastTick, ...hello }));
      for (const s of this.outbox.splice(0)) ws.send(s);
    };
    ws.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      // gzip を解くのは非同期なので、届いた順に読む
      this.queue = this.queue.then(async () => {
        try {
          this.receive((await decodeFrame(ev.data)) as Record<string, unknown> & { type: string });
        } catch (e) {
          this.emit({ type: 'error', message: `サーバーの知らせを読めない: ${e instanceof Error ? e.message : String(e)}` });
        }
      });
    };
    ws.onclose = (ev) => {
      if (this.closed) return;
      if (ev.code === 4001 || ev.code === 4000) {
        // 入れない (鍵が外された・招待が使用済み / 期限切れ・版が古い): つなぎ直さない。断られた鍵は消す
        if (ev.code === 4001 && this.usedToken) {
          this.token = undefined;
          void dropKey(this.url);
        }
        this.invite = undefined;
        this.setNet({ state: 'down', auth: 'rejected', reason: this.authError || (ev.code === 4000 ? '画面の版が古い。読み込み直してください' : 'サーバーが入るのを断った') });
        return;
      }
      this.setNet({ state: 'down', reason: 'サーバーとのつながりが切れた。つなぎ直している…' });
      window.setTimeout(() => this.connect(), 2000);
    };
  }

  private ping(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const t = performance.now();
    this.raw({ type: 'ping', t });
    window.clearTimeout(this.pongWait);
    this.pongWait = window.setTimeout(() => this.net.state === 'ok' && this.setNet({ ...this.net, state: 'slow' }), 1000);
  }

  private receive(m: Record<string, unknown> & { type: string }): void {
    switch (m.type) {
      case 'welcome':
        this.country = (m.country as number) ?? 0;
        this.lastTick = m.tick as number;
        this.setNet({ state: 'ok', player: m.player as string, country: this.country });
        this.emit({ type: 'worldSpeed', speed: speedOf(m.msPerTick as number) });
        this.adminProbe = true;
        this.raw({ type: 'admin', op: 'status' });
        if (m.resume && this.country) this.emit({ type: 'player', country: this.country });
        return;
      case 'pong': {
        window.clearTimeout(this.pongWait);
        const rtt = performance.now() - (m.t as number);
        this.setNet({ ...this.net, state: rtt > 1000 ? 'slow' : 'ok', rttMs: Math.round(rtt) });
        return;
      }
      case 'ack':
      case 'reject': // commandResult も同じ時に来る
      case 'serverLog':
        return;
      case 'adminState': {
        this.adminProbe = false;
        this.emit({ type: 'adminState', state: { paused: m.paused, speed: m.speed ?? 1, msPerTick: m.msPerTick ?? 5000, speeds: m.speeds ?? [], growth: m.growth, update: m.update ?? null, snapshots: m.snapshots } as never });
        return;
      }
      case 'speed':
        this.emit({ type: 'worldSpeed', speed: (m.speed as number) ?? speedOf(m.msPerTick as number) });
        return;
      case 'gifts':
        this.emit({ type: 'gifts', codes: (m.codes ?? []) as never });
        return;
      case 'deviceKey': {
        // 招待で入った: この端末の鍵を残し、次から token で入る (鍵はこのときだけ届く)
        const k = { key: m.key as string, player: m.player as string, label: m.label as string, device: m.device as string };
        this.token = k.key;
        this.invite = undefined;
        void saveKey(this.url, k);
        this.emit({ type: 'deviceKey', player: k.player, label: k.label, device: k.device });
        return;
      }
      case 'error':
        if (this.net.state !== 'ok' && this.net.state !== 'slow') this.authError = m.message as string;
        // 通知の送り口がまだないサーバー (「知らない知らせ: push」): 画面には「まだ」とだけ渡す
        if (typeof m.message === 'string' && (m.message.endsWith(': push') || m.message === 'このサーバーは通知を送らない')) {
          this.emit({ type: 'pushKey', key: null });
          return;
        }
        // 外交の画面の形をまだ送らないサーバー (「読めない知らせ: diplo」): 画面は 3 秒待って「まだ」と出す
        if (typeof m.message === 'string' && /: diplo(Check)?$/.test(m.message)) return;
        // 管理する人でない人への status の答え (管理の画面を出さないだけ)
        if (this.adminProbe && m.message === NOT_ADMIN) {
          this.adminProbe = false;
          return;
        }
        break;
      case 'player':
        this.country = m.country as number;
        // 国がまだない (0) ことの知らせは、画面には「建国できた」と取られるので渡さない
        if (!this.country) return;
        break;
      case 'tick':
        this.lastTick = m.tick as number;
        break;
      case 'ownership': {
        const ids = m.chunkIds as number[];
        const own = m.owner as Uint16Array, ctl = m.controller as Uint16Array;
        if (this.liveOwner && this.liveCtrl)
          ids.forEach((id, k) => {
            if ((id + 1) * 1024 > this.liveOwner!.length) return;
            this.liveOwner!.set(own.subarray(k * 625, k * 625 + 625), id * 1024);
            this.liveCtrl!.set(ctl.subarray(k * 625, k * 625 + 625), id * 1024);
          });
        if (this.replay) return; // 早送りのあいだは地図を書きかえない (終わったら写しで戻す)
        break;
      }
      case 'map': {
        const f = m.fields as { owner: Uint16Array; controller: Uint16Array };
        this.liveOwner = f.owner.slice();
        this.liveCtrl = f.controller.slice();
        // 地図の広がり (PROTOCOL 13 章) はそのまま 'grow'。ほかは自分の国の有無で 続きから / 建国
        if (m.reason !== 'grow') m.reason = this.country ? 'load' : 'new';
        m.countries = this.mine(m.countries as { id: number; isPlayer: boolean }[]);
        break;
      }
      case 'countries':
        m.countries = this.mine(m.countries as { id: number; isPlayer: boolean }[]);
        break;
      case 'newspaper':
        // 前に閉じてから時がたったときの朝刊 (PROTOCOL 15 章)。画面は開いて見せる
        this.emit({ type: 'editions', editions: m.editions as never, auto: true });
        return;
      case 'history': {
        const what = m.what as string;
        if (what === 'owners') {
          void this.runReplay(m.owners as { base: { day: number; data: Uint8Array } | null; diffs: { day: number; data: Uint8Array }[]; days: number[] });
          return;
        }
        if (what === 'headline') {
          const h = m.headline as { headline?: string } | null;
          if (this.replay) this.emit({ type: 'replayFrame', day: this.replay.day, date: dayText(this.replay.day), headline: h?.headline, done: false });
          return;
        }
        if (what === 'editions') this.emit({ type: 'editions', editions: (m.editions ?? []) as never });
        else if (what === 'world' || what === 'nation') {
          this.hist[what] = (m.years ?? []) as never[];
          this.emit({ type: 'history', world: this.hist.world as never, nation: this.hist.nation as never });
        }
        return;
      }
      case 'updateNotice':
        this.emit({ type: 'updateNotice', update: (m.update ?? null) as never });
        return;
      case 'awayState':
        this.gotAway = true;
        break;
      case 'buildOptions': {
        // 建築のメニューの見積もりのために聞いたマス: 貯めて、画面 (マスのパネル) には渡さない
        const hex = m.hex as number;
        const b = this.bplan;
        if (b && b.asked.has(hex)) {
          b.asked.delete(hex);
          const opts = [...((m.buildings ?? []) as (HexCheck & { key: string })[]), ...((m.forts ?? []) as (HexCheck & { key: string })[])];
          for (const o of opts)
            this.bchecks.set(`${o.key}:${hex}`, { ok: o.ok, reason: o.reason, cost: o.cost, days: o.days });
          this.emitBuildingPlan();
          return;
        }
        break;
      }
      case 'ledger': {
        const res = (m.ledger as { res?: Record<string, { stock: number }> }).res;
        if (res) this.stock = Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.stock]));
      }
        if (!this.gotAway && this.country) {
          this.gotAway = true;
          this.emit({ type: 'awayState', nation: this.country, state: { away: false, armies: [], nextArmyId: 1, unitOrders: {}, policy: 'defend', autoReply: [], fellBack: [], report: [] } as never });
        }
        break;
      case 'infra':
        if (!m.wall) m.wall = new Uint8Array((m.chunkIds as number[]).length * 625);
        break;
    }
    this.emit(m as unknown as FromWorker);
  }

  /** isPlayer を「自分の国」だけに */
  private mine<T extends { id: number; isPlayer: boolean }>(list: T[]): T[] {
    return list.map((c) => ({ ...c, isPlayer: c.id === this.country }));
  }

  private emit(m: FromWorker): void {
    for (const l of this.listeners) l(m);
  }

  private setNet(s: NetState): void {
    this.net = s;
    for (const l of this.netListeners) l(s);
  }

  private raw(o: unknown): void {
    const s = JSON.stringify(o);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else this.outbox.push(s);
  }

  send(m: ToWorker): void {
    if (m.type === 'command') {
      this.raw({ type: 'command', id: ++this.seq, cmd: m.cmd, ...(m.country !== undefined ? { country: m.country } : {}) });
      return;
    }
    if (m.type === 'traceBuild') {
      // サーバーに traceBuild は無いので命令にする (並びはサーバーの tracePlan の答えで、となりどうし)
      const mode = m.mode;
      if (typeof mode === 'string') {
        for (let k = 0; k + 1 < m.hexes.length; k++) {
          const a = m.hexes[k], b = m.hexes[k + 1];
          const cmd = mode === 'railRaze' ? { kind: 'destroyEdge', hexA: a, hexB: b } : mode === 'railFix' ? { kind: 'repairEdge', hexA: a, hexB: b } : { kind: 'buildEdge', hexA: a, hexB: b, edge: mode, pace: m.pace };
          this.queueCmd(cmd);
        }
      } else if ('fort' in mode) this.raw({ type: 'command', id: ++this.seq, cmd: { kind: 'buildMany', fort: mode.fort, hexes: m.hexes, pace: m.pace } });
      else if ('building' in mode) {
        // 1 マスの建物: 置けるマスだけ build を 1 つずつ (少しずつ送る。中身のまとめの命令が来たら 1 つにする)
        for (const h of [...new Set(m.hexes)]) if (this.bchecks.get(`${mode.building}:${h}`)?.ok !== false) this.queueCmd({ kind: 'build', hex: h, building: mode.building, pace: m.pace });
      } else {
        // 留守の指示の線 (60 マスまで)
        const line = m.hexes.slice(0, 60);
        const target = mode.army !== undefined ? { army: mode.army } : { unit: mode.unit };
        this.raw({ type: 'command', id: ++this.seq, cmd: { kind: 'setAwayOrder', ...target, order: mode.line === 'holdLine' ? { kind: 'holdLine', line } : { kind: 'fallback', line } } });
      }
      return;
    }
    if (m.type === 'tracePlan' && typeof m.mode === 'object' && 'building' in m.mode) {
      // 1 マスの建物の見積もりはサーバーに無いので、まだ聞いていないマスだけ buildCheck を聞いて足し合わせる
      const key = m.mode.building;
      if (m.hexes.length <= 1) this.bchecks.clear(); // なぞり始め: 前の答えは古いかもしれないので聞き直す
      const asked = this.bplan?.key === key ? this.bplan.asked : new Set<number>();
      this.bplan = { key, raw: m.hexes, pace: m.pace, asked };
      for (const h of new Set(m.hexes))
        if (!this.bchecks.has(`${key}:${h}`) && !asked.has(h)) {
          asked.add(h);
          this.raw({ type: 'buildCheck', hex: h });
        }
      queueMicrotask(() => this.emitBuildingPlan());
      return;
    }
    if (m.type === 'tracePlan' && typeof m.mode === 'object' && 'line' in m.mode) {
      // 留守の線の見積もりはない (サーバーは命令のときに確かめる)
      const hexes = m.hexes.slice(0, 60);
      queueMicrotask(() => this.emit({ type: 'tracePlan', mode: m.mode, hexes, ok: hexes.length > 0, bad: [], cost: {}, days: 0, count: hexes.length }));
      return;
    }
    if (m.type === 'redeem') {
      // ギフトコードを使う (答えは ack か reject と commandResult kind redeemGift)
      this.raw({ type: 'redeem', id: ++this.seq, code: m.code });
      return;
    }
    if (m.type === 'newspaper') {
      // 保存した自国の号の新しい方 (サーバーが作って持っている)
      this.raw({ type: 'history', what: 'editions' });
      return;
    }
    if (m.type === 'replay') {
      if (m.op === 'start' && !this.replay) {
        this.replay = { stop: false, pause: false, day: 0 };
        this.raw({ type: 'history', what: 'owners' });
      } else if (this.replay) {
        if (m.op === 'stop') this.replay.stop = true;
        else {
          this.replay.pause = m.op === 'pause';
          if (this.replay.pause) this.raw({ type: 'history', what: 'headline', day: this.replay.day });
        }
      }
      return;
    }
    if (m.type === 'history') {
      this.raw({ type: 'history', what: 'world' });
      this.raw({ type: 'history', what: 'nation' });
      return;
    }
    if (PASS.has(m.type)) this.raw(m);
    // setSpeed・save・load・newWorld・dev 系・autoSave はサーバーに無い
  }

  /** 建築のメニューの見積もりを画面へ (答えが揃うまでは「調べている…」) */
  private emitBuildingPlan(): void {
    const b = this.bplan;
    if (!b) return;
    this.emit({ type: 'tracePlan', ...buildingPlan(b.key, b.raw, (h) => this.bchecks.get(`${b.key}:${h}`), b.pace, this.stock) });
  }

  /** 命令を少しずつ送る (サーバーの上限に当たらないよう 1 秒 BATCH_PER_SEC)。取り消しも同じ列で */
  queueCmd(cmd: unknown): void {
    this.cmdQueue.push(cmd);
    if (!this.cmdTimer) this.cmdTimer = window.setTimeout(() => this.pump(), 0);
  }

  /** 直近 1 秒に送った数が BATCH_PER_SEC を超えないように送る (ループで続けて queueCmd しても同じ) */
  private pump(): void {
    const now = performance.now();
    this.cmdSent = this.cmdSent.filter((t) => now - t < 1000);
    while (this.cmdQueue.length && this.cmdSent.length < BATCH_PER_SEC) {
      this.raw({ type: 'command', id: ++this.seq, cmd: this.cmdQueue.shift() });
      this.cmdSent.push(now);
    }
    this.cmdTimer = this.cmdQueue.length ? window.setTimeout(() => this.pump(), Math.max(50, 1000 - (now - this.cmdSent[0]))) : 0;
    this.emit({ type: 'batchProgress', left: this.cmdQueue.length });
  }

  /** サーバーの日ごとの国境で早送りする (起点の写しを解いて、差分を日ごとに重ねる) */
  private async runReplay(o: { base: { day: number; data: Uint8Array } | null; diffs: { day: number; data: Uint8Array }[]; days: number[] }): Promise<void> {
    const r = this.replay;
    if (!r || !this.liveOwner) {
      this.replay = undefined;
      return;
    }
    let owners: Uint16Array;
    if (o.base) {
      const raw = new Uint8Array(await new Response(new Blob([o.base.data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      owners = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1).slice();
    } else owners = new Uint16Array(this.liveOwner.length);
    const diffs = o.diffs.map((d) => ({ day: d.day, changes: decodeDiff(d.data) }));
    const touched = new Set<number>();
    for (const d of diffs) for (const c of d.changes) touched.add(Math.floor(c.hex / 1024));
    const send = (ids: Set<number>) => {
      const list = [...ids].filter((id) => (id + 1) * 1024 <= owners.length).sort((a, b) => a - b);
      if (!list.length) return;
      const own = new Uint16Array(list.length * 625);
      list.forEach((id, k) => own.set(owners.subarray(id * 1024, id * 1024 + 625), k * 625));
      this.emit({ type: 'ownership', chunkIds: list, owner: own, controller: own.slice() });
    };
    send(touched);
    let k = 0;
    for (const day of o.days) {
      while (r.pause && !r.stop) await new Promise((res) => setTimeout(res, 100));
      if (r.stop) break;
      const changed = new Set<number>();
      while (k < diffs.length && diffs[k].day <= day) {
        owners = applyDiff(owners, diffs[k].changes);
        for (const c of diffs[k].changes) changed.add(Math.floor(c.hex / 1024));
        k++;
      }
      r.day = day;
      send(changed);
      this.emit({ type: 'replayFrame', day, date: dayText(day), done: false });
      await new Promise((res) => setTimeout(res, 1000 / 15));
    }
    // いまの国境に戻す
    this.replay = undefined;
    const list = [...touched].filter((id) => (id + 1) * 1024 <= this.liveOwner!.length).sort((a, b) => a - b);
    if (list.length) {
      const own = new Uint16Array(list.length * 625), ctl = new Uint16Array(list.length * 625);
      list.forEach((id, j) => {
        own.set(this.liveOwner!.subarray(id * 1024, id * 1024 + 625), j * 625);
        ctl.set(this.liveCtrl!.subarray(id * 1024, id * 1024 + 625), j * 625);
      });
      this.emit({ type: 'ownership', chunkIds: list, owner: own, controller: ctl });
    }
    this.emit({ type: 'replayFrame', day: r.day, date: dayText(r.day), done: true });
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onNet(l: (s: NetState) => void): () => void {
    this.netListeners.add(l);
    l(this.net);
    return () => this.netListeners.delete(l);
  }

  dispose(): void {
    this.closed = true;
    window.clearInterval(this.pingTimer);
    window.clearTimeout(this.pongWait);
    this.ws?.close();
    this.listeners.clear();
    this.netListeners.clear();
  }
}

/** 1 刻みの長さ → 世界の速さ (×1 = 5000 ms) */
function speedOf(msPerTick: number | undefined): number {
  return msPerTick && msPerTick > 0 ? Math.round((5000 / msPerTick) * 100) / 100 : 1;
}

/** ゲームの日 → 「○ 年 ○ 月 ○ 日」(sim の dateOf) */
function dayText(day: number): string {
  const d = dateOf(day * 24);
  return `${d.year} 年 ${d.month} 月 ${d.day} 日`;
}
