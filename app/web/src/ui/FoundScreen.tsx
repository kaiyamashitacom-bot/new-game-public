// 建国画面 (STAGE1 S1-13・STAGE2 S2-15)。手順: 首都の場所 → 国名 → 色 → 政治の仕組み → 首都の名前。
// 建国できるかどうか・付く領土・危なさ・もらえる部隊・自動で建つ物は sim の答えをそのまま出す (画面で条件を書き直さない)。
// 旗と指導者の顔 (見た目部 HANDOFF_UI 10 章) はこのあと足す。
import React, { useState } from 'react';
import { buildingsTable, found, unitTypeByKey } from '@game/data';
import type { FoundSpotLook } from '../worker/protocol';
import { GOV_NAME, govNote } from './ledger';
import { EMBLEMS, FACE_SLOTS, FLAG_SHAPES, Face, Flag, type FlagLook } from './FlagFace';

export type FoundingSite = { key: string; hex: number; name: string; danger?: string };
export type ColorChoice = { color: number; ok: boolean };
/** 選んだ場所の確かめ結果。undefined = まだ選んでいない */
export type SpotCheck = { hex: number; ok: boolean; reason?: string; look?: FoundSpotLook; territoryCount?: number } | undefined;

type Props = {
  sites: FoundingSite[];
  spot: SpotCheck;
  colors: ColorChoice[];
  onJump: (site: FoundingSite) => void;
  onFound: (v: { name: string; color: number; capitalName: string; gov: string; flag: FlagLook; leader: { name: string; face: number[] } }) => void;
  onCancel: () => void;
  /** 手持ちのはじめの持ち物の文 (sim / data から) */
  startingKit: string;
};

const STEPS = ['首都の場所', '国名', '国の色', '政治の仕組み', '旗', '指導者', '首都の名前'] as const;

/** ◀ 値 ▶ の 1 行 (0〜n−1 を回る) */
function Stepper({ label, value, n, onChange, children }: { label: string; value: number; n: number; onChange: (v: number) => void; children?: React.ReactNode }) {
  return (
    <div className="look-row">
      <span className="lbl">{label}</span>
      <button className="small-btn" aria-label={`${label}を前へ`} onClick={() => onChange((value + n - 1) % n)}>
        ◀
      </button>
      {children ?? <span className="num">{value + 1} / {n}</span>}
      <button className="small-btn" aria-label={`${label}を次へ`} onClick={() => onChange((value + 1) % n)}>
        ▶
      </button>
    </div>
  );
}

/** 危なさの色 (見た目部 8 章) */
const DANGER_COLOR = ['#77b779', '#8d99a6', '#e9b44c', '#e2603f'];
const DEPOSIT_NAME = ['', '鉄', '石炭', '石油', 'ゴム', 'アルミ'];
const BUILDING_NAME: Record<string, string> = Object.fromEntries(buildingsTable.buildings.map((b) => [b.key, b.name]));

/** 同じ物を数えて「歩兵 ×4・砲兵 ×1」の形に */
function countText(keys: string[], name: (k: string) => string): string {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].map(([k, n]) => `${name(k)} ×${n}`).join('・');
}

function SpotLook({ look, territoryCount }: { look: FoundSpotLook; territoryCount?: number }) {
  const deps = Object.entries(look.deposits)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([k, n]) => `${DEPOSIT_NAME[Number(k)] ?? k} ${n}`);
  return (
    <dl className="spot-look">
      <dt>危なさ</dt>
      <dd>
        <span className="danger-pill" style={{ background: DANGER_COLOR[look.danger.level] }}>
          {look.danger.name}
        </span>
      </dd>
      {territoryCount !== undefined && (
        <>
          <dt>付く領土</dt>
          <dd className="num">{territoryCount} マス</dd>
        </>
      )}
      <dt>部隊</dt>
      <dd>
        {look.divisions.length} 個{look.trenches ? `・塹壕 ${look.trenches}` : ''}
        <span className="muted small"> ({countText(look.divisions, (k) => (unitTypeByKey[k]?.name ?? k).replace(/師団|旅団/, ''))})</span>
      </dd>
      <dt>建つ物</dt>
      <dd className="small">{countText(look.buildings.map((b) => b.key), (k) => BUILDING_NAME[k] ?? k) || 'なし'}</dd>
      <dt>近くの資源</dt>
      <dd className="small">{deps.length ? deps.join('・') : 'なし'}</dd>
    </dl>
  );
}

export function FoundScreen({ sites, spot, colors, onJump, onFound, onCancel, startingKit }: Props) {
  const [step, setStep] = useState(0); // スマホは 1 手順ずつ。PC は全部並べる
  const [name, setName] = useState('');
  const [color, setColor] = useState<number | undefined>();
  const [capitalName, setCapitalName] = useState('');
  const [gov, setGov] = useState<string>(found.govs[0]);
  const [flag, setFlag] = useState<FlagLook>({ shape: 1, colors: [0, 4, 7], emblem: 0 });
  const [flagTouched, setFlagTouched] = useState(false);
  const editFlag = (f: FlagLook) => {
    setFlagTouched(true);
    setFlag(f);
  };
  const [leaderName, setLeaderName] = useState('');
  const [face, setFace] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const NC = found.colors.length;
  const colorIdx = (c: number | undefined) => (c === undefined ? -1 : found.colors.findIndex((h) => parseInt(h.slice(1), 16) === c));
  const [confirming, setConfirming] = useState(false);

  const nameOk = [...name.trim()].length >= 2 && [...name.trim()].length <= 20;
  const capOk = [...capitalName.trim()].length >= 2 && [...capitalName.trim()].length <= 12;
  const colorOk = color !== undefined && colors.some((c) => c.color === color && c.ok);
  const spotOk = !!spot?.ok;
  const govOk = found.govs.includes(gov);
  const leaderOk = [...leaderName.trim()].length >= found.leader.nameMin && [...leaderName.trim()].length <= found.leader.nameMax;
  const stepOk = [spotOk, nameOk, colorOk, govOk, true, leaderOk, capOk];
  const allOk = stepOk.every(Boolean);

  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  const usable = colors.filter((c) => c.ok);
  const taken = colors.filter((c) => !c.ok);
  /** 「次へ」が押せないときの理由 (手順ごと) */
  const why = [
    spot ? (spot.ok ? '' : '明るい所を選び直すと') : '地図の明るい所か、おすすめの場所を押すと',
    '国名を 2〜20 字で入れると',
    '色を 1 つ選ぶと',
    '',
    '',
    `指導者の名前を ${found.leader.nameMin}〜${found.leader.nameMax} 字で入れると`,
    '首都の名前を 2〜12 字で入れると',
  ];
  /** この手順まで飛べるか (前の手順が全部済んでいる) */
  const firstNg = stepOk.findIndex((x) => !x);
  const reachable = (k: number) => stepOk.slice(0, k).every(Boolean);

  return (
    <section className="panel found" aria-label="建国">
      <header className="panel-head">
        <h2>建国</h2>
        <button className="icon-btn" onClick={onCancel} aria-label="やめる">
          ×
        </button>
      </header>
      <nav className="stepbar" aria-label="建国の手順">
        {STEPS.map((t, k) => (
          <button
            key={t}
            className={k === step ? 'on' : stepOk[k] ? 'done' : ''}
            aria-current={k === step ? 'step' : undefined}
            aria-label={`${k + 1} ${t}${stepOk[k] ? ' (済み)' : ''}`}
            title={t}
            disabled={!reachable(k)}
            onClick={() => setStep(k)}
          >
            {k + 1}
          </button>
        ))}
        <span className="stepbar-name">{STEPS[step]}</span>
      </nav>
      <ol className="steps" data-step={step}>
        <li className={step === 0 ? 'cur' : ''}>
          <h3>
            <span className="step-no">1</span>
            {STEPS[0]}
          </h3>
          <p className="muted small">地図の明るい所ならどこでも首都にできる。押すと付く領土が薄く出る。</p>
          <p className="small site-head">おすすめの場所 (押すとそこへ飛ぶ)</p>
          <ul className="site-list" aria-label="おすすめの場所">
            {sites.map((s) => (
              <li key={s.key}>
                <button onClick={() => onJump(s)}>
                  <span className="star">★</span>
                  {s.name}
                  {s.danger && <span className={`danger d-${s.danger}`}>{s.danger}</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className={`spot ${spot ? (spot.ok ? 'ok' : 'ng') : ''}`} aria-live="polite">
            {!spot ? '場所をまだ選んでいない' : spot.ok ? 'ここに建国できる' : spot.reason}
          </p>
          {spot?.ok && spot.look && <SpotLook look={spot.look} territoryCount={spot.territoryCount} />}
        </li>
        <li className={step === 1 ? 'cur' : ''}>
          <h3>
            <span className="step-no">2</span>
            {STEPS[1]}
          </h3>
          <label className="field">
            <span>2〜20 字</span>
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} placeholder="例: エルデン共和国" />
          </label>
        </li>
        <li className={step === 2 ? 'cur' : ''}>
          <h3>
            <span className="step-no">3</span>
            {STEPS[2]}
          </h3>
          <p className={`spot ${colorOk ? 'ok' : ''}`} aria-live="polite">
            {colorOk && color !== undefined ? (
              <>
                <span className="mini-swatch on inline" style={{ background: hex(color) }} /> この色にする
              </>
            ) : (
              '色をまだ選んでいない (下の丸から 1 つ)'
            )}
          </p>
          <div className="swatches" role="radiogroup" aria-label="国の色">
            {usable.map((c) => (
              <button
                key={c.color}
                role="radio"
                aria-checked={color === c.color}
                aria-label={hex(c.color)}
                className={`swatch ${color === c.color ? 'on' : ''}`}
                style={{ background: hex(c.color) }}
                onClick={() => {
                  setColor(c.color);
                  // 旗の 1 色めは、旗をさわるまでは国の色についてくる (見た目部 10 章)
                  const k = colorIdx(c.color);
                  if (!flagTouched && k >= 0) setFlag((f) => ({ ...f, colors: [k, f.colors[1], f.colors[2]] }));
                }}
              />
            ))}
          </div>
          {colors.length === 0 && <p className="muted small">色を読み込み中…</p>}
          {taken.length > 0 && (
            <div className="taken-colors" aria-label={`使えない色 ${taken.length}`}>
              <span className="muted small">使えない (ほかの国と似すぎ) {taken.length}</span>
              <span className="taken-dots">
                {taken.map((c) => (
                  <i key={c.color} style={{ background: hex(c.color) }} />
                ))}
              </span>
            </div>
          )}
        </li>
        <li className={step === 3 ? 'cur' : ''}>
          <h3>
            <span className="step-no">4</span>
            {STEPS[3]}
          </h3>
          <div className="gov-list" role="radiogroup" aria-label="政治の仕組み">
            {found.govs.map((g) => (
              <button key={g} role="radio" aria-checked={gov === g} className={`gov ${gov === g ? 'on' : ''}`} onClick={() => setGov(g)}>
                <b>{GOV_NAME[g] ?? g}</b>
                <span className="muted small">{govNote(g)}</span>
              </button>
            ))}
          </div>
        </li>
        <li className={step === 4 ? 'cur' : ''}>
          <h3>
            <span className="step-no">5</span>
            {STEPS[4]}
          </h3>
          <div className="look-row">
            <Flag flag={flag} width={96} />
          </div>
          <Stepper label="形" value={flag.shape} n={FLAG_SHAPES} onChange={(v) => editFlag({ ...flag, shape: v })} />
          {[0, 1, 2].map((k) => (
            <Stepper key={k} label={`色 ${k + 1}`} value={flag.colors[k]} n={NC} onChange={(v) => editFlag({ ...flag, colors: flag.colors.map((c, j) => (j === k ? v : c)) })}>
              <span className="mini-swatch on" style={{ background: found.colors[flag.colors[k]] }} />
            </Stepper>
          ))}
          {colorIdx(color) >= 0 && (
            <button className="small-btn" onClick={() => editFlag({ ...flag, colors: [colorIdx(color), flag.colors[1], flag.colors[2]] })}>
              1 色めを国の色に
            </button>
          )}
          <Stepper label="紋章" value={flag.emblem} n={EMBLEMS} onChange={(v) => editFlag({ ...flag, emblem: v })} />
        </li>
        <li className={step === 5 ? 'cur' : ''}>
          <h3>
            <span className="step-no">6</span>
            {STEPS[5]}
          </h3>
          <div className="look-row">
            <Face face={face} size={96} />
          </div>
          {FACE_SLOTS.map((f, k) => (
            <Stepper key={f.name} label={f.name} value={face[k] % Math.max(1, f.count)} n={Math.max(1, f.count)} onChange={(v) => setFace(face.map((x, j) => (j === k ? v : x)))} />
          ))}
          <label className="field">
            <span>
              指導者の名前 {found.leader.nameMin}〜{found.leader.nameMax} 字
            </span>
            <input value={leaderName} maxLength={found.leader.nameMax} onChange={(e) => setLeaderName(e.target.value)} placeholder="例: アルノ・ベルク" />
          </label>
        </li>
        <li className={step === 6 ? 'cur' : ''}>
          <h3>
            <span className="step-no">7</span>
            {STEPS[6]}
          </h3>
          <label className="field">
            <span>2〜12 字</span>
            <input value={capitalName} maxLength={12} onChange={(e) => setCapitalName(e.target.value)} placeholder="例: ノイシュタット" />
          </label>
        </li>
      </ol>
      {!spot?.look && <p className="kit small">{startingKit}</p>}
      <div className="btn-row step-nav">
        {!stepOk[step] && why[step] && (
          <p className="step-why one small" aria-live="polite">
            {why[step]}{step < STEPS.length - 1 ? '次へ進める' : '建国できる'}
          </p>
        )}
        <button disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
          戻る
        </button>
        {step < STEPS.length - 1 ? (
          <button className="primary" disabled={!stepOk[step]} onClick={() => setStep((s) => s + 1)}>
            次へ
          </button>
        ) : (
          <button className="primary" disabled={!allOk} onClick={() => setConfirming(true)}>
            建国する
          </button>
        )}
      </div>
      {!allOk && why[firstNg] && <p className="step-why all small">{`${firstNg + 1}. ${STEPS[firstNg]}: ${why[firstNg]}`}建国できる</p>}
      <div className="btn-row step-all">
        <button className="primary" disabled={!allOk} onClick={() => setConfirming(true)}>
          建国する
        </button>
      </div>
      {confirming && color !== undefined && (
        <div className="confirm" role="dialog" aria-modal="true" aria-label="建国の確認">
          <p>
            <Flag flag={flag} width={36} /> {name.trim()} ({GOV_NAME[gov] ?? gov})、指導者 {leaderName.trim()}、首都 {capitalName.trim()}。この内容で建国を宣言する。
          </p>
          <div className="btn-row">
            <button onClick={() => setConfirming(false)}>戻る</button>
            <button className="primary" onClick={() => onFound({ name: name.trim(), color, capitalName: capitalName.trim(), gov, flag, leader: { name: leaderName.trim(), face } })}>
              建国を宣言する
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
