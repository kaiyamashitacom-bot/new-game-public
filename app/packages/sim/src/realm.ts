// 国と軍の小さな機能 (11/16 総合受付、ユーザーの一覧):
// - renameCapital { name }: 首都名の変更 (字数は建国の首都名と同じ found.capitalNameMin〜Max)
// - namePlace { hex, name }: 自国の都市・町に名前を付ける・変える (地図の文字に出る。字数は首都名と同じ)
// - moveCapital { hex, capitalName? }: 自分で遷都。自国が持って支配している都市・町へ。
//   罰は首陥落の遷都より軽い (politics.json capitalMove: 安定度 −10・30 日 生産 −10%)。戦争中は不可、遷都から 365 日は次ができない
// - disbandUnits { unitIds?, shipIds?, wingIds? }: 自分の部隊・艦・航空団を解散。戦っている物は不可。兵員の半分が戻る
// - setAutoModel { on }: 研究で新しい型ができたら、生産の列の同じ種類の古い型を新しい型に切り替えるか (国ごと、はじめは切り替える)
import { found, politicsTable, resourcesTable, unitDefs, worldSites } from '@game/data';
import { SITE, chunkOf, colOf, distance, hexAt, rowOf } from './hex';
import type { Country, World } from './state';
import { TICKS_PER_DAY, addLog } from './world';
import { b2 } from './state2b';
import { unitsInBattles } from './combat';
import { Occupancy } from './world';
import type { Changes } from './occupy';

export type RealmCommand =
  /** 首都名の変更 */
  | { kind: 'renameCapital'; name: string }
  /** 自国の都市・町の名前を付ける・変える (首都は renameCapital) */
  | { kind: 'namePlace'; hex: number; name: string }
  /** 自分で遷都 (capitalName を省くと、その都市・町の今の名前を首都名にする) */
  | { kind: 'moveCapital'; hex: number; capitalName?: string }
  /** 部隊の解散 (陸・艦・航空団。確かめは画面) */
  | { kind: 'disbandUnits'; unitIds?: number[]; shipIds?: number[]; wingIds?: number[] }
  /** 生産の型の自動の切り替え (国ごと、はじめは on) */
  | { kind: 'setAutoModel'; on: boolean };

export const REALM_COMMANDS: ReadonlySet<string> = new Set([
  'renameCapital',
  'namePlace',
  'moveCapital',
  'disbandUnits',
  'setAutoModel',
]);

const CM = politicsTable.capitalMove;

/** 名前の確かめ (前後の空白は除く。空白だけ・字数の外・改行などの制御文字はだめ)。よければ整えた名前、だめなら { why } */
export function checkPlaceName(raw: unknown, what = '名前'): string | { why: string } {
  const name = String(raw ?? '').trim();
  const n = [...name].length;
  if (!n) return { why: `${what}が空` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { why: `${what}に使えない文字がある` };
  if (n < found.capitalNameMin || n > found.capitalNameMax)
    return { why: `${what}は ${found.capitalNameMin}〜${found.capitalNameMax} 字` };
  return name;
}

let siteIndex: { map: World['map']; m: Map<number, string> } | undefined;
/** 世界づくり部の sites.json の地名 (なければ undefined) */
function sitesName(world: World, hex: number): string | undefined {
  if (!siteIndex || siteIndex.map !== world.map) {
    const m = new Map<number, string>();
    for (const s of worldSites) if (s.name) m.set(hexAt(world.map, s.q, s.r), s.name);
    siteIndex = { map: world.map, m };
  }
  return siteIndex.m.get(hex);
}

/**
 * マスの地名: 生きている国の首都は国の首都名 → 遊ぶ人が付けた名前 → sites.json の名前 → 「都市 列,行」
 * (画面の地名・生産の出す場所・地図の文字で使う)
 */
export function placeNameOf(world: World, hex: number): string {
  const c = world.countries.find((x) => x && x.alive && x.capital === hex);
  if (c?.capitalName) return c.capitalName;
  const own = world.placeNames?.[hex];
  if (own) return own;
  const s = sitesName(world, hex);
  if (s) return s;
  const site = world.map.hex.site[hex];
  return `${site === SITE.capital ? '首都' : site === SITE.city ? '都市' : '町'} ${colOf(world.map, hex)},${rowOf(world.map, hex)}`;
}

/** 首都名の変更 */
export function orderRenameCapital(world: World, country: number, name: unknown): string | null {
  const v = checkPlaceName(name, '首都の名前');
  if (typeof v !== 'string') return v.why;
  world.countries[country].capitalName = v;
  return null;
}

/** 自国の都市・町に名前を付ける */
export function orderNamePlace(world: World, country: number, hex: number, name: unknown): string | null {
  const h = Math.floor(Number(hex));
  const hx = world.map.hex;
  if (!(h >= 0 && h < hx.site.length) || hx.site[h] === SITE.none) return '都市・町のマスではない';
  if (hx.owner[h] !== country) return '自国の都市・町ではない';
  if (world.countries[country].capital === h) return '首都の名前は「首都名の変更」で';
  const v = checkPlaceName(name);
  if (typeof v !== 'string') return v.why;
  (world.placeNames ??= {})[h] = v;
  return null;
}

/** 自分で遷都できるか (できないなら理由) */
export function cannotMoveCapital(world: World, country: number, hex: number): string | null {
  const c = world.countries[country];
  const h = Math.floor(Number(hex));
  const hx = world.map.hex;
  if (!(h >= 0 && h < hx.site.length) || hx.site[h] === SITE.none) return '都市・町のマスではない';
  if (h === c.capital) return 'もう首都';
  if (hx.owner[h] !== country || hx.controller[h] !== country)
    return '自国が持って支配している都市・町ではない';
  if (c.atWarWith.length) return '戦争中は遷都できない';
  if (c.capitalHeldSince >= 0) return '首都が敵に支配されている';
  const since = c.capitalMovedTick;
  if (since !== undefined && world.tick < since + CM.cooldownDays * TICKS_PER_DAY) {
    const left = Math.ceil((since + CM.cooldownDays * TICKS_PER_DAY - world.tick) / TICKS_PER_DAY);
    return `遷都してから ${CM.cooldownDays} 日は次の遷都ができない (あと ${left} 日)`;
  }
  return null;
}

/** 自分で遷都する: 安定度 −10、30 日 生産 −10% (首都陥落の遷都の −30% が続いているなら重い方のまま) */
export function orderMoveCapital(
  world: World,
  country: number,
  hex: number,
  capitalName?: unknown,
  ch?: Changes,
): string | null {
  const why = cannotMoveCapital(world, country, hex);
  if (why) return why;
  const h = Math.floor(Number(hex));
  const c = world.countries[country];
  let name: string;
  if (capitalName !== undefined && String(capitalName).trim() !== '') {
    const v = checkPlaceName(capitalName, '首都の名前');
    if (typeof v !== 'string') return v.why;
    name = v;
  } else name = placeNameOf(world, h);
  const hx = world.map.hex;
  const old = c.capital;
  const names = (world.placeNames ??= {});
  // 前の首都は都市に戻り、首都名をその都市の名前として残す
  if (hx.site[old] === SITE.capital) hx.site[old] = SITE.city;
  if (c.capitalName) names[old] = c.capitalName;
  delete names[h];
  hx.site[h] = SITE.capital;
  c.capital = h;
  c.capitalName = name;
  c.capitalHeldSince = -1;
  c.capitalMovedTick = world.tick;
  c.stability = Math.max(0, c.stability + CM.stability);
  applyChaos(c, world.tick, CM.chaosDays, Math.round(CM.chaosProduction * 1000));
  if (ch) {
    ch.hexes.add(old);
    ch.hexes.add(h);
  }
  addLog(world, 'capitalMoved', [country], h, `${c.name}、${name}に遷都。`);
  return null;
}

/** 遷都の混乱を付ける (重い方を残す: 今の混乱の方が重ければ日数だけのばす) */
function applyChaos(c: Country, tick: number, days: number, mulMilli: number): void {
  const until = tick + days * TICKS_PER_DAY;
  const active = (c.chaosUntil ?? -1) > tick;
  const cur = c.chaosMul ?? Math.round(politicsTable.capitalFall.chaosProduction * 1000);
  if (active && cur <= mulMilli) {
    c.chaosUntil = Math.max(c.chaosUntil!, until);
    return;
  }
  c.chaosUntil = active ? Math.max(c.chaosUntil!, until) : until;
  c.chaosMul = mulMilli;
}

/** 解散で戻る兵員 (× 1000。兵員の半分 = resources.json armyUpkeep.disbandManpowerBack) */
const manpowerBack = (type: number): number =>
  Math.floor((unitDefs[type]?.manpower ?? 0) * resourcesTable.armyUpkeep.disbandManpowerBack * 1000);

/** 戦っている艦 (戦争中の国の艦がとなりまでにいる = 海の戦いの組。naval.ts の clusters と同じ見方) */
function shipFighting(world: World, id: number): boolean {
  const s = b2(world);
  const x = s.ships.find((y) => y.id === id);
  if (!x) return false;
  if (x.chasedUntil > world.tick) return true;
  const atWar = (a: number, b: number) => world.countries[a]?.atWarWith.includes(b) ?? false;
  for (const y of s.ships)
    if (y.strength > 0 && atWar(x.country, y.country) && distance(world.map, x.hex, y.hex) <= 1) return true;
  return false;
}

/** 解散: 断った物の番号と理由を返す */
export function orderDisband(
  world: World,
  country: number,
  cmd: { unitIds?: number[]; shipIds?: number[]; wingIds?: number[] },
  ch?: Changes,
): { id: number; reason: string }[] {
  const out: { id: number; reason: string }[] = [];
  const c = world.countries[country];
  const ids = (x?: number[]) => [...new Set((Array.isArray(x) ? x : []).map(Number))].sort((a, b) => a - b);
  const land = ids(cmd.unitIds);
  const sea = ids(cmd.shipIds);
  const air = ids(cmd.wingIds);
  if (!land.length && !sea.length && !air.length) return [{ id: -1, reason: '解散する部隊がない' }];
  const inBattle = land.length ? unitsInBattles(world, new Occupancy(world)) : new Set<number>();
  for (const id of land) {
    const u = world.units.get(id);
    if (!u || u.country !== country) out.push({ id, reason: '自国の部隊ではない' });
    else if (inBattle.has(id)) out.push({ id, reason: '戦っている部隊は解散できない' });
    else if (u.atSea) out.push({ id, reason: '船に積まれている部隊は解散できない (降ろしてから)' });
    else {
      c.stock.manpower = (c.stock.manpower ?? 0) + manpowerBack(u.type);
      world.units.delete(id);
      if (ch) {
        ch.removedUnits.push(id);
        ch.chunks.add(chunkOf(u.hex));
      }
      addLog(world, 'disband', [country], u.hex, `${c.name}、${unitDefs[u.type].name}を解散。`);
    }
  }
  if (sea.length || air.length) {
    const s = b2(world);
    for (const id of sea) {
      const x = s.ships.find((y) => y.id === id);
      if (!x || x.country !== country) out.push({ id, reason: '自国の艦ではない' });
      else if (shipFighting(world, id)) out.push({ id, reason: '戦っている艦は解散できない' });
      else if (x.cargo.length) out.push({ id, reason: '部隊を積んでいる艦は解散できない (降ろしてから)' });
      else {
        c.stock.manpower = (c.stock.manpower ?? 0) + manpowerBack(x.type);
        s.ships.splice(s.ships.indexOf(x), 1);
        if (ch) ch.chunks.add(chunkOf(x.hex));
        addLog(world, 'disband', [country], x.hex, `${c.name}、${unitDefs[x.type].name}を解散。`);
      }
    }
    for (const id of air) {
      const w = s.wings.find((y) => y.id === id);
      if (!w || w.country !== country) out.push({ id, reason: '自国の航空団ではない' });
      else if (w.mission) out.push({ id, reason: '任務中の航空団は解散できない (任務をやめてから)' });
      else {
        c.stock.manpower = (c.stock.manpower ?? 0) + manpowerBack(w.type);
        s.wings.splice(s.wings.indexOf(w), 1);
        if (s.formations?.length)
          s.formations = s.formations
            .map((f) => ({ ...f, wings: f.wings.filter((k) => k !== id) }))
            .filter((f) => f.wings.length >= 2);
        addLog(
          world,
          'disband',
          [country],
          w.base >= 0 ? w.base : c.capital,
          `${c.name}、${unitDefs[w.type].name}を解散。`,
        );
      }
    }
  }
  return out;
}

/** 命令を 1 つ処理する (commands.ts の applyOne から)。だめなら reject(理由, 番号) */
export function applyRealm(
  world: World,
  country: number,
  cmd: RealmCommand,
  reject: (reason: string, id?: number) => void,
  ch?: Changes,
): void {
  let why: string | null = null;
  switch (cmd.kind) {
    case 'renameCapital':
      why = orderRenameCapital(world, country, cmd.name);
      break;
    case 'namePlace':
      why = orderNamePlace(world, country, cmd.hex, cmd.name);
      break;
    case 'moveCapital':
      why = orderMoveCapital(world, country, cmd.hex, cmd.capitalName, ch);
      break;
    case 'disbandUnits':
      for (const r of orderDisband(world, country, cmd, ch)) reject(r.reason, r.id >= 0 ? r.id : undefined);
      return;
    case 'setAutoModel':
      world.countries[country].autoModel = cmd.on ? undefined : false;
      return;
  }
  if (why) reject(why);
}
