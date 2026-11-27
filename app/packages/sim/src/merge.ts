// 部隊を合わせる (11/14 ユーザー「部隊が集まって8とかのやつを分けたりくっつけたい」)。総合受付
// 命令 mergeUnits { unitIds }: 同じマスにいる自国の同じ種類・同じ型の部隊を、兵力の多い順に 100% まで詰めて合わせる。
// - 兵力が 0 になった部隊は消える (兵員は失わない: 兵力の合計は変わらない)
// - 経験・結束は、受け取る兵力の割合で平均 (整数・切り捨て)。携行の物資は受け取る側のまま
// - 戦っている・海の上・立て直し中の部隊は合わせない。任せている部隊は合わせたあと任せたまま (受け取る側の設定)
// 分けるのは画面の仕事 (重なった部隊から一部だけ選んで動かす)。sim の部隊はもともと 1 つずつ
import type { Unit, World } from './state';
import type { Changes } from './occupy';
import { chunkOf, neighbors } from './hex';
import { b2, type Ship } from './state2b';
import { atWar } from './world';

const FULL = 100000;

export function orderMergeUnits(world: World, country: number, ids: number[], ch?: Changes): string | null {
  const us: Unit[] = [];
  for (const id of [...new Set((ids ?? []).map(Number))]) {
    const u = world.units.get(id);
    if (!u || u.country !== country) return '自国の部隊ではない';
    us.push(u);
  }
  if (us.length < 2) return '合わせるのは 2 部隊から';
  const fight = new Set<number>();
  for (const b of world.battles) if (b.attacker === country || b.defender === country) fight.add(b.hex);
  for (const u of us) {
    if (u.atSea) return '海の上の部隊は合わせられない';
    if (fight.has(u.hex)) return '戦っている部隊は合わせられない';
    if (u.regroupUntil > world.tick) return '立て直し中の部隊は合わせられない';
  }
  // 同じマス・同じ種類・同じ型ごとに組にする (決まった順)
  const groups = new Map<string, Unit[]>();
  for (const u of us) {
    const k = `${u.hex}/${u.type}/${u.model ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), u]);
  }
  let merged = 0;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // 兵力の多い順 → 番号の小さい順。前の部隊から 100% まで、うしろの部隊の兵力を移す
    g.sort((a, b) => b.strength - a.strength || a.id - b.id);
    let r = 0;
    for (let d = g.length - 1; d > r; d--) {
      const donor = g[d];
      while (donor.strength > 0 && r < d) {
        const recv = g[r];
        const room = FULL - recv.strength;
        if (room <= 0) {
          r++;
          continue;
        }
        const move = Math.min(room, donor.strength);
        const total = recv.strength + move;
        recv.exp = Math.floor((recv.exp * recv.strength + donor.exp * move) / total);
        recv.org = Math.floor((recv.org * recv.strength + donor.org * move) / total);
        recv.strength = total;
        donor.strength -= move;
        merged++;
      }
    }
    for (const u of g)
      if (u.strength <= 0) {
        world.units.delete(u.id);
        if (ch) {
          ch.removedUnits.push(u.id);
          ch.chunks.add(chunkOf(u.hex));
        }
      } else if (ch) ch.chunks.add(chunkOf(u.hex));
  }
  if (!merged) return '合わせられる組がない (同じマスの同じ種類で、100% でない部隊)';
  return null;
}

// 艦を合わせる (11/14 ユーザー「船のスタックも解消して」)。命令 mergeShips { shipIds }。陸の部隊と同じ詰め方
// - 同じマス・同じ種類・同じ型の自国の艦を、兵力の多い順に 100% まで詰める。兵力 0 になった艦は消える
// - 経験は受け取る兵力の割合で平均。受け取る艦の命令はそのまま
// - 退いている艦・積んでいる艦 (輸送船団の積み荷・空母の航空団)・戦争の相手の艦が同じかとなりのマスにいる艦は合わせない
export function orderMergeShips(world: World, country: number, ids: number[]): string | null {
  const s = b2(world);
  const byId = new Map(s.ships.map((x) => [x.id, x]));
  const us: Ship[] = [];
  for (const id of [...new Set((ids ?? []).map(Number))]) {
    const x = byId.get(id);
    if (!x || x.country !== country) return '自国の艦ではない';
    us.push(x);
  }
  if (us.length < 2) return '合わせるのは 2 隻から';
  const nb = new Int32Array(6);
  for (const x of us) {
    if (x.retreating) return '退いている艦は合わせられない';
    if (x.cargo.length) return '部隊を積んでいる艦は合わせられない';
    if (s.wings.some((w) => w.carrier === x.id)) return '航空団を載せている艦は合わせられない';
    neighbors(world.map, x.hex, nb);
    const near = new Set([x.hex, ...nb]);
    if (s.ships.some((y) => y.strength > 0 && near.has(y.hex) && atWar(world, country, y.country)))
      return '戦っている艦は合わせられない';
  }
  const groups = new Map<string, Ship[]>();
  for (const x of us) {
    const k = `${x.hex}/${x.type}/${x.model ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  let merged = 0;
  const gone = new Set<number>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => b.strength - a.strength || a.id - b.id);
    let r = 0;
    for (let d = g.length - 1; d > r; d--) {
      const donor = g[d];
      while (donor.strength > 0 && r < d) {
        const recv = g[r];
        const room = FULL - recv.strength;
        if (room <= 0) {
          r++;
          continue;
        }
        const move = Math.min(room, donor.strength);
        const total = recv.strength + move;
        recv.exp = Math.floor((recv.exp * recv.strength + donor.exp * move) / total);
        recv.strength = total;
        donor.strength -= move;
        merged++;
      }
    }
    for (const x of g) if (x.strength <= 0) gone.add(x.id);
  }
  if (!merged) return '合わせられる組がない (同じマスの同じ種類で、100% でない艦)';
  s.ships = s.ships.filter((x) => !gone.has(x.id));
  return null;
}
