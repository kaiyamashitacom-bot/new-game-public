// 段階 3a: 留守の指示・軍・交代中の印 (STAGE3 S3-08・S3-07、GAME_RULES 13 章)。
// 状態は world.stage3 にまとめて持つ (保存・指紋に入る)。命令は applyStage3 (commands.ts から呼ぶ)。
import type { CommandEnvelope, Rejection } from '../commands';
import type { World } from '../state';
import type { GrowthState } from './grow';

/** 部隊・軍の留守の指示 (GAME_RULES 13 章「留守の指示」の 4 つ) */
export type AwayOrder =
  /** このマスから動かない (指示を出したときのマス) */
  | { kind: 'hold'; hex?: number }
  /** 線の上に並ぶ (軍だけ。作戦の線の前線と同じデータ、60 マスまで) */
  | { kind: 'holdLine'; line: number[] }
  /** 目標のマスへ進む (途中の敵のマスは攻める)。着いたら hold */
  | { kind: 'advance'; hex: number }
  /** 兵力 ‰・結束 (0〜100) がここまで減ったら、線まで退く。既定 兵力 500‰・結束 30 */
  | { kind: 'fallback'; line: number[]; strength?: number; cohesion?: number };

export type Army = {
  id: number;
  name: string;
  /** 部隊の番号 (1 つの部隊は 1 つの軍にだけ) */
  units: number[];
  away?: AwayOrder;
  /** 作戦の線 (S3-10、19 章 ①): 前線の線 (60 マスまで)。ゲーム 1 日に 1 回、線の上に並べ直す */
  front?: number[];
  /** 攻めの矢印 (3 段まで)。stage = いまの段 (段を全部終えたら stages.length) */
  arrows?: { stages: ArrowStage[]; stage: number };
};

/** 攻めの矢印の 1 段。startAt = 始める刻み (なければすぐ)。止まる条件は 兵力 %・補給 % (既定 40・50) */
export type ArrowStage = { target: number; startAt?: number; stop?: { strength?: number; supply?: number } };

export type AwayPolicy = 'defend' | 'expand' | 'economy';

/** 外交の自動の答え (上から順に最初に当たった規則。当たらなければ保留) */
export type AutoReplyRule = {
  /** 提案の種類 (段階 3 は 'peace' だけ) */
  kind: string;
  when?: { minRelation?: number; fromAI?: boolean }[];
  answer: 'accept' | 'reject' | 'hold';
};

export type NationAway = {
  /** 交代中 (ログアウト中。サーバーが setAway で付け外し) */
  away: boolean;
  armies: Army[];
  nextArmyId: number;
  /** 軍に入っていない部隊ごとの留守の指示 (部隊の番号 → 指示) */
  unitOrders: Record<number, AwayOrder>;
  policy: AwayPolicy;
  autoReply: AutoReplyRule[];
  /** 退いている部隊 (退く線で下がった。兵力・結束が戻ってもそのまま。指示を出し直すと消える) */
  fellBack: number[];
  /** 留守の報告 (交代のあいだの行動。朝刊の 2 面、S3-11) */
  report: { tick: number; text: string }[];
};

export type Stage3State = {
  nations: Record<number, NationAway>;
  /** 地図の広がり (S3-12、grow.ts) */
  growth?: GrowthState;
};

export const MAX_ARMIES = 10;
export const MAX_LINE = 60;
export const MAX_STAGES = 3;
export const STOP_STRENGTH = 40;
export const STOP_SUPPLY = 50;
export const FALLBACK_STRENGTH = 500;
export const FALLBACK_COHESION = 30;
/** 留守の報告は国ごとに直近これだけ */
export const REPORT_KEEP = 200;

export type Stage3Command =
  /** 交代中の印 (サーバーが出す。role: 'server' か、自分の国の印だけ) */
  | { kind: 'setAway'; nation: number; on: boolean }
  /** 軍を作る / 部隊を入れ替える (army なしで新しく)。units は自分の国の部隊 */
  | { kind: 'setArmy'; army?: number; name?: string; units: number[] }
  | { kind: 'disbandArmy'; army: number }
  /** 留守の指示 (army か unit のどちらか。order: null で消す) */
  | { kind: 'setAwayOrder'; army?: number; unit?: number; order: AwayOrder | null }
  | { kind: 'setAwayPolicy'; policy: AwayPolicy }
  | { kind: 'setAutoReply'; rules: AutoReplyRule[] }
  /** 作戦の線 (S3-10): 前線の線。line: [] で消す */
  | { kind: 'setFrontLine'; army: number; line: number[] }
  /** 攻めの矢印 (S3-10)。stages: [] で消す。出し直すと 1 段目から */
  | { kind: 'setArrows'; army: number; stages: ArrowStage[] };

export const STAGE3_COMMANDS = new Set<string>([
  'setAway',
  'setArmy',
  'disbandArmy',
  'setAwayOrder',
  'setAwayPolicy',
  'setAutoReply',
  'setFrontLine',
  'setArrows',
]);

/** まだ何も出していない国の留守の状態 (画面に見せるだけのときは、これを世界に入れずに使う) */
export function emptyNationAway(): NationAway {
  return {
    away: false,
    armies: [],
    nextArmyId: 1,
    unitOrders: {},
    policy: 'defend',
    autoReply: [],
    fellBack: [],
    report: [],
  };
}

export function nationAway(world: World, nation: number): NationAway {
  world.stage3 ??= { nations: {} };
  let n = world.stage3.nations[nation];
  if (!n) world.stage3.nations[nation] = n = emptyNationAway();
  return n;
}

/** 交代中か */
export function isAway(world: World, nation: number): boolean {
  return !!world.stage3?.nations[nation]?.away;
}

/** 部隊の留守の指示 (軍の指示が先、なければ部隊の指示) */
export function awayOrderOf(world: World, unitId: number, country: number): AwayOrder | undefined {
  const n = world.stage3?.nations[country];
  if (!n) return undefined;
  for (const a of n.armies) if (a.units.includes(unitId)) return a.away;
  return n.unitOrders[unitId];
}

export function addReport(world: World, nation: number, text: string): void {
  const n = nationAway(world, nation);
  n.report.push({ tick: world.tick, text });
  if (n.report.length > REPORT_KEEP) n.report.splice(0, n.report.length - REPORT_KEEP);
}

function lineOk(world: World, line: unknown): line is number[] {
  return (
    Array.isArray(line) &&
    line.length >= 1 &&
    line.length <= MAX_LINE &&
    line.every((h) => typeof h === 'number' && world.map.chunks.has(h >> 10) && (h & 1023) < 625)
  );
}

function checkOrder(world: World, o: AwayOrder): string | null {
  switch (o?.kind) {
    case 'hold':
      return null;
    case 'holdLine':
      return lineOk(world, o.line) ? null : '線は 1〜60 マス';
    case 'advance':
      return lineOk(world, [o.hex]) ? null : '地図の外';
    case 'fallback':
      if (!lineOk(world, o.line)) return '線は 1〜60 マス';
      if (o.strength !== undefined && !(o.strength >= 0 && o.strength <= 1000)) return '兵力は 0〜1000‰';
      if (o.cohesion !== undefined && !(o.cohesion >= 0 && o.cohesion <= 100)) return '結束は 0〜100';
      return null;
    default:
      return '留守の指示の種類が違う';
  }
}

/** 段階 3a の命令 (commands.ts の applyOne から)。だめなら理由 */
export function applyStage3(world: World, e: CommandEnvelope, out: Rejection[]): void {
  const cmd = e.cmd as unknown as Stage3Command;
  const no = (reason: string): void => {
    out.push({ country: e.country, seq: e.seq, kind: e.cmd.kind, reason });
  };
  const me = e.country;
  switch (cmd.kind) {
    case 'setAway': {
      const role = (e as { role?: string }).role;
      if (role !== 'server' && cmd.nation !== me) return no('交代中の印はサーバーか自分の国だけ');
      const c = world.countries[cmd.nation];
      if (!c || !c.alive) return no('その国はもうない');
      const n = nationAway(world, cmd.nation);
      if (n.away === !!cmd.on) return;
      n.away = !!cmd.on;
      addReport(
        world,
        cmd.nation,
        cmd.on ? '交代: 守りに限りコンピューターが補う。' : '帰還: 指揮を戻した。',
      );
      return;
    }
    case 'setArmy': {
      const n = nationAway(world, me);
      const ids = [...new Set((cmd.units ?? []).map(Number))].sort((a, b) => a - b);
      for (const id of ids) {
        const u = world.units.get(id);
        if (!u || u.country !== me) return no('別の国の部隊');
      }
      let a = cmd.army !== undefined ? n.armies.find((x) => x.id === cmd.army) : undefined;
      if (cmd.army !== undefined && !a) return no('その軍はない');
      if (!a) {
        if (n.armies.length >= MAX_ARMIES) return no(`軍は ${MAX_ARMIES} まで`);
        a = { id: n.nextArmyId++, name: '', units: [] };
        n.armies.push(a);
      }
      a.name = String(cmd.name ?? a.name ?? '').slice(0, 24) || `第${a.id}軍`;
      // 1 つの部隊は 1 つの軍にだけ: ほかの軍から外す。軍に入った部隊の 1 つずつの指示は消す
      for (const b of n.armies) if (b !== a) b.units = b.units.filter((id) => !ids.includes(id));
      for (const id of ids) delete n.unitOrders[id];
      a.units = ids;
      return;
    }
    case 'disbandArmy': {
      const n = nationAway(world, me);
      const k = n.armies.findIndex((x) => x.id === cmd.army);
      if (k < 0) return no('その軍はない');
      n.armies.splice(k, 1);
      return;
    }
    case 'setAwayOrder': {
      const n = nationAway(world, me);
      const o = cmd.order;
      if (o !== null) {
        const why = checkOrder(world, o);
        if (why) return no(why);
      }
      if (cmd.army !== undefined) {
        const a = n.armies.find((x) => x.id === cmd.army);
        if (!a) return no('その軍はない');
        if (o === null) delete a.away;
        else a.away = o.kind === 'hold' ? { kind: 'hold' } : structuredCloneOrder(o);
        n.fellBack = n.fellBack.filter((id) => !a.units.includes(id));
        return;
      }
      const u = cmd.unit !== undefined ? world.units.get(cmd.unit) : undefined;
      if (!u || u.country !== me) return no('別の国の部隊');
      if (o && o.kind === 'holdLine') return no('線を守るのは軍だけ');
      if (n.armies.some((a) => a.units.includes(u.id))) return no('軍に入っている部隊 (軍に指示を出す)');
      if (o === null) delete n.unitOrders[u.id];
      else n.unitOrders[u.id] = o.kind === 'hold' ? { kind: 'hold', hex: u.hex } : structuredCloneOrder(o);
      n.fellBack = n.fellBack.filter((id) => id !== u.id);
      return;
    }
    case 'setAwayPolicy': {
      if (!['defend', 'expand', 'economy'].includes(cmd.policy)) return no('方針は 守り・広げる・経済');
      nationAway(world, me).policy = cmd.policy;
      return;
    }
    case 'setAutoReply': {
      const rules = Array.isArray(cmd.rules) ? cmd.rules.slice(0, 20) : [];
      for (const r of rules) {
        if (!['accept', 'reject', 'hold'].includes(r?.answer)) return no('答えは 受ける・断る・保留');
        if ((r.when?.length ?? 0) > 3) return no('条件は 3 つまで');
      }
      nationAway(world, me).autoReply = JSON.parse(JSON.stringify(rules)) as AutoReplyRule[];
      return;
    }
    case 'setFrontLine': {
      const a = nationAway(world, me).armies.find((x) => x.id === cmd.army);
      if (!a) return no('その軍はない');
      const line = Array.isArray(cmd.line) ? [...new Set(cmd.line.map(Number))] : [];
      if (!line.length) {
        delete a.front;
        return;
      }
      if (!lineOk(world, line)) return no('線は 1〜60 マス');
      a.front = line;
      return;
    }
    case 'setArrows': {
      const a = nationAway(world, me).armies.find((x) => x.id === cmd.army);
      if (!a) return no('その軍はない');
      const st = Array.isArray(cmd.stages) ? cmd.stages : [];
      if (!st.length) {
        delete a.arrows;
        return;
      }
      if (st.length > MAX_STAGES) return no(`矢印は ${MAX_STAGES} 段まで`);
      const stages: ArrowStage[] = [];
      for (const x of st) {
        if (!lineOk(world, [x?.target])) return no('矢印の先が地図の外');
        if (x.startAt !== undefined && !(Number.isInteger(x.startAt) && x.startAt >= 0))
          return no('始める刻みは 0 以上');
        const sp = x.stop?.strength;
        const su = x.stop?.supply;
        if (sp !== undefined && !(sp >= 0 && sp <= 100)) return no('止まる兵力は 0〜100%');
        if (su !== undefined && !(su >= 0 && su <= 100)) return no('止まる補給は 0〜100%');
        stages.push({
          target: x.target,
          ...(x.startAt !== undefined ? { startAt: x.startAt } : {}),
          ...(sp !== undefined || su !== undefined
            ? {
                stop: {
                  ...(sp !== undefined ? { strength: sp } : {}),
                  ...(su !== undefined ? { supply: su } : {}),
                },
              }
            : {}),
        });
      }
      a.arrows = { stages, stage: 0 };
      return;
    }
  }
}

function structuredCloneOrder(o: AwayOrder): AwayOrder {
  return JSON.parse(JSON.stringify(o)) as AwayOrder;
}

/** 消えた部隊を軍・指示から外す (1 日に 1 回) */
export function pruneAway(world: World): void {
  const s = world.stage3;
  if (!s) return;
  for (const n of Object.values(s.nations)) {
    for (const a of n.armies) a.units = a.units.filter((id) => world.units.has(id));
    for (const k of Object.keys(n.unitOrders))
      if (!world.units.has(Number(k))) delete n.unitOrders[Number(k)];
    n.fellBack = n.fellBack.filter((id) => world.units.has(id));
  }
}
