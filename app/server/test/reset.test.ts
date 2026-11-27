// 管理する人の「世界を作り直す」(resetWorld、ユーザーの決定 11/13 00:4x): 管理する人だけ・確かめの文字・
// 世界と命令と写しと遊ぶ人を消して新しい世界、管理する人は端末の鍵のまま入れる、ほかの人と招待は消える。
// 手元の Node (メモリ・SQLite) と Cloudflare (DO の SQLite) の保存で同じ。サーバー部
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { InviteAuth } from '../src/invite';
import type { Store } from '../src/ports';
import { RESET_CONFIRM } from '../src/protocol';
import { WorldRoom } from '../src/room';
import { DoStore } from '../src/store.do';
import { MemoryStore } from '../src/store.memory';
import { SqliteStore } from '../src/store.sqlite';
import { fakeDoStorage } from './doSql';
import { FakeConn, FakeTime, realWorld } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

const stores: [string, () => Store][] = [
  ['メモリ', () => new MemoryStore()],
  ['SQLite (手元)', () => new SqliteStore(':memory:')],
  ['DO の SQLite (Cloudflare)', () => new DoStore(fakeDoStorage())],
];

describe.each(stores)('世界を作り直す (%s)', (_name, makeStore) => {
  it(
    '管理する人だけ・確かめの文字。消したあと新しい世界で、管理する人は端末の鍵のまま入れる',
    { timeout: 90_000 },
    () => {
      const time = new FakeTime();
      const store = makeStore();
      const accounts = new InviteAuth({ store, clock: time });
      const r = new WorldRoom({
        codec: nodeCodec,
        clock: time,
        alarm: time,
        store,
        accounts,
        makeWorld,
        seed: 4,
        allowClaim: true,
      });
      r.open();
      const join = (hello: Record<string, unknown>) => {
        const c = new FakeConn();
        const h = r.connect(c, { remoteAddress: '203.0.113.9' });
        const send = (m: unknown) => h.onMessage(JSON.stringify(m));
        send({ type: 'hello', version: 1, lastTick: -1, ...hello });
        return { c, send };
      };
      const a = join({ invite: accounts.ensureAdmin('かんり')!.token });
      const adminKey = a.c.last('deviceKey')!.key;
      a.send({ type: 'admin', op: 'invite', label: 'たろう' });
      const t = join({ invite: a.c.last('invite')!.link.token });
      const taroKey = t.c.last('deviceKey')!.key;
      a.send({ type: 'admin', op: 'invite', label: 'はなこ' });
      const hanako = a.c.last('invite')!.link.token;
      const me = r.world.countries.find((x) => x && x.alive)!.id;
      a.send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country: me });
      a.send({ type: 'admin', op: 'setSpeed', speed: 2 });
      time.advance(2500 * 6);
      expect(r.world.tick).toBeGreaterThan(4);
      const seed = Number(store.getMeta('seed'));

      // 管理する人だけ・確かめの文字が違えば断る
      t.send({ type: 'admin', op: 'resetWorld', confirm: RESET_CONFIRM });
      expect(t.c.last('error')!.message).toMatch(/管理する人だけ/);
      a.send({ type: 'admin', op: 'resetWorld', confirm: 'けす' });
      expect(a.c.last('error')!.message).toMatch(/確かめの文字が違う/);
      expect(r.world.tick).toBeGreaterThan(4);

      a.send({ type: 'admin', op: 'resetWorld', confirm: RESET_CONFIRM });
      // つないでいた人はみな切れる (つなぎ直してもらう)
      expect(a.c.closed?.code).toBe(4002);
      expect(t.c.closed?.code).toBe(4002);
      expect(t.c.last('error')!.message).toMatch(/作り直した/);
      // 新しい世界 (新しい種、刻み 0、命令も遊ぶ人もない、速さはそのまま)
      expect(r.world.tick).toBe(0);
      expect(Number(store.getMeta('seed'))).toBe(seed + 1);
      expect(store.commandsFrom(0)).toEqual([]);
      expect(store.getPlayers()).toEqual([]);
      expect(store.listSnapshots('full')).toHaveLength(1);
      expect(r.clockState.msPerTick).toBe(2500);
      expect(store.serverLog().some((e) => e.kind === 'resetWorld' && /作り直した/.test(e.text))).toBe(true);
      // 管理する人は端末の鍵のまま入れる (国はまだない)。ほかの人と招待は消えた
      const a2 = join({ token: adminKey });
      expect(a2.c.last('welcome')).toMatchObject({ country: 0, tick: 0 });
      a2.send({ type: 'admin', op: 'people' });
      expect(a2.c.last('people')!.people.map((p) => p.label)).toEqual(['かんり']);
      expect(a2.c.last('people')!.links).toEqual([]);
      expect(join({ token: taroKey }).c.closed?.code).toBe(4001);
      expect(join({ invite: hanako }).c.closed?.code).toBe(4001);
      // 新しい世界は動く
      time.advance(2500 * 3);
      expect(r.world.tick).toBe(3);
      r.crash();
    },
  );
});
