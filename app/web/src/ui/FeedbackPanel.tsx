// 音と演出の設定 (メニュー「外交・情報」→「音と演出」)。端末に覚える。はじめは 音 = 入・音量 30 (小さめ)・演出 = 入。
import { useEffect, useState } from 'react';
import {
  getSettings,
  onSettings,
  play,
  reducedMotion,
  setSettings,
  unlockAudio,
  type FeedbackSettings,
} from './sound';
import { Icon } from './Icon';
import { BGM_CREDIT, BGM_SITE, BGM_TRACKS } from './bgm';

export function useFeedbackSettings(): FeedbackSettings {
  const [s, setS] = useState(getSettings);
  useEffect(() => onSettings(setS), []);
  return s;
}

/** 設定の中身だけ (ほかの設定の画面にも入れられる) */
export function FeedbackSection() {
  const s = useFeedbackSettings();
  const reduced = reducedMotion();
  return (
    <section className="fb-sec" aria-label="音と演出">
      <label className="fb-row">
        <input type="checkbox" checked={s.sound} onChange={(e) => setSettings({ sound: e.target.checked })} />
        <span>効果音を鳴らす</span>
      </label>
      <label className="fb-row fb-vol">
        <span>音量</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={s.volume}
          disabled={!s.sound}
          aria-label="音量"
          onChange={(e) => setSettings({ volume: Number(e.target.value) })}
          onPointerUp={() => play('done')}
          onKeyUp={() => play('done')}
        />
        <span className="num fb-num">{s.volume}</span>
      </label>
      <div className="btn-row">
        <button
          disabled={!s.sound || s.volume <= 0}
          onClick={() => {
            unlockAudio();
            // 押した音 (tap) と重ならないよう、少しおいて鳴らす
            window.setTimeout(() => play('capture'), 120);
          }}
        >
          試しに鳴らす
        </button>
      </div>
      <label className="fb-row">
        <input
          type="checkbox"
          checked={s.effects}
          disabled={reduced}
          onChange={(e) => setSettings({ effects: e.target.checked })}
        />
        <span>演出を出す (戦いの始まり・占領・完成のときに光る)</span>
      </label>
      {reduced && <p className="muted small">端末の「動きを減らす」が入っているので、演出は出しません。</p>}
      <label className="fb-row">
        <input type="checkbox" checked={s.bgm} onChange={(e) => setSettings({ bgm: e.target.checked })} />
        <span>BGM を流す</span>
      </label>
      <label className="fb-row fb-vol">
        <span>BGM の音量</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={s.bgmVolume}
          disabled={!s.bgm}
          aria-label="BGM の音量"
          onChange={(e) => setSettings({ bgmVolume: Number(e.target.value) })}
        />
        <span className="num fb-num">{s.bgmVolume}</span>
      </label>
      <div className="seg" role="group" aria-label="BGM の曲">
        {BGM_TRACKS.map((t) => (
          <button
            key={t.key}
            className={s.bgmTrack === t.key ? 'on' : ''}
            aria-pressed={s.bgmTrack === t.key}
            disabled={!s.bgm}
            onClick={() => setSettings({ bgmTrack: t.key })}
          >
            {t.name}
          </button>
        ))}
      </div>
      <p className="muted small">
        BGM「シャイニングスター」:{' '}
        <a href={BGM_SITE} target="_blank" rel="noopener noreferrer">
          {BGM_CREDIT}
        </a>
      </p>
      <p className="muted small">音はこの端末だけの設定です。スマホが消音のときは鳴りません。</p>
    </section>
  );
}

export function FeedbackPanel({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fb-cover" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="fb-card" role="dialog" aria-label="音と演出">
        <header className="panel-head">
          <h2>
            <Icon name="sound" size={18} /> 音と演出
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </header>
        <FeedbackSection />
      </section>
    </div>
  );
}
