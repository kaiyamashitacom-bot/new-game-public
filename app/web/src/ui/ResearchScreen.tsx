// 研究の画面 (段階 2b S2-25・S2-28。見た目部 12 章 段 K、見本 art/mockups/research.html)。
// 木ごとのタブ・節の札・線、節を押すと右のパネル、下に研究の列。数値はみな sim の researchView の答え (画面で計算しない)。
// PC は段を左から右へ、スマホ横向き・縦向きは上から下へ (木のデータは 1 つで縦横を入れかえるだけ)。
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildingsTable, stage2Tables, techTable, unitTypeByKey, type UnitDef } from '@game/data';
import type { ResearchView } from '@game/sim';
import type { DesignView, ModelView } from '../worker/protocol';
import { UnitStats } from './UnitStatsCard';
import { maskStyle, unitIconByKey } from './unitIcons';
import { DesignBureau } from './DesignBureau';
import './research.css';

type Node = ResearchView['nodes'][number];
export type ResearchData = { view: ResearchView; designs: DesignView[]; models: ModelView[]; refits: { unitId: number; permille: number; to: string }[] };

const TABS: { key: string; name: string; trees: string[] }[] = [
  { key: 'infantry', name: '歩兵', trees: ['infantry'] },
  { key: 'armor', name: '機甲', trees: ['armor'] },
  { key: 'artillery', name: '砲兵', trees: ['artillery'] },
  { key: 'surface', name: '水上艦', trees: ['surface'] },
  { key: 'submarine', name: '潜水艦', trees: ['submarine'] },
  { key: 'air', name: '航空', trees: ['air'] },
  { key: 'industry', name: '産業', trees: ['industry'] },
  // 防衛の木 (11/13 S2-40): 国の技術の築城を木にした。城壁・陣地・空の守りの 3 本の道
  { key: 'defense', name: '防衛', trees: ['defense'] },
  { key: 'nation', name: '国の技術', trees: ['electronics', 'doctrine'] },
  { key: 'newEra', name: '新時代', trees: ['newEra'] },
  // 近未来 (11/19): 新時代の木を全部済ませた国だけ出る
  { key: 'nearFuture', name: '近未来', trees: ['nearFuture'] },
];
const TREE_NAME: Record<string, string> = { electronics: '電子', doctrine: '戦い方' };
/** 分かれ道の枝の名前 (fork/branch)。ないものは最初の節の名前から「〜の道」 */
const BRANCH_LABEL: Record<string, string> = {
  'defense/wall': '城壁の道', 'defense/trench': '陣地の道', 'defense/air': '空の守りの道',
  // 戦い方の陸の分かれ道 (11/16)
  'land/mobile': '機動の道', 'land/hold': '守りの道',
};
const TAB_ICON: Record<string, string> = { infantry: 'infantry', armor: 'mediumTank', artillery: 'artillery', surface: 'destroyer', submarine: 'submarine', air: 'fighter', newEra: 'mbt', nearFuture: 'armoredInfantry' };
const START = new Set(techTable.nodes.filter((n) => n.start).map((n) => n.key));
const TECH = new Map(techTable.nodes.map((n) => [n.key, n]));
const B_NAME: Record<string, string> = Object.fromEntries(stage2Tables.buildings.map((b) => [b.key, b.name]));
const F_NAME: Record<string, string> = Object.fromEntries(stage2Tables.forts.map((f) => [f.key, f.name]));
/** 産業の木・国の技術の効き目 (tech.json の effect。× 1000 の整数のことがあるので、表のもとの値を出す) */
const EFFECT_NAME: Record<string, string> = {
  arms: '兵器の生産', civ: 'お金', mining: '採掘', buildSpeed: '建設の速さ', buildPower: '建設の枠', training: '訓練の速さ', shipyard: '造船',
  stability: '安定度', weariness: '厭戦の増え方', buildCost: '建設の費用', budget: '研究予算の効き', ammo: '弾薬', synth: '合成の量', power: '発電',
  powerFloor: '電力の最低', specialLabPower: '特殊研究所の電力', fortHp: '防御物の耐久', slots: '研究の枠', orgRecovery: '結束の戻り', wmdMax: '灰燼弾の持てる数', icbmStock: '大陸間弾道ミサイルの在庫の上限', detection: '見つける力',
  coastal: '沿岸の守り', flak: '対空', seaMines: '機雷', armorAttack: '機甲の攻め', entrenchCap: '掘り込みの上限',
  airSupport: '空の支援', surfaceAttack: '水上艦の攻め', subAttack: '潜水艦の攻め', enemyDetection: '敵に見つかる',
  // 防衛の木 (S2-40)
  wallHp: '防壁・城門の耐久', fortressHp: '大要塞の耐久', fortressCost: '大要塞の費用', gateDays: '城門の作りかえ (日)', fortBuild: '防御物の建設の速さ',
  fortRepairCost: '防御物の修理の費用', trenchDef: '塹壕の受け止め', mineLoss: '地雷原の減らす力', lightFortBuild: '塹壕・鉄条網・地雷原・障害物の建設の速さ',
  artyRange: '砲台の射程 (マス)', fortFire: '砲台・トーチカ・大要塞の撃ち返し', landingAttack: '上陸してくる敵の打撃', flakAirDamage: '空からの打撃',
  enemyAirEffect: '自国の空での敵の爆撃・地上支援', aaFire: '対空の撃ち落とし',
  // 11/16 に足した節 (産業と内政・電子・戦い方)
  infAttack: '歩兵の攻め', landDefense: '陸の守り', food: '食料', tax: '税', manpower: '兵員の上限', popGrowth: '人口の増え', supply: '補給の届く距離',
};
/** 割合でなく数をそのまま足す効き目 (× 1000 を 1 で割り戻す) */
const PLAIN_EFFECT = new Set(['stability', 'buildPower', 'slots', 'gateDays', 'artyRange', 'detection']);
/** 数でなく「できるようになる」効き目 */
const FLAG_EFFECT: Record<string, string> = { seaMines: '機雷を敷ける' };
/** 減るほうがよい効き目 (費用・日数・敵の力) */
const LOWER_GOOD = new Set(['buildCost', 'weariness', 'fortressCost', 'gateDays', 'fortRepairCost', 'enemyAirEffect', 'enemyDetection', 'specialLabPower', 'landingAttack', 'flakAirDamage']);
/** 型の数値の名前 (右のパネル / 札は短く)。陸は部隊の数値の札 (unitStats) と同じ呼び名 */
const VAR_NAME: Record<string, [string, string]> = {
  soft: ['軽攻', '軽攻'], hard: ['重攻', '重攻'], defense: ['防御', '防御'], breakthrough: ['突破', '突破'], armor: ['装甲', '装甲'], piercing: ['貫通', '貫通'],
  speed: ['速さ', '速さ'], hardness: ['硬さ', '硬さ'], antiAir: ['対空', '対空'], mountainBonus: ['山での力', '山'], width: ['幅', '幅'],
  orgHit: ['結束への打撃', '結束打撃'], strHit: ['兵力への打撃', '兵力打撃'], antiShip: ['対艦', '対艦'], antiSub: ['対潜', '対潜'], detection: ['見つける力', '索敵'],
  stealth: ['隠れる力', '隠密'], range: ['航続', '航続'], airAttack: ['空戦', '空戦'], ground: ['対地', '対地'], naval: ['対艦', '対艦'], deck: ['載せる機の数', '艦載'],
  escort: ['護衛', '護衛'],
};
/** 割合で持っている型の数値 (0.2 = 20%) */
const VAR_PCT = new Set(['mountainBonus', 'orgHit', 'strHit', 'escort']);
const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.round(Math.abs(x) * 100) / 100}`;
const U_NAME = (k: string) => unitTypeByKey[k]?.name ?? k;
const bName = (b: string) => B_NAME[b] ?? F_NAME[b] ?? (buildingsTable as Record<string, { name?: string }>)[b]?.name ?? b;

/** 型の節の差のもと (右のパネルの見出し)。型でない節は undefined */
export const variantBase = (key: string) => {
  const b = TECH.get(key)?.variant?.base;
  return b ? U_NAME(b) : undefined;
};
export type Change = { text: string; short: string; bad?: boolean };
/** 節を研究すると変わること (数は techTable の値をそのまま。効き目は × 1000 の整数を % か数に戻すだけ)。
 *  札には short を 1〜2 行、右のパネルには text を全部 */
export function nodeChanges(key: string): Change[] {
  const t = TECH.get(key);
  if (!t) return [];
  const out: Change[] = [];
  if (t.unit) out.push({ text: `${U_NAME(t.unit)}を作れる`, short: `${U_NAME(t.unit)}を作れる` });
  if (t.variant) {
    for (const [k, v] of Object.entries(t.variant)) {
      if (k === 'base' || typeof v !== 'number' || !v) continue;
      const n = VAR_NAME[k] ?? [k, k];
      const val = VAR_PCT.has(k) ? `${signed(Math.round(v * 100))}%` : signed(v);
      out.push({ text: `${n[0]} ${val}`, short: `${n[1]} ${val}`, bad: v < 0 });
    }
  }
  for (const b of t.buildings) out.push({ text: `${bName(b)}を建てられる`, short: `${bName(b)}を建てられる` });
  for (const [k, v] of Object.entries(t.effect ?? {})) {
    if (FLAG_EFFECT[k]) {
      out.push({ text: FLAG_EFFECT[k], short: FLAG_EFFECT[k] });
      continue;
    }
    const plain = PLAIN_EFFECT.has(k);
    const x = plain ? v / 1000 : v / 10; // × 1000 (0.1 = +10% → 100)
    const s = `${EFFECT_NAME[k] ?? k} ${signed(x)}${plain ? '' : '%'}`;
    out.push({ text: s, short: s, bad: LOWER_GOOD.has(k) ? x > 0 : x < 0 });
  }
  if (t.wmd === 'weapon') out.push({ text: '灰燼弾を作れる', short: '灰燼弾を作れる' });
  if (t.wmd === 'heavy') out.push({ text: '灰燼弾 1 発を材料に天焼弾を作れる', short: '天焼弾を作れる' });
  if (!out.length) {
    // 効き目のない節 (木の根・前段の研究): 次に開く節
    const next = techTable.nodes.filter((x) => x.req.includes(key)).map((x) => x.name);
    if (next.length) out.push({ text: `効き目なし。次の研究に要る: ${next.join('・')}`, short: `次: ${next.join('・')}` });
  }
  return out;
}

/** 木の並べ方: 段 (深さ) と列 (枝)。本線は前の節の列を受けつぎ、枝は本線の右に 1 本ずつ */
type Place = { node: Node; depth: number; col: number };
function layout(nodes: Node[], trees: string[]): { places: Place[]; cols: number; depth: number; heads: { col: number; label: string; mine: boolean; fork: string }[] } {
  const places: Place[] = [];
  const heads: { col: number; label: string; mine: boolean; fork: string }[] = [];
  let offset = 0;
  let maxDepth = 0;
  for (const tree of trees) {
    const ns = nodes.filter((n) => n.tree === tree);
    if (!ns.length) continue;
    const by = new Map(ns.map((n) => [n.key, n]));
    const depthOf = new Map<string, number>();
    const dep = (n: Node): number => {
      const d0 = depthOf.get(n.key);
      if (d0 !== undefined) return d0;
      depthOf.set(n.key, 0);
      const d = n.req.filter((r) => by.has(r)).reduce((m, r) => Math.max(m, dep(by.get(r)!) + 1), 0);
      depthOf.set(n.key, d);
      return d;
    };
    ns.forEach(dep);
    const colOf = new Map<string, number>();
    const used = new Set<string>();
    const main = ns.filter((n) => !n.branch).sort((a, b) => depthOf.get(a.key)! - depthOf.get(b.key)!);
    let mainCols = 1;
    for (const n of main) {
      const d = depthOf.get(n.key)!;
      const parent = n.req.find((r) => colOf.has(r) && !by.get(r)?.branch);
      let c = parent ? colOf.get(parent)! : 0;
      while (used.has(`${d},${c}`)) c++;
      used.add(`${d},${c}`);
      colOf.set(n.key, c);
      mainCols = Math.max(mainCols, c + 1);
    }
    const branches: string[] = [];
    for (const n of ns) if (n.branch && !branches.includes(`${n.fork}/${n.branch}`)) branches.push(`${n.fork}/${n.branch}`);
    branches.forEach((b, k) => {
      const first = ns.filter((n) => `${n.fork}/${n.branch}` === b).sort((x, y) => depthOf.get(x.key)! - depthOf.get(y.key)!)[0];
      const [fork, branch] = b.split('/');
      heads.push({ col: offset + mainCols + k, label: BRANCH_LABEL[b] ?? `${first.name.replace(/\s*1\s*型?$|\s*1$/, '')}の道`, mine: first && fork ? viewBranch(nodes, fork) === branch : false, fork });
    });
    for (const n of ns) {
      const col = n.branch ? mainCols + branches.indexOf(`${n.fork}/${n.branch}`) : colOf.get(n.key)!;
      const d = depthOf.get(n.key)!;
      maxDepth = Math.max(maxDepth, d);
      places.push({ node: n, depth: d, col: offset + col });
    }
    if (trees.length > 1) heads.push({ col: offset, label: TREE_NAME[tree] ?? tree, mine: false, fork: '' });
    offset += mainCols + branches.length;
  }
  return { places, cols: offset, depth: maxDepth + 1, heads };
}
/** 分かれ道で自分が選んだ枝 (選んだ枝の節は penalty なし、ほかの枝は penalty あり) */
function viewBranch(nodes: Node[], fork: string): string | undefined {
  const ns = nodes.filter((n) => n.fork === fork && n.branch);
  if (!ns.some((n) => n.penalty)) return undefined;
  return ns.find((n) => !n.penalty)?.branch;
}

const STATE_TEXT: Record<Node['state'], string> = { done: '研究済み', active: '研究中', queued: '列で待つ', available: '研究できる', locked: '前の節が要る' };
const realHours = (days: number) => (days / 30).toFixed(days < 60 ? 1 : 0);

function nodeDef(n: Node): UnitDef | undefined {
  const t = TECH.get(n.key);
  const baseKey = n.unit ?? t?.variant?.base;
  const base = baseKey ? unitTypeByKey[baseKey] : undefined;
  if (!base) return undefined;
  if (!t?.variant || base.domain !== 'land') return t?.variant ? { ...base, name: n.name } : base;
  const d = { ...base, name: n.name } as UnitDef & Record<string, unknown>;
  for (const [k, v] of Object.entries(t.variant)) if (k !== 'base' && typeof v === 'number' && typeof d[k] === 'number') (d as Record<string, unknown>)[k] = (d[k] as number) + Math.round(v * 1000);
  return d;
}
/** 前の型 (同じ種類の、前の節) との差 */
function diffMods(n: Node): { label: string; value: string; bad?: boolean }[] {
  const t = TECH.get(n.key);
  if (!t?.variant) return [];
  const prev = t.req.map((r) => TECH.get(r)).find((p) => p && (p.unit === t.variant!.base || p.variant?.base === t.variant!.base));
  // 前の節がもとの部隊 (型でない) なら差は「変わること」と同じなので出さない
  if (!prev?.variant) return [];
  const pv = (prev?.variant ?? {}) as Record<string, number | string>;
  const out: { label: string; value: string; bad?: boolean }[] = [];
  for (const [k, v] of Object.entries(t.variant)) {
    if (k === 'base' || typeof v !== 'number') continue;
    const d = v - (typeof pv[k] === 'number' ? (pv[k] as number) : 0);
    if (!d) continue;
    out.push({ label: `${VAR_NAME[k]?.[0] ?? k} (${prev ? prev.name : 'もとの型'}との差)`, value: `${d > 0 ? '+' : ''}${Number.isInteger(d) ? d : d.toFixed(2)}`, bad: d < 0 });
  }
  return out;
}

type Props = {
  data?: ResearchData;
  narrow: boolean;
  onClose: () => void;
  onCommand: (cmd: { kind: 'research'; node: string; op?: 'add' | 'remove' | 'up' | 'down' | 'front' } | { kind: 'setResearchBudget'; money: number }) => void;
  onDesign: (node: string, alloc: Record<string, number>) => void;
  preview?: import('@game/sim').DesignPreview & { node: string };
  onDesignCommand: (cmd: { kind: 'designWeapon'; node: string; name: string; alloc: Record<string, number> } | { kind: 'deleteDesign'; id: number }) => void;
  labs?: { count: number; mul: number; nextMul: number };
  status?: string;
};

export function ResearchScreen({ data, narrow, onClose, onCommand, onDesign, preview, onDesignCommand, labs, status }: Props) {
  const view = data?.view;
  const [tab, setTab] = useState('armor');
  const [sel, setSel] = useState<string | undefined>(undefined);
  const [confirm, setConfirm] = useState<Node | undefined>(undefined);
  const [bureau, setBureau] = useState<string | undefined>(undefined);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [reveal, setReveal] = useState(false);
  const wasNewEra = useRef<boolean | undefined>(undefined);
  // 隠しの時代を開けた瞬間 (帯の下を暗く → 知らせ → タブが浮かぶ。約 3 秒)
  useEffect(() => {
    if (!view) return;
    if (wasNewEra.current === false && view.newEra) {
      setReveal(true);
      const t = window.setTimeout(() => setReveal(false), 3200);
      wasNewEra.current = true;
      return () => window.clearTimeout(t);
    }
    wasNewEra.current = view.newEra;
  }, [view]);
  const tabs = TABS.filter((t) => (t.key !== 'newEra' || view?.newEra) && (t.key !== 'nearFuture' || view?.nearFuture));
  const cur = tabs.find((t) => t.key === tab) ?? tabs[1];
  const nodes = useMemo(() => view?.nodes ?? [], [view]);
  // 分かれ道で選ばなかった枝は隠す (11/13 ユーザー「選ばなかった木も非表示にしよ」)。済んだ・列にある節は出す。「選ばなかった道も見る」で出せる
  const [showOther, setShowOther] = useState(false);
  const hiddenCount = useMemo(
    () => nodes.filter((n) => cur.trees.includes(n.tree) && n.fork && view?.branch[n.fork] && view.branch[n.fork] !== n.branch && (n.state === 'available' || n.state === 'locked')).length,
    [nodes, cur, view],
  );
  const shownNodes = useMemo(
    () => (showOther ? nodes : nodes.filter((n) => !(n.fork && view?.branch[n.fork] && view.branch[n.fork] !== n.branch && (n.state === 'available' || n.state === 'locked')))),
    [nodes, view, showOther],
  );
  const lay = useMemo(() => layout(shownNodes, cur.trees), [shownNodes, cur]);
  const horiz = !narrow; // PC: 段を左から右へ
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.key, n])), [nodes]);
  const selNode = sel ? byKey.get(sel) : undefined;
  const avail = (t: (typeof TABS)[number]) => nodes.filter((n) => t.trees.includes(n.tree) && n.state === 'available').length;

  // 札の大きさと間 (見た目部 12 章: PC 168×56、段 ×236。横向き 108×48、段 ×68・枝 ×116)。
  // 11/16: 札の下に「変わること」を 2 行 (PC 168×82・枝 ×100、横向き・縦向き 108×70・段 ×92)
  const W = horiz ? 168 : 108, H = horiz ? 82 : 70;
  const stepD = horiz ? 236 : 92, stepC = horiz ? 100 : 116;
  const changes = useMemo(() => new Map(lay.places.map((p) => [p.node.key, nodeChanges(p.node.key)])), [lay]);
  const pad = 16, headH = 22;
  const pos = (p: Place) => (horiz ? { x: pad + p.depth * stepD, y: pad + headH + p.col * stepC } : { x: pad + p.col * stepC, y: pad + headH + p.depth * stepD });
  const width = horiz ? pad * 2 + (lay.depth - 1) * stepD + W : pad * 2 + (lay.cols - 1) * stepC + W;
  const height = horiz ? pad * 2 + headH + (lay.cols - 1) * stepC + H : pad * 2 + headH + (lay.depth - 1) * stepD + H;
  const at = new Map(lay.places.map((p) => [p.node.key, p]));

  const start = (n: Node) => {
    // 枝を初めて始めるときは確かめる (この道を選ぶと、ほかの道は日数 2 倍)
    if (n.fork && n.branch && !view?.branch[n.fork] && !nodes.some((x) => x.fork === n.fork && x.branch !== n.branch && (x.state === 'queued' || x.state === 'active'))) {
      setConfirm(n);
      return;
    }
    onCommand({ kind: 'research', node: n.key, op: 'add' });
  };
  const queue = view?.queue ?? [];
  const budgetBase = view ? Math.max(0, view.points - Math.floor(view.budget / 50)) : 0;
  const budgetMax = Math.min(100000, budgetBase * 2 * 50);

  return (
    <div className={`research ${horiz ? 'pc' : 'land'}`} role="dialog" aria-label="研究">
      <header className="research-bar">
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
        <b className="research-title">研究</b>
        <nav className="research-tabs" role="tablist">
          {tabs.map((t) => {
            const a = avail(t);
            const url = TAB_ICON[t.key] ? unitIconByKey(TAB_ICON[t.key]) : undefined;
            return (
              <button key={t.key} role="tab" aria-selected={t === cur && bureau === undefined} className={`${t === cur && bureau === undefined ? 'on' : ''} ${t.key === 'newEra' || t.key === 'nearFuture' ? 'new-era' : ''}`} onClick={() => {
                setTab(t.key);
                setBureau(undefined);
              }}>
                {url && <i className="tab-icon" style={maskStyle(url, 'currentColor')} />}
                {t.name}
                {a > 0 && <span className="badge">{a}</span>}
              </button>
            );
          })}
          <button role="tab" aria-selected={bureau !== undefined} className={bureau !== undefined ? 'on' : ''} onClick={() => setBureau(bureau === undefined ? '' : undefined)}>
            設計局
          </button>
        </nav>
        <span className="research-pts num" title="研究点/日・研究の枠">
          {view ? `${view.points}/日・枠 ${Math.min(queue.length, view.slots)}/${view.slots}` : '…'}
        </span>
      </header>
      {!view ? (
        <p className="muted research-wait">研究の状態を待っている…</p>
      ) : bureau !== undefined ? (
        <DesignBureau
          nodes={nodes}
          designs={data!.designs}
          initial={bureau || undefined}
          preview={preview}
          onPreview={onDesign}
          onCommand={onDesignCommand}
          narrow={narrow}
          status={status}
        />
      ) : (
        <div className="research-body">
          <div className="research-tree">
            {(hiddenCount > 0 || showOther) && (
              <button className="small-btn tree-other" aria-pressed={showOther} onClick={() => setShowOther((v) => !v)}>
                {showOther ? '選ばなかった道を隠す' : `選ばなかった道も見る (${hiddenCount})`}
              </button>
            )}
            <div className="tree-canvas" style={{ width, height }}>
              <svg width={width} height={height} className="tree-lines" aria-hidden>
                {lay.places.flatMap((p) =>
                  p.node.req
                    .filter((r) => at.has(r))
                    .map((r) => {
                      const a = pos(at.get(r)!), b = pos(p);
                      const s = p.node.state;
                      const color = p.node.penalty ? '#3b4047' : s === 'done' ? 'var(--tree-done)' : s === 'locked' ? '#253040' : '#4a5666';
                      // 角は直角 (親の札の端 → 真ん中で曲がる → 子の札の端)
                      const d = horiz
                        ? `M${a.x + W},${a.y + H / 2} H${(a.x + W + b.x) / 2} V${b.y + H / 2} H${b.x}`
                        : `M${a.x + 17},${a.y + H} V${(a.y + H + b.y) / 2} H${b.x + 17} V${b.y}`;
                      return <path key={`${r}-${p.node.key}`} d={d} stroke={color} strokeWidth={2} fill="none" strokeDasharray={p.node.penalty ? '4 4' : undefined} />;
                    }),
                )}
                {/* 分かれ道の ◇ (枝の最初の節の前の節) */}
                {lay.places
                  .filter((p) => !p.node.branch && nodes.some((c) => c.branch && c.req.includes(p.node.key) && at.has(c.key)))
                  .map((p) => {
                    const a = pos(p);
                    const cx = horiz ? a.x + W + 14 : a.x + W + 10, cy = horiz ? a.y + H / 2 : a.y + H / 2;
                    return <path key={`f-${p.node.key}`} d={`M${cx},${cy - 6} L${cx + 6},${cy} L${cx},${cy + 6} L${cx - 6},${cy} Z`} fill="#0b0f14" stroke="var(--accent)" strokeWidth={1.5} />;
                  })}
              </svg>
              {lay.heads.map((h) => {
                const x = horiz ? 4 : pad + h.col * stepC;
                const y = horiz ? pad + headH + h.col * stepC - 18 : 4;
                return (
                  <span key={`${h.col}-${h.label}`} className={`tree-head ${h.mine ? 'mine' : ''}`} style={{ left: x, top: y }}>
                    {h.mine ? '◆ ' : ''}
                    {h.label}
                    {h.mine && <em> 自分の道</em>}
                  </span>
                );
              })}
              {lay.places.map((p) => {
                const n = p.node;
                const { x, y } = pos(p);
                const url = unitIconByKey(n.unit ?? TECH.get(n.key)?.variant?.base);
                const kind = n.tree === 'industry' ? 'ind' : n.tree === 'newEra' || n.tree === 'nearFuture' ? 'new' : 'wpn';
                const ch = changes.get(n.key) ?? [];
                return (
                  <button
                    key={n.key}
                    className={`tnode ${n.state} ${n.penalty ? 'penalty' : ''} ${kind} ${sel === n.key ? 'sel' : ''}`}
                    style={{ left: x, top: y, width: W, height: H }}
                    onClick={() => setSel(sel === n.key ? undefined : n.key)}
                    aria-pressed={sel === n.key}
                    title={ch.map((c) => c.text).join('\n') || undefined}
                  >
                    {START.has(n.key) && <span className="star" aria-label="初めから">★</span>}
                    <span className="tnode-icon">
                      {url ? <i style={maskStyle(url, 'currentColor')} /> : <b>{n.tier}</b>}
                      {n.state === 'active' && (
                        <svg viewBox="0 0 36 36" className="ring" aria-hidden>
                          <circle cx="18" cy="18" r="16" fill="none" stroke="#2a3240" strokeWidth="3" />
                          <circle cx="18" cy="18" r="16" fill="none" stroke="var(--accent)" strokeWidth="3" strokeDasharray={`${(n.permille / 1000) * 100.5} 100.5`} transform="rotate(-90 18 18)" />
                        </svg>
                      )}
                    </span>
                    <span className="tnode-text">
                      <span className="tnode-name">{n.name}</span>
                      <span className="tnode-sub">
                        {n.state === 'done'
                          ? '済'
                          : n.state === 'active'
                            ? n.daysLeft >= 0
                              ? `残り ${n.daysLeft} 日`
                              : '止まっている'
                            : n.state === 'locked'
                              ? `要: ${n.req.map((r) => byKey.get(r)?.name ?? TECH.get(r)?.name ?? r).filter((_, k) => byKey.get(n.req[k])?.state !== 'done')[0] ?? ''}`
                              : `${n.days} 日${n.state === 'queued' ? '・列' : ''}`}
                      </span>
                    </span>
                    {ch.length > 0 && (
                      <span className="tnode-eff">
                        {ch.map((c, i) => (
                          <span key={i} className={c.bad ? 'bad' : ''}>
                            {i > 0 ? '・' : ''}
                            {c.short}
                          </span>
                        ))}
                      </span>
                    )}
                    {n.penalty && <span className="x2">×2</span>}
                  </button>
                );
              })}
            </div>
          </div>
          {selNode && (
            <NodePanel
              n={selNode}
              byKey={byKey}
              queued={queue.indexOf(selNode.key)}
              slots={view.slots}
              designs={data!.designs.filter((d) => d.node === selNode.key).length}
              onStart={() => start(selNode)}
              onRemove={() => onCommand({ kind: 'research', node: selNode.key, op: 'remove' })}
              onFront={() => onCommand({ kind: 'research', node: selNode.key, op: 'front' })}
              onDesign={() => setBureau(selNode.key)}
              onClose={() => setSel(undefined)}
            />
          )}
        </div>
      )}
      {view && bureau === undefined && (
        <footer className="research-queue">
          <span className="rq-label small muted">
            列<br />
            {Math.min(queue.length, view.slots)}/{view.slots}
          </span>
          <div className="rq-items">
            {queue.map((k, i) => {
              const n = byKey.get(k);
              if (!n) return null;
              return (
                <button key={k} className={`rq-item ${i < view.slots ? 'run' : 'wait'} ${sel === k ? 'sel' : ''}`} onClick={() => { setSel(k); setTab(TABS.find((t) => t.trees.includes(n.tree))?.key ?? tab); }}>
                  <span className="rq-name">{n.name}</span>
                  <span className="num small">{i < view.slots ? (n.daysLeft >= 0 ? `${n.daysLeft} 日` : '止まる') : '待ち'}</span>
                  <span className="rq-bar"><span style={{ width: `${n.permille / 10}%` }} /></span>
                </button>
              );
            })}
            {Array.from({ length: Math.max(0, view.slots - queue.length) }, (_, i) => (
              <span key={`e${i}`} className="rq-item empty small muted">
                空き
              </span>
            ))}
          </div>
          <button className={`small-btn rq-budget ${budgetOpen ? 'on' : ''}`} onClick={() => setBudgetOpen((o) => !o)} aria-expanded={budgetOpen}>
            予算 <span className="num">{view.budget}</span>
          </button>
          {budgetOpen && (
            <div className="rq-pop">
              <p className="small">
                研究予算 <b className="num">{view.budget}</b> お金/日 (50 で研究点 1、基本の 2 倍 = {budgetMax} まで)
              </p>
              <input type="range" min={0} max={Math.max(50, budgetMax)} step={50} defaultValue={view.budget} aria-label="研究予算" onChange={(e) => onCommand({ kind: 'setResearchBudget', money: Number(e.target.value) })} />
              <p className="small muted">
                研究所 {labs?.count ?? 0} (研究の速さ ×{((view.labMul || 1000) / 1000).toFixed(2)}){labs ? `・次の 1 つ: ×${(labs.nextMul / 1000).toFixed(2)}` : ''}。1 日の進み {view.speed}
              </p>
            </div>
          )}
        </footer>
      )}
      {status && bureau === undefined && <p className="research-status small warn">{status}</p>}
      {view && bureau === undefined && !view.waiting && queue.slice(0, view.slots).some((k) => (byKey.get(k)?.daysLeft ?? 0) > 360) && (
        <p className="research-slow small">
          研究点が少ない (いま {view.points} 点/日)。研究所を建てるか研究予算を入れると速くなる{' '}
          <button className="small-btn" onClick={() => setBudgetOpen(true)}>
            研究予算へ
          </button>
        </p>
      )}
      {view?.waiting && bureau === undefined && <p className="research-wait-era small">全部を研究し終えた。新しい時代の兵器は、時代が来るのを待っている (時代を待つ)</p>}
      {confirm && (
        <div className="research-confirm" role="alertdialog" aria-label="枝を選ぶ">
          <div>
            <h3>「{confirm.name.replace(/\s*1\s*型?$/, '')}の道」を選びますか</h3>
            <p>この道を選ぶと、ほかの道は日数 2 倍になります。変えられません。</p>
            <div className="confirm-btns">
              <button className="small-btn" onClick={() => setConfirm(undefined)}>
                やめる
              </button>
              <button
                className="small-btn primary"
                onClick={() => {
                  onCommand({ kind: 'research', node: confirm.key, op: 'add' });
                  setConfirm(undefined);
                }}
              >
                選ぶ
              </button>
            </div>
          </div>
        </div>
      )}
      {reveal && (
        <div className="newera-reveal" aria-live="polite">
          <p>新時代の兵器の開発に到達</p>
        </div>
      )}
    </div>
  );
}

function NodePanel({ n, byKey, queued, slots, designs, onStart, onRemove, onFront, onDesign, onClose }: {
  n: Node; byKey: Map<string, Node>; queued: number; slots: number; designs: number;
  onStart: () => void; onRemove: () => void; onFront: () => void; onDesign: () => void; onClose: () => void;
}) {
  const def = nodeDef(n);
  const mods = diffMods(n);
  const need = n.req.filter((r) => byKey.get(r)?.state !== 'done');
  const changes = nodeChanges(n.key);
  const canDesign = n.state === 'done' && !!def && n.tree !== 'industry';
  return (
    <aside className="node-panel">
      <div className="np-head">
        <h3>{n.name}</h3>
        <span className={`chip ${n.state}`}>{STATE_TEXT[n.state]}</span>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </div>
      <p className="small muted">
        {TABS.find((x) => x.trees.includes(n.tree))?.name}
        {n.branch ? `・${n.penalty ? '選ばなかった道 (日数 ×2)' : '枝'}` : ''}・段 {n.tier}
      </p>
      <div className="np-body">
        {changes.length > 0 && (
          <section className="np-changes">
            <h4 className="small muted">
              研究すると変わること{n.state === 'done' ? ' (効いている)' : ''}
              {variantBase(n.key) ? ` — もとの${variantBase(n.key)}からの差` : ''}
            </h4>
            <ul className="np-eff small">
              {changes.map((c, i) => (
                <li key={i} className={c.bad ? 'bad' : ''}>
                  {c.text}
                </li>
              ))}
            </ul>
          </section>
        )}
        {def && <UnitStats def={def} mods={mods} />}
        <dl className="np-days small">
          <dt>日数</dt>
          <dd className="num">
            {n.days} 日 (現実 約 {realHours(n.days)} 時間){n.penalty ? ' ×2 込み' : ''}
          </dd>
          {n.state !== 'done' && n.permille > 0 && (
            <>
              <dt>進み</dt>
              <dd className="num">{Math.floor(n.permille / 10)}%{n.daysLeft >= 0 ? `・残り ${n.daysLeft} 日` : ''}</dd>
            </>
          )}
          {need.length > 0 && (
            <>
              <dt>要る節</dt>
              <dd>{need.map((r) => byKey.get(r)?.name ?? TECH.get(r)?.name ?? r).join('・')}</dd>
            </>
          )}
        </dl>
        {canDesign && <p className="small muted">この型を土台にした設計: {designs}</p>}
      </div>
      <div className="np-actions">
        {n.state === 'available' || (n.state === 'locked' && queued < 0) ? (
          <button className="primary big" onClick={onStart}>
            {n.state === 'locked' ? '列に足す (前の節のあと)' : '研究を始める'}
          </button>
        ) : n.state === 'queued' || n.state === 'active' ? (
          <div className="np-row">
            {queued >= slots && (
              <button className="small-btn" onClick={onFront}>
                先に
              </button>
            )}
            <button className="small-btn" onClick={onRemove}>
              列から外す
            </button>
          </div>
        ) : null}
        {canDesign && (
          <button className="small-btn" onClick={onDesign}>
            この型で設計する
          </button>
        )}
        {n.state !== 'done' && <p className="small muted">{queued >= 0 ? `列の ${queued + 1} 番め (前から ${slots} つが進む)` : `空いた枠で進む (前から ${slots} つ)`}</p>}
      </div>
    </aside>
  );
}
