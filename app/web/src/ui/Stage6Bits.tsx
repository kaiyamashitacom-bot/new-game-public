// 段階 6 の外交と軍事の画面の部品 (design/STAGE6_DIPLO_MILITARY.md、sim は stage6.ts):
// - Stage6Nation: 外交の画面の国の欄に「最後通牒・奇襲・従属国・合同・独立」
// - ResistCard: 帳簿の上の「最後の総動員 (総抵抗)」(増えるもの・代償の 2 列、2 回たしかめる)
// - ProtectorateBox: 自国の町・都市のマスから「保護国をつくる」
import { useState } from 'react';
import { mobilizeTable, ultimatumTable, vassalTable } from '@game/data';
import type { Stage6View } from '@game/sim';
import type { UiCommand } from '../worker/protocol';
import { GOV_NAME } from './ledger';
import { clauseText, leftText } from './diplo';

type Send = (cmd: UiCommand, text: string) => void;
const M = mobilizeTable;
/** 総抵抗の増えるもの・代償 (10 章の決まり: 何が増えて何を失うかだけを書く) */
const RESIST_TEXT = {
  gain: [
    `兵員の上限 +${Math.round(M.manpowerCap * 100)}%・すぐに兵員 + 上限の ${Math.round(M.manpowerNow * 100)}%`,
    `自国の土地で守る部隊の守り +${Math.round(M.defense * 100)}%`,
    `郷土守備旅団: 都市ごとに 1・町 ${M.guardPerTowns} つごとに 1 (自国の土地から出られない)`,
    `軍需工場 +${Math.round(M.arms * 100)}%`,
  ],
  cost: [
    `お金の入り ${Math.round(M.tax * 100)}%・研究 ${Math.round(M.research * 100)}%`,
    `安定度 ${M.stabPerDay}/日 (${M.days} 日で ${Math.round(M.stabPerDay * M.days)})`,
    `人口 ${(M.popPerDay * 100).toFixed(2)}%/日 (終わったあと少しずつ戻る)`,
    `終わったあと ${M.afterDays} 日 生産 ${Math.round(M.afterProd * 100)}%・途中でやめると安定度 ${M.cancelStab}`,
  ],
};
const cmd = (x: Record<string, unknown>) => x as unknown as UiCommand;
const WHY: Record<string, string> = { protectorate: '保護国', puppet: '傀儡国', friend: '仲の良い国' };

/** 2 回たしかめるボタン (1 回目で確かめの字、2 回目で実行) */
function Confirm2({
  label,
  ask,
  again,
  onGo,
  danger,
  disabled,
  title,
}: {
  label: string;
  ask: string;
  again: string;
  onGo: () => void;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  const [step, setStep] = useState(0);
  if (step === 0)
    return (
      <button
        className={`small-btn ${danger ? 'danger-btn' : ''}`}
        disabled={disabled}
        title={title}
        onClick={() => setStep(1)}
      >
        {label}
      </button>
    );
  return (
    <div className="confirm-inline" role="alertdialog" aria-label={label}>
      <p className="small">{step === 1 ? ask : again}</p>
      <div className="btn-row">
        <button onClick={() => setStep(0)}>やめる</button>
        <button
          className={danger ? 'danger-btn' : 'primary'}
          onClick={() => {
            if (step === 1) setStep(2);
            else {
              setStep(0);
              onGo();
            }
          }}
        >
          {step === 1 ? 'つづける' : label}
        </button>
      </div>
    </div>
  );
}

/** 最後通牒の形 (要求を選ぶ。重さはおよその数、断る理由は sim が返す) */
function UltimatumForm({
  to,
  human,
  send,
  name,
}: {
  to: number;
  human: boolean;
  send: Send;
  name: (id: number) => string;
}) {
  const [open, setOpen] = useState(false);
  const [border, setBorder] = useState(10);
  const [pay, setPay] = useState(0);
  const [days, setDays] = useState(14);
  if (!open)
    return (
      <button
        className="small-btn"
        onClick={() => setOpen(true)}
        title="要求を突きつけ、断られたら猶予なしで宣戦する"
      >
        最後通牒…
      </button>
    );
  const weight = border + Math.ceil(pay / 1000);
  const over = weight > ultimatumTable.maxWeight;
  return (
    <div className="s6-box">
      <b className="small">{name(to)}への最後通牒</b>
      <label className="small">
        国境のマス
        <input
          type="number"
          min={0}
          max={ultimatumTable.maxHexes}
          value={border}
          onChange={(e) =>
            setBorder(Math.max(0, Math.min(ultimatumTable.maxHexes, Number(e.target.value) || 0)))
          }
        />
        マス (首都は入らない・都市は 1 つまで)
      </label>
      <label className="small">
        お金を 1 回
        <input
          type="number"
          min={0}
          step={1000}
          value={pay}
          onChange={(e) => setPay(Math.max(0, Number(e.target.value) || 0))}
        />
      </label>
      {!human && (
        <label className="small">
          期限
          <input
            type="number"
            min={ultimatumTable.aiDays[0]}
            max={ultimatumTable.aiDays[1]}
            value={days}
            onChange={(e) => setDays(Number(e.target.value) || 7)}
          />{' '}
          日
        </label>
      )}
      <div className="s6-bar small">
        <span className={over ? 'ng' : ''}>
          重さ 約 {weight} / {ultimatumTable.maxWeight}
        </span>
        <span className="muted">{human ? `期限 ${ultimatumTable.humanDays} 日 (人の国)` : ''}</span>
      </div>
      <p className="small muted">
        突きつけた日に関係 {ultimatumTable.relation}・緊張度 +{ultimatumTable.tension}
        。断られるか期限が切れると、猶予なしで戦争になる。
      </p>
      <div className="btn-row">
        <button onClick={() => setOpen(false)}>やめる</button>
        <button
          className="danger-btn"
          disabled={over || (!border && !pay)}
          onClick={() => {
            const clauses = pay > 0 ? [{ kind: 'payment', payer: to, res: 'money', amount: pay * 1000 }] : [];
            send(
              cmd({ kind: 'ultimatum', to, clauses, borderHexes: border, ...(human ? {} : { days }) }),
              `${name(to)}に最後通牒を突きつけた`,
            );
            setOpen(false);
          }}
        >
          突きつける
        </button>
      </div>
    </div>
  );
}

/** 外交の画面の国の欄 (段階 6) */
export function Stage6Nation({
  s6,
  me,
  them,
  atWar,
  human,
  tick,
  msPerTick,
  name,
  send,
}: {
  s6: Stage6View;
  me: number;
  them: number;
  atWar: boolean;
  human: boolean;
  tick: number;
  msPerTick: number;
  name: (id: number) => string;
  send: Send;
}) {
  const [gov, setGov] = useState('democracy');
  const ults = s6.ultimatums.filter((u) => u.from === them || u.to === them);
  const vassal = s6.vassals.find((v) => v.id === them);
  const isOverlord = s6.overlord?.of === them;
  const merges = s6.merges.filter((x) => x.from === them || x.to === them);
  const ask = s6.indepAsks.includes(them);
  const mergeWhy = s6.mergeBlock[them];
  const demands = (u: Stage6View['ultimatums'][number]) =>
    [
      ...u.clauses.map((c) =>
        clauseText(c as unknown as Record<string, unknown> & { kind: string }, [u.from, u.to], name),
      ),
      ...(u.dropAlliance !== undefined ? ['同盟を解く'] : []),
      ...(u.leaveCouncil ? ['協約会議を抜ける'] : []),
    ].join(' / ');
  return (
    <div className="s6-nation">
      {ults.map((u) =>
        u.to === me ? (
          <div key={u.id} className="s6-box s6-red">
            <b className="small">{name(u.from)}からの最後通牒</b>
            <p className="small">{demands(u)}</p>
            <p className="small muted">
              重さ {u.weight}・期限 {leftText(u.expires - tick, msPerTick)}。飲むと 1 年の不戦 (安定度{' '}
              {ultimatumTable.acceptStab})、断ると戦争になる
            </p>
            <div className="btn-row">
              <button
                className="danger-btn"
                onClick={() =>
                  send(cmd({ kind: 'answerUltimatum', id: u.id, accept: false }), '最後通牒を断った')
                }
              >
                断る
              </button>
              <button
                className="primary"
                onClick={() =>
                  send(cmd({ kind: 'answerUltimatum', id: u.id, accept: true }), '最後通牒を飲んだ')
                }
              >
                飲む
              </button>
            </div>
          </div>
        ) : (
          <div key={u.id} className="dp-tr">
            <span>
              最後通牒を突きつけ中 <span className="dp-cl">{demands(u)}</span>
            </span>
            <span className="small muted">期限 {leftText(u.expires - tick, msPerTick)}</span>
            <span className="dp-acts">
              <button
                className="small-btn"
                onClick={() => send(cmd({ kind: 'withdrawUltimatum', id: u.id }), '最後通牒を取り下げた')}
                title={`安定度 ${ultimatumTable.withdrawStab}`}
              >
                取り下げる
              </button>
            </span>
          </div>
        ),
      )}
      {vassal && (
        <div className="s6-box">
          <b className="small">自分の{vassal.kind === 'puppet' ? '傀儡国' : '保護国'}</b>
          <p className="small muted">
            関係 {vassal.rel}
            {vassal.unrest !== undefined ? `・独立の気運 ${vassal.unrest}` : ''}・毎日 お金の入りの{' '}
            {Math.round(
              (vassal.kind === 'puppet' ? vassalTable.puppet.tribute : vassalTable.protectorate.tribute) *
                100,
            )}
            %
            {vassal.kind === 'puppet'
              ? `・資源の ${Math.round(vassalTable.puppet.resourceShare * 100)}%`
              : ''}
            が届く
          </p>
          <div className="btn-row wrap">
            <button
              className="small-btn"
              onClick={() =>
                send(
                  cmd({
                    kind: 'vassalOrder',
                    vassal: them,
                    order: 'production',
                    unitType: 'infantry',
                    count: 2,
                  }),
                  '歩兵 2 の生産を頼んだ',
                )
              }
              title={`関係 ${vassalTable.protectorate.askRel}`}
            >
              歩兵 2 の生産を頼む
            </button>
            {vassal.kind === 'puppet' && (
              <>
                <select value={gov} onChange={(e) => setGov(e.target.value)} aria-label="命じる政治">
                  {Object.entries(GOV_NAME).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button
                  className="small-btn"
                  onClick={() =>
                    send(cmd({ kind: 'vassalOrder', vassal: them, order: 'gov', gov }), '政変を命じた')
                  }
                >
                  政変を命じる
                </button>
              </>
            )}
            <Confirm2
              label="独立させる"
              ask={`${name(them)}を独立させますか。`}
              again="もう一度押すと独立させます (元に戻せない)。"
              onGo={() => send(cmd({ kind: 'releaseVassal', vassal: them }), `${name(them)}を独立させた`)}
            />
          </div>
        </div>
      )}
      {isOverlord && s6.overlord && (
        <div className="s6-box">
          <b className="small">{name(them)}は自分の本国</b>
          <p className="small muted">
            {s6.overlord.kind === 'puppet' ? '傀儡国' : '保護国'}・関係 {s6.overlord.rel}
            {s6.overlord.unrest !== undefined ? `・独立の気運 ${s6.overlord.unrest} / 100` : ''}
            。自分では宣戦できない (本国の戦争に入る)
          </p>
          {s6.overlord.kind === 'puppet' && (
            <Confirm2
              danger
              label="独立を宣言する"
              disabled={(s6.overlord.unrest ?? 0) < 100}
              title="独立の気運が 100 になると使える"
              ask="独立を宣言すると、本国と戦争になります。"
              again="もう一度押すと宣言します。"
              onGo={() => send(cmd({ kind: 'declareIndependence' }), '独立を宣言した')}
            />
          )}
        </div>
      )}
      {ask && (
        <div className="s6-box s6-red">
          <b className="small">{name(them)}が独立を求めている</b>
          <div className="btn-row">
            <button
              onClick={() =>
                send(cmd({ kind: 'answerIndependence', puppet: them, accept: false }), '独立の求めを退けた')
              }
            >
              退ける (気運 {vassalTable.puppet.negotiateBack} へ)
            </button>
            <button
              className="primary"
              onClick={() =>
                send(cmd({ kind: 'answerIndependence', puppet: them, accept: true }), '独立を認めた')
              }
            >
              認める
            </button>
          </div>
        </div>
      )}
      {merges.map((x) => (
        <div key={x.id} className={`s6-box ${x.to === me && x.state === 'proposal' ? 's6-red' : ''}`}>
          <b className="small">
            合同 ({WHY[x.why] ?? x.why}): {name(x.to)}が{name(x.from)}に入る
          </b>
          <p className="small muted">
            {x.state === 'proposal'
              ? '答え待ち'
              : `準備中・合同の日まで ${leftText(x.ready - tick, msPerTick)} (戦争中は止まる)`}
          </p>
          <div className="btn-row">
            {x.to === me && x.state === 'proposal' && (
              <>
                <button
                  onClick={() => send(cmd({ kind: 'answerMerge', id: x.id, accept: false }), '合同を断った')}
                >
                  断る
                </button>
                <Confirm2
                  danger
                  label="受ける"
                  ask="受けると 90 日後に、この国のマス・部隊・お金・資源が全部相手の国のものになり、この国はなくなります。"
                  again="本当に受けますか。もう一度押すと受けます。"
                  onGo={() => send(cmd({ kind: 'answerMerge', id: x.id, accept: true }), '合同を受けた')}
                />
              </>
            )}
            <button
              className="small-btn"
              onClick={() => send(cmd({ kind: 'cancelMerge', id: x.id }), '合同を取りやめた')}
              title={`準備中の取りやめは関係 ${vassalTable.merge.cancelRelation}`}
            >
              取りやめる
            </button>
          </div>
        </div>
      ))}
      <div className="btn-row wrap s6-acts">
        {!atWar && !isOverlord && !vassal && (
          <UltimatumForm to={them} human={human} send={send} name={name} />
        )}
        {!merges.length && (
          <Confirm2
            label="合同を申し入れる"
            disabled={!!mergeWhy}
            title={mergeWhy ?? ''}
            ask={`${name(them)}にこちらへの合同を申し入れますか (同意があれば 90 日の準備のあと、ひとつの国になる)。`}
            again="もう一度押すと申し入れます。"
            onGo={() => send(cmd({ kind: 'proposeMerge', target: them }), `${name(them)}に合同を申し入れた`)}
          />
        )}
        {!atWar && !isOverlord && !vassal && (
          <Confirm2
            danger
            label="奇襲"
            disabled={!!s6.surpriseBlock}
            title={s6.surpriseBlock ?? '宣戦と同時に攻める'}
            ask={`${name(them)}を奇襲しますか。${human ? '人の国へは 3 日の猶予が残る。' : '猶予なし。'}3 日のあいだ攻め +20%。`}
            again="全部の国と関係 −20・緊張度 +5・安定度が下がります。もう一度押すと奇襲します。"
            onGo={() =>
              send(cmd({ kind: 'declareWar', target: them, surprise: true }), `${name(them)}を奇襲した`)
            }
          />
        )}
      </div>
      {mergeWhy && !merges.length && <p className="small muted">合同: {mergeWhy}</p>}
    </div>
  );
}

/** 帳簿の上の「最後の総動員 (総抵抗)」 */
export function ResistCard({
  resist,
  onCmd,
}: {
  resist?: { active?: number; can: string | null; after?: number };
  onCmd: (c: UiCommand) => void;
}) {
  if (!resist) return null;
  if (resist.active !== undefined)
    return (
      <div className="s6-box s6-resist">
        <b className="small">最後の総動員 (総抵抗) — 残り {resist.active} 日</b>
        <p className="small muted">{RESIST_TEXT.cost.join('・')}</p>
        <Confirm2
          label="総抵抗をやめる"
          ask={`途中でやめると安定度 ${mobilizeTable.cancelStab}。`}
          again="もう一度押すとやめます。"
          onGo={() => onCmd(cmd({ kind: 'totalResistance', on: false }))}
        />
      </div>
    );
  if (resist.can !== null)
    return resist.after ? (
      <p className="small muted s6-after">総動員のあとの立て直し: 残り {resist.after} 日 (生産 −20%)</p>
    ) : null;
  return (
    <div className="s6-box s6-resist">
      <b className="small">最後の総動員 (総抵抗) が使えます</b>
      <p className="small">国の全部の力を守りに回します。経済・安定度・人口に重い代償があります。</p>
      <div className="s6-two small">
        <div>
          <b>増えるもの</b>
          <ul>
            {RESIST_TEXT.gain.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div>
          <b>代償</b>
          <ul>
            {RESIST_TEXT.cost.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </div>
      <Confirm2
        danger
        label="総抵抗を始める"
        ask={`${mobilizeTable.days} 日 (講和まで) 続きます。1 つの戦争に 1 回だけ。`}
        again="もう一度押すと始めます。"
        onGo={() => onCmd(cmd({ kind: 'totalResistance', on: true }))}
      />
    </div>
  );
}

/** 自国の町・都市のマスから保護国をつくる (sim が広がり順にマスを選ぶ) */
export function ProtectorateBox({ hex, onCmd }: { hex: number; onCmd: (c: UiCommand) => void }) {
  const P = vassalTable.protectorate;
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(40);
  const [name, setName] = useState('');
  const [gov, setGov] = useState('democracy');
  if (!open)
    return (
      <div className="btn-row">
        <button
          className="small-btn"
          onClick={() => setOpen(true)}
          title="自分の領土を切り離して、従属国 (コンピューターの国) をつくる"
        >
          保護国をつくる…
        </button>
      </div>
    );
  return (
    <div className="s6-box">
      <b className="small">この町・都市を中心に保護国をつくる</b>
      <label className="small">
        国名{' '}
        <input
          value={name}
          maxLength={24}
          onChange={(e) => setName(e.target.value)}
          placeholder="例: 南方公国"
        />
      </label>
      <label className="small">
        大きさ{' '}
        <input
          type="number"
          min={P.cutMin}
          max={300}
          value={size}
          onChange={(e) => setSize(Math.max(P.cutMin, Number(e.target.value) || P.cutMin))}
        />{' '}
        マス (自国の領土の 3 分の 1 まで・首都は入らない)
      </label>
      <label className="small">
        政治
        <select value={gov} onChange={(e) => setGov(e.target.value)}>
          {Object.entries(GOV_NAME).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <p className="small muted">
        お金 {P.cost.toLocaleString()}・{P.days} 日で生まれる。毎日 お金の入りの {Math.round(P.tribute * 100)}
        % が届き、自分が宣戦すると一緒に戦争に入る。戦争中・安定度 {P.minStability} 未満・領土 {P.minHexes}{' '}
        マス未満ではつくれない。
      </p>
      <div className="btn-row">
        <button onClick={() => setOpen(false)}>やめる</button>
        <button
          className="primary"
          disabled={!name.trim()}
          onClick={() => {
            onCmd(cmd({ kind: 'makeProtectorate', from: hex, size, name: name.trim(), gov }));
            setOpen(false);
          }}
        >
          つくる
        </button>
      </div>
    </div>
  );
}
