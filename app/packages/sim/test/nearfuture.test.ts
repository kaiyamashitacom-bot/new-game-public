// 新時代の木を約 4 倍に・隠しの「近未来」の木 (新時代の木を全部済ませた国だけ見える) (11/19 ユーザーの頼み)
import { describe, expect, it } from 'vitest';
import {
  TECH_NODES,
  cannotResearch,
  devCompleteResearch,
  nearFutureOpen,
  orderResearch,
  researchOf,
  researchView,
} from '../src/index';
import { testWorld } from './helpers';

const NEW_ERA = TECH_NODES.filter((n) => n.tree === 'newEra');
const FUTURE = TECH_NODES.filter((n) => n.tree === 'nearFuture');

describe('新時代の木と近未来の木', () => {
  it('新時代の木は 80 節ほど、近未来の木は隠しの節', () => {
    expect(NEW_ERA.length).toBeGreaterThanOrEqual(80);
    expect(FUTURE.length).toBeGreaterThanOrEqual(20);
    for (const n of FUTURE) {
      expect(n.future).toBe(true);
      expect(n.hidden).toBe(true);
      for (const q of n.req) expect(TECH_NODES.find((x) => x.key === q)!.tree).toBe('nearFuture');
    }
  });

  it('新時代を開けただけでは近未来は見えない。新時代の木を全部済ませると見え、記録に出る', () => {
    const w = testWorld();
    devCompleteResearch(w, 1, false); // 隠しでない節を全部 → 隠しの時代が開く
    const c = w.countries[1];
    const r = researchOf(c);
    expect(r.newEra).toBe(true);
    expect(nearFutureOpen(r)).toBe(false);
    expect(cannotResearch(c, 'quantum')).toBe('その研究はない');
    expect(orderResearch(w, 1, 'quantum', 'add')).toBe('その研究はない');
    let v = researchView(w, 1);
    expect(v.nearFuture).toBe(false);
    expect(v.nodes.some((n) => n.tree === 'nearFuture')).toBe(false);
    expect(v.nodes.some((n) => n.key === 'mbt5')).toBe(true);
    // 新時代の木を最後の 1 つを残して済ませる
    const last = NEW_ERA[NEW_ERA.length - 1].key;
    for (const n of NEW_ERA) if (n.key !== last && !r.done.includes(n.key)) r.done.push(n.key);
    expect(nearFutureOpen(r)).toBe(false);
    r.done.push(last);
    expect(nearFutureOpen(r)).toBe(true);
    expect(cannotResearch(c, 'quantum')).toBeNull();
    expect(orderResearch(w, 1, 'quantum', 'add')).toBeNull();
    v = researchView(w, 1);
    expect(v.nearFuture).toBe(true);
    expect(v.nodes.filter((n) => n.tree === 'nearFuture').length).toBe(FUTURE.length);
  });
});
