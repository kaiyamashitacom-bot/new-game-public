// GAME_RULES 17 章: もとからある国のはじめの建物と在庫 (世界づくり部のデータ)。STAGE2 S2-02
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resourcesTable, worldProfiles } from '@game/data';
import { buildingId, economyDay, foodEatenPerDay, peopleOf } from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);

describe('はじめの建物と在庫 (17 章)', () => {
  const w = generateWorldFromData(bytes);
  // 世界づくり部の表は政治の得意・不得意を入れていないので、経済の差がない立憲君主制にして比べる
  for (const c of w.countries) if (c) c.gov = 'constitutional';
  const rows = worldProfiles.map((p) => {
    const c = w.countries[p.id];
    const food0 = c.stock.food;
    const people = peopleOf(w, p.id);
    const L = economyDay(w, p.id);
    const labs = L.labs;
    const shops = L.workshops;
    const tax = Math.floor((people * 1000) / resourcesTable.taxPerPeople.people);
    const net = (k: string) => Math.round(((L.in[k] ?? 0) - (L.out[k] ?? 0)) / 1000);
    return {
      p,
      labs,
      shops,
      food0,
      people,
      got: {
        power: Math.round((L.powerMade - L.powerUsed) / 1000),
        iron: net('iron'),
        coal: net('coal'),
        oil: net('oil'),
        rubber: net('rubber'),
        aluminium: net('aluminium'),
        production: Math.round(L.production / 1000),
        // 部隊の維持 (PRD-06) は建物の表にない。あふれた資源を売ったお金 (11/13 Q34 = A) も表にないので引く
        money: Math.round(((L.in.money ?? 0) - tax - (L.soldMoney ?? 0) - (L.out.money ?? 0) + L.armyUpkeep) / 1000),
      },
    };
  });

  it('どの国も電力の余りが 0 以上', () => {
    for (const r of rows) expect(r.got.power, r.p.name).toBeGreaterThanOrEqual(0);
  });

  it('建物からの 1 日の出入りが世界づくり部の表 (dailyFromBuildings) と同じ', () => {
    // 空港の維持はお金 4 → 6 (設計部 21:46、3 マスの空港)。世界づくり部の表は 4 で数えているので、その差だけ引く
    // 造船所は 2 つ並び (22:48) で維持 お金 8 → 10・電力 12 → 14。小さな造船所は前の 1 マスのまま
    const pairs = (id: number) =>
      w.bigBuildings.filter((b) => b.key === 'shipyard' && w.map.hex.owner[b.hex] === id).length;
    for (const r of rows)
      expect(r.got, r.p.name).toEqual({
        ...r.p.dailyFromBuildings,
        power: r.p.dailyFromBuildings.power - 2 * pairs(r.p.id),
        // 研究所 n 個の維持 お金 10n(n−1) (22:46。1 つ目は無料 11/13 Q34 = A) も、世界づくり部の表にないので引く。
        // 民需工場は 25 → 40 (Q34 = A) なので 1 つにつき +15
        money:
          r.p.dailyFromBuildings.money +
          15 * (r.p.buildings.civFactory ?? 0) -
          2 * (r.p.buildings.airport ?? 0) -
          10 * r.labs * Math.max(0, r.labs - 1) -
          10 * r.shops * Math.max(0, r.shops - 1) -
          2 * pairs(r.p.id),
      });
  });

  // 11/13 ユーザーの決定「スタートは NPC も小さい国から」: コンピューターの国のはじめの建物は遊ぶ人の建国と同じ
  // (軍需・民需・研究所・作業所・発電所・鉱山など 3・海沿いの町の港。world/tools/smalllib.mjs)。造船所と空港は、はじめはない
  it('はじめの造船所はない (小さな国から。前は 2 つ並び 18)', () => {
    const hx = w.map.hex;
    const pairs = w.bigBuildings.filter((b) => b.key === 'shipyard');
    let small = 0;
    for (const cid of w.map.chunks.keys())
      for (let i = 0; i < 625; i++) if (hx.building[(cid << 10) + i] === buildingId('smallShipyard')) small++;
    expect(pairs.length + small).toBe(0);
  });

  it('はじめの空港はない (小さな国から。前は 61 のうち 36 が一直線の 3 マス)', () => {
    const aps = w.bigBuildings.filter((b) => b.key === 'airport');
    expect(aps).toHaveLength(0);
  });

  it('食料ははじめに 180 日分の食べる量より少なくない', () => {
    for (const r of rows) expect(r.food0, r.p.name).toBeGreaterThanOrEqual(foodEatenPerDay(r.people) * 180);
  });
});
