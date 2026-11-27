// 軍隊の欄 (11/13 ユーザー「軍隊のらんをつくって」): 自国の陸の部隊の全部 (地図は見ている区画の部隊しか受け取らないので別に送る)。
// Worker とサーバー (views2b) が同じ形を作る。自分の国だけ。見るだけ (world を書きかえない)
import { rankOf, type World } from '@game/sim';

export type ArmyUnitView = {
  id: number;
  /** units.json の番号 */
  type: number;
  hex: number;
  /** 兵力・結束 0〜100000 */
  strength: number;
  org: number;
  order: 'idle' | 'move' | 'attack' | 'hold' | 'sea';
  target: number;
  /** 補給 (食料・燃料・弾薬のいちばん低いもの) 0〜1000 */
  supply: number;
  rank: number;
  regrouping: boolean;
  training: boolean;
  /** 戦場にいる (守る側のマス・攻めている先) */
  inBattle: boolean;
  /** 任せている (S2-36) 任務 */
  delegate?: string;
  /** 海の上 (輸送船団に積まれている) */
  atSea: boolean;
};

export function armyList(w: World, me: number): ArmyUnitView[] {
  const fight = new Set<number>();
  for (const b of w.battles) if (b.attacker === me || b.defender === me) fight.add(b.hex);
  const out: ArmyUnitView[] = [];
  for (const u of w.units.values()) {
    if (u.country !== me) continue;
    const o = u.order;
    const target = o.kind === 'move' || o.kind === 'attack' ? o.target : -1;
    out.push({
      id: u.id,
      type: u.type,
      hex: u.hex,
      strength: u.strength,
      org: u.org,
      order: (u.atSea ? 'sea' : o.kind) as ArmyUnitView['order'],
      target,
      supply: Math.min(u.supplyFood ?? 1000, u.supplyFuel ?? 1000, u.supplyAmmo ?? 1000),
      rank: rankOf(u.exp),
      regrouping: u.regroupUntil > w.tick,
      training: !!u.training,
      inBattle: fight.has(u.hex) || (o.kind === 'attack' && fight.has(o.target)),
      delegate: u.delegate?.kind,
      atSea: !!u.atSea,
    });
  }
  out.sort((a, b) => a.type - b.type || a.id - b.id);
  return out;
}
