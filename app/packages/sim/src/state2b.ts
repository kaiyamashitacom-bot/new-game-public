// 段階 2b の状態 (World.b2)。2a と同じ型を触る所を減らすため、2b の物はここにまとめる。
// 保存 (save2b / load2b) と指紋 (hash2b) もここ。数はすべて整数 (兵力 ×1000 の %、100% = 100000)。
import type { UnitDef } from '@game/data';
import type { World } from './state';

/** 部隊の型の数値の上書き (研究の型・自分の設計)。unitDef(u) がもとの種類に重ねる */
export type ModelStats = Partial<
  Pick<
    UnitDef,
    | 'soft'
    | 'hard'
    | 'defense'
    | 'breakthrough'
    | 'armor'
    | 'piercing'
    | 'hardness'
    | 'speed'
    | 'width'
    | 'mountainBonus'
    | 'antiAir'
    | 'production'
    | 'oilPerDay'
    | 'cost'
  >
> & { sea?: Partial<NonNullable<UnitDef['sea']>>; air?: Partial<NonNullable<UnitDef['air']>> };

export type ShipOrder =
  | { kind: 'idle' }
  | { kind: 'move'; target: number }
  /** 港へ戻る (兵力 30% 未満・修理) */
  | { kind: 'port'; target: number }
  /** 輸送船団: 浅い海のマスから、となりの海岸のマスへ上陸 */
  | { kind: 'land'; target: number };

/** 艦 (海の部隊 1 つ = 戦隊・1 隻)。陸の部隊とは別に持つ */
export type Ship = {
  id: number;
  country: number;
  /** units.json の番号 */
  type: number;
  /** 研究の型 (節の key) か設計 ('d' + 番号)。なければもとの種類 */
  model?: string;
  hex: number;
  strength: number;
  order: ShipOrder;
  path: number[];
  /** 次のマスまでの進み (速さ × 1000 ÷ 24 ずつ。1000 で 1 マス) */
  moveProgress: number;
  /** 退いている (港へ)。追われる刻みの終わり */
  retreating: boolean;
  chasedUntil: number;
  /** 積んでいる陸の部隊 (輸送船団) */
  cargo: number[];
  /** 経験 0〜1000 */
  exp: number;
};

export type AirMissionKind =
  'superiority' | 'intercept' | 'support' | 'strategic' | 'naval' | 'transport' | 'recon';
export type AirMission = { kind: AirMissionKind; zone: number; hex: number; supplyUnit?: number };

/** 航空団 (空の部隊 1 つ)。基地は空港のマス (空母なら carrier = 艦の番号) */
export type Wing = {
  id: number;
  country: number;
  type: number;
  model?: string;
  /** 基地の空港のマス (空母に載っていれば -1) */
  base: number;
  carrier: number;
  strength: number;
  mission: AirMission | null;
  /** 30% を切って基地で補充中 (50% まで任務に出ない) */
  resting: boolean;
  exp: number;
  /** 燃料が足りず飛べない日 (ゲームの日の番号) */
  grounded?: number;
};

/** 自分だけの兵器の設計 (S2-21) */
export type Design = {
  id: number;
  country: number;
  name: string;
  /** 土台の節 (研究し終えた兵器の木の節) */
  node: string;
  /** もとの部隊の種類 (units.json の key) */
  unit: string;
  /** 項目ごとの段 (0〜10) */
  alloc: Record<string, number>;
  /** 試作が終わる刻み */
  readyTick: number;
  stats: ModelStats;
  weight: number;
  /** 買った・借りた図面 (S4-10): 設計した国・もとの設計。買った図面は売れない・貸せない */
  origin?: { country: number; design: number };
  /** 借りた図面が使えなくなる刻み (作った部隊は残る、改装はできない) */
  leaseUntil?: number;
};

/** 改装 (S2-21、GAME_RULES 16 章の 3): 生産の列とは別に、国の生産点の前から使う */
export type Refit = {
  id: number;
  country: number;
  unitId: number;
  /** 改装の先 (節の key か 'd' + 設計の番号) */
  to: string;
  /** 要る生産点 (×1000) と使った点 */
  need: number;
  progress: number;
};

/** 荒れ地 (灰燼弾・原子力の事故)。until まで 0、recover まで少しずつ戻る */
export type Waste = { hex: number; start: number; until: number; recover: number };

/** 灰燼弾 (S2-29) の国ごとの状態 */
export type WmdState = {
  /** 持っている数 */
  count: number;
  /** 作っている 1 発 (使った生産点 ×1000・始めた刻み)。null = 作っていない */
  building: { progress: number; start: number } | null;
  /** 最後に使った刻み (−1 = まだ) */
  lastUse: number;
  /** 天焼弾 (11/20、近未来の木のいちばん最後) を持っている数。なし = 0 */
  heavy?: number;
  /** 作っている天焼弾 1 発 (灰燼弾 1 発を材料にした)。灰燼弾の building とあわせて 1 つずつ */
  heavyBuilding?: { progress: number; start: number } | null;
};

/** 誘導弾で建物を撃つ (次の刻みに当たる) */
export type MissileStrike = { country: number; brigade: number; target: number; edgeB: number; tick: number };

export type Stage2b = {
  ships: Ship[];
  wings: Wing[];
  designs: Design[];
  refits: Refit[];
  wastes: Waste[];
  wmd: Record<number, WmdState>;
  /** 世界の一斉の敵視 (灰燼弾を使った国 → 終わりの刻み) */
  hostility: Record<number, number>;
  /** 誘導弾の在庫 (国 → 発) と、撃った誘導弾 */
  missiles: Record<number, number>;
  strikes: MissileStrike[];
  /** 生産の列に入れた型 (ProdJob の id → 型)。研究の型・設計で作るとき */
  jobModels: Record<number, string>;
  /** 2 発続けて止められた空域 (国 → 空域 → 狙わない終わりの刻み。コンピューター) */
  missileBlocked: Record<number, Record<number, number>>;
  /** 艦・航空団・設計・改装の通し番号 */
  nextId: number;
  /** 爆撃のたまり (「国:マス」→ 壊れ度 ×1000 の端数) */
  bombAcc: Record<string, number>;
  /** 空挺の降下 (次の刻みに降りる) */
  drops?: { unit: number; hex: number }[];
  /** 編隊 (11/13 ユーザー「編隊を組んで飛ばしたい」): 自国の航空団をまとめて 1 つの任務で飛ばす */
  formations?: Formation[];
  /** 軌道の軍事衛星 (S2-39。打ち上げて 24 刻みで働き始める) */
  satellites?: Satellite[];
  /** ミサイル発射炉 (起点のマス) → 最後に打ち上げたゲームの日 (1 基地 1 日 1 回) */
  siteFired?: Record<number, number>;
  /** 飛んでいる大陸間弾道ミサイル (12 刻み後に落ちる) */
  icbms?: IcbmFlight[];
  /** 撃った衛星落とし (次の刻みに当たる) */
  asatShots?: AsatShot[];
  /** 国の在庫 (国 → 衛星・大陸間弾道ミサイル・衛星落とし) */
  orbitStock?: Record<number, OrbitStock>;
};

/** 軍事衛星 (S2-39): 見張る空域 zone (区画の番号)。nextZone は次の 1 日の区切りから。watchDay = 見張りを変えたゲームの日 */
export type Satellite = {
  id: number;
  country: number;
  zone: number;
  nextZone?: number;
  /** 軌道に着いて働き始める刻み */
  readyTick: number;
  /** 維持 (お金 15/日) が払えなかった日 (働かない。落ちない) */
  unpaid?: boolean;
  watchDay?: number;
};
/** 大陸間弾道ミサイル: tick = 撃った刻み、land = 落ちる刻み、victim = 撃った刻みの的の国、wmd = 灰燼弾を積んだ */
export type IcbmFlight = {
  id: number;
  country: number;
  site: number;
  target: number;
  /** 鉄道の辺の向き (建物なら -1) */
  edgeB: number;
  tick: number;
  land: number;
  victim: number;
  wmd?: boolean;
  /** 積んだのが天焼弾 (11/20。wmd も true) */
  heavy?: boolean;
};
export type AsatShot = { country: number; sat: number; tick: number };
export type OrbitStock = { sat: number; icbm: number; asat: number };

/** 編隊: 名前と航空団の番号 (1 つの航空団は 1 つの編隊だけ。落ちた団は外れる) */
export type Formation = { id: number; country: number; name: string; wings: number[] };

export function newStage2b(): Stage2b {
  return {
    ships: [],
    wings: [],
    designs: [],
    refits: [],
    wastes: [],
    wmd: {},
    hostility: {},
    missiles: {},
    strikes: [],
    jobModels: {},
    missileBlocked: {},
    nextId: 1,
    bombAcc: {},
  };
}

/** 2b の状態 (なければ作る) */
export function b2(world: World): Stage2b {
  if (!world.b2) world.b2 = newStage2b();
  return world.b2;
}

/** 保存 (構造化複製できる素の値) */
export function save2b(world: World): Stage2b | undefined {
  return world.b2 ? (JSON.parse(JSON.stringify(world.b2)) as Stage2b) : undefined;
}
export function load2b(data: Stage2b | undefined): Stage2b | undefined {
  return data ? (JSON.parse(JSON.stringify(data)) as Stage2b) : undefined;
}

type Feed = { int(v: number): void; str(s: string): void };
/** 指紋に 2b の状態を入れる (順番はすべて配列の順・鍵の小さい順) */
export function hash2b(world: World, f: Feed): void {
  for (const c of world.countries) {
    if (!c) continue;
    const r = c.research;
    if (r) {
      for (const k of r.done) f.str(k);
      for (const k of Object.keys(r.progress).sort()) {
        f.str(k);
        f.int(r.progress[k]);
      }
      for (const k of r.queue) f.str(k);
      for (const k of Object.keys(r.branch).sort()) f.str(k + '=' + r.branch[k]);
      f.int(r.budget);
      f.int(r.newEra ? 1 : 0);
      f.int(r.boostUntil ?? -1);
    }
    for (const k of Object.keys(c.reactors ?? {}).sort((a, b) => +a - +b)) f.int(c.reactors![+k]);
    const a = c.autoColonize;
    if (a) f.str(`${a.on ? 1 : 0}${a.policy}${a.mark}${a.reserve.kind}${a.reserve.money ?? -1}/${a.slots}`);
  }
  for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
    const d = u.delegate;
    if (d)
      f.str(
        `${u.id}${d.kind}${d.home}/${d.hex ?? -1}/${d.boldness}/${d.retreat.strength}/${d.retreat.cohesion}/${d.retreat.supply}${d.state}${d.planned ?? -1}${d.note ?? ''}`,
      );
  }
  const s = world.b2;
  if (!s) return;
  f.int(s.nextId);
  for (const x of s.ships) {
    f.int(x.id);
    f.int(x.country);
    f.int(x.type);
    f.str(x.model ?? '');
    f.int(x.hex);
    f.int(x.strength);
    f.str(x.order.kind);
    f.int('target' in x.order ? x.order.target : -1);
    f.int(x.moveProgress);
    f.int(x.retreating ? 1 : 0);
    f.int(x.chasedUntil);
    for (const u of x.cargo) f.int(u);
    f.int(x.exp);
  }
  for (const w of s.wings) {
    f.int(w.id);
    f.int(w.country);
    f.int(w.type);
    f.str(w.model ?? '');
    f.int(w.base);
    f.int(w.carrier);
    f.int(w.strength);
    f.str(w.mission?.kind ?? '');
    f.int(w.mission?.zone ?? -1);
    f.int(w.mission?.hex ?? -1);
    f.int(w.resting ? 1 : 0);
  }
  for (const d of s.designs) {
    f.int(d.id);
    f.int(d.country);
    f.str(d.node);
    for (const k of Object.keys(d.alloc).sort()) f.int(d.alloc[k]);
    f.int(d.readyTick);
    if (d.origin) {
      f.int(d.origin.country);
      f.int(d.origin.design);
      f.int(d.leaseUntil ?? -1);
    }
  }
  for (const r of s.refits) {
    f.int(r.id);
    f.int(r.unitId);
    f.str(r.to);
    f.int(r.progress);
  }
  for (const w of s.wastes) {
    f.int(w.hex);
    f.int(w.until);
  }
  for (const k of Object.keys(s.wmd).sort((a, b) => +a - +b)) {
    const w = s.wmd[+k];
    f.int(+k);
    f.int(w.count);
    f.int(w.building?.progress ?? -1);
    f.int(w.lastUse);
    if (w.heavy || w.heavyBuilding) f.str(`H${w.heavy ?? 0}/${w.heavyBuilding?.progress ?? -1}`);
  }
  for (const k of Object.keys(s.hostility).sort((a, b) => +a - +b)) f.int(s.hostility[+k]);
  for (const k of Object.keys(s.missiles).sort((a, b) => +a - +b)) f.int(s.missiles[+k]);
  for (const m of s.strikes) {
    f.int(m.brigade);
    f.int(m.target);
    if (m.edgeB <= -4) f.int(m.edgeB); // 天焼弾 (11/20)
  }
  for (const k of Object.keys(s.jobModels).sort((a, b) => +a - +b)) f.str(k + s.jobModels[+k]);
  for (const x of s.formations ?? []) f.str(`F${x.id}/${x.country}/${x.name}/${x.wings.join(',')}`);
  // 軌道 (S2-39)
  for (const x of s.satellites ?? [])
    f.str(
      `S${x.id}/${x.country}/${x.zone}/${x.nextZone ?? -1}/${x.readyTick}/${x.unpaid ? 1 : 0}/${x.watchDay ?? -1}`,
    );
  for (const k of Object.keys(s.siteFired ?? {}).sort((a, b) => +a - +b)) f.str(`L${k}/${s.siteFired![+k]}`);
  for (const x of s.icbms ?? [])
    f.str(
      `I${x.id}/${x.country}/${x.site}/${x.target}/${x.edgeB}/${x.tick}/${x.land}/${x.victim}/${x.wmd ? 1 : 0}${x.heavy ? '/H' : ''}`,
    );
  for (const x of s.asatShots ?? []) f.str(`A${x.country}/${x.sat}/${x.tick}`);
  for (const k of Object.keys(s.orbitStock ?? {}).sort((a, b) => +a - +b)) {
    const o = s.orbitStock![+k];
    f.str(`O${k}/${o.sat}/${o.icbm}/${o.asat}`);
  }
}
