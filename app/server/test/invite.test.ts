// 招待リンク + 端末の鍵 (Q11): 1 回きり・期限・取り消し、鍵はハッシュだけ保存、端末を足す、管理の一覧・外す・名前を変える。サーバー部
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { InviteAuth } from '../src/invite';
import { sha256Hex } from '../src/sha256';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { nodeCodec } from '../src/codec';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const DAY = 24 * 3600 * 1000;

describe('sha256', () => {
  it('決まった答えと Node の crypto に合う', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    for (const n of [1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const s = 'あa'.repeat(n);
      expect(sha256Hex(s), String(n)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }
  });
});

function setup() {
  const time = new FakeTime();
  const store = new MemoryStore();
  const accounts = new InviteAuth({ store, clock: time });
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    accounts,
    makeWorld,
    seed: 3,
  });
  r.open();
  const join = (hello: Record<string, unknown>) => {
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '203.0.113.5' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, ...hello });
    return { c, send };
  };
  return { time, store, accounts, r, join };
}

describe('招待リンク + 端末の鍵 (Q11)', () => {
  it('Cloudflare の DO: 寝て起きても (nonce が同じなら) 管理する人の招待を作り直さない。nonce を変えると作り直す', { timeout: 60_000 }, () => {
    const { accounts, join } = setup();
    const first = accounts.ensureAdmin('かんり', '2')!;
    expect(first).not.toBeNull();
    expect(accounts.ensureAdmin('かんり', '2')).toBeNull(); // 起き直し: 前のリンクが生きている
    expect(accounts.ensureAdmin('かんり', '2')).toBeNull();
    const again = accounts.ensureAdmin('かんり', '3')!; // 置き直しで作り直す
    expect(again.token).not.toBe(first.token);
    expect(join({ invite: first.token }).c.closed?.code).toBe(4001);
    const a = join({ invite: again.token });
    expect(a.c.last('deviceKey')).toMatchObject({ label: 'かんり' });
    expect(accounts.ensureAdmin('かんり', '4')).toBeNull(); // 端末ができたら、nonce を変えても出さない
  });
  it('最初の管理する人 → 招待 → 端末の鍵で入る → 端末を足す → 一覧・名前・外す', { timeout: 60_000 }, () => {
    const { time, store, accounts, r, join } = setup();
    // 起動の設定から最初の管理する人の招待
    const first = accounts.ensureAdmin('かんり')!;
    expect(first.token).toMatch(/^inv_[A-Za-z0-9_-]{43}$/);
    expect(accounts.ensureAdmin('かんり')).not.toBeNull(); // まだ端末がない: 作り直す (前のは取り消し)
    const setupLink = accounts.ensureAdmin('かんり')!;
    expect(join({ invite: first.token }).c.closed?.code).toBe(4001); // 取り消した方
    const a = join({ invite: setupLink.token });
    const key = a.c.last('deviceKey')!;
    expect(key).toMatchObject({ label: 'かんり', player: expect.stringMatching(/^p:u/) });
    expect(key.key).toMatch(/^key_[A-Za-z0-9_-]{43}$/);
    expect(a.c.last('welcome')!.player).toBe(key.player);
    expect(accounts.ensureAdmin('かんり')).toBeNull(); // 端末ができたら、もう出さない
    // 保存には鍵もリンクも入らない (ハッシュだけ)
    const saved = store.getMeta('accounts')!;
    expect(saved).not.toContain(key.key);
    expect(saved).not.toContain(setupLink.token);
    expect(saved).toContain(sha256Hex(key.key));
    // 1 回きり
    const again = join({ invite: setupLink.token });
    expect(again.c.last('error')!.message).toMatch(/使えない/);
    expect(again.c.closed?.code).toBe(4001);

    // 管理する人が「たろう」を招待
    a.send({ type: 'admin', op: 'invite', label: 'たろう' });
    const inv = a.c.last('invite')!.link;
    expect(inv).toMatchObject({ kind: 'invite', label: 'たろう', by: key.player });
    expect(inv.expiresAt - time.now()).toBe(7 * DAY);
    a.send({ type: 'admin', op: 'invite', label: 'たろう' });
    expect(a.c.last('error')!.message).toMatch(/もう使っている/);
    a.send({ type: 'admin', op: 'invite', label: 'じろう', days: 31 });
    expect(a.c.last('error')!.message).toMatch(/1〜30 日/);
    const t1 = join({ invite: inv.token });
    const tkey = t1.c.last('deviceKey')!;
    expect(tkey.label).toBe('たろう');
    // たろうは管理する人ではない
    t1.send({ type: 'admin', op: 'people' });
    expect(t1.c.last('error')!.message).toMatch(/管理する人だけ/);
    // 端末を足す (1 回きり・15 分)
    t1.send({ type: 'device', op: 'addLink' });
    const add = t1.c.last('deviceLink')!.link;
    expect(add).toMatchObject({ kind: 'addDevice', person: tkey.player.slice(2) });
    expect(add.token).toMatch(/^add_/);
    expect(add.expiresAt - time.now()).toBe(15 * 60 * 1000);
    const t2 = join({ invite: add.token });
    const t2key = t2.c.last('deviceKey')!;
    expect(t2key.player).toBe(tkey.player);
    expect(t2key.key).not.toBe(tkey.key);
    t2.send({ type: 'device', op: 'list' });
    expect(t2.c.last('devices')).toMatchObject({ current: t2key.device });
    expect(t2.c.last('devices')!.devices.map((d) => d.via)).toEqual(['invite', 'addDevice']);
    // 次からは鍵で入る
    const t3 = join({ token: tkey.key });
    expect(t3.c.last('welcome')!.player).toBe(tkey.player);
    expect(t3.c.last('deviceKey')).toBeUndefined();

    // 管理の一覧: 管理用の名前・国・端末の数・最後につないだ時刻
    a.send({ type: 'admin', op: 'people' });
    const ppl = a.c.last('people')!;
    const taro = ppl.people.find((p) => p.label === 'たろう')!;
    expect(taro).toMatchObject({ player: tkey.player, admin: false, country: 0, online: true });
    expect(taro.devices).toHaveLength(2);
    expect(JSON.stringify(ppl)).not.toMatch(/hash|key_|inv_|add_/);
    // 名前は管理する人だけが変えられる (遊ぶ人の名前 = 国の持ち主は変わらない)
    a.send({ type: 'admin', op: 'renamePerson', person: taro.id, label: 'タロウ' });
    expect(a.c.last('people')!.people.find((p) => p.id === taro.id)!.label).toBe('タロウ');
    // 端末ごとに外す → その端末のつなぎは切れ、その鍵では入れない。ほかの端末は入れる
    a.send({ type: 'admin', op: 'removeDevice', person: taro.id, device: t2key.device });
    expect(t2.c.closed?.code).toBe(4001);
    expect(t3.c.closed).toBeNull();
    expect(join({ token: t2key.key }).c.last('error')!.message).toMatch(/使えない/);
    expect(join({ token: tkey.key }).c.last('welcome')).toBeDefined();
    // 招待の取り消し・期限
    a.send({ type: 'admin', op: 'invite', label: 'はなこ' });
    const h1 = a.c.last('invite')!.link;
    a.send({ type: 'admin', op: 'cancelInvite', link: h1.id });
    expect(a.c.last('people')!.links.some((l) => l.id === h1.id)).toBe(false);
    expect(join({ invite: h1.token }).c.closed?.code).toBe(4001);
    a.send({ type: 'admin', op: 'invite', label: 'はなこ', days: 1 });
    const h2 = a.c.last('invite')!.link;
    time.jump(DAY + 1);
    expect(join({ invite: h2.token }).c.closed?.code).toBe(4001);
    // 人ごと外す → その人のつなぎはみな切れる。自分は外せない
    a.send({ type: 'admin', op: 'removePerson', person: key.player.slice(2) });
    expect(a.c.last('error')!.message).toMatch(/自分は外せない/);
    a.send({ type: 'admin', op: 'removePerson', person: taro.id });
    expect(t3.c.closed?.code).toBe(4001);
    expect(join({ token: tkey.key }).c.closed?.code).toBe(4001);
    // 読めない鍵
    expect(join({ token: 'key_short' }).c.last('error')!.message).toMatch(/読めない/);
    // 起動し直しても、管理する人の鍵で入れる (保存から読む)
    r.crash();
    const acc2 = new InviteAuth({ store, clock: time });
    expect(acc2.isAdmin(key.player)).toBe(true);
    expect(acc2.authenticate({ token: key.key }, { remoteAddress: '203.0.113.5' })).toMatchObject({
      player: key.player,
    });
  });

  it(
    '招待の入り方があっても、開発用の名前の hello はそのまま (手元の入り方へ回す)',
    { timeout: 60_000 },
    () => {
      const { r, join } = setup();
      const d = join({ devName: 'てすと' });
      expect(d.c.last('welcome')!.player).toBe('てすと');
      d.send({ type: 'device', op: 'addLink' });
      expect(d.c.last('error')!.message).toMatch(/端末を足せない/);
      r.crash();
    },
  );
});
