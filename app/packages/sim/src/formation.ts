// 編隊 (11/13 ユーザー「編隊を組んで飛ばしたい」)。総合受付
// - formFlight { name, wingIds }: 自国の航空団をまとめて編隊にする (2〜8 団。ほかの編隊にいた団はそちらから外れる)
// - disbandFlight { id }: 編隊を解く (航空団と任務はそのまま)
// - flightMission { id, mission, hex }: 編隊の団に同じ空域の任務をまとめて出す。その任務ができない戦闘機は同じ空域の「制空」
//   (護衛。制空を取ると爆撃機・輸送機の空の打撃は半分 = air.ts のまま)、偵察機は「偵察」。できない団は理由を返す
// - 基地を移す・任務をやめるは、編隊の団の番号で今の airBase・airMission を使う (画面がまとめて送る)
import type { World } from './state';
import { b2, type AirMissionKind, type Formation } from './state2b';
import { missionCheck, orderAirMission } from './air';
import { unitDefs } from '@game/data';

const MAX_WINGS = 8;
const MAX_FLIGHTS = 12;

/** 落ちた・ほかの国になった団を外し、1 団以下の編隊は消す */
export function pruneFormations(world: World): void {
  const s = world.b2;
  if (!s?.formations?.length) return;
  const alive = new Map(s.wings.map((w) => [w.id, w.country]));
  s.formations = s.formations
    .map((f) => ({ ...f, wings: f.wings.filter((id) => alive.get(id) === f.country) }))
    .filter((f) => f.wings.length >= 2);
}

export function orderFormFlight(world: World, country: number, name: string, wingIds: number[]): string | null {
  const s = b2(world);
  const ids = [...new Set((wingIds ?? []).map(Number))].sort((a, b) => a - b);
  if (ids.length < 2) return '編隊は 2 団から';
  if (ids.length > MAX_WINGS) return `編隊は ${MAX_WINGS} 団まで`;
  for (const id of ids) {
    const w = s.wings.find((x) => x.id === id);
    if (!w || w.country !== country) return '自国の航空団ではない';
  }
  const nm = String(name ?? '').trim().slice(0, 16) || `第 ${s.nextId} 編隊`;
  pruneFormations(world);
  const list = (s.formations ?? []).map((f) => ({ ...f, wings: f.wings.filter((id) => !ids.includes(id)) }));
  if (list.filter((f) => f.country === country && f.wings.length >= 2).length >= MAX_FLIGHTS) return `編隊は 1 国 ${MAX_FLIGHTS} まで`;
  const f: Formation = { id: s.nextId++, country, name: nm, wings: ids };
  s.formations = [...list.filter((x) => x.wings.length >= 2), f];
  return null;
}

export function orderDisbandFlight(world: World, country: number, id: number): string | null {
  const s = b2(world);
  const f = s.formations?.find((x) => x.id === Number(id));
  if (!f || f.country !== country) return '自国の編隊ではない';
  s.formations = s.formations!.filter((x) => x !== f);
  return null;
}

/** 編隊にまとめて任務を出す。返すのは出せなかった団と理由 */
export function orderFlightMission(
  world: World,
  country: number,
  id: number,
  kind: AirMissionKind | 'none',
  hex: number,
): { id: number; reason: string }[] {
  const s = b2(world);
  pruneFormations(world);
  const f = s.formations?.find((x) => x.id === Number(id));
  if (!f || f.country !== country) return [{ id: -1, reason: '自国の編隊ではない' }];
  if (kind === 'none') return orderAirMission(world, country, f.wings, 'none', hex);
  const out: { id: number; reason: string }[] = [];
  const ws = f.wings.map((wid) => s.wings.find((x) => x.id === wid)!);
  const fighter = (w: (typeof ws)[number]) => !missionCheck(world, w, 'superiority', hex);
  // 戦闘機と、戦闘機でない団がまじる編隊で、戦闘機の任務でないとき: 戦闘機は護衛 (同じ空域の制空)
  const escort = kind !== 'superiority' && kind !== 'intercept' && ws.some((w) => !fighter(w));
  for (const w of ws) {
    const wid = w.id;
    const key = unitDefs[w.type].key;
    let k: AirMissionKind = kind;
    let why = escort && fighter(w) ? 'escort' : missionCheck(world, w, k, hex);
    if (why && fighter(w)) [k, why] = ['superiority', null]; // 戦闘機は護衛 (制空)
    if (why && key === 'reconAir' && !missionCheck(world, w, 'recon', hex)) [k, why] = ['recon', null];
    if (why) {
      out.push({ id: wid, reason: why });
      continue;
    }
    out.push(...orderAirMission(world, country, [wid], k, hex));
  }
  return out;
}
