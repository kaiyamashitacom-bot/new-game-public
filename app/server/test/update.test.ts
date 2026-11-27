// 更新の日 (S3-14): 予告 (24 時間前) → その時刻に世界を止めて写し → 新しい版で読み直し、止めていた長さは数えずに動かす。サーバー部
import { describe, expect, it } from 'vitest';
import { RULES_VERSION, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const H = 3600 * 1000;

describe('更新の日 (S3-14)', () => {
  it('予告 → 止めて写し → 新しい版で読み直して動かす', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const opts = {
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store,
      auth: testAuth,
      makeWorld,
      seed: 4,
      admins: ['かんり'],
    };
    const r = new WorldRoom(opts);
    r.open();
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' });
    time.advance(5000 * 3);
    // 24 時間より前は断る
    send({ type: 'admin', op: 'announceUpdate', at: time.now() + H, note: '補給の表' });
    expect(c.last('error')?.message).toMatch(/24 時間/);
    const at = time.now() + 24 * H + 10_000;
    send({ type: 'admin', op: 'announceUpdate', at, note: '補給の表' });
    expect(c.last('adminState')!.update).toMatchObject({ at, state: 'announced', note: '補給の表' });
    expect(c.last('updateNotice')!.update!.state).toBe('announced');
    const row = [...store.cmds.values()].find((x) => JSON.parse(x.cmd).kind === 'announceUpdate')!;
    expect(row.role).toBe('admin');
    time.advance(5000 * 3);
    expect(r.world.log.some((e) => e.kind === 'updateNotice')).toBe(true); // 世界の記録 (朝刊) に出た
    // あとから入った人にも予告が届く
    const d = new FakeConn();
    r.connect(d, { remoteAddress: '127.0.0.1' }).onMessage(
      JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'あとから' }),
    );
    expect(d.last('updateNotice')!.update!.at).toBe(at);
    // その時刻まで (サーバーは寝ていた) → 起きたら止めて写しを取る
    time.jump(24 * H + 20_000);
    time.advance(1000);
    expect(c.last('updateNotice')!.update!.state).toBe('stopped');
    const stopTick = r.world.tick;
    time.advance(60_000);
    expect(r.world.tick).toBe(stopTick); // 止まっている
    r.close();
    // 新しい版で立ち上げ直す (ルールの版が変わった = 保存の meta が古い版)
    store.setMeta('rulesVersion', '0');
    time.jump(2 * H); // 入れかえに 2 時間
    const r2 = new WorldRoom(opts);
    r2.open();
    expect(r2.world.tick).toBe(stopTick);
    expect(r2.world.log.at(-1)!.kind).toBe('updateDay');
    expect(store.getMeta('rulesVersion')).toBe(String(RULES_VERSION));
    expect(store.serverLog().some((e) => e.kind === 'updateDay')).toBe(true);
    // 止めていた長さは数えない: 動き出してから 10 刻みぶんだけ進む
    const e = new FakeConn();
    r2.connect(e, { remoteAddress: '127.0.0.1' }).onMessage(
      JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' }),
    );
    time.advance(5000 * 10);
    expect(r2.world.tick - stopTick).toBeGreaterThanOrEqual(9);
    expect(r2.world.tick - stopTick).toBeLessThanOrEqual(11);
    expect(e.of('updateNotice')).toHaveLength(0); // 予告は消えた
  });
});
