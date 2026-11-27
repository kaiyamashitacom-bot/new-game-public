// 段階 2 の防御物 (S2-05、GAME_RULES 6 章「要塞・防衛線」)。1 マス 1 つ (Q2)。強さはそのマスの物だけで決まる (並べた形は関係ない)。
// 戦いの式 (combat.ts) から引く値をまとめる。数は fortifications.json (× 1000 にして持つ)
import { fortsTable } from '@game/data';
import type { World } from './state';
import { bigAt, bigCells } from './shape';
import { atWar } from './world';

const m = (x: number | undefined) => Math.round((x ?? 0) * 1000);

export type FortRule = {
  key: string;
  defenseBonus: number; // 守る側の受け止め + (×1000)
  attackSoftMul: number; // 攻める側の装甲のない部隊の打撃 − (×1000、負)
  attackHardMul: number; // 攻める側の硬い部隊の打撃 − (×1000、負)
  hardFrom: number; // 硬い = 硬さ ×1000 がこれ以上
  strengthLossPerTick: number; // 地雷原: 攻め入る敵の兵力 (×1000 % ではなく 割合 ×1000)
  engineerShare: number; // 地雷原: 工兵がいるときの割合 (×1000)
  fireSoft: number;
  fireHard: number;
  blocksEntry: boolean;
  blocksSupply: boolean;
  blocksLanding: boolean;
  /** 大きな防御物 (大要塞のひし形 4 マス) */
  big: boolean;
  /** 城門 (23:1x): 支配する国の部隊と補給だけ通る。ほかの国には防壁と同じ */
  gate: boolean;
};

type Raw = {
  key: string;
  defenseBonus?: number;
  attackSoftMul?: number;
  attackHardMul?: number;
  hardFrom?: number;
  strengthLossPerTick?: number;
  engineerShare?: number;
  fire?: { soft?: number; hard?: number; range?: number };
  blocksEntry?: boolean;
  blocksSupply?: boolean;
  blocksLanding?: boolean;
  shape?: string;
  gate?: boolean;
};

/** 防御物の id (1〜) → 戦いで使う値 */
export const FORTS: (FortRule | undefined)[] = [
  undefined,
  ...(fortsTable.forts as unknown as Raw[]).map((f) => ({
    key: f.key,
    defenseBonus: m(f.defenseBonus),
    attackSoftMul: m(f.attackSoftMul),
    attackHardMul: m(f.attackHardMul),
    hardFrom: m(f.hardFrom ?? 0.5),
    strengthLossPerTick: m(f.strengthLossPerTick),
    engineerShare: m(f.engineerShare ?? 1),
    // 自分のマスの戦場で撃ち返す物だけ (range 0)。砲台・沿岸砲台の遠くへの射撃は fortfire.ts (FRT-07)
    fireSoft: f.fire && !f.fire.range ? m(f.fire.soft) : 0,
    fireHard: f.fire && !f.fire.range ? m(f.fire.hard) : 0,
    blocksEntry: !!f.blocksEntry,
    blocksSupply: !!f.blocksSupply,
    blocksLanding: !!f.blocksLanding,
    big: !!f.shape && f.shape !== 'single',
    gate: !!f.gate,
  })),
];
/** 耐久の削れ (DQ22): 打撃 S × 0.02 (防壁 0.05)、工兵 × 3。マスの fortHp は耐久 × HP_SCALE */
export const FORT_EROSION = m(fortsTable.erosion);
export const FORT_EROSION_WALL = m(fortsTable.erosionWall);
export const FORT_EROSION_ENGINEER = fortsTable.erosionEngineerMul;
export const FORT_HP_SCALE = fortsTable.hpScale;

/**
 * そのマスの (耐久の残っている) 防御物。
 * 大要塞 (4 マスで 1 つ、22:48) は、敵に支配されたマスの部分は誰の役にも立たない: 持ち主が支配するマスか、4 マスとも支配した国のマスでだけ効く
 */
export function fortAt(world: World, h: number): FortRule | undefined {
  const hx = world.map.hex;
  if (!hx.fort[h] || hx.fortHp[h] <= 0) return undefined;
  const f = FORTS[hx.fort[h]];
  if (f?.big && hx.controller[h] !== hx.owner[h]) {
    const b = bigAt(world, h, 'fort');
    const c = hx.controller[h];
    if (!b || !bigCells(world, b).every((x) => x >= 0 && hx.controller[x] === c)) return undefined;
  }
  return f;
}

/** 部隊が a から b へ動いても掘り込みを 0 にしないか (同じ大要塞の 4 マスの中。坑道でつながる) */
export function sameFortress(world: World, a: number, b: number): boolean {
  const hx = world.map.hex;
  if (!hx.fort[a] || hx.fort[a] !== hx.fort[b] || !FORTS[hx.fort[a]]?.big) return false;
  const g = bigAt(world, a, 'fort');
  return !!g && bigCells(world, g).includes(b);
}

/** country にとって「壊すまで入れない」防壁か (戦争の相手が支配する防壁・城門。RC-27・RC-28) */
export function wallBlocks(world: World, country: number, h: number): boolean {
  const f = fortAt(world, h);
  if (!f || !f.blocksEntry) return false;
  const c = fortController(world, h);
  return c !== country && c !== 0 && atWar(world, country, c);
}

/** 防御物の持ち主: マスを支配する国。無主地の防壁は建てた国 (11/13 00:1x) */
export function fortController(world: World, h: number): number {
  const c = world.map.hex.controller[h];
  if (c !== 0) return c;
  const b = world.freeForts?.[h];
  return b !== undefined && world.countries[b]?.alive ? b : 0;
}

/** 耐久の残っている防壁のマス (城門は除く) */
export function isWallHex(world: World, h: number): boolean {
  const f = fortAt(world, h);
  return !!f && f.blocksEntry && !f.gate;
}

/** 耐久の残っている城門のマス */
export function isGateHex(world: World, h: number): boolean {
  return !!fortAt(world, h)?.gate;
}

/**
 * 部隊 u が from から to へ出られるか (23:1x「壁は味方も通り抜けられない」)。
 * 防壁のマスから出られるのは「入ってきたマス (wallEntry)」と「となりの城門」だけ。
 * 入ってきたマスがわからない (壁ができたときにもういた) 部隊は、壁でないマスならどこへでも
 */
export function wallExitOk(world: World, u: { wallEntry?: number }, from: number, to: number): boolean {
  if (!isWallHex(world, from)) return true;
  if (isGateHex(world, to)) return true;
  if (u.wallEntry === undefined) return !isWallHex(world, to);
  return to === u.wallEntry;
}

/** 部隊が from から to へ動いたあと: 防壁のマスに入ったら入ってきたマスを覚える */
export function noteWallEntry(world: World, u: { wallEntry?: number }, from: number, to: number): void {
  if (isWallHex(world, to)) u.wallEntry = from;
  else delete u.wallEntry;
}

/**
 * country の補給が to のマスに入れないか (23:1x): ほかの国の防壁は通さない。
 * 自国の防壁のマスには届くが、そこから先へは出ない (stepSupplyCost が from で止める)。自国の城門は通る。
 * 城門は持ち主・同盟国の補給だけ通す (GAME_RULES 6 章「城門」、11/16): 補給が通れる国 (diplomacy.ts supplyPassOf =
 * 同盟国・通行の許可をくれた国・本国から見た従属国。戦争している国は除く) の城門も通る。
 * pass = 補給を測るときに立てた国ごとの印 (supply.ts markSupplyPass。1 歩ごとには条約を見ない)。なければほかの国の城門は通さない
 */
export function wallBlocksSupply(world: World, country: number, h: number, pass?: Uint8Array): boolean {
  const f = fortAt(world, h);
  if (!f || !f.blocksSupply) return false;
  const c = fortController(world, h);
  if (c === country || c === 0) return false;
  if (!f.gate) return true;
  return !pass?.[c];
}
