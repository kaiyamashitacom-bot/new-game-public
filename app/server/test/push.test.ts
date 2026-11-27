// Q9 ブラウザ通知 (Web Push: RFC 8291 の暗号・RFC 8292 の VAPID、送る決まり) と Q29 (退会・眠った国)。サーバー部
import { hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import { DORMANT_AFTER_MS } from '../src/protocol';
import {
  WebPush,
  b64u,
  encryptPayload,
  makeVapidKeys,
  pushHostOk,
  unb64u,
  vapidAuth,
  type PushSub,
} from '../src/push';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));
const subtle = globalThis.crypto.subtle;

/** ブラウザの側 (購読の鍵) */
async function browser() {
  const k = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const pub = new Uint8Array(await subtle.exportKey('raw', k.publicKey));
  const auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const sub: PushSub = {
    endpoint: `https://fcm.googleapis.com/fcm/send/${b64u(globalThis.crypto.getRandomValues(new Uint8Array(8)))}`,
    keys: { p256dh: b64u(pub), auth: b64u(auth) },
  };
  /** RFC 8291 の解き方 (ブラウザがすること。HKDF は Node の crypto で別に計算) */
  const decrypt = async (body: Uint8Array) => {
    const salt = body.slice(0, 16);
    const idlen = body[20];
    const asPub = body.slice(21, 21 + idlen);
    const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(
      await subtle.deriveBits({ name: 'ECDH', public: asKey } as EcdhKeyDeriveParams, k.privateKey, 256),
    );
    const te = new TextEncoder();
    const info = new Uint8Array([...te.encode('WebPush: info\0'), ...pub, ...asPub]);
    const ikm = new Uint8Array(hkdfSync('sha256', shared, auth, info, 32));
    const cek = new Uint8Array(hkdfSync('sha256', ikm, salt, te.encode('Content-Encoding: aes128gcm\0'), 16));
    const nonce = new Uint8Array(hkdfSync('sha256', ikm, salt, te.encode('Content-Encoding: nonce\0'), 12));
    const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(
      await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)),
    );
    expect(plain.at(-1)).toBe(2); // 最後の記録の印
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
  };
  return { sub, decrypt };
}

describe('Web Push の暗号と VAPID', () => {
  it('RFC 8291 の形で暗号にし、ブラウザの鍵で解ける', async () => {
    const b = await browser();
    const body = await encryptPayload(new TextEncoder().encode(JSON.stringify({ title: 'あ' })), b.sub);
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(await b.decrypt(body)).toEqual({ title: 'あ' });
  });

  it('VAPID の JWT は公開の鍵で確かめられ、送り口の出どころ向け', async () => {
    const keys = await makeVapidKeys();
    expect(unb64u(keys.publicKey)).toHaveLength(65);
    const now = 1_800_000_000_000;
    const h = await vapidAuth(
      keys,
      'https://fcm.googleapis.com/fcm/send/x',
      'https://stormring.example',
      now,
    );
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])));
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'https://stormring.example',
    });
    const pub = await subtle.importKey(
      'raw',
      unb64u(keys.publicKey) as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const ok = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pub,
      unb64u(m[3]) as BufferSource,
      new TextEncoder().encode(`${m[1]}.${m[2]}`),
    );
    expect(ok).toBe(true);
  });

  it('送り口はブラウザの通知の受け口だけ', () => {
    expect(pushHostOk('https://fcm.googleapis.com/fcm/send/a')).toBe(true);
    expect(pushHostOk('https://web.push.apple.com/abc')).toBe(true);
    expect(pushHostOk('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(pushHostOk('http://fcm.googleapis.com/x')).toBe(false);
    expect(pushHostOk('https://evil.example/fcm.googleapis.com')).toBe(false);
    expect(pushHostOk('https://127.0.0.1/x')).toBe(false);
  });
});

function setup() {
  const time = new FakeTime();
  const store = new MemoryStore();
  const sent: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
  let status = 201;
  const push = new WebPush({
    store,
    clock: time,
    subject: 'https://stormring.example',
    fetch: async (url, init) => {
      sent.push({ url, headers: init.headers, body: init.body });
      return { status };
    },
  });
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 8,
    allowClaim: true,
    away: true,
    push,
  });
  r.open();
  const join = (name: string, country?: number) => {
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: name });
    if (country) send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country });
    return { c, send, close: () => h.onClose() };
  };
  return { time, store, push, r, join, sent, setStatus: (s: number) => (status = s) };
}

type PushLog = (e: { kind: string; countries: number[]; text: string; tick: number }[]) => void;

describe('ブラウザ通知を送る (Q9)', () => {
  it(
    '留守の国にだけ、攻められた・提案が来たを送る。同じ種類は 30 分に 1 回。切れた購読は消す',
    { timeout: 60_000 },
    async () => {
      const { time, push, r, join, sent, setStatus } = setup();
      const me = r.world.countries.find((x) => x && x.alive)!.id;
      const other = r.world.countries.find((x) => x && x.alive && x.id !== me)!.id;
      const a = join('あき', me);
      time.advance(10_000);
      a.send({ type: 'push', op: 'key' });
      await push.pending;
      await new Promise((res) => setTimeout(res, 50));
      expect(unb64u(a.c.last('pushKey')!.key)).toHaveLength(65);
      a.send({ type: 'push', op: 'subscribe', sub: { endpoint: 'https://evil.example/x', keys: {} } });
      expect(a.c.last('error')!.message).toMatch(/送り口が使えない/);
      const b = await browser();
      a.send({ type: 'push', op: 'subscribe', sub: b.sub });
      expect(a.c.last('pushState')).toMatchObject({
        subscribed: 1,
        kinds: ['attacked', 'proposal', 'notice'],
      });
      const pushLog = (r as unknown as { pushLog: PushLog }).pushLog.bind(r);
      const war = { kind: 'war', countries: [other, me], text: 'A、Bに宣戦を布告。', tick: r.world.tick };
      pushLog([war]); // つないでいる: 送らない
      expect(sent).toHaveLength(0);
      a.close();
      pushLog([war, { ...war, countries: [me, other] }]); // 留守。自分が主語の方は送らない
      await push.pending;
      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe(b.sub.endpoint);
      expect(sent[0].headers).toMatchObject({
        'Content-Encoding': 'aes128gcm',
        Urgency: 'high',
        TTL: '86400',
      });
      expect(sent[0].headers.Authorization).toMatch(/^vapid t=.+, k=/);
      expect(await b.decrypt(sent[0].body)).toMatchObject({
        title: '嵐の環',
        body: 'A、Bに宣戦を布告。',
        kind: 'attacked',
      });
      pushLog([war]); // 30 分の間は同じ種類を送らない
      pushLog([{ kind: 'peaceOffer', countries: [other, me], text: '講和の申し入れ', tick: 1 }]);
      await push.pending;
      expect(sent.map((s) => s.headers.Urgency)).toEqual(['high', 'normal']);
      time.jump(31 * 60 * 1000);
      setStatus(410);
      pushLog([war]);
      await push.pending;
      expect(push.state('あき').subscribed).toBe(0); // 切れた購読は消えた
      r.crash();
    },
  );
});

describe('退会と眠った国 (Q29)', () => {
  it('退会すると国はコンピューターの国になる', { timeout: 60_000 }, () => {
    const { time, r, join } = setup();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const a = join('はる', me);
    time.advance(10_000);
    expect(r.world.countries[me].isPlayer).toBe(true);
    a.send({ type: 'leave', confirm: 'はい' });
    expect(a.c.last('error')!.message).toMatch(/confirm/);
    a.send({ type: 'leave', confirm: 'leave' });
    expect(a.c.last('left')).toEqual({ type: 'left', country: me });
    time.advance(10_000);
    expect(r.world.countries[me].isPlayer).toBe(false);
    expect(a.c.last('player')).toMatchObject({ country: 0 });
    r.crash();
  });

  it('現実 14 日つながらない国は眠った国 (守りだけ)。つなぐと目を覚ます', { timeout: 60_000 }, () => {
    const { time, store, r, join } = setup();
    const me = r.world.countries.find((x) => x && x.alive)!.id;
    const a = join('なつ', me);
    time.advance(10_000);
    a.close();
    time.jump(DORMANT_AFTER_MS - 60_000);
    time.advance(1000);
    expect(store.getMeta('dormant') ?? '[]').toBe('[]');
    time.jump(2 * 60_000);
    time.advance(11 * 60_000);
    expect(JSON.parse(store.getMeta('dormant')!)).toEqual([me]);
    const cmds = [...store.cmds.values()]
      .filter((x) => x.country === me && x.role === 'server')
      .map((x) => JSON.parse(x.cmd));
    expect(cmds).toContainEqual({ kind: 'setAwayPolicy', policy: 'defend' });
    expect(store.serverLog().some((e) => /眠った国/.test(e.text))).toBe(true);
    join('なつ');
    expect(store.getMeta('dormant')).toBe('[]');
    r.crash();
  });
});
