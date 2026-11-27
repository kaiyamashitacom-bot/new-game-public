// 段階 5 (景気・世界の出来事・海峡) の知らせがサーバーの世界でも届く (views2b の stage5Msg・room の sendOwn)。サーバー部 11/16
import { describe, expect, it } from 'vitest';
import { stateHash, step, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { stage5Msg } from '../src/views2b';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('段階 5 の知らせ', () => {
  it('stage5Msg は世界を変えない (指紋)。景気・海峡の一覧が入る', { timeout: 60_000 }, () => {
    const w = makeWorld(3);
    for (let t = 0; t < 24; t++) step(w);
    const me = w.countries.find((c) => c && c.alive)!.id;
    const h = stateHash(w);
    const m = stage5Msg(w, me);
    expect(stateHash(w)).toBe(h);
    expect(m.type).toBe('stage5');
    expect(m.economy?.world.level).toBe(100_000);
    expect(m.straits.some((s) => s.name === 'ザルド海峡')).toBe(true);
    expect(m.events).toEqual({ open: [], recent: [] });
  });

  it('つないだ人に stage5 が届き、answerEvent などの命令を受ける', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 3,
      allowClaim: true,
    });
    r.open();
    const me = r.world.countries.find((c) => c && c.alive)!.id;
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'あき' });
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 30);
    expect(c.last('stage5' as never)).toBeTruthy();
    send({ type: 'command', id: 2, cmd: { kind: 'answerEvent', id: 99, option: 0 } });
    time.advance(5000 * 2);
    const res = c
      .of('commandResult')
      .filter((x) => (x as { kind: string }).kind === 'answerEvent')
      .at(-1) as { ok: boolean; reason?: string } | undefined;
    expect(res?.ok).toBe(false);
    expect(res?.reason).toMatch(/済んだ/);
    r.crash();
  });
});
