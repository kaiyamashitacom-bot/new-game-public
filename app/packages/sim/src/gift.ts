// ギフトコード (S2-38、GAME_RULES 20 章) の本体: 命令 redeemGift。2b の中身 (研究・新時代の部隊) は gift2b.ts を呼ぶ。
// - sim はコードの文字を見ない。サーバー (段階 2 は開発用の Worker) が pack に読みかえ、命令の封に role を付ける
// - 最強 { gift: 'admin', nation, pack: 'saikyo'|'shigen'|'kenkyu'|'butai'|'mamori'|'kensetsu'|'antei' } は role 'admin' のときだけ。記録は adminLog だけ
//   saikyo は全部入り (11/19 から補給・結束・完成・人口・灰燼弾 100 発も)。antei は安定度を 100・厭戦を 0 に (11/16)。kenkyu は研究を全部済ませて研究の速さ ×1 億、kensetsu は建設の速さ ×1000 (その国だけ。切るまで)
//   kaijo は両方の倍率を切る、kensetsuKaijo・kenkyuKaijo は片方だけ (また打てば入る)
// - 配る用 { gift: 'friend', nation, codeId, pack: { items }, name? } は role 'server' か 'admin' のときだけ。giftsUsed の 2 回目は捨てる
// - 決まりに合わない命令は何も変えずに捨てる (理由を返す)。整数・決まった順
import { found, fortsTable, stage2Tables, unitTypeByKey } from '@game/data';
import type { Unit, World } from './state';
import { SITE, chunkOf, neighbors } from './hex';
import { orgCap } from './veterancy';
import { govOrgCapBonus } from './politics';
import { finishJobsNow } from './build';
import { foodEatenPerDay, peopleOf } from './economy';
import { wmdOf } from './wmd';
import { newChanges, type Changes } from './occupy';
import { spawnHex } from './production';
import { shapeCells, addBig, removeBig, bigAt } from './shape';
import { Occupancy, TICKS_PER_DAY, addLog, isLandHex, makeUnit, touchControl } from './world';
import {
  applyGiftModel,
  giftFinishOne,
  giftForce2b,
  giftResearchAll,
  giftResearchBoost,
  spawnGiftWings,
} from './gift2b';

export type GiftItem =
  | { item: 'support'; days?: 30 | 60 }
  | { item: 'research'; mode?: 'a' | 'b' }
  | { item: 'units'; unit?: 'infantry' | 'mediumTank'; count?: 1 | 2 }
  | { item: 'defense'; protect?: boolean };
export type GiftCommand = {
  kind: 'redeemGift';
  gift: 'admin' | 'friend';
  nation: number;
  pack: string | { items: GiftItem[] };
  codeId?: number;
  /** 配る用のコードの名前 (世界の記録に出す。なければ「贈り物」) */
  name?: string;
};
export type AdminLogEntry = { tick: number; by: number; nation: number; code: string; result: string };

const ADMIN_PACKS = new Set([
  'saikyo',
  'shigen',
  'kenkyu',
  'butai',
  'mamori',
  'kensetsu',
  // 安定度を強制的に 100 に (11/16 ユーザー「安定度を強制的に上げるコード」「ギフトコードで」)
  'antei',
  // 倍率を切る (11/13 00:2x ユーザー「切り方も」)。建てた物・済んだ研究はそのまま、途中の物は残りを ×1 で続ける
  'kaijo',
  'kensetsuKaijo',
  'kenkyuKaijo',
  // 11/19 ユーザー「新たなギフトコードの内容を入れて」: 補給を満タン・結束を全回復・建設をすぐ完成・人口と人手・灰燼弾 100 発、
  // tokubetsu はその 5 つ全部 (11/19 のうちに最強にも入れた)
  'hokyu',
  'kessoku',
  'kansei',
  'jinko',
  'kaku',
  'tokubetsu',
  // 11/20 ユーザー「反乱軍を消すギフト」「反乱に占領された土地も」: その国の土地の反乱軍を消し、押さえられた土地を戻す
  'hanran',
]);
/** 灰燼弾のコードで渡す数 (ふつうの決まりの 1 国 2 発を超える) */
export const GIFT_WMD = 100;
/** 最強のコードの倍率 (11/13 00:2x ユーザー「建築のスピード 1000 倍、研究のスピード 1 億倍」)。その国だけ・ずっと */
export const BUILD_BOOST = 1000;
export const RESEARCH_BOOST = 100_000_000;
const FRIEND_ITEMS = new Set(['support', 'research', 'units', 'defense']);
const K = 1000;
const FORT = (k: string) => stage2Tables.forts.find((f) => f.key === k)!;

/** 命令 redeemGift (commands.ts から)。だめなら理由、通ったら null */
export function applyGift(
  world: World,
  by: number,
  cmd: GiftCommand,
  role: string | undefined,
  ch?: Changes,
): string | null {
  const c = world.countries[cmd.nation];
  if (!c || !c.alive) return 'その国はない';
  world.adminLog ??= [];
  const note = (code: string, result: string) =>
    world.adminLog!.push({ tick: world.tick, by, nation: cmd.nation, code, result });
  if (cmd.gift === 'admin') {
    if (role !== 'admin') return '管理する人だけ'; // 何も変えない (管理の記録にも残さない: 遊ぶ人の命令はサーバーが先に断る)
    const pack = String(cmd.pack);
    if (!ADMIN_PACKS.has(pack)) return 'コードが違う';
    if (world.adminLog.some((x) => x.tick === world.tick && x.nation === cmd.nation && x.code === pack))
      return '同じ刻みに同じ国へ同じコードは 1 回';
    const out: string[] = [];
    if (pack === 'kaijo' || pack === 'kensetsuKaijo' || pack === 'kenkyuKaijo') {
      const b = { ...c.boost };
      if (pack !== 'kenkyuKaijo') {
        delete b.build;
        out.push('建設の速さの倍率を切った');
      }
      if (pack !== 'kensetsuKaijo') {
        delete b.research;
        out.push('研究の速さの倍率を切った');
      }
      if (b.build || b.research) c.boost = b;
      else delete c.boost;
      note(pack, out.join(' / '));
      return null;
    }
    const all = pack === 'saikyo';
    if (all || pack === 'shigen') out.push(giftResources(world, cmd.nation));
    if (all || pack === 'kenkyu') {
      out.push(`研究 ${giftResearchAll(world, cmd.nation)} 節`);
      c.boost = { ...c.boost, research: RESEARCH_BOOST };
      out.push(`研究の速さ ×1 億`);
    }
    if (all || pack === 'kensetsu') {
      c.boost = { ...c.boost, build: BUILD_BOOST };
      out.push(`建設の速さ ×${BUILD_BOOST}`);
    }
    if (all || pack === 'antei') out.push(giftStability(world, cmd.nation));
    if (all || pack === 'butai') out.push(giftForce(world, cmd.nation));
    if (all || pack === 'mamori') out.push(giftDefense(world, cmd.nation));
    const sp = all || pack === 'tokubetsu'; // 最強にも入る (11/19 ユーザー「最強にもいれて」。RULES_VERSION 29)
    if (sp || pack === 'kansei') out.push(`建設 ${finishJobsNow(world, cmd.nation, ch ?? newChanges())} 件 完成`);
    if (sp || pack === 'hokyu') out.push(giftSupply(world, cmd.nation));
    if (sp || pack === 'kessoku') out.push(giftOrg(world, cmd.nation));
    if (sp || pack === 'jinko') out.push(giftPeople(world, cmd.nation));
    if (sp || pack === 'kaku') {
      const st = wmdOf(world, cmd.nation);
      st.count += GIFT_WMD;
      st.heavy = (st.heavy ?? 0) + GIFT_WMD; // 天焼弾も (11/20 ユーザー「管理するギフト追加」)
      out.push(`灰燼弾 +${GIFT_WMD} (${st.count} 発)・天焼弾 +${GIFT_WMD} (${st.heavy} 発)`);
    }
    if (pack === 'hanran') out.push(giftRebels(world, cmd.nation, ch ?? newChanges()));
    note(pack, out.join(' / '));
    return null;
  }
  if (cmd.gift !== 'friend') return 'ギフトの種類が違う';
  if (role !== 'server' && role !== 'admin') return 'サーバーからの命令だけ';
  const id = Number(cmd.codeId);
  if (!Number.isInteger(id)) return 'コードの番号がない';
  world.giftsUsed ??= [];
  if (world.giftsUsed.includes(id)) return 'もう使われたコード';
  const items = typeof cmd.pack === 'object' && cmd.pack ? cmd.pack.items : undefined;
  if (
    !Array.isArray(items) ||
    items.length < 1 ||
    items.length > 4 ||
    items.some((x) => !FRIEND_ITEMS.has(x?.item))
  )
    return '配る用のコードに入れられない品';
  world.giftsUsed.push(id);
  const out: string[] = [];
  for (const it of items) {
    if (it.item === 'support') out.push(giftSupport(world, cmd.nation, it.days === 60 ? 60 : 30));
    else if (it.item === 'research')
      out.push(
        it.mode === 'b'
          ? `研究 ×1.5 ${giftResearchBoost(world, cmd.nation)}`
          : `研究 ${giftFinishOne(world, cmd.nation) ?? 'なし'}`,
      );
    else if (it.item === 'units')
      out.push(
        giftFriendUnits(
          world,
          cmd.nation,
          it.unit === 'mediumTank' ? 'mediumTank' : 'infantry',
          it.count === 2 ? 2 : 1,
        ),
      );
    else out.push(giftFriendDefense(world, cmd.nation, it.protect !== false));
  }
  const name = String(cmd.name ?? '贈り物').slice(0, 24);
  addLog(world, 'gift', [cmd.nation], -1, `${c.name}、贈り物を受け取る (${name})。`);
  note(`friend:${id}`, out.join(' / '));
  return null;
}

/** 補給 (HOKYU・特別): 自国の全部隊の糧食・燃料・弾薬の足り具合を満タン、携行の物資も満タン (止まっていた部隊も動ける) */
function giftSupply(world: World, nation: number): string {
  let n = 0;
  for (const u of world.units.values()) {
    if (u.country !== nation) continue;
    u.supplyFood = 1000;
    u.supplyFuel = 1000;
    u.supplyAmmo = 1000;
    delete u.carry; // ないときは満タン (logistics.ts の carryOf)
    delete u.halted;
    n++;
  }
  return `補給 ${n} 部隊 満タン`;
}

/** 結束 (KESSOKU・特別): 自国の全部隊の結束を上限まで (政治の上乗せも入れる。tick.ts の戻りと同じ上限) */
function giftOrg(world: World, nation: number): string {
  const c = world.countries[nation];
  let n = 0;
  for (const u of world.units.values()) {
    if (u.country !== nation) continue;
    u.org = Math.max(u.org, orgCap(u) + govOrgCapBonus(c));
    n++;
  }
  return `結束 ${n} 部隊 全回復`;
}

/**
 * 人口と人手 (JINKO・特別): 人口を 2 倍 (popGrowth に +100%)、兵員をその上限まで、増えた人口が食べる 90 日分の食料。
 * 兵員の上限は国の 1 日の処理で数え直すので、きのうの上限 × 2 で先に満たす
 */
function giftPeople(world: World, nation: number): string {
  const c = world.countries[nation];
  const before = peopleOf(world, nation);
  c.popGrowth += 1_000_000;
  const after = peopleOf(world, nation);
  const cap = (c.ledger.manpowerCap ?? 0) * 2 * K;
  c.stock.manpower = Math.max(c.stock.manpower ?? 0, cap);
  c.stock.food = (c.stock.food ?? 0) + foodEatenPerDay(Math.max(0, after - before)) * 90;
  return `人口 ${before} → ${after}・兵員 ${Math.floor((c.stock.manpower ?? 0) / K)}`;
}

/** 安定 (最強・ANTEI): 安定度を 100 に、厭戦を 0 に (そのあとはふつうの決まりで動く) */
function giftStability(world: World, nation: number): string {
  const c = world.countries[nation];
  const was = c.stability;
  c.stability = 100;
  c.stabilityFrac = 0;
  c.warWeariness = 0;
  c.wearinessFrac = 0;
  return `安定度 ${was} → 100`;
}

/** ① 資源 (最強): 倉庫の上限を超えて入る。借金があれば先に返す (帳簿に足すだけで借金は減る) */
function giftResources(world: World, nation: number): string {
  const s = world.countries[nation].stock;
  const add: Record<string, number> = {
    money: 200000,
    manpower: 100000,
    food: 50000,
    iron: 50000,
    coal: 50000,
    oil: 50000,
    rubber: 50000,
    aluminium: 50000,
    ammo: 50000,
    lumen: 5000,
  };
  for (const [k, v] of Object.entries(add)) s[k] = (s[k] ?? 0) + v * K;
  return '資源';
}

/** 首都に部隊を出す (出す場所は生産と同じ)。出した部隊 */
function spawnAt(world: World, nation: number, key: string, exp: number): Unit | undefined {
  const def = unitTypeByKey[key];
  if (!def) return undefined;
  const occ = new Occupancy(world);
  const h = spawnHex(world, occ, nation, def.width);
  if (h < 0) return undefined;
  const u = makeUnit(world, nation, def.id, h);
  u.exp = exp;
  u.strength = 100000;
  u.org = orgCap(u);
  world.units.set(u.id, u);
  return u;
}

/** ③ 最強の部隊: 精鋭 (経験 1000)。2b の部隊の種類があれば新時代の並びと空 (gift2b)、なければ 2a の 12 */
function giftForce(world: World, nation: number): string {
  const ids: number[] = [];
  if (unitTypeByKey.mbt) {
    const f = giftForce2b(world, nation);
    for (const x of f.land) {
      const u = spawnAt(world, nation, x.unit, 1000);
      if (!u) continue;
      applyGiftModel(world, u, x.model);
      ids.push(u.id);
    }
    ids.push(...spawnGiftWings(world, nation, f.wings));
  } else {
    const list: [string, number][] = [
      ['heavyTank', 4],
      ['mechanized', 4],
      ['artillery', 2],
      ['antiTank', 1],
      ['antiAir', 1],
    ];
    for (const [k, n] of list)
      for (let i = 0; i < n; i++) {
        const u = spawnAt(world, nation, k, 1000);
        if (u) ids.push(u.id);
      }
  }
  return `部隊 ${ids.join(',')}`;
}

/** 防御物を建て終わった形で置く (前の物は置きかえ。大きな物の一部なら、その大きな物は外す) */
function putFort(world: World, h: number, key: string): void {
  const hx = world.map.hex;
  const old = hx.fort[h] ? bigAt(world, h, 'fort') : undefined;
  if (old) {
    for (const x of shapeCells(world.map, old.hex, 'diamond4', old.rot))
      if (x >= 0) hx.fort[x] = hx.fortHp[x] = 0;
    removeBig(world, old);
  }
  const f = FORT(key);
  hx.fort[h] = f.id;
  hx.fortHp[h] = f.hp * fortsTable.hpScale;
}

/** 自国の陸のマス (持ち主かつ支配) */
const ownLand = (world: World, nation: number, h: number) =>
  h >= 0 &&
  isLandHex(world, h) &&
  world.map.hex.owner[h] === nation &&
  world.map.hex.controller[h] === nation;

/** ④ 守り (最強): 保護を 72 か月延ばす・首都を含む大要塞・まわりにトーチカ */
function giftDefense(world: World, nation: number): string {
  const c = world.countries[nation];
  const hx = world.map.hex;
  c.protectedUntilTick = Math.max(c.protectedUntilTick, world.tick) + found.protectionDays * TICKS_PER_DAY;
  const cap = c.capital;
  if (cap < 0 || !ownLand(world, nation, cap)) return '保護';
  // 首都を含むひし形の置き方: 向き → 残り 3 マスの番号の小さい順
  const near = new Set<number>([cap]);
  const nb = new Int32Array(6);
  for (const a of [cap]) {
    neighbors(world.map, a, nb);
    for (const j of nb) if (j >= 0) near.add(j);
  }
  for (const a of [...near]) {
    neighbors(world.map, a, nb);
    for (const j of nb) if (j >= 0) near.add(j);
  }
  const tries: { origin: number; rot: number; cells: number[]; rest: number[] }[] = [];
  for (let rot = 0; rot < 3; rot++)
    for (const o of [...near].sort((a, b) => a - b)) {
      const cells = shapeCells(world.map, o, 'diamond4', rot);
      if (!cells.includes(cap) || cells.some((h) => !ownLand(world, nation, h))) continue;
      tries.push({ origin: o, rot, cells, rest: cells.filter((h) => h !== cap).sort((a, b) => a - b) });
    }
  tries.sort(
    (a, b) => a.rot - b.rot || a.rest[0] - b.rest[0] || a.rest[1] - b.rest[1] || a.rest[2] - b.rest[2],
  );
  const t = tries[0];
  let cells = [cap];
  if (t) {
    for (const h of t.cells) putFort(world, h, 'fortress');
    addBig(world, { key: 'fortress', hex: t.origin, rot: t.rot });
    cells = t.cells;
  } else putFort(world, cap, 'pillbox');
  // まわりの自国のマスの空いた防御物の枠にトーチカ
  const ring = new Set<number>();
  for (const h of cells) {
    neighbors(world.map, h, nb);
    for (const j of nb)
      if (j >= 0 && !cells.includes(j) && ownLand(world, nation, j) && !hx.fort[j]) ring.add(j);
  }
  for (const h of [...ring].sort((a, b) => a - b)) putFort(world, h, 'pillbox');
  return `守り ${t ? '大要塞' : 'トーチカ'} + トーチカ ${ring.size}`;
}

/** ① はじめの支え (配る用): 1 日の使う量 × 日数 (下限つき)、倉庫の上限まで */
function giftSupport(world: World, nation: number, days: 30 | 60): string {
  const c = world.countries[nation];
  const L = c.ledger;
  const min: Record<string, number> = { money: 1500, food: 1000, iron: 200, coal: 150, oil: 200 };
  const got: string[] = [];
  for (const [k, m] of Object.entries(min)) {
    const want = Math.max((L.out?.[k] ?? 0) * days, (m * days * K) / 30);
    const room = k === 'money' || !L.storeCap ? want : Math.max(0, L.storeCap - (c.stock[k] ?? 0));
    const v = Math.min(want, room);
    c.stock[k] = (c.stock[k] ?? 0) + v;
    got.push(`${k} ${Math.floor(v / K)}`);
  }
  return got.join(' ');
}

/** ③ 部隊の贈り物 (配る用): 正規 (経験 200)・兵力 100% の歩兵か中戦車を 1〜2 */
function giftFriendUnits(world: World, nation: number, key: 'infantry' | 'mediumTank', n: number): string {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const u = spawnAt(world, nation, key, 200);
    if (u) ids.push(u.id);
  }
  return `部隊 ${ids.join(',')}`;
}

/** ④ 守りの支え (配る用): 首都にトーチカ (空きか塹壕なら)・保護の中の国だけ +24 か月 (残りは 72 か月まで) */
function giftFriendDefense(world: World, nation: number, protect: boolean): string {
  const c = world.countries[nation];
  const hx = world.map.hex;
  const cap = c.capital;
  let put = false;
  if (cap >= 0 && hx.controller[cap] === nation && hx.site[cap] !== SITE.none) {
    if (!hx.fort[cap] || hx.fort[cap] === FORT('trench').id) {
      putFort(world, cap, 'pillbox');
      put = true;
    }
  }
  let ext = 0;
  if (protect && c.protectedUntilTick > world.tick) {
    const maxEnd = world.tick + found.protectionDays * TICKS_PER_DAY;
    const end = Math.min(maxEnd, c.protectedUntilTick + (found.protectionDays / 3) * TICKS_PER_DAY);
    ext = Math.max(0, end - c.protectedUntilTick);
    c.protectedUntilTick = Math.max(c.protectedUntilTick, end);
  }
  return `トーチカ ${put ? 1 : 0}・保護 +${Math.floor(ext / TICKS_PER_DAY)} 日`;
}

/**
 * 反乱軍を消す (11/20 ユーザー「反乱軍を消すギフト」「反乱に占領された土地も」)。nation の土地 (持ち主が nation) にいる
 * 反乱軍の部隊を消し、反乱軍が押さえている nation の土地を nation の支配に戻す。nation と反乱軍の戦争・戦いも終える。
 * ほかの国の反乱軍はそのまま (部隊がどこにもいなくなれば、世界の 1 日に rebelCleanup が反乱軍を閉じる)
 */
function giftRebels(world: World, nation: number, ch: Changes): string {
  const r = world.countries.findIndex((c) => c?.rebel);
  if (r <= 0 || !world.countries[r].alive) return '反乱軍はいない';
  const hx = world.map.hex;
  const gone = [...world.units.values()]
    .filter((u) => u.country === r && hx.owner[u.hex] === nation)
    .sort((a, b) => a.id - b.id);
  for (const u of gone) {
    world.units.delete(u.id);
    ch.removedUnits.push(u.id);
    ch.chunks.add(chunkOf(u.hex));
  }
  let back = 0;
  for (const cid of [...world.map.chunks.keys()].sort((a, b) => a - b))
    for (let i = 0; i < 625; i++) {
      const h = (cid << 10) + i;
      if (hx.controller[h] !== r || hx.owner[h] !== nation) continue;
      hx.controller[h] = nation;
      ch.hexes.add(h);
      ch.chunks.add(cid);
      back++;
    }
  if (back) touchControl(world);
  const rc = world.countries[r];
  const c = world.countries[nation];
  rc.atWarWith = rc.atWarWith.filter((x) => x !== nation);
  c.atWarWith = c.atWarWith.filter((x) => x !== r);
  world.wars = world.wars.filter((w) => !((w.a === r && w.b === nation) || (w.a === nation && w.b === r)));
  world.battles = world.battles.filter(
    (b) => !((b.attacker === r && b.defender === nation) || (b.attacker === nation && b.defender === r)),
  );
  return `反乱軍の部隊 ${gone.length} を消し、マス ${back} を取り戻した`;
}
