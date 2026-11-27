// 協約連盟の毎日の動き (design/STAGE6_DIPLO_MILITARY.md 2 章、S6-02。council.ts の councilDay から)。運なし・整数。
// - 脱退の予告から 180 日で抜ける (抜けた日に加盟国全部と関係 −5)
// - 分担金 (economy.ts): 加盟国は毎日 お金の入りの 1% (最低 1) を連盟の基金へ。基金は侵略の被害国の援助にだけ使う (毎日 最大 200)
// - 侵略: 加盟国 A が加盟国 B に宣戦したら (同盟の参戦・破棄された側からの猶予なしの宣戦は除く)、30 日後に臨時の総会で
//   「侵略の認定」(A・B は投票しない、50% 超。奇襲は 40%)。可決で A に全面の制裁 1 年、加盟国は 60 日のあいだ B の側で参戦できる
//   (猶予なし・2 か国の数に入らない、B と関係 +10)。コンピューターの国は 同盟好き 6 以上・B と関係 50 以上・戦争していなければ参戦
// - 全面の制裁の国は 安定度 −0.05/日
// まだない物 (引き継ぎ書): 経済の制裁の「レンドリース・貸す・港 (海の道の端)・景気の目標」、全面の制裁の「海峡・運河」(STAGE5 が入ってから)、
//   最後通牒の期限切れの戦争 (S6-06)・奇襲 (S6-08) の印、保護国の票 0.5 倍 (S6-03)
import { councilTable as K, plain } from '@game/data';
import type { Country, World } from './state';
import { addLog, atWar, countryName } from './world';
import { addRelation, joinAsDefender, relationOf, warWithoutGrace } from './diplomacy';
import { declareWar } from './commands';
import { personaOf } from './ai2b';
import { decide, isMember, sanctionLevel, type Council, type Motion } from './council';

const ONE = 1000;
const m = (x: number) => Math.round(x * ONE);
const DAY = plain.ticksPerDay;

const alive = (world: World, c: number) => !!world.countries[c]?.alive && !world.countries[c].rebel;

/** 世界の 0 時 (councilDay から、総会の前) */
export function leagueDay(world: World, c: Council, persona: (x: Country) => { caution: number }): void {
  // 脱退の予告が来た国
  if (c.leaving) {
    const leaving: Record<number, number> = { ...c.leaving };
    const due = Object.entries(leaving)
      .map(([k, t]) => [Number(k), t] as const)
      .filter(([, t]) => t <= world.tick)
      .sort((a, b) => a[0] - b[0]);
    for (const [x] of due) {
      delete leaving[x];
      if (!alive(world, x) || c.left.includes(x)) continue;
      for (const o of world.countries)
        if (o && o.id !== x && isMember(world, o.id)) addRelation(world, x, o.id, m(K.leaveRelation));
      c.left = [...c.left, x].sort((a, b) => a - b);
      c.rejoin = c.rejoin.filter((y) => y !== x);
      addLog(world, 'council', [x], -1, `${countryName(world, x)}、協約連盟を脱退。`);
    }
    if (Object.keys(leaving).length) c.leaving = leaving;
    else delete c.leaving;
  }
  // 分担金は economy.ts の economyDay が国ごとに払う (帳簿の出に入れる)
  // 新しい戦争: 加盟国どうしの宣戦は侵略の疑い → 30 日後に臨時の総会
  const scan = c.warScan ?? world.tick;
  for (const w of world.wars) {
    if (w.startTick < scan) continue;
    const [a, b] = [w.a, w.b];
    if (!alive(world, a) || !alive(world, b) || !isMember(world, a) || !isMember(world, b)) continue;
    // 同盟・連盟の参戦 (defensive) と、破棄された側からの猶予なしの宣戦は侵略にしない
    if ((world.diplo?.defensive ?? []).includes(`${a},${b},${w.startTick}`)) continue;
    if (warWithoutGrace(world, a, b, w.startTick)) continue;
    if ((c.emergency ?? []).some((e) => e.aggressor === a && e.victim === b)) continue;
    c.emergency = [
      ...(c.emergency ?? []),
      { aggressor: a, victim: b, at: w.startTick + K.emergencyDays * DAY },
    ];
    addLog(
      world,
      'council',
      [a, b],
      -1,
      `${countryName(world, a)}の${countryName(world, b)}への宣戦に、協約連盟が侵略の疑い。${K.emergencyDays} 日後に臨時の総会。`,
    );
  }
  c.warScan = world.tick + 1;
  // 臨時の総会
  if (c.emergency?.length) {
    const now = c.emergency.filter((e) => e.at <= world.tick);
    c.emergency = c.emergency.filter((e) => e.at > world.tick);
    if (!c.emergency.length) delete c.emergency;
    for (const e of now) {
      if (!alive(world, e.aggressor) || !alive(world, e.victim)) continue;
      const motion: Motion = {
        kind: 'aggression',
        target: e.aggressor,
        pair: [e.aggressor, e.victim],
        ...(e.surprise ? { surprise: true } : {}),
        id: c.nextId++,
        by: 0,
        support: [],
        tick: world.tick,
      };
      decide(world, c, motion, persona, '臨時の総会');
    }
  }
  // 侵略の認定のあと: 被害国への援助 (戦争の続くあいだ、基金がある分だけ)・コンピューターの国の参戦
  for (const r of c.resolutions) {
    if (r.kind !== 'aggression' || !r.pair) continue;
    const [a, b] = r.pair;
    if (!atWar(world, a, b)) continue;
    const aid = Math.min(c.fund ?? 0, m(K.fundPerDay));
    if (aid > 0 && alive(world, b)) {
      c.fund = (c.fund ?? 0) - aid;
      const v = world.countries[b];
      v.stock.money += aid;
      v.ledger.in.money = (v.ledger.in.money ?? 0) + aid;
    }
    if ((r.joinUntil ?? -1) <= world.tick) continue;
    for (const o of world.countries) {
      if (!o || o.isPlayer || o.id === a || o.id === b || !isMember(world, o.id) || !alive(world, o.id))
        continue;
      if (o.atWarWith.some((x) => !world.countries[x]?.rebel)) continue;
      if (personaOf(o).alliance < K.aiJoinAlliance || relationOf(world, o.id, b) < m(K.aiJoinRelation))
        continue;
      joinLeagueWar(world, o.id, a);
    }
  }
  // 全面の制裁の国は 安定度 −0.05/日
  for (const x of world.countries) {
    if (!x || !x.alive || x.rebel || sanctionLevel(world, x.id) < 3) continue;
    const t = (x.stabilityFrac ?? 0) + m(K.sanction3StabilityPerDay);
    const whole = t >= 0 ? Math.floor(t / ONE) : -Math.floor(-t / ONE);
    const nv = Math.max(0, Math.min(100, x.stability + whole));
    x.stability = nv;
    x.stabilityFrac = nv === 0 || nv === 100 ? 0 : t - whole * ONE;
  }
}

/** 命令 joinLeagueWar: 侵略の認定のあと 60 日のあいだ、被害国の側で侵略した国と戦争に入る */
export function joinLeagueWar(world: World, country: number, aggressor: number): string | null {
  if (!isMember(world, country)) return '協約連盟に加わっていない';
  const r = (world.council?.resolutions ?? []).find(
    (x) => x.kind === 'aggression' && x.pair?.[0] === aggressor && (x.joinUntil ?? -1) > world.tick,
  );
  if (!r || !r.pair) return '参戦できる侵略の認定がない (認定から 60 日のあいだだけ)';
  const victim = r.pair[1];
  if (country === aggressor || country === victim) return '侵略した国・された国は参戦しない';
  if (!atWar(world, aggressor, victim)) return 'その戦争はもう終わった';
  if (atWar(world, country, aggressor)) return 'もう戦争している';
  joinAsDefender(world, country, aggressor, declareWar);
  addRelation(world, country, victim, m(K.joinWarRelation));
  addLog(
    world,
    'council',
    [country, aggressor, victim],
    -1,
    `${countryName(world, country)}、協約連盟の認定により${countryName(world, victim)}の側で${countryName(world, aggressor)}との戦争に入る。`,
  );
  return null;
}
