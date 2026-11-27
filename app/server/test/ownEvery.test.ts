// 国の中身 (帳簿ほか) は 3 刻みに 1 回作り、同じ国の人が何台つないでいても 1 回だけ作る (11/18「ラグい」)。総合受付
import { describe, expect, it } from 'vitest';
import { stateHash, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('国の中身を送る間', () => {
  it('3 刻みに 1 回。同じ国の 2 台には同じ中身', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 7,
      allowClaim: true,
      admins: ['かんり'],
    });
    r.open();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const conns = [new FakeConn(), new FakeConn()];
    const hs = conns.map((c) => r.connect(c, { remoteAddress: '127.0.0.1' }));
    for (const h of hs)
      h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: 'かんり' }));
    hs[0].onMessage(
      JSON.stringify({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me }),
    );
    time.advance(5000 * 3);
    // 刻みごとに帳簿の中身を変えて、送られた回数を数える
    const before = conns.map((c) => c.of('ledger').length);
    for (let i = 0; i < 9; i++) {
      r.world.countries[me].exclave = [1000 + i];
      time.advance(5000);
    }
    const sent = conns.map((c, k) => c.of('ledger').length - before[k]);
    expect(sent[0]).toBeGreaterThanOrEqual(2);
    expect(sent[0]).toBeLessThanOrEqual(4); // 毎刻みなら 9
    expect(sent[1]).toBe(sent[0]);
    expect(JSON.stringify(conns[0].last('ledger'))).toBe(JSON.stringify(conns[1].last('ledger')));
    // 測る命令 (管理する人だけ) は世界を変えない
    const hash = stateHash(r.world);
    for (const piece of [
      'clone',
      'fog',
      'own',
      'view',
      'countries',
      'ownership',
      'step',
      'phase:move',
      'phase:aiDay',
      'phase:market',
      'census',
      'dump',
      'dump:0',
    ])
      hs[0].onMessage(JSON.stringify({ type: 'admin', op: 'bench', piece, n: 2 }));
    expect(stateHash(r.world)).toBe(hash);
    hs[0].onMessage(JSON.stringify({ type: 'admin', op: 'bench', piece: 'export' }));
    const parts = conns[0].of('worldExport');
    expect(parts.length).toBe(parts[0].parts);
    r.crash();
  });
});
