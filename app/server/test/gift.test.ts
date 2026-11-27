// ギフトコード (S3-05 の 3a、GAME_RULES 20 章): 最強は管理する人だけ、配る用は 1 回きり・期限・取り消し
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('ギフトコード', () => {
  it(
    '最強は管理する人だけ・配る用は 1 回きり (2 回目・期限切れ・取り消しは断る)',
    { timeout: 60_000 },
    () => {
      const time = new FakeTime();
      const store = new MemoryStore();
      const r = new WorldRoom({
        codec: nodeCodec,
        clock: time,
        alarm: time,
        store,
        auth: testAuth,
        makeWorld,
        seed: 2,
        allowClaim: true,
        admins: ['かんり'],
      });
      r.open();
      const alive = r.world.countries.filter((c) => c && c.alive);
      const join = (name: string, country: number) => {
        const c = new FakeConn();
        const h = r.connect(c, { remoteAddress: '127.0.0.1' });
        h.onMessage(JSON.stringify({ type: 'hello', version: 1, lastTick: -1, devName: name }));
        h.onMessage(
          JSON.stringify({ type: 'command', id: 0, cmd: { kind: 'setPlayer', isPlayer: true }, country }),
        );
        return { c, send: (m: unknown) => h.onMessage(JSON.stringify(m)) };
      };
      const admin = join('かんり', alive[0].id);
      const p = join('ともだち', alive[1].id);
      const q = join('もうひとり', alive[2].id);
      // 最強: ふつうの人は断る、管理する人は role: admin で記録
      p.send({ type: 'redeem', id: 1, code: 'saikyo' });
      expect(p.c.last('reject')).toMatchObject({ id: 1, code: 'notAdmin' });
      admin.send({ type: 'redeem', id: 2, code: ' SaiKyo ' });
      expect(admin.c.last('ack')).toMatchObject({ id: 2 });
      const rows = () => [...store.cmds.values()].filter((c) => JSON.parse(c.cmd).kind === 'redeemGift');
      expect(rows()).toHaveLength(1);
      expect(rows()[0].role).toBe('admin');
      expect(JSON.parse(rows()[0].cmd)).toMatchObject({ gift: 'admin', pack: 'saikyo', nation: alive[0].id });
      // 日本語でも打てる (11/13 ユーザーが「最強」と打って断られた)
      admin.send({ type: 'redeem', id: 20, code: '資源' });
      expect(admin.c.last('ack')).toMatchObject({ id: 20 });
      expect(JSON.parse(rows()[1].cmd)).toMatchObject({ gift: 'admin', pack: 'shigen' });
      p.send({ type: 'redeem', id: 21, code: '最強' });
      expect(p.c.last('reject')).toMatchObject({ id: 21, code: 'notAdmin' });
      // 配る用: 管理する人だけが作れる
      p.send({ type: 'giftCreate', name: 'x', pack: { items: [{ item: 'support', days: 30 }] } });
      expect(p.c.last('error')?.message).toMatch(/管理/);
      admin.send({
        type: 'giftCreate',
        name: '建国のお祝い',
        pack: { items: [{ item: 'support', days: 30 }] },
      });
      admin.send({
        type: 'giftCreate',
        name: '期限つき',
        pack: { items: [{ item: 'units', unit: 'infantry', count: 1 }] },
        expiresAt: time.now() + 1000,
      });
      admin.send({ type: 'giftCreate', name: '取り消す', pack: { items: [{ item: 'defense' }] } });
      expect(admin.c.last('error')?.message).toMatch(/protect/); // 品ごとの選びも確かめる
      admin.send({
        type: 'giftCreate',
        name: '取り消す',
        pack: { items: [{ item: 'defense', protect: true }] },
      });
      admin.send({ type: 'giftCreate', name: 'だめ', pack: { items: [{ item: 'everything' }] } });
      expect(admin.c.last('error')?.message).toBe('入れられない品');
      const codes = admin.c.last('gifts')!.codes as { codeId: number; code: string }[];
      expect(codes).toHaveLength(3);
      expect(codes[0].code).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
      admin.send({ type: 'giftRevoke', codeId: codes[2].codeId });
      // 使う: 1 回目は通る (role: server)、2 回目はほかの人でも断る
      p.send({ type: 'redeem', id: 3, code: codes[0].code.toLowerCase() });
      expect(p.c.last('ack')).toMatchObject({ id: 3 });
      expect(rows()[2].role).toBe('server');
      expect(JSON.parse(rows()[2].cmd)).toMatchObject({
        gift: 'friend',
        codeId: codes[0].codeId,
        nation: alive[1].id,
        name: '建国のお祝い',
      });
      // sim で効く (次の刻み): 使ったコードの番号が world.giftsUsed に入り、世界の記録に名前が出る
      time.advance(5000 * 2);
      expect(JSON.stringify(r.world.giftsUsed ?? [])).toContain(String(codes[0].codeId));
      expect(r.world.log.some((e) => e.text.includes('建国のお祝い'))).toBe(true);
      q.send({ type: 'redeem', id: 4, code: codes[0].code });
      expect(q.c.last('reject')).toMatchObject({ id: 4, code: 'codeUsed' });
      time.jump(2000);
      q.send({ type: 'redeem', id: 5, code: codes[1].code });
      expect(q.c.last('reject')).toMatchObject({ id: 5, code: 'codeExpired' });
      q.send({ type: 'redeem', id: 6, code: codes[2].code });
      expect(q.c.last('reject')).toMatchObject({ id: 6, code: 'badCode' });
      q.send({ type: 'redeem', id: 7, code: 'XXXXXXXXXX' });
      expect(q.c.last('reject')).toMatchObject({ id: 7, code: 'badCode' });
      expect(rows()).toHaveLength(3);
      // 管理の一覧はほかの人へは送らない
      expect(p.c.of('gifts')).toHaveLength(0);
      r.crash();
    },
  );
});
