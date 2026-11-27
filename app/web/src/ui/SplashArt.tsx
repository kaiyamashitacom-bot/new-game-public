// 起動時の絵 (はじめの画面の後ろに敷く)。形は splashScene.ts が作る。
// 動き: 嵐の帯の風の筋がゆっくり回り、ときどき稲妻が光る。端末の「動きを減らす」か、設定で演出を切ると止まる。
import { memo, useMemo, useSyncExternalStore } from 'react';
import { ART_H, ART_W, LINE, RING, buildScene, type Puff } from './splashScene';
import './splash.css';

const PORTRAIT = '(orientation: portrait)';
function subscribe(cb: () => void) {
  if (typeof matchMedia !== 'function') return () => {};
  const m = matchMedia(PORTRAIT);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
}
const isPortrait = () => typeof matchMedia === 'function' && matchMedia(PORTRAIT).matches;

// 雲: 影 → 体 → 明かり の順に、帯ぜんぶをまとめて重ねる (1 つずつ重ねると石の山に見えるので)
const CLOUD = { shade: '#141920', body: ['#1f2630', '#232b36', '#1c232c'], lit: '#323c49', rim: '#4b5461' };

function Clouds({ list }: { list: Puff[] }) {
  return (
    <>
      <g fill={CLOUD.shade}>
        {list.map((p, i) => (
          <ellipse key={i} cx={p.x} cy={p.y + p.r * 0.22} rx={p.r * 1.05} ry={p.r * 0.7} />
        ))}
      </g>
      {list.map((p, i) => (
        <ellipse key={i} cx={p.x} cy={p.y} rx={p.r * 0.95} ry={p.r * 0.68} fill={CLOUD.body[p.tone]} />
      ))}
      <g fill={CLOUD.lit}>
        {list.map((p, i) => (
          <ellipse key={i} cx={p.x - p.r * 0.18} cy={p.y - p.r * 0.3} rx={p.r * 0.62} ry={p.r * 0.36} />
        ))}
      </g>
      <g fill={CLOUD.rim} opacity="0.55">
        {list.map((p, i) =>
          p.tone === 0 ? (
            <ellipse key={i} cx={p.x - p.r * 0.25} cy={p.y - p.r * 0.48} rx={p.r * 0.32} ry={p.r * 0.14} />
          ) : null,
        )}
      </g>
    </>
  );
}

export const SplashArt = memo(function SplashArt({ still }: { still: boolean }) {
  const s = useMemo(() => buildScene(), []);
  const portrait = useSyncExternalStore(subscribe, isPortrait, () => false);
  // 縦の画面は環の所を真四角に切り出す。横は全部 (はみ出す所は切る)
  const viewBox = portrait ? `${RING.cx - 560} 50 1120 1120` : `0 0 ${ART_W} ${ART_H}`;
  const { cx, cy, k, r } = RING;
  return (
    <svg
      className={'sr-art' + (still ? ' sr-still' : '')}
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="sr-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#06090d" />
          <stop offset="0.19" stopColor="#121a24" />
          <stop offset="0.2" stopColor="#1b2b3b" />
          <stop offset="0.55" stopColor="#122030" />
          <stop offset="1" stopColor="#0a121a" />
        </linearGradient>
        <linearGradient id="sr-dawn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9b25a" stopOpacity="0" />
          <stop offset="0.75" stopColor="#d9b25a" stopOpacity="0.2" />
          <stop offset="1" stopColor="#d9b25a" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="sr-vig" cx="0.36" cy="0.54" r="0.75">
          <stop offset="0.45" stopColor="#0a0e13" stopOpacity="0" />
          <stop offset="1" stopColor="#0a0e13" stopOpacity="0.85" />
        </radialGradient>
        <linearGradient id="sr-foot" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0a0e13" stopOpacity="0" />
          <stop offset="1" stopColor="#0a0e13" stopOpacity="1" />
        </linearGradient>
      </defs>
      {/* 空と海 (縦の画面で上と下にはみ出してもよいように広めに) */}
      <rect x="-200" y="-100" width={ART_W + 400} height={ART_H + 300} fill="url(#sr-sky)" />
      <rect x="-200" y="120" width={ART_W + 400} height="82" fill="url(#sr-dawn)" />
      {s.stars.map((t, i) => (
        <circle key={i} cx={t.x} cy={t.y} r={t.r} fill="#c9d3dc" opacity={t.o} />
      ))}
      {/* 遠くの嵐 (水平線の雲) */}
      <path
        d="M-200 204 Q 40 168 260 196 T 700 188 T 1120 198 T 1500 186 T 1800 200 V 214 H -200 Z"
        fill="#111820"
      />
      {/* 嵐の帯の下の荒れた海と、環の内側の静かな海 */}
      <ellipse cx={cx} cy={cy} rx={r + 8} ry={(r + 8) * k} fill="none" stroke="#181c28" strokeWidth="96" />
      <ellipse cx={cx} cy={cy} rx={r - 40} ry={(r - 40) * k} fill="#15283a" />
      <Clouds list={s.puffsBack} />
      {/* 大陸: 海の浅い帯 → マス → 国境 → 前線 */}
      {s.shallows.map((h, i) => (
        <path key={i} d={h.d} fill={h.fill} />
      ))}
      {s.cells.map((c, i) => (
        <path key={i} d={c.d} fill={c.fill} stroke={c.fill} strokeWidth="0.6" />
      ))}
      <path
        d={s.borders}
        stroke={LINE.dark}
        strokeWidth="1.6"
        strokeLinecap="round"
        fill="none"
        opacity="0.8"
      />
      <path
        d={s.front}
        stroke={LINE.front}
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
        opacity="0.22"
        className="sr-front-glow"
      />
      <path d={s.front} stroke={LINE.front} strokeWidth="2.2" strokeLinecap="round" fill="none" />
      {s.mountains.map((m, i) => {
        const w = m.h * 0.75;
        return (
          <g key={i}>
            <path
              d={`M${m.x - w} ${m.y}L${m.x} ${m.y - m.h}L${m.x + w * 0.15} ${m.y}Z`}
              fill={m.high ? '#c9c4bc' : '#8f877b'}
            />
            <path
              d={`M${m.x} ${m.y - m.h}L${m.x + w} ${m.y}L${m.x + w * 0.15} ${m.y}Z`}
              fill={m.high ? '#7d7973' : '#4c463f'}
            />
            {m.high && (
              <path
                d={`M${m.x - w * 0.36} ${m.y - m.h * 0.52}L${m.x} ${m.y - m.h}L${m.x + w * 0.36} ${m.y - m.h * 0.52}L${m.x + w * 0.1} ${m.y - m.h * 0.6}L${m.x - w * 0.12} ${m.y - m.h * 0.48}Z`}
                fill="#eae6df"
              />
            )}
          </g>
        );
      })}
      {s.cities.map((c, i) => (
        <g key={i}>
          <circle cx={c.x} cy={c.y} r={c.big ? 9 : 5.5} fill="#e2b85a" opacity="0.16" />
          <circle cx={c.x} cy={c.y} r={c.big ? 2.8 : 1.8} fill="#ffe0a0" />
        </g>
      ))}
      {s.counters.map((c, i) => (
        <g key={i} transform={`translate(${c.x - 12} ${c.y - 22})`}>
          <line x1="12" y1="16" x2="12" y2="22" stroke={LINE.dark} strokeWidth="1.5" />
          <rect width="24" height="16" rx="3" fill={c.color} stroke={LINE.dark} strokeWidth="1.5" />
          <rect x="5" y="6.5" width="14" height="3" rx="1" fill="#11151a" opacity="0.75" />
        </g>
      ))}
      {/* 風の筋 (環にそって回る) */}
      <g transform={`translate(${cx} ${cy}) scale(1 ${k})`}>
        <g className="sr-spin">
          <circle
            r={r - 34}
            fill="none"
            stroke="#8d99a6"
            strokeOpacity="0.2"
            strokeWidth="2.4"
            strokeDasharray="46 90"
            vectorEffect="non-scaling-stroke"
          />
          <circle
            r={r + 52}
            fill="none"
            stroke="#8d99a6"
            strokeOpacity="0.16"
            strokeWidth="2"
            strokeDasharray="70 120"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>
      <Clouds list={s.puffsFront} />
      {s.bolts.map((b, i) => (
        <g key={i} className={'sr-bolt sr-bolt' + i}>
          <polyline
            points={b.points}
            fill="none"
            stroke="#e2b85a"
            strokeOpacity="0.35"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <polyline points={b.points} fill="none" stroke="#f6ecc9" strokeWidth="2.2" strokeLinejoin="round" />
        </g>
      ))}
      <rect x="-200" y="-100" width={ART_W + 400} height={ART_H + 300} fill="url(#sr-vig)" />
      <rect x="-200" y={ART_H - 170} width={ART_W + 400} height="320" fill="url(#sr-foot)" />
    </svg>
  );
});
