// 制海の区画の中身 (S6-01。「制海」の重ね表示で区画を押したとき)。数は sim の seaZonesView のまま
import type { SeaZoneView } from '@game/sim';

type Props = { zone: number; info?: SeaZoneView; onClose: () => void };

/** 「自分 42 点 / 相手 30 点 → 制海 400」の 1 行 (艦のパネルでも使う) */
export function seaLine(z: SeaZoneView | undefined): string {
  return z ? `自分 ${z.mine} 点 / 相手 ${z.theirs} 点 → 制海 ${z.control}` : '艦のいない海 → 制海 1000';
}

export function SeaControlCard({ zone, info, onClose }: Props) {
  return (
    <section className="panel" aria-label="制海">
      <header className="panel-head">
        <h2>制海 (区画 {zone})</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <p>
        <strong>{seaLine(info)}</strong>
      </p>
      <p className="muted small">
        海の力 = 艦 (戦艦 10・空母 8・重巡 6・軽巡 4・誘導弾駆逐艦 5・駆逐艦 3・潜水艦 2 (自分の側は半分)・掃海艇 1) × 兵力 %、
        任務の航空団 × 制空、沿岸砲台 2。同じ敵と戦う同盟国も足す。相手の 2 倍で 1000、同じ力で 0。
      </p>
      <p className="muted small">
        500 未満で海の道が細り (0 で切れる)、300 未満で上陸できず艦砲射撃も効かない。200 未満には部隊を載せた船団が入れない。
      </p>
    </section>
  );
}
