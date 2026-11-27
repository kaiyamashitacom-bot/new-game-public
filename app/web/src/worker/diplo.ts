// 外交の画面 (S4-13) へ送る形を sim から作る。world を書きかえない (diploOf・councilOf・b2・researchOf は
// 無いと作るので呼ばない)。サーバーも同じ形を送れるよう、World と国の番号だけで作る (眠った国・退会はサーバーが足す)。
import {
  SITE,
  aidBlock,
  aidRoutePeek,
  aidView,
  checkClauses,
  colonyView,
  councilView,
  designSample,
  exerciseView,
  exerciseZones,
  placeNameOf,
  freeWarAgainst,
  noNewTreaty,
  peaceWeight,
  relationOf,
  relationState,
  stage6View,
  victoryPoints,
  volunteerBlock,
  voteHalved,
  type ClauseInput,
  type World,
} from '@game/sim';
import { diplomacyTable as D, plain } from '@game/data';
import type { AidRouteCheck, ClauseLike, DiploCheck, DiploDesign, DiploProposal, DiploRow, DiploTreaty, DiploView } from '../ui/diplo';

const DAY = plain.ticksPerDay;
const HELD_MAX = D.proposal.maxHexes;

/** 敵 enemy のマスで me が支配している所 (講和の領土のはじめの選び。首都は渡せないので外す) */
function heldHexes(world: World, me: number, enemy: number): number[] {
  const hx = world.map.hex;
  const out: number[] = [];
  for (const cid of world.map.chunks.keys()) {
    const base = cid << 10;
    for (let i = 0; i < 625; i++) {
      const h = base + i;
      if (hx.owner[h] === enemy && hx.controller[h] === me && hx.site[h] !== SITE.capital) {
        out.push(h);
        if (out.length >= HELD_MAX) return out;
      }
    }
  }
  return out;
}

const plainClause = (c: object): ClauseLike => JSON.parse(JSON.stringify(c)) as ClauseLike;

export function buildDiploView(world: World, me: number): DiploView {
  const d = world.diplo;
  const tick = world.tick;
  const treaties: DiploTreaty[] = [];
  for (const t of world.treaties) {
    if (!t.parties.includes(me)) continue;
    if (t.end !== -1 && t.end <= tick) continue;
    const debts = t.clauses.flatMap((c, idx) =>
      c.kind === 'reparation' && (c.payer === me || c.payee === me) && (c.until === -1 || c.until > tick)
        ? [{ idx, payer: c.payer, payee: c.payee, res: c.res, perDay: c.perDay, owed: c.owed, unpaidDays: c.unpaidDays, seizing: !!c.seizing, royalty: !!c.royalty }]
        : [],
    );
    const alliance = t.clauses.some((c) => c.kind === 'alliance');
    treaties.push({
      id: t.id,
      parties: [...t.parties],
      template: t.template,
      name: t.template ? ((D.templates as Record<string, { name: string }>)[t.template]?.name ?? (t.template === 'loan' ? '物資の貸与の返済' : t.template)) : '講和',
      clauses: t.clauses.map(plainClause),
      start: t.start,
      end: t.end,
      filed: !!t.filed,
      alliance,
      leaving: alliance && t.end !== -1,
      debts,
    });
  }
  const props = d?.proposals ?? [];
  const toView = (p: (typeof props)[number]): DiploProposal => ({
    id: p.id,
    from: p.from,
    to: p.to,
    template: p.template,
    clauses: p.clauses.map(plainClause),
    days: p.days,
    tick: p.tick,
    expires: p.expires,
    ...(p.filed ? { filed: true } : {}),
    ...(p.council ? { council: true } : {}),
  });
  const rows: DiploRow[] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || c.rebel || c.id === me) continue;
    const state = relationState(world, me, c.id);
    const row: DiploRow = {
      id: c.id,
      rel: Math.trunc(relationOf(world, me, c.id) / 1000),
      state,
      human: !!c.isPlayer,
      treaties: treaties.filter((t) => t.parties.includes(c.id)).length,
      myOpen: props.filter((p) => p.from === me && p.to === c.id).length,
      theirOpen: props.filter((p) => p.from === c.id && p.to === me).length,
    };
    if (state === 'war') {
      row.vp = Math.trunc(victoryPoints(world, me, c.id) / 1000);
      row.held = heldHexes(world, me, c.id);
    }
    if (freeWarAgainst(world, me, c.id)) row.freeWar = true;
    rows.push(row);
  }
  const dmz: DiploView['dmz'] = [];
  for (const t of world.treaties) {
    if (t.end !== -1 && t.end <= tick) continue;
    for (const c of t.clauses) if (c.kind === 'demilitarized') dmz.push({ treaty: t.id, country: c.country, hexes: [...c.hexes] });
  }
  const broke = d?.broke?.[me];
  const myC = world.countries[me];
  // 図面 (S4-10): 自分の設計と、ほかの国の売り物になる設計 (試作が済んだ・買った物でない・戦争の相手でない)
  const designs = world.b2?.designs ?? [];
  const sold = new Map<number, number>();
  for (const t of world.treaties) for (const c of t.clauses) if (c.kind === 'blueprint' && c.from === me) sold.set(c.design, (sold.get(c.design) ?? 0) + 1);
  const mine: DiploDesign[] = [];
  const others: DiploDesign[] = [];
  for (const ds of designs) {
    const base: DiploDesign = {
      id: ds.id,
      country: ds.country,
      name: ds.name,
      unit: ds.unit,
      ready: ds.readyTick <= tick,
      ...(ds.origin ? { origin: ds.origin.country } : {}),
      ...(ds.leaseUntil !== undefined ? { leaseUntil: ds.leaseUntil } : {}),
    };
    if (ds.country === me) mine.push({ ...base, sold: sold.get(ds.id) ?? 0 });
    else if (!ds.origin && base.ready && world.countries[ds.country]?.alive && !myC?.atWarWith.includes(ds.country)) {
      const s = designSample(world, me, ds.id);
      const asked = d?.samples?.some((x) => x.country === me && x.design === ds.id);
      others.push({ ...base, ...(s ? { sample: s } : asked ? { sample: 'waiting' as const } : {}) });
    }
  }
  let council: DiploView['council'];
  if (world.council) {
    const v = councilView(world, me);
    council = {
      next: v.next,
      member: v.member,
      rejoining: v.rejoining,
      myWeight: v.myWeight,
      totalWeight: v.totalWeight,
      motions: v.motions.map((m) => ({ id: m.id, kind: m.kind, name: m.name, text: m.text, by: m.by, support: [...m.support], myVote: m.myVote })),
      resolutions: v.resolutions.filter((r) => r.until > tick).map((r) => ({ id: r.id, kind: r.kind, name: r.name, text: r.text, until: r.until })),
      record: v.record.slice(0, 10).map((r) => ({ ...r, ...(r.pair ? { pair: [...r.pair] as [number, number] } : {}) })),
      leavingAt: v.leavingAt,
      left: v.left,
      bannedUntil: v.bannedUntil,
      fund: v.fund,
      sanctionLevel: v.sanctionLevel,
      emergency: v.emergency.map((e) => ({ aggressor: e.aggressor, victim: e.victim, at: e.at, text: e.text })),
      joinable: v.joinable,
    };
  }
  // STAGE6: 共同軍事演習・植民地 (どちらも world を書きかえない)
  const ex = exerciseView(world, me);
  const exercises = { ...ex, zones: exerciseZones(world, me).map((z) => ({ ...z, name: placeNameOf(world, z.hex) })) };
  const colonies = colonyView(world, me);
  const prices: Record<string, number> = {};
  for (const [k, p] of Object.entries(world.market?.res ?? {})) prices[k] = p.price;
  return {
    country: me,
    tick,
    rows,
    treaties,
    incoming: props.filter((p) => p.to === me).map(toView),
    outgoing: props.filter((p) => p.from === me).map(toView),
    calls: (d?.calls ?? []).filter((c) => c.member === me).map((c) => ({ ally: c.ally, enemy: c.enemy, until: c.until })),
    dmz,
    marks: { voteHalved: voteHalved(world, me), noNewTreatyUntil: broke !== undefined ? broke + D.break.noTreatyDays * DAY : -1 },
    techs: [...(myC?.research?.done ?? [])],
    prices,
    council,
    designs: { mine, others },
    aid: aidPanel(world, me),
    exercises,
    colonies,
    s6: stage6View(world, me),
  };
}

/**
 * 物資の援助・義勇軍 (S5-02・S5-03) の欄。国ごとに「いま送れるか」の理由。
 * 道 (陸・海、1 日の量) は重い道さがしなので、ここでは作らない。画面が国の欄を開いたときに aidRouteCheck で 1 国だけ聞く
 * (11/19 ラグの直し: 前は人がつないでいるあいだ、1 日に 1 回 全部の国への道を探し、届かない国ほど陸を広く探していた)
 */
function aidPanel(world: World, me: number): NonNullable<DiploView['aid']> {
  const base = aidView(world, me);
  const rows: NonNullable<DiploView['aid']>['rows'] = [];
  for (const c of world.countries) {
    if (!c || !c.alive || c.rebel || c.id === me) continue;
    rows.push({ id: c.id, block: aidBlock(world, me, c.id), volunteer: volunteerBlock(world, me, c.id) });
  }
  return { ...base, rows };
}

/** 援助の道を 1 国だけ (送れない相手は道なし)。sim の覚えた道は書きかえない (aidRoutePeek) */
export function aidRouteCheck(world: World, me: number, target: number): AidRouteCheck {
  const c = world.countries[target];
  if (!world.countries[me]?.alive || !c?.alive || c.rebel || target === me) return { target, block: 'その国はない' };
  const block = aidBlock(world, me, target);
  if (block) return { target, block };
  const r = aidRoutePeek(world, me, target);
  return { target, block: null, route: r.kind, cap: r.cap, strength: r.strength };
}

/** 提案を出す前の確かめ (sim の propose と同じ順。world を書きかえない)。重さ・戦勝の点は × 1000 → 整数 */
export function diploCheck(world: World, me: number, target: number, template: string, clauses: ClauseLike[], days: number): DiploCheck {
  const cl = clauses as unknown as ClauseInput[];
  const T = (D.templates as Record<string, { war: boolean; days: number } | undefined>)[template];
  const war = !!world.countries[me]?.atWarWith.includes(target);
  const weight = T?.war ? peaceWeight(world, target, cl, days) : 0;
  const vp = T?.war ? Math.max(0, victoryPoints(world, me, target)) : 0;
  const out = (reason: string | null): DiploCheck => ({ reason, weight: Math.ceil(weight / 1000), vp: Math.floor(vp / 1000) });
  if (!T) return out('ない提案のひな形');
  if (T.war && !war) return out('戦争していない相手には講和を出せない');
  if (!T.war && war) return out('戦争中の相手には講和だけ');
  if (T.days === 0 ? days !== 0 : !(days === -1 || (days >= 30 && days <= 3650))) return out('条約の長さは 30〜3650 日か期限なし');
  // checkClauses は技術の条項で researchOf (無いと作る) を呼ぶので、作られた物は消して元に戻す
  const bare = [me, target].filter((c) => world.countries[c] && !world.countries[c].research);
  const why = checkClauses(world, me, target, template, cl) ?? noNewTreaty(world, me, target);
  for (const c of bare) delete world.countries[c].research;
  if (why) return out(why);
  if (T.war && weight > vp) return out(`戦勝の点が足りない (使う重さ ${Math.ceil(weight / 1000)} / 戦勝の点 ${Math.floor(vp / 1000)})`);
  const open = (world.diplo?.proposals ?? []).filter((p) => p.from === me && p.to === target).length;
  if (open >= D.proposal.maxOpenPerPair) return out(`同じ相手に出せる提案は同時に ${D.proposal.maxOpenPerPair} つまで`);
  return out(null);
}
