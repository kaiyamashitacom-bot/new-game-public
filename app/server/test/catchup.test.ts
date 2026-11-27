// 1 回の起き上がり・呼び出しで計算するのは MAX_TICKS_PER_WAKE 刻みまで (DO の計算時間の上限 30 秒、11/16 本番が止まった件)。
// 起動し直し・更新の日・世界の速さを変えるときも、遅れを 1 回で全部は回さない。残りはすぐ次の起き上がりで。サーバー部
import { describe, expect, it } from 'vitest';
import { type World } from '@game/sim';
import { MAX_TICKS_PER_WAKE, MS_PER_TICK, targetTick, type ClockState } from '../src/clock';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const H = 3600 * 1000;
const BACKLOG = MAX_TICKS_PER_WAKE * 2 + 30;

function room(time: StepTime, store: MemoryStore) {
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 8,
    admins: ['かんり'],
  });
  r.open();
  return r;
}
function join(r: WorldRoom, name: string) {
  const c = new FakeConn();
  const h = r.connect(c, { remoteAddress: '127.0.0.1' });
  const send = (m: unknown) => h.onMessage(JSON.stringify(m));
  send({ type: 'hello', version: 1, lastTick: -1, devName: name });
  return { c, send };
}
/** アラームを 1 回ずつ鳴らせる時計 (FakeTime の advance は、すぐ次のアラームも同じ呼び出しの中で続けて鳴らす) */
class StepTime extends FakeTime {
  private due: { at: number; fn: () => void } | null = null;
  override set(at: number, fn: () => void) {
    this.due = { at, fn };
  }
  override clear() {
    this.due = null;
  }
  override get nextAt() {
    return this.due?.at ?? null;
  }
  /** 時刻だけ進める (途中のアラームは鳴らさない。遅れても 10 分以内なら止まっていた扱いにならない) */
  override advance(ms: number): number {
    this.t += ms;
    return 0;
  }
  /** 次のアラームを 1 回だけ鳴らす (時刻はその時刻まで進める) */
  fireOne(): boolean {
    const d = this.due;
    if (!d) return false;
    this.due = null;
    this.t = Math.max(this.t, d.at);
    d.fn();
    return true;
  }
}
/** 起き上がり 1 回ずつ進め、1 回ごとに進んだ刻みの数 */
function wakes(r: WorldRoom, time: StepTime, until: () => boolean, max = 20): number[] {
  const steps: number[] = [];
  for (let k = 0; k < max && !until(); k++) {
    const t = r.world.tick;
    if (!time.fireOne()) break;
    steps.push(r.world.tick - t);
  }
  return steps;
}

describe('1 回に計算する刻みの上限 (DO の 30 秒)', () => {
  it('起動し直したとき: open では計算せず、起き上がりごとに上限まで', { timeout: 60_000 }, () => {
    const time = new StepTime();
    const store = new MemoryStore();
    const r = room(time, store);
    for (let k = 0; k < 3; k++) time.fireOne();
    r.close();
    // 保存の時計を BACKLOG 刻みぶん前へ (止まっていた扱いにならない遅れ)
    const c = JSON.parse(store.getMeta('clock')!) as ClockState;
    c.startedAt -= MS_PER_TICK * BACKLOG;
    store.setMeta('clock', JSON.stringify(c));
    const r2 = room(time, store);
    const t0 = r2.world.tick;
    const goal = targetTick(r2.clockState, time.now());
    expect(goal - t0).toBeGreaterThan(MAX_TICKS_PER_WAKE * 2);
    expect(r2.world.tick).toBe(t0); // 起動 (open) では刻みを計算しない
    const steps = wakes(r2, time, () => r2.world.tick >= goal);
    expect(r2.world.tick).toBe(goal);
    expect(Math.max(...steps)).toBe(MAX_TICKS_PER_WAKE);
    expect(steps.length).toBeGreaterThanOrEqual(3);
    r2.close();
  });

  it('更新の日: その時刻の刻みまで分けて追いついてから止める', { timeout: 60_000 }, () => {
    const time = new StepTime();
    const store = new MemoryStore();
    const r = room(time, store);
    const a = join(r, 'かんり');
    for (let k = 0; k < 2; k++) time.fireOne();
    a.send({ type: 'admin', op: 'announceUpdate', at: time.now() + 25 * H, note: '表' });
    // 予告の時刻を「すぐ」に書きかえ、時計を BACKLOG 刻みぶん前へ (時刻が来たとき、計算が遅れている)
    const u = JSON.parse(store.getMeta('update')!) as { at: number };
    const at = time.now() + 1000;
    store.setMeta('update', JSON.stringify({ ...u, at }));
    r.clockState.startedAt -= MS_PER_TICK * BACKLOG;
    const goal = targetTick(r.clockState, at);
    time.advance(1000);
    const steps = wakes(r, time, () => a.c.last('updateNotice')?.update?.state === 'stopped');
    expect(a.c.last('updateNotice')!.update!.state).toBe('stopped');
    expect(r.world.tick).toBeGreaterThanOrEqual(goal);
    const all = [r.world.tick - goal, ...steps];
    expect(Math.max(...all)).toBeLessThanOrEqual(MAX_TICKS_PER_WAKE);
    r.close();
  });

  it(
    '世界の速さを変える: 遅れは 1 回ぶんだけ計算し、残りは新しい速さでも同じ刻みの数のまま次で',
    { timeout: 60_000 },
    () => {
      const time = new StepTime();
      const store = new MemoryStore();
      const r = room(time, store);
      const a = join(r, 'かんり');
      for (let k = 0; k < 2; k++) time.fireOne();
      r.clockState.startedAt -= MS_PER_TICK * BACKLOG;
      const t0 = r.world.tick;
      const goal = targetTick(r.clockState, time.now());
      a.send({ type: 'admin', op: 'setSpeed', speed: 2 });
      expect(a.c.last('adminState')).toMatchObject({ speed: 2 });
      expect(r.world.tick - t0).toBe(MAX_TICKS_PER_WAKE);
      expect(targetTick(r.clockState, time.now())).toBe(goal); // 遅れの刻みの数は変わらない
      const steps = wakes(r, time, () => r.world.tick >= goal);
      expect(r.world.tick).toBe(goal);
      expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_TICKS_PER_WAKE);
      r.close();
    },
  );
});
