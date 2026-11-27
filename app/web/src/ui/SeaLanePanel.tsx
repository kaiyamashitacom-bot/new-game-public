// 海の道の中身 (11/16。地図の線を押したとき)。どこからどこへ・太さ・細らせている敵の艦・護衛。数は sim の seaLanesView のまま
import { unitDefs } from '@game/data';
import type { CountryView, SeaLaneMsg } from '../worker/protocol';
import { LANE_COLOR, laneState } from '../map/SeaLaneLayer';

type Props = { lane: SeaLaneMsg; me: number; countries: CountryView[]; onClose: () => void };

/** 線の名札 (国:港>港) */
export const laneKey = (l: { owner: number; from: number; to: number }) => `${l.owner}:${l.from}>${l.to}`;

const STATE_TEXT = { ok: 'ふつう (実線)', thin: '細い (破線)', cut: '切れた (点線 ✕)' } as const;

export function SeaLanePanel({ lane, me, countries, onClose }: Props) {
  const name = (id: number) => countries.find((c) => c.id === id)?.name ?? '—';
  const st = laneState(lane.strength);
  const trade = lane.partner !== lane.owner;
  const mine = lane.owner === me || lane.partner === me;
  // 細らせている艦: 国と種類ごとにまとめる
  const groups = new Map<string, number>();
  for (const t of lane.threats ?? []) {
    const k = `${name(t.country)}の${unitDefs.find((u) => u.key === t.unitKey)?.name ?? t.unitKey}`;
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  const color = `#${LANE_COLOR[st].toString(16).padStart(6, '0')}`;
  return (
    <section className="panel" aria-label="海の道">
      <header className="panel-head">
        <h2>海の道</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <p>
        {lane.fromName} → {lane.toName}
      </p>
      <p className="muted">
        {trade
          ? `貿易の線 (${name(lane.owner)} ⇄ ${name(lane.partner)})`
          : `${name(lane.owner)}の港どうしの線`}
        ・海 {lane.path.length} マス
      </p>
      <p>
        太さ <strong style={{ color }}>{Math.round(lane.strength / 10)}%</strong> — {STATE_TEXT[st]}
      </p>
      {mine && (
        <>
          {groups.size ? (
            <ul>
              {[...groups].map(([k, n]) => (
                <li key={k}>
                  {k}
                  {n > 1 ? ` ×${n}` : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">線の上に敵の艦はいない。</p>
          )}
          {lane.escorts ? (
            <p className="muted">護衛 (駆逐艦・輸送船団) {lane.escorts} 隻が敵の艦を打ち消している。</p>
          ) : null}
          {lane.control !== undefined && lane.control < 1000 ? (
            <p className="muted">通る海のいちばん低い制海 {lane.control} (500 未満で細る、0 で切れる)。</p>
          ) : null}
        </>
      )}
      <p className="muted">
        敵の軍艦 1 隻ごとに半分に細り、2 隻で切れる。自国の駆逐艦・輸送船団が線の上にいれば 1 隻ずつ打ち消す。通る海の制海が 500 を切ると細り、0 で切れる。
        {trade
          ? '切れると貿易の品が届かない (細いと届く量も減る)。'
          : '切れると港どうしの補給が止まり、島は飛び地にもどる。'}
      </p>
    </section>
  );
}
