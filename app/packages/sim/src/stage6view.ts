// 段階 6 の画面の見え方 (外交の画面・帳簿)。遊ぶ人の国 me から見た分だけ。
import type { ClauseInput, World } from './state';
import { TICKS_PER_DAY } from './world';
import { relationOf } from './diplomacy';
import { cannotResist } from './mobilize';
import { cannotSurprise } from './surprise';
import { mergeCheck, vassalsOf } from './vassal';

export type Stage6View = {
  /** 自分あて・自分が出した最後通牒 */
  ultimatums: {
    id: number;
    from: number;
    to: number;
    clauses: ClauseInput[];
    dropAlliance?: number;
    leaveCouncil?: boolean;
    weight: number;
    expires: number;
  }[];
  /** 自分の従属国 (関係・独立の気運は 0〜100) */
  vassals: { id: number; kind: 'protectorate' | 'puppet'; since: number; rel: number; unrest?: number }[];
  /** 自分の本国 (自分が従属国のとき) */
  overlord?: { of: number; kind: 'protectorate' | 'puppet'; since: number; rel: number; unrest?: number };
  /** 準備中の保護国 */
  pending: { name: string; hexes: number; ready: number }[];
  /** 自分の入った合同の話 */
  merges: {
    id: number;
    from: number;
    to: number;
    why: string;
    state: 'proposal' | 'preparing';
    ready: number;
  }[];
  /** 合同を申し入れられる相手 (理由がなければ null) */
  mergeBlock: Record<number, string | null>;
  /** 傀儡国からの独立の求め (自分が本国) */
  indepAsks: number[];
  /** 奇襲を選べないなら理由 */
  surpriseBlock: string | null;
  /** 最後の総動員: active = 残りの日数、can = 始められないなら理由、after = 立て直しの残りの日数 */
  resist: { active?: number; can: string | null; after?: number };
};

const days = (world: World, t: number) => Math.max(0, Math.ceil((t - world.tick) / TICKS_PER_DAY));

export function stage6View(world: World, me: number): Stage6View {
  const s = world.s6;
  const c = world.countries[me];
  const o = c.s6?.overlord;
  const mergeBlock: Record<number, string | null> = {};
  for (const x of world.countries) {
    if (!x || !x.alive || x.rebel || x.id === me) continue;
    const r = mergeCheck(world, me, x.id);
    mergeBlock[x.id] = typeof r === 'string' ? r : null;
  }
  return {
    ultimatums: (s?.ultimatums ?? [])
      .filter((u) => u.from === me || u.to === me)
      .map((u) => ({
        id: u.id,
        from: u.from,
        to: u.to,
        clauses: u.clauses,
        dropAlliance: u.dropAlliance,
        leaveCouncil: u.leaveCouncil,
        weight: Math.ceil(u.weight / 1000),
        expires: u.expires,
      })),
    vassals: vassalsOf(world, me).map((v) => {
      const ov = world.countries[v].s6!.overlord!;
      return {
        id: v,
        kind: ov.kind,
        since: ov.since,
        rel: Math.trunc(relationOf(world, me, v) / 1000),
        ...(ov.unrest !== undefined ? { unrest: Math.floor(ov.unrest / 1000) } : {}),
      };
    }),
    ...(o
      ? {
          overlord: {
            of: o.of,
            kind: o.kind,
            since: o.since,
            rel: Math.trunc(relationOf(world, me, o.of) / 1000),
            ...(o.unrest !== undefined ? { unrest: Math.floor(o.unrest / 1000) } : {}),
          },
        }
      : {}),
    pending: (s?.protectorates ?? [])
      .filter((p) => p.country === me)
      .map((p) => ({ name: p.name, hexes: p.hexes.length, ready: p.ready })),
    merges: (s?.merges ?? [])
      .filter((x) => x.from === me || x.to === me)
      .map((x) => ({ id: x.id, from: x.from, to: x.to, why: x.why, state: x.state, ready: x.ready })),
    mergeBlock,
    indepAsks: (s?.indepAsks ?? []).filter((x) => x.overlord === me).map((x) => x.puppet),
    surpriseBlock: cannotSurprise(world, me),
    resist: resistView(world, me),
  };
}

/** 最後の総動員の見え方 (帳簿の上のボタン) */
export function resistView(world: World, me: number): Stage6View['resist'] {
  const c = world.countries[me];
  return {
    ...(c.s6?.mob ? { active: days(world, c.s6.mob.until) } : {}),
    can: c.s6?.mob ? null : cannotResist(world, me),
    ...((c.s6?.afterUntil ?? -1) > world.tick ? { after: days(world, c.s6!.afterUntil!) } : {}),
  };
}
