// 段階 2b の画面へ送る物 (1 人遊びの Worker の sendResearch・refitOptions・sendNaval・sendDepots・wmdCheck と同じ形)。サーバー部。
// sim の見るための関数のいくつかは「なければ作る」(researchOf・b2・wmdOf・autoColonizeOf) ので、peek で囲んで世界を変えない
import { cycleView, eventsView, straitsView } from '@game/sim';
import { designTable, logisticsTable, unitDefs } from '@game/data';
import {
  Occupancy,
  TICKS_PER_DAY,
  airControl,
  airFightsView,
  orbitView,
  satellitesPublic,
  icbmsInFlight,
  cannotLaunchWmd,
  cannotRefit,
  defOf,
  depotSpots,
  depotsOf,
  designPreview,
  designsOf,
  policyViewDaily,
  producibleModels,
  refitTarget,
  researchView,
  shipsView,
  unitsInBattles,
  wasteShare,
  wingsView,
  seaLanesView,
  airLanesView,
  seaZonesView,
  placeNameOf,
  neighbors,
  colOf,
  rowOf,
  type Unit,
  type World,
} from '@game/sim';
import { buildMarketView, trackResources } from '../../web/src/worker/market';
import { aidRouteCheck, buildDiploView, diploCheck } from '../../web/src/worker/diplo';
import type { ClauseLike } from '../../web/src/ui/diplo';

/**
 * 見るだけ: fn の中で sim が作った「なければ作る」入れ物を、呼んだあとに消す (step の外で指紋を変えない)。
 * 対象: 国 me の research・autoColonize、world.b2 (なかったとき丸ごと)・b2.wmd[me]
 */
export function peek<T>(w: World, me: number, fn: () => T): T {
  const c = w.countries[me];
  const hadResearch = !c || c.research !== undefined;
  const hadAuto = !c || c.autoColonize !== undefined;
  const hadB2 = w.b2 !== undefined;
  const hadWmd = hadB2 && Object.prototype.hasOwnProperty.call(w.b2!.wmd, me);
  const hadMarket = w.market !== undefined;
  try {
    // 世界の物を指したまま送らない (あとで世界が変わっても、送った物は変わらない)
    return JSON.parse(JSON.stringify(fn())) as T;
  } finally {
    if (!hadResearch) delete c.research;
    if (!hadAuto) delete c.autoColonize;
    if (!hadB2) delete w.b2;
    else if (!hadWmd) delete w.b2!.wmd[me];
    if (!hadMarket) delete w.market;
  }
}

/** 研究・設計・作れる型・改装中 (研究の画面か生産のタブが開いているあいだ) */
export function researchMsg(w: World, me: number) {
  return peek(w, me, () => {
    const view = researchView(w, me);
    const designs = designsOf(w, me).map((d) => ({
      id: d.id,
      name: d.name,
      node: d.node,
      unit: d.unit,
      alloc: d.alloc,
      weight: d.weight,
      ready: d.readyTick <= w.tick,
      daysLeft: Math.max(0, Math.ceil((d.readyTick - w.tick) / TICKS_PER_DAY)),
    }));
    const models = producibleModels(w, me);
    const refits = (w.b2?.refits ?? [])
      .filter((r) => r.country === me)
      .map((r) => ({
        unitId: r.unitId,
        to: r.to,
        permille: Math.floor((r.progress * 1000) / Math.max(1, r.need)),
      }));
    return { type: 'research' as const, view, designs, models, refits };
  });
}

export function designPreviewMsg(w: World, me: number, node: string, alloc: Record<string, number>) {
  return peek(w, me, () => ({
    type: 'designPreview' as const,
    node,
    alloc,
    preview: designPreview(w, me, node, alloc),
  }));
}

/** 改装の先 (Worker の refitOptions と同じ) */
export function refitOptionsMsg(w: World, me: number, unitIds: number[]) {
  return peek(w, me, () => {
    const units = unitIds.map((id) => w.units.get(id)).filter((u): u is Unit => !!u && u.country === me);
    const inBattle = unitsInBattles(w, new Occupancy(w));
    const share = designTable.refit.costShare;
    const options = [];
    for (const m of producibleModels(w, me)) {
      const to = m.model ?? m.unit;
      const t = refitTarget(w, to);
      if (!t) continue;
      const same = units.filter(
        (u) =>
          unitDefs[u.type]?.domain === m.domain && !(u.type === t.type && (u.model ?? undefined) === t.model),
      );
      if (!same.length) continue;
      const why = same.map((u) => cannotRefit(w, me, u, to, inBattle.has(u.id)));
      if (why.every((r) => r === 'もうその型' || r === '改装中' || (r ?? '').startsWith('違う木'))) continue;
      const def = defOf(w, t.type, t.model);
      options.push({
        to,
        name: m.name,
        ok: why.filter((r) => !r).length,
        reason: why.find((r) => r) ?? undefined,
        points: Math.ceil(def.production * share),
        cost: Object.fromEntries(Object.entries(def.cost).map(([k, v]) => [k, Math.ceil(v * share)])),
        sameLine: same.every((u) => u.type === t.type),
      });
    }
    return { type: 'refitOptions' as const, unitIds, options };
  });
}

export function wmdCheckMsg(w: World, me: number, carrier: number, target: number, heavy = false) {
  return peek(w, me, () => ({
    type: 'wmdCheck' as const,
    carrier,
    target,
    reason: cannotLaunchWmd(w, me, carrier, target, heavy),
  }));
}

/**
 * 相場のパネル (S4-11、Worker の sendMarket と同じ形。web/src/worker/market.ts の buildMarketView をそのまま使う)。
 * dev = 指標も (管理する人だけ)。資源の値段の 52 週の記録はサーバーの中で覚える (trackMarket、起動し直すと消える)
 */
export function marketMsg(w: World, me: number, dev: boolean) {
  return peek(w, me, () => ({ type: 'market' as const, view: buildMarketView(w, me, TICKS_PER_DAY, dev) }));
}
/** 資源の値段を 1 週ごとに覚える (世界は変えない。毎刻み呼んでよい) */
export function trackMarket(w: World): void {
  trackResources(w, TICKS_PER_DAY);
}
export { resetMarketMemory } from '../../web/src/worker/market';

/** 外交の画面 (S4-13、Worker の sendDiplo と同じ形。web/src/worker/diplo.ts の buildDiploView をそのまま使う) */
/** marks = サーバーだけが知る印 (眠った国・退会した国。11/13 外交の画面の札) */
export function diploMsg(w: World, me: number, marks?: { dormant?: Set<number>; left?: Set<number> }) {
  return peek(w, me, () => {
    const view = buildDiploView(w, me);
    if (marks)
      for (const r of view.rows) {
        if (marks.dormant?.has(r.id)) r.dormant = true;
        if (marks.left?.has(r.id) && !w.countries[r.id]?.isPlayer) r.left = true;
      }
    return { type: 'diplo' as const, view };
  });
}
/** 閉じているときに送るかを決める鍵 (届いた提案・参戦の呼びかけ・出した提案の数。Worker と同じ) */
export function diploKey(m: ReturnType<typeof diploMsg>, open: boolean): string {
  return open ? JSON.stringify(m) : JSON.stringify([m.view.incoming, m.view.calls, m.view.outgoing.length]);
}
/** 提案を出す前の確かめ (world を書きかえない) */
export function diploCheckMsg(w: World, me: number, seq: number, target: number, template: string, clauses: unknown[], days: number) {
  return peek(w, me, () => ({
    type: 'diploCheck' as const,
    seq,
    check: diploCheck(w, me, target, template, clauses as ClauseLike[], days),
  }));
}

/** 援助の道を 1 国だけ (外交の画面の国の欄を開いたとき。sim の覚えた道は書きかえない) */
export function aidRouteMsg(w: World, me: number, seq: number, target: number) {
  return peek(w, me, () => ({ type: 'aidRoute' as const, seq, check: aidRouteCheck(w, me, target) }));
}

/** 艦と航空団: 自国の物と、見えているマスの物だけ (霧。Worker の sendNaval と同じ形)。荒れ地は誰にも見える */
export function navalMsg(w: World, me: number, visible: (h: number) => boolean, subVisible: (h: number) => boolean = visible) {
  if (!w.b2) return undefined;
  return peek(w, me, () => {
    // 潜水艦は軍事衛星の視界だけでは見えない (S2-39)
    const ships = shipsView(w).filter((x) => x.country === me || (x.unitKey === 'submarine' ? subVisible(x.hex) : visible(x.hex)));
    const wings = wingsView(w).filter((x) => x.country === me || visible(x.base));
    const zones = [
      ...new Set(wings.filter((x) => x.country === me && x.mission).map((x) => x.mission!.zone)),
    ].map((zone) => ({ zone, control: airControl(w, zone, me) }));
    const wastes = (w.b2?.wastes ?? [])
      .map((x) => ({ hex: x.hex, share: wasteShare(w, x.hex) }))
      .filter((x) => x.share < 1000);
    // 空中戦 (自国が入っている所と、目標のマスが見えている所) と自国の編隊 (11/13 上空モード)
    const fights = airFightsView(w).filter((f) => f.sides.some((s) => s.country === me) || visible(f.hex));
    const formations = (w.b2?.formations ?? [])
      .filter((f) => f.country === me)
      .map((f) => ({ id: f.id, name: f.name, wings: [...f.wings] }));
    // 軌道 (S2-39): 自国の在庫・衛星・発射炉、全員の衛星 (公開)、飛んでいる大陸間弾道ミサイル (自国が撃った物・狙われた物)
    const orbit = orbitView(w, me);
    const sats = satellitesPublic(w);
    const icbms = icbmsInFlight(w, me);
    // 制海 (S6-01): 艦のいる区画のうち、自国の力がある所と見えている相手の艦の所
    const seen = new Set(ships.map((x) => x.id));
    const seaZones = seaZonesView(w, me, (x) => seen.has(x.id));
    return { type: 'naval' as const, ships, wings, zones, wastes, fights, formations, orbit, sats, icbms, seaZones };
  });
}

/** 国の歩み (方針の木、S5-01)。Worker の sendPolicy と同じ形。見るだけ (状態は作らない) */
export function policyMsg(w: World, me: number) {
  return { type: 'policy' as const, view: policyViewDaily(w, me) };
}
/**
 * 海の道 (11/16): 自国の線は全部、ほかの国の線は見えている所を通る物だけ (Worker の sendSeaLanes と同じ形)。
 * サーバーの世界でも線が出るように (はじめは Worker からしか送っていなかった)
 */
export function seaLanesMsg(w: World, me: number, visible?: (h: number) => boolean) {
  const lanes = seaLanesView(w, me, visible);
  return {
    type: 'seaLanes' as const,
    lanes: lanes.map((l) => ({ ...l, fromName: portNameOf(w, l.from), toName: portNameOf(w, l.to) })),
  };
}
/**
 * 空の道 (11/16): 自国の空港どうしの線は全部、ほかの国の線は端の空港が見えている物だけ (Worker の sendAirLanes と同じ形)
 */
export function airLanesMsg(w: World, me: number, visible?: (h: number) => boolean) {
  const lanes = airLanesView(w, me, visible);
  return {
    type: 'airLanes' as const,
    lanes: lanes.map((l) => ({ ...l, fromName: portNameOf(w, l.from, '空港', 8), toName: portNameOf(w, l.to, '空港', 8) })),
  };
}
/** 港の地名: 町・都市ならその名、港の建物だけのマスは 3 マス以内のいちばん近い町の名 + 「の港」、なければ位置 (Worker の portName と同じ。空港は label・reach を変えて使う) */
function portNameOf(w: World, h: number, label = '港', reach = 3): string {
  if (w.map.hex.site[h]) return placeNameOf(w, h);
  const seen = new Set([h]);
  let ring = [h];
  let best = -1;
  const nb = new Int32Array(6);
  for (let d = 1; d <= reach && best < 0; d++) {
    const next: number[] = [];
    for (const y of ring) {
      neighbors(w.map, y, nb);
      for (const x of nb)
        if (x >= 0 && !seen.has(x)) {
          seen.add(x);
          next.push(x);
        }
    }
    for (const x of next) if (w.map.hex.site[x] && (best < 0 || x < best)) best = x;
    ring = next;
  }
  return best >= 0 ? `${placeNameOf(w, best)}の${label}` : `${label} ${colOf(w.map, h)},${rowOf(w.map, h)}`;
}

/** 自国の補給の拠点 (運ぶ形の補給の世界だけ) */
export function depotsMsg(w: World, me: number) {
  if (!w.depots) return undefined;
  return peek(w, me, () => {
    const kind = new Map(depotSpots(w, me).map((x) => [x.hex, x.kind]));
    const max = logisticsTable.depotMax as Record<string, number>;
    const items = depotsOf(w, me).map((d) => {
      const k = kind.get(d.hex) ?? 'town';
      return {
        hex: d.hex,
        kind: k,
        food: Math.floor(d.food / 1000),
        fuel: Math.floor(d.fuel / 1000),
        ammo: Math.floor(d.ammo / 1000),
        max: max[k] ?? 4000,
        priority: !!d.priority,
      };
    });
    return { type: 'depots' as const, items };
  });
}

/** 段階 5 (11/16): 景気の 1 行と内わけ・自分が選ぶ世界の出来事と最近の出来事・海峡と運河 (Worker の sendStage5 と同じ形) */
export function stage5Msg(w: World, me: number) {
  return peek(w, me, () => ({
    type: 'stage5' as const,
    economy: cycleView(w, me),
    events: eventsView(w, me),
    straits: straitsView(w, me),
  }));
}
