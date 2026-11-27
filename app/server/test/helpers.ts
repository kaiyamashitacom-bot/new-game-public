// 試験用の差し口: 手で進める時計とアラーム、つないだふりの Conn
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { generateWorldFromData } from '@game/worldgen';
import { prepareWorld, type World } from '@game/sim';
import type { Alarm, Auth, Clock, Conn } from '../src/ports';
import { unpackFrame } from '../src/wire';
import type { ServerMsg } from '../src/protocol';

let mapBytes: Uint8Array | undefined;
export function realWorld(seed: number): World {
  mapBytes ??= gunzipSync(
    readFileSync(fileURLToPath(new URL('../../packages/data/world/map.bin.gz', import.meta.url))),
  );
  const w = generateWorldFromData(mapBytes, seed);
  prepareWorld(w);
  return w;
}

/** 手で進める時計。advance で時刻を進め、その間のアラームを順に鳴らす */
export class FakeTime implements Clock, Alarm {
  t: number;
  private at: number | null = null;
  private fn: (() => void) | null = null;
  constructor(start = 1_800_000_000_000) {
    this.t = start;
  }
  now() {
    return this.t;
  }
  set(at: number, fn: () => void) {
    this.at = at;
    this.fn = fn;
  }
  clear() {
    this.at = null;
    this.fn = null;
  }
  get nextAt() {
    return this.at;
  }
  /** ms だけ進める (途中のアラームを鳴らす)。鳴った回数 */
  advance(ms: number): number {
    const end = this.t + ms;
    let n = 0;
    while (this.at !== null && this.at <= end) {
      this.t = Math.max(this.t, this.at);
      const f = this.fn!;
      this.at = null;
      this.fn = null;
      f();
      n++;
    }
    this.t = end;
    return n;
  }
  /** アラームを鳴らさずに時刻だけ進める (サーバーが止まっていた) */
  jump(ms: number) {
    this.t += ms;
  }
}

export class FakeConn implements Conn {
  msgs: ServerMsg[] = [];
  bytes = 0;
  closed: { code?: number; reason?: string } | null = null;
  send(frame: Uint8Array) {
    this.bytes += frame.length;
    let buf = frame;
    if (buf[0] === 1) buf = new Uint8Array(gunzipSync(buf.subarray(1)));
    this.msgs.push(unpackFrame(buf) as ServerMsg);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  of<T extends ServerMsg['type']>(type: T): Extract<ServerMsg, { type: T }>[] {
    return this.msgs.filter((m) => m.type === type) as Extract<ServerMsg, { type: T }>[];
  }
  last<T extends ServerMsg['type']>(type: T): Extract<ServerMsg, { type: T }> | undefined {
    const l = this.of(type);
    return l[l.length - 1];
  }
}

/** 試験用のログイン: devName をそのまま名前に */
export const testAuth: Auth = {
  authenticate(h) {
    return h.devName ? { player: h.devName } : { reject: 'ログインしていない' };
  },
};
