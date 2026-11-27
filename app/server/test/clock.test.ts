// S3-02 時計と進め方 / S3-03 保存と作り直し
import { describe, expect, it } from 'vitest';
import { stateHash, type World } from '@game/sim';
import {
  IDLE_WAKE_MS,
  MAX_TICKS_PER_WAKE,
  MS_PER_TICK,
  targetTick,
  nextWake,
  absorbOutage,
} from '../src/clock';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

const SLOW = !!process.env.SLOW;
/** ふつうは 2 日ぶん (48 × 10 = 480 刻み)、SLOW=1 で S3-02 の 2,880 刻み (4 か月) */
const TICKS = SLOW ? 2880 : 480;

let base: World | undefined;
function makeWorld(seed: number): World {
  // 世界づくりは重いので 1 回だけ作り、写しを渡す
  base ??= realWorld(seed);
  return structuredCloneWorld(base);
}
function structuredCloneWorld(w: World): World {
  return structuredClone(w);
}

function room(store = new MemoryStore(), time = new FakeTime()) {
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 7,
  });
  r.open();
  return { r, store, time };
}

describe('時計の計算', () => {
  it('今の刻み = (今 − 始まり − 止まっていた長さ) ÷ 5 秒', () => {
    const c = { startedAt: 1000, pausedMs: 0, pausedSince: null };
    expect(targetTick(c, 1000 + MS_PER_TICK * 10 + 4999)).toBe(10);
    c.pausedMs = MS_PER_TICK * 3;
    expect(targetTick(c, 1000 + MS_PER_TICK * 10)).toBe(7);
  });
  it('だれもいないと 10 分後、つないでいると次の刻み', () => {
    const c = { startedAt: 0, pausedMs: 0, pausedSince: null };
    expect(nextWake(c, 0, 100, false)).toBe(100 + IDLE_WAKE_MS);
    expect(nextWake(c, 0, 100, true)).toBe(MS_PER_TICK);
    expect(nextWake(c, 0, MS_PER_TICK * 2, true)).toBe(MS_PER_TICK * 2); // 遅れていればすぐ
  });
  it('予定より 10 分を超えて遅れたら、その長さを止まっていた扱いにする', () => {
    const c = { startedAt: 0, pausedMs: 0, pausedSince: null };
    expect(absorbOutage(c, 1000, 1000 + 9 * 60_000)).toBe(0);
    expect(absorbOutage(c, 1000, 1000 + 3 * 3_600_000)).toBe(3 * 3_600_000);
    expect(c.pausedMs).toBe(3 * 3_600_000);
  });
});

describe('世界の部屋: 1 刻みずつとまとめての指紋 (S3-02)', () => {
  it(`つないでいて 1 刻みずつ ${TICKS} 刻み = だれもいず 120 刻みずつまとめて`, { timeout: 600_000 }, () => {
    // A: だれかがつないでいる (5 秒ごとに 1 刻み)
    const a = room();
    const conn = new FakeConn();
    const ha = a.r.connect(conn, { remoteAddress: '127.0.0.1' });
    ha.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'あ' }));
    let wakesA = 0;
    while (a.r.world.tick < TICKS) wakesA += a.time.advance(MS_PER_TICK);
    // B: だれもいない (10 分ごとに起きる)
    const b = room();
    let wakesB = 0;
    while (b.r.world.tick < TICKS) wakesB += b.time.advance(IDLE_WAKE_MS);
    expect(a.r.world.tick).toBe(TICKS);
    expect(b.r.world.tick).toBe(TICKS);
    expect(wakesA).toBeGreaterThanOrEqual(TICKS);
    expect(wakesB).toBeGreaterThanOrEqual(TICKS / 120);
    expect(stateHash(a.r.world)).toBe(stateHash(b.r.world));
    expect(conn.of('tick').length).toBeGreaterThanOrEqual(TICKS);
  });

  it(
    `1 回の起き上がりで計算するのは ${MAX_TICKS_PER_WAKE} 刻みまで (残りはすぐ次に)`,
    { timeout: 120_000 },
    () => {
      const { r, time } = room();
      // 管理する人が止めていた間を取り消したなどで、500 刻み遅れている (止まっていた扱いにならない遅れ)
      r.clockState.startedAt -= MS_PER_TICK * 500;
      r.wake();
      expect(r.world.tick).toBe(MAX_TICKS_PER_WAKE);
      time.advance(0); // 残りはすぐ次の起き上がりで
      expect(r.world.tick).toBe(500);
    },
  );
});

describe('保存と作り直し (S3-03)', () => {
  it('命令つきで進めて落ちても、写し + 命令の記録から同じ指紋に戻る', { timeout: 300_000 }, () => {
    // 止めずに進めた世界
    const ref = room();
    const play = (r: WorldRoom, time: FakeTime, upTo: number) => {
      const conn = new FakeConn();
      const h = r.connect(conn, { remoteAddress: '127.0.0.1' });
      h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'い' }));
      while (r.world.tick < upTo) {
        if (r.world.tick === 30) {
          const c = r.world.countries.find((x) => x && x.alive && !x.isPlayer)!;
          h.onMessage(
            JSON.stringify({
              type: 'command',
              id: 1,
              cmd: { kind: 'setPlayer', isPlayer: true },
              country: c.id,
            }),
          );
          const u = [...r.world.units.values()].find((x) => x.country === c.id)!;
          h.onMessage(JSON.stringify({ type: 'command', id: 2, cmd: { kind: 'hold', unitIds: [u.id] } }));
        }
        time.advance(MS_PER_TICK);
      }
      return { conn, h };
    };
    // 試験の世界の setPlayer は開発用 (allowClaim)
    const mk = (store = new MemoryStore(), time = new FakeTime()) => {
      const r = new WorldRoom({
        codec: nodeCodec,
        clock: time,
        alarm: time,
        store,
        auth: testAuth,
        makeWorld,
        seed: 7,
        allowClaim: true,
      });
      r.open();
      return { r, store, time };
    };
    const A = mk();
    play(A.r, A.time, 100);
    const want = stateHash(A.r.world);
    void ref;

    // 同じことをして 70 刻みで落ちる → 新しい部屋で開き直して 100 刻みまで
    const B = mk();
    play(B.r, B.time, 70);
    B.r.crash();
    const B2 = new WorldRoom({
      codec: nodeCodec,
      clock: B.time,
      alarm: B.time,
      store: B.store,
      auth: testAuth,
      makeWorld,
      allowClaim: true,
    });
    B2.open();
    expect(B2.halted).toBeNull();
    expect(B2.world.tick).toBeLessThanOrEqual(70);
    // 遊ぶ人がつなぎ直す (つないでいる間は 1 刻みずつ)
    const c2 = new FakeConn();
    B2.connect(c2, { remoteAddress: '127.0.0.1' }).onMessage(
      JSON.stringify({ type: 'hello', version: 1, lastTick: 69, devName: 'い' }),
    );
    expect(c2.last('welcome')?.country).toBe(A.r.world.countries.find((c) => c && c.isPlayer)!.id);
    while (B2.world.tick < 100) B.time.advance(MS_PER_TICK);
    expect(B2.world.tick).toBe(100);
    expect(stateHash(B2.world)).toBe(want);
  });

  it('写しの指紋が作り直しと違えば、止まって待つ', { timeout: 120_000 }, () => {
    const { r, store, time } = room();
    while (r.world.tick < 60) time.advance(IDLE_WAKE_MS);
    r.close();
    // いまの写しの指紋を書きかえる (壊れた)
    const day = store.listSnapshots('day')[0];
    store.snaps.get(day.id)!.hash = 'deadbeef';
    const r2 = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
    });
    r2.open();
    expect(r2.halted).toMatch(/違う/);
    const t = r2.world.tick;
    time.advance(IDLE_WAKE_MS * 3);
    expect(r2.world.tick).toBe(t);
    expect(store.logs.some((l) => l.kind === 'restoreMismatch')).toBe(true);
  });

  it(
    '3 時間止まっていたら、世界の時計も止まっていた (宣戦の猶予の残りが減らない)',
    { timeout: 120_000 },
    () => {
      const { r, store, time } = room();
      while (r.world.tick < 120) time.advance(IDLE_WAKE_MS);
      r.crash();
      const before = r.world.tick;
      time.jump(3 * 3_600_000);
      const r2 = new WorldRoom({
        codec: nodeCodec,
        clock: time,
        alarm: time,
        store,
        auth: testAuth,
        makeWorld,
      });
      r2.open();
      time.advance(0);
      // 落ちる前の予定の時刻からの続き: 3 時間ぶん (2,160 刻み) は進まない
      expect(r2.world.tick - before).toBeLessThan(130);
      expect(store.logs.some((l) => l.kind === 'outage' && /3 時間/.test(l.text))).toBe(true);
    },
  );
});

describe('ログアウト中の交代の印 (S3-07、sim の setAway を待つ間も記録は作る)', () => {
  it('閉じて現実 5 分で on、戻ったら off を命令の記録に入れる', { timeout: 120_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 7,
      allowClaim: true,
      away: true,
    });
    r.open();
    const pick = r.world.countries.find((c) => c && c.alive)!.id;
    const c1 = new FakeConn();
    const h = r.connect(c1, { remoteAddress: '127.0.0.1' });
    h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'る' }));
    h.onMessage(
      JSON.stringify({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: pick }),
    );
    time.advance(MS_PER_TICK * 2);
    h.onClose();
    time.advance(4 * 60_000);
    const away = () =>
      [...store.cmds.values()]
        .filter((c) => JSON.parse(c.cmd).kind === 'setAway')
        .map((c) => JSON.parse(c.cmd));
    expect(away()).toEqual([]);
    time.advance(2 * 60_000);
    expect(away()).toEqual([{ kind: 'setAway', nation: pick, on: true }]);
    const h2 = r.connect(new FakeConn(), { remoteAddress: '127.0.0.1' });
    h2.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'る' }));
    expect(away()).toEqual([
      { kind: 'setAway', nation: pick, on: true },
      { kind: 'setAway', nation: pick, on: false },
    ]);
    r.crash();
  });
});
