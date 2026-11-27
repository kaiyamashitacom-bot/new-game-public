// 段階 5: 物資の援助 (レンドリース、S5-02) と義勇軍 (S5-03)。design/STAGE5_NEW_RULES.md 2・3 章。運なし・整数。
// 外交の新しい仕組み (STAGE6) とぶつからないよう、ここ 1 つのファイルに置く。ほかのファイルへは呼び口だけ:
//   tick.ts (世界の 1 日に aidDay) / commands.ts (AID_COMMANDS) / production.ts (生産の列の deliverTo → shipAidUnit) /
//   economy.ts (義勇の部隊の維持は送った国) / logistics.ts (義勇の部隊の補充の兵員は送った国) / combat.ts (義勇の失った兵員は送った国の厭戦に半分)
// 状態は world.aid (使ったときだけ作る。保存・指紋もあるときだけ)。
//
// 物資の援助:
//   - あげる (sendAid): 1 回 (days 0) か、毎日 perDay を 30・90・180・360 日。お金は道なし。資源と部隊は陸の道 (無ければ海の線)
//   - 1 日の上限: お金 = 送る国の 1 日の入りの 50%、資源 = 倉庫の上限の 10% (送る国 → 1 つの相手で合わせて)
//   - 陸: 自国・相手・通行の許可のある国・無主地を通る (相手と戦争している国の支配するマスと、その国の陸の部隊のいるマスは通らない)。量 = 道の細い所 (鉄道 240・道路 60・道なし 30)
//   - 海: 送る国の港 → 相手の港の線。太さは送る国と相手の両方の敵の軍艦で細る (海の道の laneThreat)。切れた日は送らない (送る国に残る)
//   - 運ぶ費用: 値打ち (diplomacy.json の prices) の陸 5%・海 10% を送る国のお金で
//   - 貸す (offerLoan → answerLoan): 量を送り、期限のあと 1.1 倍を 30 日で返す。返すのは賠償の条項 (template 'loan' の条約) にして、
//     未払い・差し押さえ・90 日で破った扱いは外交の賠償と同じに動かす
//   - 部隊の援助: 生産の列の行に deliverTo。生産点と材料は送る国、兵員は相手が着いた日に払う (30 日足りなければ送る国の首都に送る国の部隊で出る)。
//     陸 10 日・海 20 日で相手の首都に出る。1 か月 (30 日) に 4 つまで (相手ごと)。いまの版は陸の部隊だけ
// 義勇軍:
//   - 戦争していない国 A が、戦争中の国 B へ陸の部隊を送る (上限 陸の部隊 × 10%、1〜8)。着くまで地図に出ない (陸 10 日・海 20 日)
//   - 着いたら B の部隊として B が動かす (u.country = B、u.volunteer = { owner: A, host: B })。維持のお金・補充の兵員は A、失った兵員は A の厭戦に半分
//   - 戻す (recallVolunteers、A だけ) か、B の戦争が終わる・B が滅ぶ・関係が 0 を切る・A がほかと戦争・A が B の敵と不可侵や同盟で自動で戻る。
//     A が B の敵に宣戦したら、その場で A のふつうの部隊になる
import { aidTable as AT, diplomacyTable as D, plain, unitDefs, unitTypeByKey } from '@game/data';
import type { Treaty, Unit, World } from './state';
import { addLog, atWar, countryName, isLandHex, landComponents, makeUnit, type Occupancy } from './world';
import { chunkOf, distance, neighbors } from './hex';
import { addRelation, mayPass, nonAggressionBetween, relationOf, relationState } from './diplomacy';
import { sanctionedBy } from './council';
import { lanePath, laneThreat, tradePorts } from './sealanes';
import { spawnHex } from './production';
import { personaOf } from './ai2b';
import { modelStats } from './models';
import type { Changes } from './occupy';

const DAY = plain.ticksPerDay;
/** 1 回のあげるの、送りきれないときの取りやめまでの日数 (11/19) */
export const ONCE_EXPIRE_DAYS = 30;
const K = 1000;
const ms = (x: number) => Math.round(x * K);
const V = AT.volunteer;
const AI = AT.ai;
const SEND = new Set<string>(AT.send);

// ------------------------------------------------------------------ 状態

/** 毎日のあげる・1 回のあげる (once は left が残りの量)。量は × 1000 */
export type AidFlow = { id: number; from: number; to: number; res: string; perDay: number; daysLeft: number; once?: boolean; start: number; loan?: number };
/** 部隊の援助の途中 (地図に出ない)。arrive = 着く刻み (-1 = まだ道がない)、waitFrom = 相手の兵員を待ちはじめた刻み */
export type AidUnit = { id: number; from: number; to: number; type: number; model?: string; arrive: number; sea: boolean; shipped: number; waitFrom?: number };
/** 貸す: offer (答え待ち) → active (送った。due に返しはじめる)。amount・repay は × 1000 */
export type Loan = { id: number; from: number; to: number; res: string; amount: number; days: number; repayRes: string; repay: number; state: 'offer' | 'active'; until: number; due?: number };
/** 義勇の部隊の行き帰り (地図に出ない) */
export type VolTransit = { unit: Unit; owner: number; host: number; arrive: number; back: boolean; sea: boolean };
export type AcceptMode = 'all' | 'friends' | 'none';

export type AidState = {
  next: number;
  flows: AidFlow[];
  units: AidUnit[];
  loans: Loan[];
  vols: VolTransit[];
  /** 受け取りの設定 (なければ friends = 関係 50 以上と同盟国から) */
  accept?: Record<number, AcceptMode>;
  /** 関係の上げ幅の年の合計 (鍵 "受けた国,送った国"。year = 暦の年の番号) */
  relYear?: Record<string, { year: number; v: number }>;
  /** 緊張度の上げ幅の年の合計 (部隊の援助・義勇軍) */
  tensionYear?: { year: number; unit: number; vol: number };
  /** 部隊の援助を送った刻み (鍵 "from,to"。30 日のうちの数を数える) */
  shipped?: Record<string, number[]>;
  /** きのうの出入り (国 → 資源 → 量 × 1000。帳簿の「援助 (出)・(入)」) */
  day?: { day: number; out: Record<number, Record<string, number>>; in: Record<number, Record<string, number>> };
  /** コンピューターの貸す提案・部隊の援助の最後の刻み (鍵 "from,to") */
  aiLast?: Record<string, number>;
};

export function aidOf(world: World): AidState {
  if (!world.aid) world.aid = { next: 1, flows: [], units: [], loans: [], vols: [] };
  return world.aid;
}

const yearOf = (tick: number) => Math.floor(tick / (DAY * 365));
const isAI = (world: World, id: number) => {
  const c = world.countries[id];
  return !!c && c.alive && !c.isPlayer && !c.rebel;
};
const alive = (world: World, id: number) => !!world.countries[id]?.alive;
const inWar = (world: World, id: number) => (world.countries[id]?.atWarWith.length ?? 0) > 0;
/** 資源の値打ち (お金 × 1000) */
export function valueOf(res: string, amt: number): number {
  return Math.floor((amt * Math.round((D.prices[res] ?? 1) * K)) / K);
}

// ------------------------------------------------------------------ 条件

export function acceptMode(world: World, country: number): AcceptMode {
  return world.aid?.accept?.[country] ?? 'friends';
}

/** from → to に援助できるか (理由。null = できる)。loan = 貸す (関係 20 以上) */
export function aidBlock(world: World, from: number, to: number, loan = false): string | null {
  if (from === to) return '自分の国には送れない';
  const a = world.countries[from], b = world.countries[to];
  if (!a?.alive || !b?.alive || b.rebel) return 'その国はない';
  if (atWar(world, from, to)) return '戦争している相手には送れない';
  const rel = relationOf(world, from, to);
  if (rel < ms(loan ? AT.loanMinRelation : AT.minRelation)) return `関係が ${loan ? AT.loanMinRelation : AT.minRelation} より低い`;
  if (sanctionedBy(world, to)) return '相手は協約会議の制裁を受けている';
  const mode = acceptMode(world, to);
  if (mode === 'none') return '相手は援助を受けない設定';
  if (mode === 'friends' && rel < ms(AT.acceptRelation) && relationState(world, from, to) !== 'alliance')
    return `相手は関係 ${AT.acceptRelation} 以上と同盟国からだけ受ける`;
  return null;
}

// ------------------------------------------------------------------ 道 (陸・海)

export type Route = { kind: 'land' | 'sea' | 'none'; cap: number; from: number; to: number; strength: number };
const routeCache = new WeakMap<World, { day: number; m: Map<string, Route> }>();
const nb6 = new Int32Array(6);

/**
 * 陸の道の探しで使い回す置き場 (11/19「重さの原因探して」: 本番の世界で sim の 3 分の 1 がここだった。Map をやめて型付き配列に。
 * 結果は前と同じ: 同じ重さ・同じ順の山 (重さ → マスの番号) で、同じ辺をゆるめる)
 */
let LR:
  | { n: number; g: number; gen: Int32Array; cost: Int32Array; cap: Float64Array; hd: Int32Array; hh: Int32Array }
  | undefined;

/** 陸の道: 送る国の首都 → 相手の首都。道の細い所 (1 日 × 1000)。なければ -1 */
function landRoute(world: World, from: number, to: number): number {
  const a = world.countries[from], b = world.countries[to];
  const hx = world.map.hex;
  const enemies = new Set(b.atWarWith);
  const blocked = new Set<number>();
  for (const u of world.units.values()) if (!u.atSea && enemies.has(u.country)) blocked.add(u.hex);
  const pass = new Map<number, boolean>(); // 支配する国 → 通れるか (この探しの間は変わらない)
  const ok = (h: number) => {
    if (!isLandHex(world, h) || blocked.has(h)) return false;
    const c = hx.controller[h];
    if (c === 0 || c === from || c === to) return true;
    if (enemies.has(c)) return false;
    let p = pass.get(c);
    if (p === undefined) pass.set(c, (p = mayPass(world, from, c)));
    return p;
  };
  if (!ok(a.capital) || !ok(b.capital)) return -1;
  // 陸でつながっていない (海の向こう): 探すまでもなく道はない (11/19。前は大陸を全部見てから -1 だった。答えは同じ)
  const comp = landComponents(world);
  if (comp[a.capital] !== comp[b.capital]) return -1;
  const n = world.map.capacity << 10;
  if (!LR || LR.n !== n)
    LR = { n, g: 0, gen: new Int32Array(n), cost: new Int32Array(n), cap: new Float64Array(n), hd: new Int32Array(4096), hh: new Int32Array(4096) };
  const S = LR;
  if (++S.g >= 0x7fffffff) {
    S.gen.fill(0);
    S.g = 1;
  }
  const g = S.g;
  const { gen, cost, cap } = S;
  let hd = S.hd, hh = S.hh, size = 0;
  // 道の重さ: 鉄道 1・道路 2・道なし 4 (速い道を選ぶ)。量は通った辺のいちばん細い所
  gen[a.capital] = g;
  cost[a.capital] = 0;
  cap[a.capital] = Infinity;
  const before = (i: number, j: number) => hd[i] < hd[j] || (hd[i] === hd[j] && hh[i] <= hh[j]);
  const less = (i: number, j: number) => hd[i] < hd[j] || (hd[i] === hd[j] && hh[i] < hh[j]);
  const swap = (i: number, j: number) => {
    const d = hd[i], h = hh[i];
    hd[i] = hd[j];
    hh[i] = hh[j];
    hd[j] = d;
    hh[j] = h;
  };
  const push = (d: number, h: number) => {
    if (size === hd.length) {
      const d2 = new Int32Array(size * 2), h2 = new Int32Array(size * 2);
      d2.set(hd);
      h2.set(hh);
      S.hd = hd = d2;
      S.hh = hh = h2;
    }
    hd[size] = d;
    hh[size] = h;
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (before(p, i)) break;
      swap(p, i);
      i = p;
    }
  };
  push(0, a.capital);
  const T = { rail: ms(240), road: ms(60), none: ms(30) };
  while (size) {
    const d = hd[0], h = hh[0];
    size--;
    if (size) {
      hd[0] = hd[size];
      hh[0] = hh[size];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < size && less(l, m)) m = l;
        if (r < size && less(r, m)) m = r;
        if (m === i) break;
        swap(m, i);
        i = m;
      }
    }
    if (d !== cost[h]) continue;
    if (h === b.capital) return cap[h];
    neighbors(world.map, h, nb6);
    for (let dir = 0; dir < 6; dir++) {
      const x = nb6[dir];
      if (x < 0 || !ok(x)) continue;
      const rail = hx.rails[h] & (1 << dir) && !(hx.railDamage[h] & (1 << dir));
      const road = hx.roads[h] & (1 << dir) || hx.rails[h] & (1 << dir);
      const w = rail ? 1 : road ? 2 : 4;
      const e = rail ? T.rail : road ? T.road : T.none;
      const nd = d + w;
      const nc = Math.min(cap[h], e);
      const seen = gen[x] === g;
      if (!seen || nd < cost[x] || (nd === cost[x] && nc > cap[x])) {
        gen[x] = g;
        cost[x] = nd;
        cap[x] = nc;
        push(nd, x);
      }
    }
  }
  return -1;
}

/** 海の線: 送る国の港 → 相手の港 (近い組から 4 つまで試す)。太さは両国の敵の軍艦で細る */
function seaRoute(world: World, from: number, to: number): Route {
  const mine = tradePorts(world, from), theirs = tradePorts(world, to);
  const pairs: { d: number; p: number; q: number }[] = [];
  for (const p of mine) for (const q of theirs) pairs.push({ d: distance(world.map, p, q), p, q });
  pairs.sort((x, y) => x.d - y.d || x.p - y.p || x.q - y.q);
  for (const pr of pairs.slice(0, 4))
    if (lanePath(world, pr.p, pr.q)) {
      const s = laneThreat(world, from, { from: pr.p, to: pr.q, partner: to }).strength;
      return { kind: 'sea', cap: Math.floor((ms(AT.seaPerDay) * s) / K), from: pr.p, to: pr.q, strength: s };
    }
  return { kind: 'none', cap: 0, from: -1, to: -1, strength: 0 };
}

/** from → to の道 (1 日に 1 回作り直す)。陸があれば陸、なければ海 */
export function aidRoute(world: World, from: number, to: number): Route {
  const day = Math.floor(world.tick / DAY);
  let c = routeCache.get(world);
  if (!c || c.day !== day) {
    c = { day, m: new Map() };
    routeCache.set(world, c);
  }
  const k = `${from}>${to}`;
  let r = c.m.get(k);
  if (!r) {
    r = makeRoute(world, from, to);
    c.m.set(k, r);
  }
  return r;
}

function makeRoute(world: World, from: number, to: number): Route {
  const land = landRoute(world, from, to);
  return land >= 0 ? { kind: 'land', cap: land, from: world.countries[from].capital, to: world.countries[to].capital, strength: K } : seaRoute(world, from, to);
}

/**
 * 画面で見るだけの道 (11/19 ラグの直し、サーバー部)。その日に sim が覚えた道があればそれ、なければ作るが覚えない。
 * 画面が先に覚えると、その日のあとの命令 (sendAid) が画面を開いたかどうかで違う道を使い、命令の記録からのやり直しとずれる
 */
export function aidRoutePeek(world: World, from: number, to: number): Route {
  const c = routeCache.get(world);
  const r = c && c.day === Math.floor(world.tick / DAY) ? c.m.get(`${from}>${to}`) : undefined;
  return r ?? makeRoute(world, from, to);
}

// ------------------------------------------------------------------ 命令

export type AidCommand =
  /** あげる: res を amount (画面の単位。毎日なら 1 日の量) を days 日 (0 = 1 回) */
  | { kind: 'sendAid'; to: number; res: string; amount: number; days: number }
  | { kind: 'stopAid'; id: number }
  | { kind: 'setAidAccept'; mode: AcceptMode }
  /** 貸す提案: res を amount、days 日のあと repay ('money' か 'same') で 1.1 倍を 30 日で返す */
  | { kind: 'offerLoan'; to: number; res: string; amount: number; days: number; repay: 'money' | 'same' }
  | { kind: 'answerLoan'; id: number; accept: boolean }
  /** 義勇軍として送る・戻す (S5-03)。units が空なら count 個を選ぶ (本土で待機している陸の部隊から、歩兵 → 種類の番号 → 部隊の番号の順) */
  | { kind: 'sendVolunteers'; to: number; units: number[]; count?: number }
  | { kind: 'recallVolunteers'; units: number[] };

export const AID_COMMANDS = new Set<string>(['sendAid', 'stopAid', 'setAidAccept', 'offerLoan', 'answerLoan', 'sendVolunteers', 'recallVolunteers']);

export function applyAid(world: World, country: number, cmd: AidCommand, occ?: Occupancy, ch?: Changes): string | null {
  switch (cmd.kind) {
    case 'sendAid':
      return sendAid(world, country, Math.floor(Number(cmd.to)), String(cmd.res), Number(cmd.amount), Math.floor(Number(cmd.days)));
    case 'stopAid': {
      const s = world.aid;
      const f = s?.flows.find((x) => x.id === Math.floor(Number(cmd.id)) && x.from === country && x.loan === undefined);
      if (!s || !f) return 'その援助はない';
      s.flows.splice(s.flows.indexOf(f), 1);
      return null;
    }
    case 'setAidAccept': {
      if (!['all', 'friends', 'none'].includes(cmd.mode)) return '受け取りの設定は all・friends・none';
      const s = aidOf(world);
      s.accept ??= {};
      if (cmd.mode === 'friends') delete s.accept[country];
      else s.accept[country] = cmd.mode;
      return null;
    }
    case 'offerLoan':
      return offerLoan(world, country, Math.floor(Number(cmd.to)), String(cmd.res), Number(cmd.amount), Math.floor(Number(cmd.days)), cmd.repay === 'money' ? 'money' : 'same');
    case 'answerLoan':
      return answerLoan(world, country, Math.floor(Number(cmd.id)), !!cmd.accept);
    case 'sendVolunteers': {
      let ids = (cmd.units ?? []).map((x) => Math.floor(Number(x)));
      if (!ids.length && cmd.count) ids = pickVolunteers(world, country, Math.max(0, Math.floor(Number(cmd.count)))).map((u) => u.id);
      return sendVolunteers(world, country, Math.floor(Number(cmd.to)), ids, occ, ch);
    }
    case 'recallVolunteers':
      return recallVolunteers(world, country, (cmd.units ?? []).map((x) => Math.floor(Number(x))), occ, ch);
  }
  return '知らない命令';
}

export function sendAid(world: World, from: number, to: number, res: string, amount: number, days: number): string | null {
  if (!SEND.has(res)) return `${res} は送れない (送れるのはお金・食料・鉄・石炭・石油・ゴム・アルミ・弾薬)`;
  if (!AT.giveDays.includes(days)) return `日数は ${AT.giveDays.join('・')} (0 = 1 回)`;
  const amt = Math.floor(amount * K);
  if (!(amt > 0) || amt > ms(10_000_000)) return '量が正しくない';
  const why = aidBlock(world, from, to);
  if (why) return why;
  const s = aidOf(world);
  s.flows.push({ id: s.next++, from, to, res, perDay: amt, daysLeft: days === 0 ? 1 : days, once: days === 0 || undefined, start: world.tick });
  return null;
}

export function offerLoan(world: World, from: number, to: number, res: string, amount: number, days: number, repay: 'money' | 'same'): string | null {
  if (!SEND.has(res)) return `${res} は貸せない`;
  if (!AT.loanDays.includes(days)) return `期限は ${AT.loanDays.join('・')} 日`;
  const amt = Math.floor(amount * K);
  if (!(amt > 0) || amt > ms(10_000_000)) return '量が正しくない';
  const why = aidBlock(world, from, to, true);
  if (why) return why;
  const s = aidOf(world);
  if (s.loans.some((l) => l.from === from && l.to === to && l.state === 'offer')) return 'その国への貸す提案はもう出している';
  const repayRes = repay === 'money' ? 'money' : res;
  const total = Math.floor((amt * (K + ms(AT.loanRate))) / K);
  const back = repayRes === res ? total : valueOf(res, total);
  s.loans.push({ id: s.next++, from, to, res, amount: amt, days, repayRes, repay: back, state: 'offer', until: world.tick + 30 * DAY });
  addLog(world, 'aid', [from, to], -1, `${countryName(world, from)}、${countryName(world, to)}に物資の貸与を申し入れ。`);
  return null;
}

export function answerLoan(world: World, country: number, id: number, accept: boolean): string | null {
  const s = world.aid;
  const l = s?.loans.find((x) => x.id === id && x.to === country && x.state === 'offer');
  if (!s || !l) return 'その貸す提案はない';
  if (!accept) {
    s.loans.splice(s.loans.indexOf(l), 1);
    return null;
  }
  const why = aidBlock(world, l.from, l.to, true);
  if (why) return why;
  l.state = 'active';
  l.due = world.tick + l.days * DAY;
  s.flows.push({ id: s.next++, from: l.from, to: l.to, res: l.res, perDay: l.amount, daysLeft: 1, once: true, start: world.tick, loan: l.id });
  addLog(world, 'aid', [l.from, l.to], -1, `${countryName(world, l.to)}、${countryName(world, l.from)}からの物資の貸与を受け入れ (${l.days} 日後に返す)。`);
  return null;
}

/** コンピューターの貸すの答え: 点 = 関係 + 共通の敵 15 − 返す値打ち ÷ 1000。0 より大きければ受ける */
export function aiLoanScore(world: World, l: Loan): number {
  const rel = Math.floor(relationOf(world, l.from, l.to) / K);
  const a = world.countries[l.from], b = world.countries[l.to];
  const common = a.atWarWith.some((e) => b.atWarWith.includes(e)) ? AI.loanCommonEnemy : 0;
  const val = Math.floor(valueOf(l.repayRes, l.repay) / K);
  return rel + common - Math.floor(val / AI.loanValueDiv);
}

// ------------------------------------------------------------------ 部隊の援助 (生産の列)

const shippedKey = (a: number, b: number) => `${a},${b}`;
/** 30 日のうちに送った数 + 列に入っている数 */
function unitsThisMonth(world: World, from: number, to: number): number {
  const sent = (world.aid?.shipped?.[shippedKey(from, to)] ?? []).filter((t) => t > world.tick - 30 * DAY).length;
  const queued = world.prodJobs.filter((j) => j.country === from && j.deliverTo === to).reduce((n, j) => n + j.count - j.done, 0);
  return sent + queued;
}

/** 生産の列の deliverTo を受けてよいか (理由。null = よい) */
export function aidUnitBlock(world: World, from: number, to: number, unitKey: string, count: number): string | null {
  const def = unitTypeByKey[unitKey];
  if (!def || !AT.unitDomains.includes(def.domain)) return '援助で送れる部隊は陸の師団・旅団だけ';
  const why = aidBlock(world, from, to);
  if (why) return why;
  if (unitsThisMonth(world, from, to) + count > AT.unitsPerMonth) return `部隊の援助は 1 か月に ${AT.unitsPerMonth} つまで (相手ごと)`;
  return null;
}

/** 生産の列で deliverTo の部隊が 1 つできた: 相手へ送る (地図に出ない。兵員は相手が着いた日に払う) */
export function shipAidUnit(world: World, from: number, to: number, type: number, model: string | undefined): void {
  const s = aidOf(world);
  const r = aidRoute(world, from, to);
  const days = r.kind === 'sea' ? AT.seaDays : AT.landDays;
  s.units.push({ id: s.next++, from, to, type, model, arrive: r.kind === 'none' ? -1 : world.tick + days * DAY, sea: r.kind === 'sea', shipped: world.tick });
  s.shipped ??= {};
  (s.shipped[shippedKey(from, to)] ??= []).push(world.tick);
  // 戦争中の国への部隊の援助は緊張度 +0.1 (世界で 1 年 +2 まで)
  if (inWar(world, to)) addTension(world, 'unit', ms(AT.tensionPerUnit), ms(AT.tensionYearCap));
  addLog(world, 'aid', [from, to], -1, `${countryName(world, from)}、${countryName(world, to)}へ${unitDefs[type].name}を援助として送り出す。`);
}

function addTension(world: World, what: 'unit' | 'vol', add: number, cap: number): void {
  const s = aidOf(world);
  const y = yearOf(world.tick);
  if (!s.tensionYear || s.tensionYear.year !== y) s.tensionYear = { year: y, unit: 0, vol: 0 };
  const room = Math.max(0, cap - s.tensionYear[what]);
  const v = Math.min(add, room);
  if (v <= 0) return;
  s.tensionYear[what] += v;
  world.tension = Math.min(100000, world.tension + v);
}

// ------------------------------------------------------------------ 義勇軍

/** 陸の部隊か (艦・飛行機・在庫でない) */
const isLand = (u: Unit) => unitDefs[u.type].domain === 'land';
/** A の持つ陸の部隊 (地図の自国の部隊 + 義勇に出している部隊 + 行き帰りの途中) */
export function ownedLandUnits(world: World, a: number): number {
  let n = 0;
  for (const u of world.units.values()) if (isLand(u) && (u.volunteer ? u.volunteer.owner === a : u.country === a)) n++;
  for (const v of world.aid?.vols ?? []) if (v.owner === a) n++;
  return n;
}
/** 義勇の陸の上限 (陸の部隊 × 10%、1〜8) */
export function volunteerCap(world: World, a: number): number {
  return Math.max(V.landMin, Math.min(V.landMax, Math.floor((ownedLandUnits(world, a) * ms(V.landShare)) / K)));
}
/** A が出している義勇の数 (着いた分 + 行く途中。戻る途中は数えない) */
export function volunteersOut(world: World, a: number, host?: number): number {
  let n = 0;
  for (const u of world.units.values()) if (u.volunteer?.owner === a && (host === undefined || u.volunteer.host === host)) n++;
  for (const v of world.aid?.vols ?? []) if (v.owner === a && !v.back && (host === undefined || v.host === host)) n++;
  return n;
}

/** 義勇の線 (政治ごと。世界の緊張度がこれ以上で送れる) */
export function volunteerTension(gov: string): number {
  const t = (V.govTension as Record<string, number>)[gov];
  return t === undefined ? 30 : t;
}

/** A → B に義勇軍を送れるか (部隊のことは別。理由。null = よい) */
export function volunteerBlock(world: World, a: number, b: number): string | null {
  const A = world.countries[a], B = world.countries[b];
  if (a === b) return '自分の国には送れない';
  if (!B?.alive || B.rebel) return 'その国はない';
  if (A.atWarWith.length) return '戦争している国は義勇軍を送れない';
  if (!B.atWarWith.length) return '相手は戦争していない';
  if (relationOf(world, a, b) < ms(V.minRelation)) return `関係が ${V.minRelation} より低い`;
  if (acceptMode(world, b) === 'none') return '相手は受け入れない設定';
  for (const c of B.atWarWith) {
    const st = relationState(world, a, c);
    if (st === 'alliance' || st === 'nonAggression' || nonAggressionBetween(world, a, c))
      return `${countryName(world, c)}と同盟・不可侵・講和のあとの不戦の期間にある`;
  }
  const line = volunteerTension(A.gov);
  if (world.tension < ms(line)) return `世界の緊張度が ${line} に届いていない (${A.gov === 'dictatorship' ? '' : '政治の'}義勇の線)`;
  return null;
}

/** 部隊が A の本土 (自国の支配するマス) にいて、戦っていないか */
function unitFree(world: World, u: Unit): boolean {
  if (u.atSea || u.volunteer || !isLand(u)) return false;
  if (world.map.hex.controller[u.hex] !== u.country) return false;
  if (world.battles.some((b) => b.hex === u.hex)) return false;
  return true;
}

export function sendVolunteers(world: World, a: number, b: number, ids: number[], occ?: Occupancy, ch?: Changes): string | null {
  const why = volunteerBlock(world, a, b);
  if (why) return why;
  const list = [...new Set(ids)].sort((x, y) => x - y).map((id) => world.units.get(id));
  if (!list.length) return '部隊を選んでください';
  for (const u of list) {
    if (!u || u.country !== a) return 'その国の部隊ではない';
    if (!unitFree(world, u)) return `${unitDefs[u.type].name}は本土で戦っていない陸の部隊ではない`;
  }
  const room = volunteerCap(world, a) - volunteersOut(world, a);
  if (list.length > room) return `義勇軍は ${volunteerCap(world, a)} まで (いま ${volunteersOut(world, a)})`;
  const r = aidRoute(world, a, b);
  const s = aidOf(world);
  for (const u of list as Unit[]) {
    takeOff(world, u, occ, ch);
    u.order = { kind: 'idle' };
    u.path = [];
    u.moveProgress = 0;
    delete u.delegate;
    s.vols.push({ unit: u, owner: a, host: b, arrive: r.kind === 'none' ? -1 : world.tick + (r.kind === 'sea' ? V.seaDays : V.landDays) * DAY, back: false, sea: r.kind === 'sea' });
    addTension(world, 'vol', ms(V.tension), ms(V.tensionYearCap));
  }
  addLog(world, 'volunteer', [a, b], -1, `${countryName(world, a)}、${countryName(world, b)}へ義勇軍 ${list.length} 個部隊を派遣。`);
  return null;
}

export function recallVolunteers(world: World, a: number, ids: number[], occ?: Occupancy, ch?: Changes): string | null {
  const list = [...new Set(ids)].sort((x, y) => x - y);
  const s = world.aid;
  let n = 0;
  for (const id of list) {
    const u = world.units.get(id);
    if (u?.volunteer?.owner === a) {
      sendBack(world, u, occ, ch);
      n++;
      continue;
    }
    // 行く途中なら、その場で帰りに変える
    const v = s?.vols.find((x) => x.unit.id === id && x.owner === a && !x.back);
    if (v) {
      v.back = true;
      v.arrive = world.tick + (v.sea ? V.seaDays : V.landDays) * DAY;
      n++;
    }
  }
  return n ? null : '戻せる義勇の部隊がない';
}

/** 地図から外す */
function takeOff(world: World, u: Unit, occ?: Occupancy, ch?: Changes): void {
  world.units.delete(u.id);
  occ?.remove(u.hex, u.id);
  if (ch) {
    ch.chunks.add(chunkOf(u.hex));
    ch.removedUnits.push(u.id);
  }
}

/** 義勇の部隊を A へ帰す (地図から外して、陸 10 日・海 20 日) */
function sendBack(world: World, u: Unit, occ?: Occupancy, ch?: Changes): void {
  const v = u.volunteer!;
  takeOff(world, u, occ, ch);
  const r = aidRoute(world, v.host, v.owner);
  const sea = r.kind === 'sea';
  aidOf(world).vols.push({ unit: u, owner: v.owner, host: v.host, arrive: world.tick + (sea ? V.seaDays : V.landDays) * DAY, back: true, sea });
}

/** 部隊を置く: その国の出す所 (首都 → 近い都市・町)。置けなければ false */
function place(world: World, u: Unit, country: number, occ: Occupancy, ch?: Changes): boolean {
  const h = spawnHex(world, occ, country, unitDefs[u.type].width ?? 0);
  if (h < 0) return false;
  u.hex = h;
  u.atSea = false;
  u.order = { kind: 'idle' };
  u.path = [];
  u.moveProgress = 0;
  world.units.set(u.id, u);
  occ.add(h, u.id);
  ch?.chunks.add(chunkOf(h));
  return true;
}

// ------------------------------------------------------------------ 世界の 1 日

/** 世界の 1 日 (0 時、外交のあと)。援助を運び、部隊を着かせ、貸したのを返しはじめ、義勇軍の自動の戻りを見る */
export function aidDay(world: World, occ: Occupancy, ch: Changes): void {
  if (world.countries.some((c) => c && c.alive && !c.isPlayer && !c.rebel)) aiAidDay(world, occ, ch);
  const s = world.aid;
  if (!s) return;
  const day = Math.floor(world.tick / DAY);
  s.day = { day, out: {}, in: {} };
  flowsDay(world, s);
  unitsDay(world, s, occ, ch);
  loansDay(world, s);
  volunteersDay(world, s, occ, ch);
}

function flowsDay(world: World, s: AidState): void {
  // 送る国 → 相手 → 資源 の 1 日の上限と、道の残り
  const used = new Map<string, number>();
  const routeLeft = new Map<string, number>();
  const valueSent = new Map<string, number>();
  for (const f of [...s.flows].sort((a, b) => a.id - b.id)) {
    if (!alive(world, f.from) || !alive(world, f.to) || atWar(world, f.from, f.to)) {
      s.flows.splice(s.flows.indexOf(f), 1);
      continue;
    }
    // 1 回のあげる (貸したものでない) は ONCE_EXPIRE_DAYS 日で送りきれなくても取りやめる (残りは送る国の倉庫のまま)。
    // 11/19: 届かない物が消えず、本番の世界に 919 本たまって毎日の道さがしが重かった (ユーザー「終了した物は自然と削除」)
    if (f.once && f.loan === undefined && world.tick - f.start >= ONCE_EXPIRE_DAYS * DAY) {
      s.flows.splice(s.flows.indexOf(f), 1);
      continue;
    }
    // 貸したもの (loan) は答えたときに決まった分なので、関係・受け取りの設定では止めない
    const blocked = f.loan === undefined && aidBlock(world, f.from, f.to);
    let sent = 0;
    if (!blocked) {
      const A = world.countries[f.from], B = world.countries[f.to];
      const capKey = `${f.from}>${f.to}:${f.res}`;
      const dayCap = f.res === 'money' ? Math.floor((Math.max(0, A.ledger.in.money ?? 0) * ms(AT.moneyShare)) / K) : Math.floor((A.ledger.storeCap * ms(AT.stockShare)) / K);
      let want = Math.min(f.perDay, Math.max(0, (A.stock[f.res] ?? 0)), Math.max(0, dayCap - (used.get(capKey) ?? 0)));
      // 貸したものは 1 日の上限をかけない (量は答えたときに決まった)
      if (f.loan !== undefined) want = Math.min(f.perDay, Math.max(0, A.stock[f.res] ?? 0));
      let fee = 0;
      if (f.res !== 'money' && want > 0) {
        const r = aidRoute(world, f.from, f.to);
        const rk = `${f.from}>${f.to}`;
        const left = routeLeft.get(rk) ?? r.cap;
        want = r.kind === 'none' ? 0 : Math.min(want, left);
        routeLeft.set(rk, left - want);
        fee = Math.floor((valueOf(f.res, want) * ms(r.kind === 'sea' ? AT.feeSea : AT.feeLand)) / K);
      }
      if (want > 0) {
        A.stock[f.res] -= want;
        B.stock[f.res] = (B.stock[f.res] ?? 0) + want;
        A.stock.money -= fee;
        used.set(capKey, (used.get(capKey) ?? 0) + want);
        const pk = `${f.to},${f.from}`;
        valueSent.set(pk, (valueSent.get(pk) ?? 0) + valueOf(f.res, want));
        const d = s.day!;
        ((d.out[f.from] ??= {})[f.res] = (d.out[f.from][f.res] ?? 0) + want);
        ((d.in[f.to] ??= {})[f.res] = (d.in[f.to][f.res] ?? 0) + want);
        if (fee) (d.out[f.from].fee = (d.out[f.from].fee ?? 0) + fee);
        sent = want;
      }
    }
    if (f.once) {
      // 1 回のあげる・貸したもの: 送りきるまで残す (届かなかった分は送る国の倉庫に残る)
      f.perDay -= sent;
      if (f.perDay <= 0) s.flows.splice(s.flows.indexOf(f), 1);
    } else if (--f.daysLeft <= 0) s.flows.splice(s.flows.indexOf(f), 1);
  }
  // 関係: 受けた国 → 送った国 +0.1 (値打ち 1 日 100 以上で +0.2。1 年 +30 まで)・受けた国と戦争している国 → 送った国 −0.1 / −0.2
  const y = yearOf(world.tick);
  for (const [k, val] of [...valueSent].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [to, from] = k.split(',').map(Number);
    const big = val >= ms(AT.relGiveBig);
    const add = ms(AT.relGive[big ? 1 : 0]);
    s.relYear ??= {};
    const ry = s.relYear[k];
    const sum = ry && ry.year === y ? ry.v : 0;
    const v = Math.min(add, Math.max(0, ms(AT.relGiveYearCap) - sum));
    if (v > 0) {
      addRelation(world, to, from, v);
      s.relYear[k] = { year: y, v: sum + v };
    }
    for (const e of world.countries[to].atWarWith) if (e !== from) addRelation(world, e, from, ms(AT.relEnemy[big ? 1 : 0]));
  }
}

function unitsDay(world: World, s: AidState, occ: Occupancy, ch: Changes): void {
  for (const a of [...s.units].sort((x, y) => x.id - y.id)) {
    const from = world.countries[a.from], to = world.countries[a.to];
    if (!from?.alive && !to?.alive) {
      s.units.splice(s.units.indexOf(a), 1);
      continue;
    }
    const days = (sea: boolean) => (sea ? AT.seaDays : AT.landDays) * DAY;
    // まだ道がない・線が切れている間は止まる (着く日を 1 日のばす)
    if (to?.alive && !atWar(world, a.from, a.to)) {
      const r = aidRoute(world, a.from, a.to);
      if (a.arrive < 0) {
        if (r.kind !== 'none') {
          a.arrive = world.tick + days(r.kind === 'sea');
          a.sea = r.kind === 'sea';
        }
        continue;
      }
      if (r.kind === 'none' && world.tick < a.arrive + DAY) {
        a.arrive += DAY;
        continue;
      }
    }
    if (a.arrive < 0 || world.tick < a.arrive) continue;
    const def = unitDefs[a.type];
    const need = def.manpower * K;
    // 相手が兵員を払えれば相手の部隊として相手の首都に。30 日待っても足りなければ送る国の部隊として送る国の首都に
    let owner = -1;
    if (to?.alive && !atWar(world, a.from, a.to) && (to.stock.manpower ?? 0) >= need) owner = a.to;
    else {
      a.waitFrom ??= world.tick;
      if ((world.tick - a.waitFrom >= AT.unitWaitDays * DAY || !to?.alive || atWar(world, a.from, a.to)) && from?.alive) owner = a.from;
    }
    if (owner < 0) continue;
    const u = makeUnit(world, owner, a.type, -1);
    if (a.model) {
      u.model = a.model;
      u.stats = modelStats(world, a.model) ?? undefined;
    }
    if (!place(world, u, owner, occ, ch)) {
      world.nextUnitId--; // 置けなければ次の日に (番号は使わない)
      continue;
    }
    if (owner === a.to) world.countries[a.to].stock.manpower -= need;
    s.units.splice(s.units.indexOf(a), 1);
    addLog(
      world,
      'aid',
      [a.from, a.to],
      u.hex,
      owner === a.to
        ? `${countryName(world, a.from)}から援助の${def.name}が${countryName(world, a.to)}に到着。`
        : `援助の${def.name}、${countryName(world, a.to)}の兵員が足りず${countryName(world, a.from)}に戻る。`,
    );
  }
}

function loansDay(world: World, s: AidState): void {
  for (const l of [...s.loans].sort((a, b) => a.id - b.id)) {
    if (!alive(world, l.from) || !alive(world, l.to)) {
      s.loans.splice(s.loans.indexOf(l), 1);
      continue;
    }
    if (l.state === 'offer') {
      if (isAI(world, l.to)) answerLoan(world, l.to, l.id, aiLoanScore(world, l) > 0);
      else if (world.tick >= l.until) s.loans.splice(s.loans.indexOf(l), 1);
      continue;
    }
    if (l.due === undefined || world.tick < l.due) continue;
    // 返しはじめ: 賠償と同じ条項 (1.1 倍を 30 日で)。未払い・差し押さえ・90 日分で破った扱いは外交の毎日が見る
    const perDay = Math.ceil(l.repay / AT.loanPayDays);
    const t: Treaty = {
      id: world.nextJobId++,
      parties: [Math.min(l.from, l.to), Math.max(l.from, l.to)],
      clauses: [{ kind: 'reparation', payer: l.to, payee: l.from, res: l.repayRes, perDay, until: world.tick + AT.loanPayDays * DAY, owed: 0, unpaidDays: 0 }],
      start: world.tick,
      end: world.tick + AT.loanPayDays * DAY,
      template: 'loan',
    };
    world.treaties.push(t);
    s.loans.splice(s.loans.indexOf(l), 1);
    addLog(world, 'aid', [l.to, l.from], -1, `${countryName(world, l.to)}、${countryName(world, l.from)}への貸与の返済を開始 (第 ${t.id} 条約、${AT.loanPayDays} 日)。`);
  }
}

function volunteersDay(world: World, s: AidState, occ: Occupancy, ch: Changes): void {
  // 行き帰りの途中
  for (const v of [...s.vols].sort((a, b) => a.unit.id - b.unit.id)) {
    const A = world.countries[v.owner];
    if (!A?.alive) {
      s.vols.splice(s.vols.indexOf(v), 1);
      continue;
    }
    if (!v.back && (volunteerBlock(world, v.owner, v.host) || !alive(world, v.host))) {
      // 行く途中で送れなくなった: 帰りに変える
      v.back = true;
      v.arrive = world.tick + (v.sea ? V.seaDays : V.landDays) * DAY;
      continue;
    }
    if (v.arrive < 0) {
      const r = aidRoute(world, v.owner, v.host);
      if (r.kind !== 'none') {
        v.sea = r.kind === 'sea';
        v.arrive = world.tick + (v.sea ? V.seaDays : V.landDays) * DAY;
      }
      continue;
    }
    if (world.tick < v.arrive) continue;
    const u = v.unit;
    if (v.back) {
      u.country = v.owner;
      delete u.volunteer;
      if (!place(world, u, v.owner, occ, ch)) continue;
      s.vols.splice(s.vols.indexOf(v), 1);
      addLog(world, 'volunteer', [v.owner, v.host], u.hex, `${countryName(world, v.owner)}の義勇の${unitDefs[u.type].name}、本国に帰還。`);
    } else {
      u.country = v.host;
      u.volunteer = { owner: v.owner, host: v.host };
      if (!place(world, u, v.host, occ, ch)) {
        u.country = v.owner;
        delete u.volunteer;
        continue;
      }
      s.vols.splice(s.vols.indexOf(v), 1);
      addLog(world, 'volunteer', [v.owner, v.host], u.hex, `${countryName(world, v.owner)}の義勇の${unitDefs[u.type].name}、${countryName(world, v.host)}に到着。`);
    }
  }
  // 着いている義勇の部隊: 自動で戻る・A のふつうの部隊になる・関係
  const enemyLoss = new Map<string, number>();
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    const v = u.volunteer;
    if (!v) continue;
    const A = world.countries[v.owner], B = world.countries[v.host];
    if (!A?.alive) {
      // 送った国が滅んだ: その場で受けた国の部隊になる
      delete u.volunteer;
      continue;
    }
    // A が B の敵に宣戦した: 義勇の印が外れ、その場で A の部隊に
    if (B?.alive && A.atWarWith.some((e) => B.atWarWith.includes(e))) {
      u.country = v.owner;
      delete u.volunteer;
      ch.chunks.add(chunkOf(u.hex));
      continue;
    }
    const reason =
      !B?.alive || B.rebel
        ? 'host'
        : !B.atWarWith.length
          ? 'peace'
          : relationOf(world, v.owner, v.host) < 0
            ? 'rel'
            : A.atWarWith.length
              ? 'war'
              : B.atWarWith.some((c) => {
                    const st = relationState(world, v.owner, c);
                    return st === 'alliance' || st === 'nonAggression';
                  })
                ? 'pact'
                : '';
    if (reason) {
      sendBack(world, u, occ, ch);
      continue;
    }
    // 関係: B → A +0.1/日、B の敵 C → A は部隊 1 つにつき −0.05/日 (合わせて −0.3/日まで)
    addRelation(world, v.host, v.owner, ms(V.relHost));
    for (const c of B.atWarWith) {
      const k = `${c},${v.owner}`;
      enemyLoss.set(k, Math.max(ms(V.relEnemyCap), (enemyLoss.get(k) ?? 0) + ms(V.relEnemyPerUnit)));
    }
  }
  for (const [k, d] of [...enemyLoss].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [c, a] = k.split(',').map(Number);
    addRelation(world, c, a, d);
  }
}

// ------------------------------------------------------------------ コンピューターの国

function aiAidDay(world: World, occ: Occupancy, ch: Changes): void {
  const day = Math.floor(world.tick / DAY);
  for (const me of world.countries) {
    if (!me || !isAI(world, me.id)) continue;
    const p = personaOf(me);
    const wantsGive = p.alliance >= AI.giveAlliance;
    const wantsVol = (p.alliance >= V.aiAlliance || p.aggression >= V.aiAggression) && day % 7 === me.id % 7;
    if (!wantsGive && !wantsVol) continue;
    // 助ける相手: 関係 50 以上で戦争中、その敵と自分の関係が −20 以下 (番号の小さい順)
    for (const other of world.countries) {
      if (!other || other.id === me.id || !other.alive || other.rebel || !other.atWarWith.length) continue;
      if (relationOf(world, me.id, other.id) < ms(AI.giveRelation)) continue;
      if (!other.atWarWith.some((e) => e !== me.id && relationOf(world, me.id, e) <= ms(AI.giveEnemy))) continue;
      if (wantsGive) aiGive(world, me.id, other.id, p);
      if (wantsVol) aiVolunteers(world, me.id, other.id, occ, ch);
    }
  }
}

function aiGive(world: World, me: number, to: number, p: ReturnType<typeof personaOf>): void {
  if (aidBlock(world, me, to)) return;
  const s = aidOf(world);
  const A = world.countries[me], B = world.countries[to];
  s.aiLast ??= {};
  const key = `${me},${to}`;
  // 経済好きはあげずに貸す (30 日に 1 回)
  if (p.economy >= AI.loanEconomy) {
    if ((s.aiLast[key] ?? -Infinity) > world.tick - 30 * DAY) return;
    const res = needOf(world, me, to);
    if (!res) return;
    const amt = Math.floor((spare(A, res) * ms(AI.loanShare)) / K);
    if (amt < K) return;
    if (!offerLoan(world, me, to, res, amt / K, AI.loanDays, 'money')) s.aiLast[key] = world.tick;
    return;
  }
  // 余っている資源 (倉庫の 60% を超えた分) の 20% までを毎日 (相手に足りない資源から 1 つ)
  if (!s.flows.some((f) => f.from === me && f.to === to && f.once && f.loan === undefined)) {
    const res = needOf(world, me, to);
    if (res) {
      const amt = Math.floor((spare(A, res) * ms(AI.giveShare)) / K);
      if (amt >= K) sendAid(world, me, to, res, amt / K, 0);
    }
  }
  // 部隊の援助: 攻めっ気 6 以上かつ同盟好き 6 以上の国だけ、1 か月 1 つ (歩兵)
  if (p.aggression >= AI.unitAggression && p.alliance >= AI.unitAlliance && B.atWarWith.length) {
    const uk = `u${key}`;
    if ((s.aiLast[uk] ?? -Infinity) <= world.tick - 30 * DAY && !aidUnitBlock(world, me, to, 'infantry', 1)) {
      const def = unitTypeByKey.infantry;
      const id = world.nextJobId++;
      world.prodJobs.push({ id, country: me, unitType: def.id, count: 1, done: 0, progress: 0, deliverTo: to });
      s.aiLast[uk] = world.tick;
    }
  }
}

/** 倉庫の 60% を超えた分 */
function spare(c: World['countries'][number], res: string): number {
  return Math.max(0, (c.stock[res] ?? 0) - Math.floor((c.ledger.storeCap * ms(AI.spareShare)) / K));
}
/** 相手に足りない資源で、自分に余っている物 (相手の残りの少ない順 → 資源の並びの順)。お金は送らない */
function needOf(world: World, me: number, to: number): string | null {
  const A = world.countries[me], B = world.countries[to];
  const keys = AT.send.filter((k) => k !== 'money' && spare(A, k) >= K);
  keys.sort((x, y) => (B.stock[x] ?? 0) - (B.stock[y] ?? 0) || AT.send.indexOf(x) - AT.send.indexOf(y));
  return keys[0] ?? null;
}

function aiVolunteers(world: World, me: number, host: number, occ: Occupancy, ch: Changes): void {
  if (volunteerBlock(world, me, host)) return;
  if (ownedLandUnits(world, me) < V.aiMinUnits) return;
  const want = Math.ceil(volunteerCap(world, me) / 2) - volunteersOut(world, me);
  if (want <= 0) return;
  const free = pickVolunteers(world, me, want);
  if (free.length) sendVolunteers(world, me, host, free.map((u) => u.id), occ, ch);
}

/** 義勇に出せる部隊を n 個 (本土で待機している陸の部隊。歩兵 → 種類の番号 → 部隊の番号の順) */
export function pickVolunteers(world: World, me: number, n: number): Unit[] {
  const inf = unitTypeByKey.infantry?.id ?? 0;
  return [...world.units.values()]
    .filter((u) => u.country === me && unitFree(world, u) && !u.delegate && u.order.kind === 'idle')
    .sort((a, b) => (a.type === inf ? 0 : 1) - (b.type === inf ? 0 : 1) || a.type - b.type || a.id - b.id)
    .slice(0, n);
}

// ------------------------------------------------------------------ 画面へ

export type AidView = {
  accept: AcceptMode;
  /** 自分が出している・受けている援助 */
  flows: { id: number; from: number; to: number; res: string; perDay: number; daysLeft: number; once: boolean; loan: boolean }[];
  units: { id: number; from: number; to: number; unitKey: string; arrive: number; waiting: boolean }[];
  loans: { id: number; from: number; to: number; res: string; amount: number; days: number; repayRes: string; repay: number; state: 'offer' | 'active'; due?: number; until: number }[];
  /** 義勇軍: 出している数・上限・来ている数 (国ごと)・行き帰りの途中 */
  volunteers: { out: number; cap: number; byHost: Record<number, number>; incoming: Record<number, number>; mine: { id: number; host: number; unitKey: string }[]; free: number; transit: { id: number; unitKey: string; owner: number; host: number; back: boolean; arrive: number }[] };
  /** きのうの出入り (資源 → 量。fee = 運ぶ費用) */
  dayOut: Record<string, number>;
  dayIn: Record<string, number>;
};

export function aidView(world: World, me: number): AidView {
  const s = world.aid;
  const mine = <T extends { from: number; to: number }>(x: T) => x.from === me || x.to === me;
  const byHost: Record<number, number> = {};
  const incoming: Record<number, number> = {};
  const mineVol: { id: number; host: number; unitKey: string }[] = [];
  for (const u of world.units.values()) {
    if (!u.volunteer) continue;
    if (u.volunteer.owner === me) {
      byHost[u.volunteer.host] = (byHost[u.volunteer.host] ?? 0) + 1;
      mineVol.push({ id: u.id, host: u.volunteer.host, unitKey: unitDefs[u.type].key });
    }
    if (u.volunteer.host === me) incoming[u.volunteer.owner] = (incoming[u.volunteer.owner] ?? 0) + 1;
  }
  return {
    accept: acceptMode(world, me),
    flows: (s?.flows ?? []).filter(mine).map((f) => ({ id: f.id, from: f.from, to: f.to, res: f.res, perDay: f.perDay, daysLeft: f.daysLeft, once: !!f.once, loan: f.loan !== undefined })),
    units: (s?.units ?? []).filter(mine).map((a) => ({ id: a.id, from: a.from, to: a.to, unitKey: unitDefs[a.type].key, arrive: a.arrive, waiting: a.waitFrom !== undefined })),
    loans: (s?.loans ?? []).filter(mine).map((l) => ({ id: l.id, from: l.from, to: l.to, res: l.res, amount: l.amount, days: l.days, repayRes: l.repayRes, repay: l.repay, state: l.state, due: l.due, until: l.until })),
    volunteers: {
      out: volunteersOut(world, me),
      cap: volunteerCap(world, me),
      byHost,
      incoming,
      mine: mineVol.sort((a, b) => a.id - b.id),
      free: pickVolunteers(world, me, 99).length,
      transit: (s?.vols ?? []).filter((v) => v.owner === me || (v.host === me && !v.back)).map((v) => ({ id: v.unit.id, unitKey: unitDefs[v.unit.type].key, owner: v.owner, host: v.host, back: v.back, arrive: v.arrive })),
    },
    dayOut: s?.day?.out[me] ?? {},
    dayIn: s?.day?.in[me] ?? {},
  };
}

/** 外交の画面の「援助」の見積もり: いま届くか・道・運ぶ費用 (1 日分、× 1000) */
export function aidQuote(world: World, from: number, to: number, res: string, amount: number): { reason: string | null; route: Route['kind']; perDayCap: number; fee: number; volunteer: string | null } {
  const reason = SEND.has(res) ? aidBlock(world, from, to) : `${res} は送れない`;
  const amt = Math.floor(amount * K);
  const A = world.countries[from];
  if (res === 'money') {
    return { reason, route: 'none', perDayCap: Math.floor((Math.max(0, A.ledger.in.money ?? 0) * ms(AT.moneyShare)) / K), fee: 0, volunteer: volunteerBlock(world, from, to) };
  }
  const r = aidRoute(world, from, to);
  const cap = Math.min(Math.floor((A.ledger.storeCap * ms(AT.stockShare)) / K), r.cap);
  const fee = Math.floor((valueOf(res, Math.min(amt, cap)) * ms(r.kind === 'sea' ? AT.feeSea : AT.feeLand)) / K);
  return { reason: reason ?? (r.kind === 'none' ? '陸の道も海の線もない (いまは届かない)' : null), route: r.kind, perDayCap: cap, fee, volunteer: volunteerBlock(world, from, to) };
}
