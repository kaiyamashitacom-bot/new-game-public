// 国と軍の小さな機能の画面の部品 (11/16 総合受付、ユーザーの一覧。sim は realm.ts):
// - NamesBox: 国名・首都名の変更 (帳簿の「政治」タブ)
// - PlaceBox: 自国の都市・町の名前・自分で遷都 (選んだマスのパネル)
// - DisbandBox: 部隊・艦・航空団の解散 (確かめのひと手間つき)
// - AutoModelRow: 生産の型の自動の切り替え (生産の列)
import { useEffect, useState } from 'react';
import { found, politicsTable } from '@game/data';

/** 名前の確かめ (sim と同じ: 前後の空白は除く。空・字数の外・改行はだめ)。よければ null */
export function nameProblem(raw: string, min: number, max: number): string | null {
  const v = raw.trim();
  const n = [...v].length;
  if (!n) return '名前が空';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return '使えない文字がある';
  if (n < min || n > max) return `${min}〜${max} 字`;
  return null;
}

/** 1 行の名前の欄と「変える」ボタン (今の名前と同じ・だめな名前なら押せない) */
function NameRow({ label, value, min, max, onSave }: { label: string; value: string; min: number; max: number; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const bad = nameProblem(v, min, max);
  const same = v.trim() === value;
  return (
    <div className="realm-name-row">
      <label>
        <span className="muted small">{label}</span>
        <input value={v} maxLength={max + 4} onChange={(e) => setV(e.target.value)} aria-label={label} />
      </label>
      <button className="small-btn" disabled={!!bad || same} onClick={() => onSave(v.trim())}>
        変える
      </button>
      {bad && !same && <span className="amber small">{bad}</span>}
    </div>
  );
}

/** 国名・首都名の変更 (renameCountry は色も送る決まりなので今の色のまま) */
export function NamesBox({ name, color, capitalName, onRenameCountry, onRenameCapital }: { name: string; color: number; capitalName: string; onRenameCountry: (name: string, color: number) => void; onRenameCapital: (name: string) => void }) {
  return (
    <div className="realm-names">
      <h3>国の名前</h3>
      <NameRow label="国名" value={name} min={found.nameMin} max={found.nameMax} onSave={(v) => onRenameCountry(v, color)} />
      <NameRow label="首都の名前" value={capitalName} min={found.capitalNameMin} max={found.capitalNameMax} onSave={onRenameCapital} />
    </div>
  );
}

const CM = politicsTable.capitalMove;

/** 自国の都市・町: 名前を付ける・変える、ここに遷都する (確かめつき) */
export function PlaceBox({ place, onName, onMove }: { place: { name: string; site: number; isCapital: boolean; moveBlock: string | null }; onName: (name: string) => void; onMove: () => void }) {
  const [ask, setAsk] = useState(false);
  if (place.isCapital) return <p className="muted small">首都の名前は 帳簿の「政治」で変える。</p>;
  return (
    <div className="realm-place">
      <NameRow label={place.site === 2 ? '都市の名前' : '町の名前'} value={place.name} min={found.capitalNameMin} max={found.capitalNameMax} onSave={onName} />
      {!ask ? (
        <div className="btn-row">
          <button disabled={!!place.moveBlock} onClick={() => setAsk(true)}>
            ここに遷都する
          </button>
        </div>
      ) : (
        <div className="confirm-inline" role="alertdialog" aria-label="遷都の確かめ">
          <p>{place.name}に遷都しますか。</p>
          <p className="warn small">
            安定度 {CM.stability}、{CM.chaosDays} 日のあいだ生産 {Math.round(CM.chaosProduction * 100)}%。遷都してから {CM.cooldownDays} 日は次の遷都ができない。
          </p>
          <div className="btn-row">
            <button onClick={() => setAsk(false)}>やめる</button>
            <button
              className="danger-btn"
              onClick={() => {
                onMove();
                setAsk(false);
              }}
            >
              遷都する
            </button>
          </div>
        </div>
      )}
      {place.moveBlock && <p className="muted small">遷都: {place.moveBlock}</p>}
    </div>
  );
}

/** 解散 (戦っている物は sim が理由つきで断る)。what = 部隊・艦・航空団、manpower = 戻る兵員 */
export function DisbandBox({ count, what, manpower, onDisband }: { count: number; what: string; manpower: number; onDisband: () => void }) {
  const [ask, setAsk] = useState(false);
  if (count <= 0) return null;
  return ask ? (
    <div className="confirm-inline" role="alertdialog" aria-label="解散の確かめ">
      <p>
        {what} {count} を解散しますか。
      </p>
      <p className="muted small">兵員 {manpower.toLocaleString()} が戻る (半分)。戦っている{what}は解散できない。元に戻せない。</p>
      <div className="btn-row">
        <button onClick={() => setAsk(false)}>やめる</button>
        <button
          className="danger-btn"
          onClick={() => {
            onDisband();
            setAsk(false);
          }}
        >
          解散する
        </button>
      </div>
    </div>
  ) : (
    <div className="btn-row">
      <button className="small-btn danger-btn" onClick={() => setAsk(true)}>
        {count > 1 ? `選んだ ${count} ${what === '艦' ? '隻' : what === '航空団' ? '団' : '部隊'}を解散…` : '解散…'}
      </button>
    </div>
  );
}

/** 生産の型の自動の切り替え (研究で新しい型ができたら、列の同じ種類の古い型を新しい型に) */
export function AutoModelRow({ on, onSet }: { on: boolean; onSet: (on: boolean) => void }) {
  return (
    <label className="realm-auto-model small">
      <input type="checkbox" checked={on} onChange={(e) => onSet(e.target.checked)} />
      新しい型ができたら、列の同じ種類の古い型を新しい型に切り替える
    </label>
  );
}
