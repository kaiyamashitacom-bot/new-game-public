// 外交の画面 (S4-13) をサーバーでも: { type: 'diplo' } で形が届き、diploCheck で確かめ、貿易 (資源の取り決め) の提案が通ると
// 出した提案に並ぶ (11/13 ユーザー「貿易システム」「公開」。総合受付)
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { diploMsg } from '../src/views2b';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
type Msg = { type: string; view?: { outgoing: unknown[]; incoming: unknown[] }; seq?: number; check?: { reason: string | null } };

describe('外交の画面 (サーバー)', () => {
  it('diplo・diploCheck が答え、貿易の提案が通る', { timeout: 60_000 }, () => {
    const time = new FakeTime();
    const r = new WorldRoom({ codec: nodeCodec, clock: time, alarm: time, store: new MemoryStore(), auth: testAuth, makeWorld, seed: 9, allowClaim: true });
    r.open();
    const alive = r.world.countries.filter((x) => x && x.alive && !x.rebel);
    const me = alive[0].id;
    const other = alive.find((x) => x.id !== me && !r.world.countries[me].atWarWith.includes(x.id))!.id;
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: 'がいこう' });
    send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
    time.advance(5000 * 2);
    const msgs = () => c.msgs as unknown as Msg[];
    send({ type: 'diplo', open: true });
    const v = msgs().filter((m) => m.type === 'diplo').pop();
    expect(v?.view).toBeDefined();
    const n0 = v!.view!.outgoing.length;
    const clauses = [{ kind: 'trade', from: me, give: 'money', giveAmt: 60_000, get: 'food', getAmt: 10_000 }];
    send({ type: 'diploCheck', seq: 7, target: other, template: 'trade', clauses, days: 365 });
    const ck = msgs().filter((m) => m.type === 'diploCheck').pop();
    expect(ck).toMatchObject({ seq: 7, check: { reason: null } });
    send({ type: 'command', id: 2, cmd: { kind: 'propose', target: other, template: 'trade', clauses, days: 365 } });
    expect(c.last('ack')).toMatchObject({ id: 2 });
    time.advance(5000 * 2);
    expect(c.of('commandResult').find((m) => (m as { id?: number }).id === 2)).toMatchObject({ ok: true });
    const v2 = msgs().filter((m) => m.type === 'diplo').pop();
    expect(v2!.view!.outgoing.length).toBe(n0 + 1);
  });

  it('眠った国・退会した国の札が国の一覧に付く', { timeout: 60_000 }, () => {
    const w = makeWorld(9);
    const alive = w.countries.filter((x) => x && x.alive && !x.rebel);
    const me = alive[0].id, a = alive[1].id, b = alive[2].id;
    const m = diploMsg(w, me, { dormant: new Set([a]), left: new Set([b]) });
    const row = (id: number) => m.view.rows.find((r) => r.id === id);
    expect(row(a)?.dormant).toBe(true);
    expect(row(b)?.left).toBe(true);
    expect(row(a)?.left).toBeUndefined();
  });
});
