// S1-16 建国の中身 (世界づくり部のデータの世界で確かめる)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { terrains } from '@game/data';
import {
  acceptCommands,
  foundColors,
  foundStartBuildings,
  foundableMask,
  moveFraction,
  SITE,
  canColonize,
  canFoundAt,
  colonizeMask,
  distance,
  hexAt,
  neighbors,
  stateHash,
  step,
  takeOverCandidates,
  hexesWithin,
  claimable,
  type CommandEnvelope,
  type World,
} from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
const fresh = () => generateWorldFromData(bytes);
const found = (hex: number, name = '試験連邦', color = 0x123456): CommandEnvelope => ({
  country: 0,
  seq: 1,
  cmd: { kind: 'foundCountry', capitalHex: hex, name, color, capitalName: '試験市' },
});

describe('S1-16 建国', () => {
  it('(1) 候補地 10 か所それぞれで建国でき、領土 (首都から重さの近い順に 40〜60 マス、8 マスまで)・町 2・9 師団以上・自動で建つ物・保護 72 か月', () => {
    const base = fresh();
    expect(base.foundingSites.length).toBe(10);
    for (const fs of base.foundingSites) {
      const w = fresh();
      expect(canFoundAt(w, fs.hex)).toEqual({ ok: true });
      const r = step(w, [found(fs.hex)]);
      expect(r.rejected).toEqual([]);
      const c = w.countries[w.countries.length - 1];
      expect(c.isPlayer).toBe(true);
      expect(c.capital).toBe(fs.hex);
      expect(w.map.hex.site[fs.hex]).toBe(SITE.capital);
      let land = 0;
      let towns = 0;
      for (const cid of w.map.chunks.keys())
        for (let i = 0; i < 625; i++) {
          const h = (cid << 10) + i;
          if (w.map.hex.owner[h] !== c.id) continue;
          land++;
          expect(distance(w.map, h, fs.hex)).toBeLessThanOrEqual(8);
          if (w.map.hex.site[h] === SITE.town) towns++;
        }
      expect(land).toBeGreaterThanOrEqual(40);
      expect(land).toBeLessThanOrEqual(60);
      expect(towns).toBe(2);
      expect([...w.units.values()].filter((u) => u.country === c.id).length).toBeGreaterThanOrEqual(9);
      // 自動で建つ物 (21:38): 軍需 1・民需 1・研究所 1・発電所 1
      const keys = foundStartBuildings(fresh(), fs.hex).map((b) => b.key);
      expect(keys.slice(0, 3)).toEqual(['armsFactory', 'civFactory', 'lab']); // 研究所 1 (22:46)
      expect(keys[3]).toBe('workshop'); // 23:05
      expect(keys[4]).toMatch(/^power/);
      expect(c.stock.money).toBe(5_000_000); // 3,000 → 5,000 (DQ26 の仮、作業所の維持)
      expect(c.protectedUntilTick - c.foundedTick!).toBe(72 * 30 * 24); // 72 か月 (22:29)
    }
  }, 60000);

  it('(2) 条件を満たさない場所は、それぞれの理由で断る', () => {
    const w = fresh();
    const cap = w.countries[1].capital;
    expect(canFoundAt(w, cap)).toMatchObject({ ok: false, reason: '無主地ではない' });
    const sea = hexAt(w.map, 10, 250);
    expect(canFoundAt(w, sea)).toMatchObject({ ok: false, reason: '陸ではない' });
    // 無主地の山・首都の近く・国境の近く・陸が足りない を探す
    const reasons = new Set<string>();
    for (const cid of [...w.map.chunks.keys()].sort((a, b) => a - b))
      for (let i = 0; i < 625; i += 7) {
        const r = canFoundAt(w, (cid << 10) + i);
        if (!r.ok) reasons.add(r.reason.split(' (')[0]);
      }
    expect(reasons).toContain('首都は平地・丘・森・密林・砂漠・凍土にしか置けない');
    expect(reasons).toContain('他国の首都に近すぎる');
    // 11/13「スタートは NPC も小さい国から」: はじめはどの国も首都から 8 マスまでなので、国境の近く (5 マス) は必ず
    // 首都の近く (30 マス) でもあり、地図を見回しても「国境に近すぎる」は出ない。国が開拓で広がった形にして確かめる
    {
      const w3 = fresh();
      const at = w3.foundingSites[0].hex;
      const edge = hexesWithin(w3, at, 2).at(-1)!;
      w3.map.hex.owner[edge] = 1;
      w3.map.hex.controller[edge] = 1;
      expect((canFoundAt(w3, at) as { reason: string }).reason).toContain('他国の国境に近すぎる');
    }
    // 付けられる領土が 40 に届かない: 候補地のまわり 3 マス目を海にして小さな島にする
    {
      const w2 = fresh();
      const c0 = w2.foundingSites[0].hex;
      for (const h of hexesAround(w2, c0, 3)) w2.map.hex.terrain[h] = terrains.findIndex((t) => t.water);
      expect(canFoundAt(w2, c0)).toMatchObject({ ok: false });
      expect((canFoundAt(w2, c0) as { reason: string }).reason).toMatch(/付けられる領土が \d+ マス/);
    }
    // 命令で送っても同じ理由
    const r = step(w, [found(cap)]);
    expect(r.rejected[0].reason).toBe('無主地ではない');
    // 色と名前
    const fs = w.foundingSites[0].hex;
    expect(step(w, [found(fs, 'あ')]).rejected[0].reason).toContain('国名');
    expect(step(w, [found(fs, '試験連邦', w.countries[1].color)]).rejected[0].reason).toContain('色');
  });

  it('(3) 同じ命令の流れで 2 回動かして指紋が同じ', () => {
    const run = () => {
      const w = fresh();
      step(w, [found(w.foundingSites[3].hex)]);
      for (let t = 0; t < 24 * 20; t++) step(w);
      return stateHash(w);
    };
    expect(run()).toBe(run());
  }, 60000);

  it('(4) 開拓 (段階 2、RC-31): 部隊がとなりにいる無主地をお金で 5 日。費用は 20 × (1 + マス数 ÷ 500)', () => {
    const w: World = fresh();
    step(w, [found(w.foundingSites[0].hex)]);
    const c = w.countries[w.countries.length - 1];
    const nb = new Int32Array(6);
    // 領土のとなりの無主地の陸のうち首都に近いもの
    let edge = -1;
    let bestD = 1 << 30;
    for (const cid of [...w.map.chunks.keys()].sort((a, b) => a - b))
      for (let i = 0; i < 625; i++) {
        const h = (cid << 10) + i;
        if (
          w.map.hex.owner[h] !== 0 ||
          terrains[w.map.hex.terrain[h]].water ||
          !terrains[w.map.hex.terrain[h]].passable
        )
          continue;
        neighbors(w.map, h, nb);
        if (![...nb].some((n) => n >= 0 && w.map.hex.owner[n] === c.id)) continue;
        const d = distance(w.map, h, c.capital);
        if (d < bestD) {
          bestD = d;
          edge = h;
        }
      }
    expect(edge).toBeGreaterThanOrEqual(0);
    // 首都から 15 マス以内は部隊がいなくても取れる (S2-34、GAME_RULES 12 章「開拓できるマス」の (b))
    expect(bestD).toBeLessThanOrEqual(15);
    expect(canColonize(w, c.id, edge).reason ?? '').not.toMatch(/部隊/);
    const terr = [...w.map.chunks.keys()].reduce((a, cid) => {
      for (let i = 0; i < 625; i++) if (w.map.hex.owner[(cid << 10) + i] === c.id) a++;
      return a;
    }, 0);
    expect(canColonize(w, c.id, edge)).toMatchObject({
      ok: true,
      days: 5,
      cost: { money: Math.floor((20 * (500 + terr)) / 500) },
    });
    const money0 = c.stock.money;
    const tick0 = w.tick;
    expect(step(w, [{ country: c.id, seq: 2, cmd: { kind: 'colonize', hex: edge } }]).rejected).toEqual([]);
    // 開拓の費用が引かれる (その刻みに国の 1 日の帳簿が回ったら、その日の入りと出も足す。11/13 Q34 = A で入りが費用より大きくなった)
    const cost = Math.floor((20 * (500 + terr)) / 500) * 1000;
    const ran = c.ledger && w.tick !== tick0 && (c.ledger.in.money ?? 0) > 0;
    const dayNet = ran ? (c.ledger.in.money ?? 0) - (c.ledger.out.money ?? 0) : 0;
    expect(c.stock.money).toBeLessThanOrEqual(money0 - cost + Math.max(0, dayNet));
    expect(colonizeMask(w, c.id)[edge]).toBe(1);
    // 1 日 6 マスまで
    const day = Math.floor(w.tick / 24);
    const keep = c.colonized;
    c.colonized = { day, count: 6 };
    expect(canColonize(w, c.id, edge).reason).toMatch(/1 日 6 マス|開拓中/);
    c.colonized = keep;
    for (let k = 0; k < 24 * 6; k++) step(w);
    expect(w.map.hex.owner[edge]).toBe(c.id);
    // 11/13 部隊で取る: 無主地 (都市・町以外) に部隊が入った刻みに自国 (前は「歩いても自国にならない」)
    const u = [...w.units.values()].find((x) => x.country === c.id)!;
    const free = hexesWithin(w, u.hex, 6).find((h) => claimable(w, c.id, h))!;
    expect(free).toBeDefined();
    step(w, [{ country: c.id, seq: 3, cmd: { kind: 'move', unitIds: [u.id], target: free } }]);
    let t = 0;
    while (w.units.get(u.id)!.hex !== free && t++ < 24 * 30) step(w);
    expect(w.map.hex.owner[free]).toBe(c.id);
  }, 60000);

  it('負けたあと、小さめのコンピューターの国を引き継げる (大きい国は断る)', () => {
    const w = fresh();
    const cands = takeOverCandidates(w);
    expect(cands.length).toBe(12);
    const r1 = step(w, [{ country: 0, seq: 1, cmd: { kind: 'takeOverCountry', country: cands[0] } }]);
    expect(r1.rejected).toEqual([]);
    expect(w.countries[cands[0]].isPlayer).toBe(true);
    // 11/13 小さな国から: はじめはどの国も 60 マスで同じなので、下から半分は番号の小さい国になる。
    // 1 国を引き継いだあとは数え直すので、そのときの候補に入らない国で断られることを見る
    const after = takeOverCandidates(w);
    const big = w.countries.slice(1).find((c) => !c.isPlayer && !after.includes(c.id))!.id;
    const r2 = step(w, [{ country: 0, seq: 1, cmd: { kind: 'takeOverCountry', country: big } }]);
    expect(r2.rejected[0].reason).toContain('引き継げる国ではない');
  });

  it('遊ぶ人の宣戦は緊張度 20 以上から。保護の国には宣戦できない', () => {
    const w = fresh();
    step(w, [found(w.foundingSites[2].hex)]);
    const me = w.countries.length - 1;
    const r = step(w, [{ country: me, seq: 1, cmd: { kind: 'declareWar', target: 1 } }]);
    expect(r.rejected[0].reason).toContain('緊張度');
    w.tension = 25000;
    const r2 = step(w, [{ country: 1, seq: 1, cmd: { kind: 'declareWar', target: me } }]);
    expect(r2.rejected[0].reason).toContain('保護');
  });

  it('画面用: foundableMask は候補地で 1、foundColors は 32 色、moveFraction は 0〜1000、acceptCommands は止めたまま理由を返す', () => {
    const w = fresh();
    const t0 = performance.now();
    const mask = foundableMask(w);
    // 11/13 設計部 6ba18fa の 7: 首都から 30・国境から 5 は多始点の幅優先、40 マスの確かめは 3 マスおきの格子の点だけ。目安 1 秒以内
    // (重い試験が並ぶと遅くなるので 2 秒で落とす)。候補地は格子の点でなければ印がないので、候補地から 3 マス以内に印があれば よい
    expect(performance.now() - t0).toBeLessThan(2000);
    for (const fs of w.foundingSites)
      expect(
        hexesWithin(w, fs.hex, 3).some((h) => mask[h] === 1),
        String(fs.hex),
      ).toBe(true);
    expect(mask[w.countries[1].capital]).toBe(0);
    const cols = foundColors(w);
    expect(cols.length).toBe(32);
    expect(cols.some((c) => c.ok)).toBe(true);
    const r = acceptCommands(w, [found(w.foundingSites[0].hex, '試験連邦', cols.find((c) => c.ok)!.color)]);
    expect(r).toEqual([]);
    const me = w.countries.length - 1;
    const u = [...w.units.values()].find((x) => x.country === me)!;
    const bad = acceptCommands(w, [
      { country: me, seq: 1, cmd: { kind: 'move', unitIds: [u.id], target: w.countries[1].capital } },
    ]);
    expect(bad[0].reason).toContain('よその国');
    const town = [...w.units.values()].find((x) => x.country === me && x.hex !== w.countries[me].capital)!;
    acceptCommands(w, [{ country: me, seq: 2, cmd: { kind: 'move', unitIds: [u.id], target: town.hex } }]);
    const seen: number[] = [];
    for (let k = 0; k < 6; k++) {
      step(w);
      seen.push(moveFraction(w, w.units.get(u.id)!));
    }
    expect(seen.every((v) => v >= 0 && v <= 1000)).toBe(true);
    expect(seen[1]).toBeGreaterThan(seen[0]);
  }, 60000);
});

/** ちょうど r マス離れたマス */
function hexesAround(w: World, h: number, r: number): number[] {
  return hexesWithin(w, h, r).filter((x) => distance(w.map, h, x) === r);
}
