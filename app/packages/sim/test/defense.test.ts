// 防衛の木 (11/13 S2-40、GAME_RULES 8 章「防衛の木」、STAGE2 S2-40 の済んだ形 (1)〜(7))。総合受付
import { describe, expect, it } from 'vitest';
import { stage2Tables, techTable } from '@game/data';
import {
  artyRangeAdd,
  canBuildFort,
  deserialize,
  enemyAirMul,
  fortFullHp,
  jobRate,
  newEraWaiting,
  nodeCost,
  nodeDays,
  orderBuildFort,
  researchDay,
  researchOf,
  serialize,
  stateHash,
  step,
  trenchDefAdd,
  type World,
} from '../src/index';
import { testWorld } from './helpers';

const FORT_ID = new Map(stage2Tables.forts.map((f) => [f.key, f.id]));
const done = (w: World, ...keys: string[]) => {
  const r = researchOf(w.countries[1]);
  for (const k of keys) if (!r.done.includes(k)) r.done.push(k);
};
/** 研究 key を 1 日で済ませる (進みを費用の 1 手前にしてから 1 日) */
function finish(w: World, key: string) {
  const c = w.countries[1];
  const r = researchOf(c);
  r.queue.unshift(key);
  r.progress[key] = nodeCost(w, c, key) - 1;
  researchDay(w, 1);
  expect(r.done).toContain(key);
}
/** 国 1 の首都のとなりの自国の平地 */
function ownHex(w: World): number {
  const hx = w.map.hex;
  for (let h = 0; h < hx.owner.length; h++)
    if (hx.owner[h] === 1 && hx.controller[h] === 1 && h !== w.countries[1].capital && !hx.fort[h] && !hx.building[h]) return h;
  throw new Error('no hex');
}

describe('防衛の木 S2-40', () => {
  it('木 defense に築城の 6 節が同じ key で入り、★ 野戦築城は初めから済み', () => {
    const tree = techTable.nodes.filter((n) => n.tree === 'defense').map((n) => n.key);
    for (const k of ['fieldworks', 'pillbox', 'wall', 'fortress', 'coastal', 'flak', 'mines', 'fortWorks', 'entrench', 'fortGuns', 'airWatch'])
      expect(tree).toContain(k);
    expect(techTable.nodes.some((n) => n.tree === 'fortification')).toBe(false);
    const w = testWorld();
    expect(researchOf(w.countries[1]).done).toContain('fieldworks');
  });

  it('(1) 前の保存 (築城を済ませた国) を読むと、同じ節が済みのまま・自分の道が最初に済ませた枝になる', () => {
    const w = testWorld();
    const r = researchOf(w.countries[1]);
    r.done = r.done.filter((k) => k !== 'fieldworks');
    r.done.push('pillbox', 'flak', 'wall'); // flak (空) を先に済ませた
    r.branch = {};
    const d = serialize(w);
    d.version = 4;
    const v = deserialize(d);
    const r2 = researchOf(v.countries[1]);
    expect(r2.done).toEqual(expect.arrayContaining(['pillbox', 'flak', 'wall', 'fieldworks']));
    expect(r2.branch.defense).toBe('air');
    // 両方済ませた国は両方済みのまま。これから始める城壁の道の節 (大要塞の改良) は 2 倍
    expect(nodeDays(v, v.countries[1], 'fortress')).toBe(2 * techTable.nodes.find((n) => n.key === 'fortress')!.days);
  });

  it('(2) 研究なしで今ある防御物が全部建てられる (研究の理由で断られない)', () => {
    const w = testWorld();
    const h = ownHex(w);
    w.countries[1].stock.money = 1e9;
    w.countries[1].stock.iron = 1e9;
    for (const f of stage2Tables.forts) {
      if (f.key === 'gate' || f.key === 'fortress' || f.key === 'coastal') continue; // 形・場所の決まりは別
      const r = canBuildFort(w, 1, h, f.key);
      expect(r.reason ?? '').not.toMatch(/研究/);
    }
  });

  it('(3) 城壁の道で防壁の耐久 1,500 → 1,875 (堅い守りと合わせて 2,025)、今ある防壁も同じ割合で上がる。選ばなかった枝は 2 倍', () => {
    const w = testWorld();
    const h = ownHex(w);
    const hx = w.map.hex;
    hx.fort[h] = FORT_ID.get('wall')!;
    hx.fortHp[h] = 15000;
    expect(fortFullHp(w, 1, 'wall')).toBe(15000);
    finish(w, 'pillbox');
    expect(hx.fortHp[h]).toBe(16500);
    finish(w, 'wall');
    expect(fortFullHp(w, 1, 'wall')).toBe(20250);
    expect(hx.fortHp[h]).toBe(20250);
    expect(researchOf(w.countries[1]).branch.defense).toBe('wall');
    const base = techTable.nodes.find((n) => n.key === 'entrench')!.days;
    expect(nodeDays(w, w.countries[1], 'entrench')).toBe(base * 2);
    // 大要塞の改良: 大要塞の費用 −20%
    const before = canBuildFort(w, 1, h, 'fortress').cost.money;
    done(w, 'fortress');
    expect(canBuildFort(w, 1, h, 'fortress').cost.money).toBe(Math.ceil(before * 0.8));
  });

  it('(4) 陣地の道で塹壕が 2 倍の速さで建ち、砲台が 3 マス先を撃つ。塹壕の受け止め +25%', () => {
    const w = testWorld();
    const h = ownHex(w);
    w.countries[1].stock.money = 1e9;
    expect(orderBuildFort(w, 1, h, 'trench')).toBeNull();
    const j = w.buildJobs.find((x) => x.hex === h)!;
    const r0 = jobRate(w, j);
    done(w, 'pillbox', 'entrench');
    expect(jobRate(w, j)).toBe(r0 * 2);
    expect(trenchDefAdd(w.countries[1], 'trench')).toBe(100);
    expect(artyRangeAdd(w.countries[1], 'artillery')).toBe(0);
    done(w, 'fortGuns');
    expect(artyRangeAdd(w.countries[1], 'artillery')).toBe(1);
  });

  it('(5) 空の守りの道で、自国の空での敵の戦略爆撃・地上支援が 0.8 倍', () => {
    const w = testWorld();
    expect(enemyAirMul(w.countries[1])).toBe(1000);
    done(w, 'pillbox', 'flak', 'airWatch');
    expect(enemyAirMul(w.countries[1])).toBe(800);
  });

  it('(6) 隠しの時代の開ける条件: 本線・海岸・自分の道の節 (選ばなかった枝は要らない)', () => {
    const w = testWorld();
    const r = researchOf(w.countries[1]);
    const others = techTable.nodes.filter((n) => !n.hidden && !(n.tree === 'defense' && n.fork)).map((n) => n.key);
    done(w, ...others);
    expect(newEraWaiting(w.countries[1])).toBe(false); // まだ道の節がない
    r.branch.defense = 'trench';
    done(w, 'entrench');
    expect(newEraWaiting(w.countries[1])).toBe(false);
    done(w, 'fortGuns');
    expect(newEraWaiting(w.countries[1])).toBe(true);
    // 日数の合計は前の築城の 6 節と同じ 27 か月
    const days = (k: string) => techTable.nodes.find((n) => n.key === k)!.days;
    const now = ['pillbox', 'fortWorks', 'coastal', 'mines', 'entrench', 'fortGuns'].reduce((a, k) => a + days(k), 0);
    expect(now).toBe(27 * 30);
  });

  it('(7) 同じ命令で同じ指紋・保存の版 5', () => {
    const a = testWorld();
    const b = testWorld();
    for (const w of [a, b]) {
      done(w, 'pillbox');
      for (let t = 0; t < 30; t++) step(w);
    }
    expect(stateHash(a)).toBe(stateHash(b));
    expect(serialize(a).version).toBe(5);
  });
});
