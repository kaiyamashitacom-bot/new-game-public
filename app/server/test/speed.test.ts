// 世界の速さ (管理する人の setSpeed): ×0.5・×1・×2・×4。刻みの数で進むので、同じ命令なら同じ結果 (指紋) のまま。
// 速さは保存に残り、起動し直しても続く。変えた記録と朝刊 1 面・全員への知らせ。止める・更新の日の予告と食い違わない。サーバー部
import { describe, expect, it } from 'vitest';
import { buildEditions, stateHash, step, type CommandEnvelope, type World } from '@game/sim';
import { MS_PER_TICK, rebaseSpeed, targetTick, type ClockState } from '../src/clock';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const H = 3600 * 1000;

function room(time: FakeTime, store: MemoryStore) {
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 6,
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

describe('時計の速さ (rebaseSpeed)', () => {
  it('いまの刻みと途中の割合はそのまま、そこから先を新しい長さで数える', () => {
    const c: ClockState = { startedAt: 0, pausedMs: 7000, pausedSince: null };
    const now = 7000 + 10 * MS_PER_TICK + 2500; // 10.5 刻み
    expect(targetTick(c, now)).toBe(10);
    rebaseSpeed(c, now, MS_PER_TICK / 2, 10);
    expect(c.pausedMs).toBe(7000); // 止まっていた長さには触らない
    expect(targetTick(c, now)).toBe(10);
    expect(targetTick(c, now + 1250)).toBe(11); // 残りの半分 = 新しい長さの半分
    expect(targetTick(c, now + 1250 + 2500 * 4)).toBe(15);
    // 止めている間に変えても、止めた長さは数えない
    c.pausedSince = now;
    rebaseSpeed(c, now + 60_000, MS_PER_TICK * 2, 10);
    expect(targetTick(c, now + 60_000)).toBe(10);
  });
});

describe('世界の速さ (setSpeed)', () => {
  it(
    '×2 で倍の速さ。記録・朝刊・全員への知らせ。起動し直しても続き、指紋は命令の記録どおり',
    { timeout: 90_000 },
    () => {
      const time = new FakeTime();
      const store = new MemoryStore();
      const r = room(time, store);
      const a = join(r, 'かんり');
      const p = join(r, 'あそぶ人');
      time.advance(MS_PER_TICK * 4);
      const t0 = r.world.tick;
      // 管理する人だけ・選べる速さだけ
      p.send({ type: 'admin', op: 'setSpeed', speed: 2 });
      expect(p.c.last('error')?.message).toMatch(/管理する人だけ/);
      a.send({ type: 'admin', op: 'setSpeed', speed: 3 });
      expect(a.c.last('error')?.message).toMatch(/×0.5/);
      // 遊ぶ人は速さの知らせの命令を出せない
      p.send({ type: 'command', id: 1, cmd: { kind: 'announceSpeed', speed: 4 } });
      expect(p.c.last('reject')).toMatchObject({ id: 1, code: 'unknownCommand' });

      a.send({ type: 'admin', op: 'setSpeed', speed: 2 });
      expect(a.c.last('adminState')).toMatchObject({ speed: 2, msPerTick: 2500 });
      expect(a.c.last('adminState')!.speeds.at(-1)).toMatchObject({
        speed: 2,
        tick: t0,
        by: 'かんり',
        at: time.now(),
      });
      expect(p.c.last('speed')).toMatchObject({ speed: 2, msPerTick: 2500, tick: t0 }); // 全員の画面へ
      expect(p.c.last('serverLog')!.entries[0].text).toMatch(/×1 → ×2/);
      time.advance(10_000);
      expect(r.world.tick).toBe(t0 + 4); // 現実 10 秒 = 4 刻み
      // 世界の記録 (全員に見える) と朝刊 1 面
      const e = r.world.log.find((x) => x.kind === 'worldSpeed')!;
      expect(e.text).toMatch(/×2 になった \(現実 1 時間でゲーム 2 か月\)/);
      expect(p.c.of('log').some((m) => m.entries.some((x) => x.kind === 'worldSpeed'))).toBe(true);
      const me = r.world.countries.find((c) => c && c.alive)!.id;
      const front = buildEditions(r.world, me, 0, r.world.tick)[0].front;
      expect(front.some((x) => x.kind === 'worldSpeed')).toBe(true);

      // ふつうに閉じて起動し直す → ×2 のまま
      r.close();
      const r2 = room(time, store);
      const a2 = join(r2, 'かんり');
      expect(a2.c.last('welcome')!.msPerTick).toBe(2500);
      const t1 = r2.world.tick;
      time.advance(10_000);
      expect(r2.world.tick).toBe(t1 + 4);
      // ×0.5 にして、落ちてから作り直す (命令の記録から) → 止まらず、指紋も同じ
      a2.send({ type: 'admin', op: 'setSpeed', speed: 0.5 });
      const t2 = r2.world.tick;
      time.advance(20_000);
      expect(r2.world.tick).toBe(t2 + 2);
      expect(r2.world.log.filter((x) => x.kind === 'worldSpeed').map((x) => x.text)).toEqual([
        expect.stringMatching(/×2/),
        expect.stringMatching(/×0.5 になった \(現実 2 時間でゲーム 1 か月\)/),
      ]);
      const hash = stateHash(r2.world);
      const tick = r2.world.tick;
      r2.crash();
      const r3 = room(time, store);
      expect(r3.halted).toBeNull();
      time.advance(1); // 起きて、落ちていた間の刻みを ×0.5 のまま追いつく
      expect(r3.world.tick).toBe(tick);
      expect(stateHash(r3.world)).toBe(hash);
      // 同じ命令を速さなしで 1 刻みずつ当てても、同じ指紋 (速さは世界の中身に入らない)
      const w = makeWorld(6);
      const rows = [...store.cmds.values()].sort((x, y) => x.seq - y.seq);
      while (w.tick < tick) {
        const env = rows
          .filter((x) => x.tick === w.tick)
          .map((x) => ({
            country: x.country,
            seq: x.seq,
            cmd: JSON.parse(x.cmd),
            ...(x.role ? { role: x.role } : {}),
          }));
        step(w, env as CommandEnvelope[]);
      }
      expect(stateHash(w)).toBe(hash);
      r3.crash();
    },
  );

  it('止めている間・更新の日の予告と食い違わない', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const r = room(time, store);
    const a = join(r, 'かんり');
    time.advance(MS_PER_TICK * 2);
    // 止めている間に ×4 → 刻みは進まず、動かしてから 4 倍
    a.send({ type: 'admin', op: 'pause' });
    const t0 = r.world.tick;
    a.send({ type: 'admin', op: 'setSpeed', speed: 4 });
    time.advance(60_000);
    expect(r.world.tick).toBe(t0);
    a.send({ type: 'admin', op: 'resume' });
    time.advance(5000);
    expect(r.world.tick).toBe(t0 + 4);
    // 更新の日の予告 (現実の時刻) → 速さを変えたら刻みを数え直して予告し直す。その時刻 (現実) に止まる
    const at = time.now() + 25 * H;
    a.send({ type: 'admin', op: 'announceUpdate', at, note: '表' });
    const before = a.c.last('adminState')!.update!.atTick;
    expect(before).toBe(r.world.tick + (25 * H) / 1250);
    a.send({ type: 'admin', op: 'setSpeed', speed: 1 });
    const u = a.c.last('adminState')!.update!;
    expect(u).toMatchObject({ at, state: 'announced', note: '表' });
    expect(u.atTick).toBe(r.world.tick + (25 * H) / MS_PER_TICK);
    expect(a.c.last('updateNotice')!.update!.atTick).toBe(u.atTick);
    expect(targetTick(r.clockState, at)).toBe(u.atTick); // 予告の刻み = その時刻の刻み
    time.advance(MS_PER_TICK);
    expect(r.world.log.filter((x) => x.kind === 'updateNotice').length).toBe(2); // 予告し直した
    time.jump(25 * H);
    time.advance(1000);
    expect(a.c.last('updateNotice')!.update!.state).toBe('stopped'); // 止まるのは現実の時刻のまま
    r.crash();
  });
});
