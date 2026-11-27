// 空の道の中身 (11/16。地図の空港どうしの線を押したとき)。どこからどこへ・太さ・切れたわけ (空港・制空)。数は sim の airLanesView のまま
import type { CountryView, AirLaneMsg } from '../worker/protocol';
import { AIR_LANE_COLOR, laneState } from '../map/SeaLaneLayer';

type Props = { lane: AirLaneMsg; me: number; countries: CountryView[]; onClose: () => void };

/** 線の名札 (air:国:空港>空港。海の道の名札と重ならないように) */
export const airLaneKey = (l: { owner: number; from: number; to: number }) =>
  `air:${l.owner}:${l.from}>${l.to}`;

const STATE_TEXT = { ok: 'ふつう (長い破線)', thin: '細い (短い破線)', cut: '切れた (点線 ✕)' } as const;

export function AirLanePanel({ lane, me, countries, onClose }: Props) {
  const name = (id: number) => countries.find((c) => c.id === id)?.name ?? '—';
  const st = laneState(lane.strength);
  const mine = lane.owner === me;
  const color = `#${AIR_LANE_COLOR[st].toString(16).padStart(6, '0')}`;
  return (
    <section className="panel" aria-label="空の道">
      <header className="panel-head">
        <h2>空の道</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <p>
        {lane.fromName} → {lane.toName}
      </p>
      <p className="muted">
        {name(lane.owner)}の空港どうしの線・{lane.len} マス
      </p>
      <p>
        太さ <strong style={{ color }}>{Math.round(lane.strength / 10)}%</strong> — {STATE_TEXT[st]}
      </p>
      {mine && (
        <>
          {lane.broken ? <p>端の空港が壊れた・敵に取られたので使えない。</p> : null}
          {lane.control !== undefined && lane.control < 1000 ? (
            <p className="muted">
              両端の空域のいちばん低い制空 {lane.control} (500 未満で細る、300 未満で切れる)。
            </p>
          ) : null}
        </>
      )}
      <p className="muted">
        空港の 3 マスとも自国のままで、全部は壊れていなければ使える。運べる量は港の 1/4
        (海の道より細い)。両端の空港の空域で敵の制空が強いと、制空 500 未満で細り、300
        未満で切れる。切れると飛び地への空からの補給が止まる
        (同盟国・通行の許可の陸や海の道があればそちらで届く)。
      </p>
    </section>
  );
}
