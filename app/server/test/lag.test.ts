// ラグの直し (11/19 ユーザー「サーバーラグいから軽くして」)。サーバー部
// - 援助の道は外交の画面の国の欄を開いたときに 1 国だけ (aidRoute)。外交の形 (diplo) の行には道を入れない
// - 画面が聞いた道は sim の覚えた道に入れない (その日のあとの命令が、画面を開いたかどうかで違う道を使わない)
// - 首都が押さえられた国があっても、国の一覧 (countries) は押さえられた・取り返したときだけ送る (前は毎刻み)
import { describe, expect, it } from 'vitest';
import { aidRoute, aidRoutePeek, type World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';
import type { AidRouteCheck, DiploView } from '../../web/src/ui/diplo';

/** ServerMsg に入っていない知らせ (外交の形・援助の道) の最後の 1 つ */
function lastOf<T>(c: FakeConn, type: string): T | undefined {
  return [...c.msgs].reverse().find((m) => (m as { type: string }).type === type) as T | undefined;
}
type DiploMsg = { view: DiploView };
type RouteMsg = { seq: number; check: AidRouteCheck };

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

function room(time = new FakeTime()) {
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
  return { r, time };
}
function join(r: WorldRoom, name: string, country: number) {
  const c = new FakeConn();
  const h = r.connect(c, { remoteAddress: '127.0.0.1' });
  const send = (m: unknown) => h.onMessage(JSON.stringify(m));
  send({ type: 'hello', version: 1, lastTick: -1, devName: name });
  send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country });
  return { c, send };
}

describe('ラグの直し (11/19)', () => {
  it('援助の道は 1 国だけ聞く。外交の行には道がない。聞いても sim の道は変わらない', { timeout: 60_000 }, () => {
    const { r, time } = room();
    const alive = r.world.countries.filter((c) => c && c.alive && !c.rebel).map((c) => c.id);
    const me = alive[0];
    const p = join(r, 'あそぶ人', me);
    p.send({ type: 'diplo', open: true });
    time.advance(5000 * 2);
    const view = lastOf<DiploMsg>(p.c, 'diplo')!.view;
    expect(view.aid!.rows.length).toBeGreaterThan(0);
    expect(view.aid!.rows.every((x) => x.route === undefined)).toBe(true);
    for (const [k, t] of alive.slice(1, 6).entries()) {
      p.send({ type: 'aidRoute', seq: k + 1, target: t });
      const m = lastOf<RouteMsg>(p.c, 'aidRoute')!;
      expect(m.seq).toBe(k + 1);
      expect(m.check.target).toBe(t);
      const row = view.aid!.rows.find((x) => x.id === t)!;
      expect(m.check.block).toBe(row.block);
      if (!m.check.block) {
        const want = aidRoute(structuredClone(r.world), me, t); // 覚えた道のない写しで sim が作る道と同じ
        expect(m.check).toMatchObject({ route: want.kind, cap: want.cap, strength: want.strength });
      }
    }
    // 送れない相手 (自分) は道を探さない
    p.send({ type: 'aidRoute', seq: 99, target: me });
    expect(lastOf<RouteMsg>(p.c, 'aidRoute')!.check.block).toBeTruthy();
  });

  it('aidRoutePeek は sim の aidRoute と同じ答えで、覚えない', () => {
    const w = structuredClone((base ??= realWorld(9)));
    const ids = w.countries.filter((c) => c && c.alive && !c.rebel).map((c) => c.id).slice(0, 8);
    for (const a of ids)
      for (const b of ids) {
        if (a === b) continue;
        const peek = aidRoutePeek(w, a, b);
        const fresh = aidRoute(structuredClone(w), a, b);
        expect(peek).toEqual(fresh);
      }
  });

  it('首都が押さえられているあいだ、国の一覧は毎刻みでなく変わったときだけ', { timeout: 60_000 }, () => {
    const { r, time } = room();
    const alive = r.world.countries.filter((c) => c && c.alive && !c.rebel).map((c) => c.id);
    const p = join(r, 'あそぶ人', alive[0]);
    time.advance(5000 * 2);
    const before = p.c.of('countries').length;
    // 国 alive[1] の首都を国 alive[2] が押さえた (陥落まで 72 刻み。sim の checkCapitals が刻みを書く)
    r.world.map.hex.controller[r.world.countries[alive[1]].capital] = alive[2];
    time.advance(5000 * 12);
    const sent = p.c.of('countries').length - before;
    expect(sent).toBeGreaterThanOrEqual(1);
    expect(sent).toBeLessThanOrEqual(3); // 前は 12 刻みで 12 回
    expect(p.c.last('countries')!.countries.find((c) => c.id === alive[1])!.capitalHeldSince).toBeGreaterThanOrEqual(0);
  });
});
