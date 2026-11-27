// サーバーの命令の受け口: 画面が送る命令 (web の SIM_COMMANDS) と sim の一覧 (COMMANDS_2B・STAGE3_COMMANDS) を全部受ける。
// サーバーだけが出す命令 (setAway・announceUpdate・redeemGift・setPlayer) は遊ぶ人からは受けない。サーバー部
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMANDS_2B, STAGE3_COMMANDS, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { SERVER_COMMANDS, SERVER_ONLY, WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

/** web/src/worker/protocol.ts の SIM_COMMANDS (画面が送る命令) */
function uiCommands(): string[] {
  const text = readFileSync(
    fileURLToPath(new URL('../../web/src/worker/protocol.ts', import.meta.url)),
    'utf8',
  );
  const m = text.match(/SIM_COMMANDS = new Set<string>\(\[([^\]]*)\]/);
  expect(m).not.toBeNull();
  return [...m![1].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]);
}

describe('命令の受け口', () => {
  it('画面の命令と sim の一覧を全部受ける (サーバーだけの命令は除く)', () => {
    const want = [...uiCommands(), ...COMMANDS_2B, ...STAGE3_COMMANDS].filter((k) => !SERVER_ONLY.has(k));
    const missing = want.filter((k) => !SERVER_COMMANDS.has(k));
    expect(missing).toEqual([]);
    for (const k of SERVER_ONLY) expect(SERVER_COMMANDS.has(k), k).toBe(false);
    for (const k of [
      'setAutoColonize',
      'setDelegate',
      'research',
      'designWeapon',
      'refit',
      'shipMove',
      'airMission',
      'buildWmd',
    ])
      expect(SERVER_COMMANDS.has(k), k).toBe(true);
  });

  it('自動の開拓を入れると、サーバーの世界で効く (画面 3 代目の知らせ)', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({
      codec: nodeCodec,
      clock: time,
      alarm: time,
      store: new MemoryStore(),
      auth: testAuth,
      makeWorld,
      seed: 9,
      allowClaim: true,
    });
    r.open();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'がめん' });
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 2);
    send({ type: 'command', id: 2, cmd: { kind: 'setAutoColonize', on: true } });
    expect(c.last('ack')).toMatchObject({ id: 2 });
    send({ type: 'command', id: 3, cmd: { kind: 'setAway', nation: me, on: true } });
    expect(c.last('reject')).toMatchObject({ id: 3, code: 'unknownCommand' }); // サーバーだけの命令
    time.advance(5000 * 2);
    expect(r.world.countries[me].autoColonize?.on).toBe(true);
    // 任せる (守る): 自国の部隊の中身に、任せた印と様子の 1 行 (検証部 H4)
    const u = [...r.world.units.values()].find((x) => x.country === me && !x.atSea)!;
    send({ type: 'command', id: 4, cmd: { kind: 'setDelegate', target: [u.id], on: true, mission: 'hold' } });
    expect(c.last('ack')).toMatchObject({ id: 4 });
    time.advance(5000 * 2);
    expect(r.world.units.get(u.id)!.delegate).toBeDefined();
    send({ type: 'view', chunkIds: [u.hex >> 10], hexPx: 40 });
    const info = c.last('units')!.units.find((x) => x.id === u.id)!;
    expect(info.delegate).toMatchObject({ status: expect.stringMatching(/守る/) });
    expect(info.parts).toBeDefined();
    expect(info.pace).toBeDefined();
    r.crash();
  });
});
