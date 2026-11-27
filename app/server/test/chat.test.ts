// ゲームの中のチャット (11/16、PROTOCOL 25 章): 長さの上限・連投・全体 / 国どうし / 同盟・通報 (伏せ字・ミュート・消すは作らない)。サーバー部
import { describe, expect, it } from 'vitest';
import type { World } from '@game/sim';
import { nodeCodec } from '../src/codec';
import {
  CHAT_BURST,
  CHAT_GAP_MS,
  CHAT_KEEP,
  CHAT_MAX_LEN,
  Chat,
  cleanText,
  type ChatLine,
} from '../src/chat';
import { WorldRoom } from '../src/room';
import { MemoryStore } from '../src/store.memory';
import { FakeConn, FakeTime, realWorld, testAuth } from './helpers';

let base: World | undefined;
const makeWorld = (s: number) => structuredClone((base ??= realWorld(s)));

describe('文を整える', () => {
  it('NFKC・制御文字・改行は 4 行まで・空は null', () => {
    expect(cleanText('  ＡＢＣ\u0007  ')).toBe('ABC');
    expect(cleanText('a\r\n\n\nb')).toBe('a\nb');
    expect(cleanText('1\n2\n3\n4\n5\n6')).toBe('1\n2\n3\n4 5 6');
    expect(cleanText('x‮y')).toBe('xy');
    expect(cleanText('   ')).toBeNull();
    expect(cleanText(3)).toBeNull();
  });
  it('残すのは最近の CHAT_KEEP 通だけ。保存から読み直せる', () => {
    const time = new FakeTime();
    const store = new MemoryStore();
    const c = new Chat({ store, clock: time });
    for (let k = 0; k < CHAT_KEEP + 5; k++) {
      time.jump(60_000);
      const r = c.post({
        player: `p${k}`,
        name: 'x',
        country: 0,
        countryName: '',
        ch: 'all',
        text: `${k}`,
        tick: 0,
      });
      expect(typeof r).toBe('object');
    }
    expect(c.lines()).toHaveLength(CHAT_KEEP);
    expect(c.lines()[0].text).toBe('5');
    expect(new Chat({ store, clock: time }).lines().at(-1)!.text).toBe(String(CHAT_KEEP + 4));
  });
});

function setup() {
  const time = new FakeTime();
  const store = new MemoryStore();
  const logs: string[] = [];
  const r = new WorldRoom({
    codec: nodeCodec,
    clock: time,
    alarm: time,
    store,
    auth: testAuth,
    makeWorld,
    seed: 5,
    allowClaim: true,
    admins: ['かんり'],
    log: (s) => logs.push(s),
  });
  r.open();
  const alive = r.world.countries.filter((x) => x && x.alive).map((x) => x.id);
  const join = (name: string, country?: number) => {
    const c = new FakeConn();
    const h = r.connect(c, { remoteAddress: '127.0.0.1' });
    const send = (m: unknown) => h.onMessage(JSON.stringify(m));
    send({ type: 'hello', version: 1, lastTick: -1, devName: name });
    if (country) send({ type: 'command', id: 1, cmd: { kind: 'setPlayer', isPlayer: true }, country });
    const say = (text: string, ch = 'all', to?: number) => send({ type: 'chat', op: 'send', ch, to, text });
    /** 受けた文 (新しい 1 通ずつ) */
    const got = () =>
      c
        .of('chat')
        .filter((m) => !m.full)
        .flatMap((m) => m.lines);
    return { c, send, say, got, close: () => h.onClose() };
  };
  return { time, store, r, join, alive, logs };
}

describe('部屋のチャット', () => {
  it('全体・上限・連投 (言葉はそのまま)', { timeout: 60_000 }, () => {
    const { time, r, join, alive } = setup();
    const a = join('あき', alive[0]);
    const b = join('ふゆ', alive[1]);
    const n = join('なし'); // 国なし
    time.advance(10_000);
    a.say('こんにちは');
    for (const p of [a, b, n]) expect(p.got().map((l) => l.text)).toEqual(['こんにちは']);
    const l = a.got()[0];
    expect(l).toMatchObject({
      ch: 'all',
      from: 'あき',
      name: 'あき',
      fc: alive[0],
      cn: r.world.countries[alive[0]].name,
    });

    // 長さの上限 (200 字まで。字数はサロゲートの組を 1 字)
    time.advance(CHAT_GAP_MS);
    a.say('あ'.repeat(CHAT_MAX_LEN + 1));
    expect(a.c.last('chatError')!.message).toMatch(/長すぎる/);
    a.say('😀'.repeat(CHAT_MAX_LEN));
    expect(b.got()).toHaveLength(2);

    // 連投: 間が短い → 断る。30 秒に 5 通まで
    a.say('すぐ');
    expect(a.c.last('chatError')!.message).toMatch(/速すぎる/);
    time.advance(CHAT_GAP_MS);
    for (let k = 0; k < CHAT_BURST - 2; k++) {
      a.say(`${k}`);
      time.advance(CHAT_GAP_MS);
    }
    expect(b.got()).toHaveLength(CHAT_BURST);
    a.say('多い');
    expect(a.c.last('chatError')!.message).toMatch(/多すぎる/);
    expect(b.got()).toHaveLength(CHAT_BURST);
    // ほかの人は止まらない
    b.say('ばか・shit');
    expect(a.got().at(-1)!.text).toBe('ばか・shit');
    time.advance(30_000);
    a.say('また送れる');
    expect(n.got().at(-1)!.text).toBe('また送れる');

    // 国なしは国どうし・同盟に送れない。空の文は断る
    n.say('やあ', 'pair', alive[0]);
    expect(n.c.last('chatError')!.message).toMatch(/国がない/);
    time.advance(CHAT_GAP_MS);
    b.say('   ');
    expect(b.c.last('chatError')!.message).toMatch(/空/);
    r.crash();
  });

  it('国どうし・同盟は見られる国だけ。つないだときの全部も', { timeout: 60_000 }, () => {
    const { time, r, join, alive } = setup();
    const [ca, cb, cc] = alive;
    const ai = alive[3];
    const a = join('あき', ca);
    const b = join('ふゆ', cb);
    const c = join('はる', cc);
    const n = join('なし');
    time.advance(10_000);
    a.say('二国だけ', 'pair', cb);
    expect(a.got().map((l) => l.text)).toEqual(['二国だけ']);
    expect(b.got()[0]).toMatchObject({ ch: 'pair', to: [ca, cb] });
    expect(c.got()).toEqual([]);
    expect(n.got()).toEqual([]);
    time.advance(CHAT_GAP_MS);
    a.say('人のいない国へ', 'pair', ai);
    expect(a.c.last('chatError')!.message).toMatch(/遊ぶ人がいない/);
    a.say('自分へ', 'pair', ca);
    expect(a.c.last('chatError')!.message).toMatch(/相手の国/);

    // 同盟: 同盟がなければ断る。a と c が同盟なら a・c だけ
    a.say('同盟へ', 'ally');
    expect(a.c.last('chatError')!.message).toMatch(/同盟の国がない/);
    r.world.treaties.push({
      id: 9999,
      parties: [ca, cc],
      clauses: [{ kind: 'alliance' }],
      start: 0,
      end: -1,
    });
    a.say('同盟へ', 'ally');
    expect(c.got()[0]).toMatchObject({ ch: 'ally', to: [ca, cc], text: '同盟へ' });
    expect(b.got().map((l) => l.text)).toEqual(['二国だけ']);

    // つないだときの全部 (history) も見られる分だけ
    const seen = (p: ReturnType<typeof join>) => {
      p.send({ type: 'chat', op: 'history' });
      return p.c.last('chat')!.lines.map((l: ChatLine) => l.text);
    };
    expect(seen(a)).toEqual(['二国だけ', '同盟へ']);
    expect(seen(b)).toEqual(['二国だけ']);
    expect(seen(c)).toEqual(['同盟へ']);
    expect(seen(n)).toEqual([]);
    r.crash();
  });

  it('通報: 管理する人の画面にだけ出る。片付けると消える', { timeout: 60_000 }, () => {
    const { time, r, join, alive, logs } = setup();
    const a = join('あき', alive[0]);
    const b = join('ふゆ', alive[1]);
    const adm = join('かんり');
    time.advance(10_000);
    a.say('一通目');
    time.advance(CHAT_GAP_MS);
    a.say('二通目');

    // 通報は管理する人にだけ届く。同じ文は 1 回・自分の文はできない・ない文はできない
    const id = a.got()[1].id;
    b.send({ type: 'chat', op: 'report', id, reason: 'ひどい' });
    const rep = adm.c.last('chatReports')!.reports;
    expect(rep).toHaveLength(1);
    expect(rep[0]).toMatchObject({
      by: 'ふゆ',
      byName: 'ふゆ',
      reason: 'ひどい',
      line: { id, text: '二通目' },
    });
    expect(a.c.last('chatReports')).toBeUndefined();
    expect(b.c.last('chatReports')).toBeUndefined();
    expect(logs.some((s) => /通報/.test(s) && !/二通目/.test(s))).toBe(true); // 中身はサーバーの記録に出さない
    b.send({ type: 'chat', op: 'report', id });
    expect(b.c.last('chatError')!.message).toMatch(/もう通報した/);
    a.send({ type: 'chat', op: 'report', id });
    expect(a.c.last('chatError')!.message).toMatch(/自分の文/);
    b.send({ type: 'chat', op: 'report', id: 12345 });
    expect(b.c.last('chatError')!.message).toMatch(/もうない/);

    // 一覧と片付けは管理する人だけ。片付けても文は残る (消す・ミュートは作らない)
    b.send({ type: 'admin', op: 'chatReports' });
    expect(b.c.last('error')!.message).toMatch(/管理する人だけ/);
    adm.send({ type: 'admin', op: 'chatReports' });
    expect(adm.c.last('chatReports')!.reports).toHaveLength(1);
    adm.send({ type: 'admin', op: 'chatDismiss', id: rep[0].id });
    expect(adm.c.last('chatReports')!.reports).toEqual([]);
    a.send({ type: 'chat', op: 'history' });
    expect(a.c.last('chat')!.lines.map((l: ChatLine) => l.text)).toEqual(['一通目', '二通目']);
    b.send({ type: 'chat', op: 'mute', player: 'あき' } as never);
    expect(b.c.last('chatError')!.message).toMatch(/知らない op/);

    // 世界を作り直すとチャットも消える
    adm.send({ type: 'admin', op: 'resetWorld', confirm: '世界を消す' });
    const a2 = join('あき');
    a2.send({ type: 'chat', op: 'history' });
    expect(a2.c.last('chat')!.lines).toEqual([]);
    r.crash();
  });
});
