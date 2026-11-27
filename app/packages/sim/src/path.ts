// 道さがし (A*) と、出発点の多い最短距離 (ダイクストラ)。重さはすべて整数。
// 同じ重さのときは「マスの番号の小さい方」から調べるので、どの端末でも同じ道になる。
import { distance, neighbors, type MapLayout } from './hex';

/**
 * 小さい順に取り出す箱。(重さ, マスの番号) の小さい順。
 * 速くするため「重さ × 2^23 + マスの番号」を 1 つの数にして比べる (マスの番号は 2^23 = 約 838 万未満、重さは 2^30 未満)
 */
const SHIFT = 8388608; // 2^23
export class Heap {
  private a: number[] = [];
  get size(): number {
    return this.a.length;
  }
  clear(): void {
    this.a.length = 0;
  }
  push(key: number, val: number): void {
    const a = this.a;
    const k = key * SHIFT + val;
    let i = a.length;
    a.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p] <= k) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = k;
  }
  /** 一番小さいものの値 (マスの番号) を取り出す。鍵は lastKey に入る */
  lastKey = 0;
  pop(): number {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    const n = a.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const m = r < n && a[r] < a[l] ? r : l;
        if (a[m] >= last) break;
        a[i] = a[m];
        i = m;
      }
      a[i] = last;
    }
    const key = Math.floor(top / SHIFT);
    this.lastKey = key;
    return top - key * SHIFT;
  }
}

/** 調べもの用の使い回す配列 (マスの番号で引く)。毎回 0 に戻さず、「何回目か」の印で区別する */
class Scratch {
  cap = 0;
  stamp = new Uint32Array(0);
  dist = new Int32Array(0);
  from = new Int32Array(0);
  closed = new Uint32Array(0);
  round = 0;
  ensure(n: number): void {
    if (n <= this.cap) return;
    this.cap = n;
    this.stamp = new Uint32Array(n);
    this.dist = new Int32Array(n);
    this.from = new Int32Array(n);
    this.closed = new Uint32Array(n);
    this.round = 0;
  }
  next(): number {
    this.round++;
    if (this.round === 0xffffffff) {
      this.stamp.fill(0);
      this.closed.fill(0);
      this.round = 1;
    }
    return this.round;
  }
}

const scratchA = new Scratch();
const scratchD = new Scratch();
const heap = new Heap();
const nb = new Int32Array(6);

/**
 * 1 歩の重さ。from → to (方向 dir)。入れないなら -1。
 * 重さは 1000 倍の整数 (平地 1000)。
 */
export type StepCost = (from: number, to: number, dir: number) => number;

/**
 * A* の道さがし。見つかれば from を含まない道 (to まで) を返す。見つからなければ null。
 * minStep: 1 歩の重さの最小 (見積もりに使う。小さすぎると遅く、大きすぎると最短でなくなる)。
 * maxNodes: 調べるマスの上限 (重すぎるのを防ぐ)。
 */
export function findPath(
  layout: MapLayout,
  from: number,
  to: number,
  cost: StepCost,
  minStep: number,
  maxNodes = 200000,
): number[] | null {
  if (from === to) return [];
  const s = scratchA;
  s.ensure(layout.capacity << 10);
  const round = s.next();
  heap.clear();
  s.stamp[from] = round;
  s.dist[from] = 0;
  s.from[from] = -1;
  heap.push(distance(layout, from, to) * minStep, from);
  let seen = 0;
  while (heap.size > 0) {
    const cur = heap.pop();
    if (s.closed[cur] === round) continue;
    s.closed[cur] = round;
    if (cur === to) break;
    if (++seen > maxNodes) return null;
    neighbors(layout, cur, nb);
    const g = s.dist[cur];
    for (let d = 0; d < 6; d++) {
      const n = nb[d];
      if (n < 0 || s.closed[n] === round) continue;
      const c = cost(cur, n, d);
      if (c < 0) continue;
      const ng = g + c;
      if (s.stamp[n] !== round || ng < s.dist[n]) {
        s.stamp[n] = round;
        s.dist[n] = ng;
        s.from[n] = cur;
        heap.push(ng + distance(layout, n, to) * minStep, n);
      }
    }
  }
  if (s.closed[to] !== round) return null;
  const path: number[] = [];
  for (let h = to; h !== from; h = s.from[h]) path.push(h);
  path.reverse();
  return path;
}

/**
 * 出発点の多い最短距離 (ダイクストラ)。visit(hex, dist) を近い順に呼ぶ。
 * maxDist を超えたら止める。戻り値: 調べたマスの数。
 */
export function multiSourceDistances(
  layout: MapLayout,
  sources: number[],
  cost: StepCost,
  maxDist: number,
  visit: (hex: number, dist: number) => void,
): number {
  const s = scratchD;
  s.ensure(layout.capacity << 10);
  const round = s.next();
  const h = new Heap();
  for (const src of sources) {
    if (s.stamp[src] === round) continue;
    s.stamp[src] = round;
    s.dist[src] = 0;
    h.push(0, src);
  }
  let count = 0;
  while (h.size > 0) {
    const cur = h.pop();
    if (s.closed[cur] === round) continue;
    s.closed[cur] = round;
    const g = s.dist[cur];
    visit(cur, g);
    count++;
    neighbors(layout, cur, nb);
    for (let d = 0; d < 6; d++) {
      const n = nb[d];
      if (n < 0 || s.closed[n] === round) continue;
      const c = cost(cur, n, d);
      if (c < 0) continue;
      const ng = g + c;
      if (ng > maxDist) continue;
      if (s.stamp[n] !== round || ng < s.dist[n]) {
        s.stamp[n] = round;
        s.dist[n] = ng;
        h.push(ng, n);
      }
    }
  }
  return count;
}
