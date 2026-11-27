// 効果音。音のファイルは使わず、ブラウザの中 (Web Audio) で短い音を作る。
// 設定 (入り切り・音量・演出) は端末に覚える (localStorage)。はじめは小さめ。
// 音は、はじめて画面を押したあとから鳴る (ブラウザの決まり)。

export type SoundKind = 'tap' | 'order' | 'battle' | 'capture' | 'done' | 'notice' | 'error';

export type FeedbackSettings = {
  /** 音を鳴らす */
  sound: boolean;
  /** 音量 0〜100 */
  volume: number;
  /** 演出 (光る・ふくらむ) を出す。端末の「動きを減らす」のときは、入れていても出さない */
  effects: boolean;
  /** BGM を流す (11/16。bgm.ts) */
  bgm: boolean;
  /** BGM の音量 0〜100 */
  bgmVolume: number;
  /** BGM の曲 (bgm.ts の BGM_TRACKS の key。11/16「切り替えれるように」) */
  bgmTrack: string;
};

const KEY = 'ng.feedback.v1';
export const DEFAULT_SETTINGS: FeedbackSettings = {
  sound: true,
  volume: 30,
  effects: true,
  bgm: true,
  bgmVolume: 25,
  bgmTrack: 'inst',
};

export function normalizeSettings(v: unknown): FeedbackSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<FeedbackSettings>;
  const pct = (x: unknown, d: number) =>
    typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x))) : d;
  return {
    sound: typeof o.sound === 'boolean' ? o.sound : DEFAULT_SETTINGS.sound,
    volume: pct(o.volume, DEFAULT_SETTINGS.volume),
    effects: typeof o.effects === 'boolean' ? o.effects : DEFAULT_SETTINGS.effects,
    bgm: typeof o.bgm === 'boolean' ? o.bgm : DEFAULT_SETTINGS.bgm,
    bgmVolume: pct(o.bgmVolume, DEFAULT_SETTINGS.bgmVolume),
    bgmTrack: o.bgmTrack === 'vocal' ? 'vocal' : DEFAULT_SETTINGS.bgmTrack,
  };
}

let settings: FeedbackSettings = DEFAULT_SETTINGS;
const listeners = new Set<(s: FeedbackSettings) => void>();
try {
  settings = normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
} catch {
  settings = DEFAULT_SETTINGS;
}

export function getSettings(): FeedbackSettings {
  return settings;
}
export function setSettings(patch: Partial<FeedbackSettings>): void {
  settings = normalizeSettings({ ...settings, ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 覚えられない端末 (個人用の窓など) では、この回だけ効く
  }
  for (const l of listeners) l(settings);
}
export function onSettings(l: (s: FeedbackSettings) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** 端末の「動きを減らす」 */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
/** 演出を出してよいか */
export function effectsOn(): boolean {
  return settings.effects && !reducedMotion();
}

// ---------------------------------------------------------------- 音を作る

type Tone = {
  /** はじまりの高さ (Hz) と終わりの高さ */
  f: number;
  f2?: number;
  /** 始まる時 (秒) と長さ (秒) */
  at?: number;
  dur: number;
  type?: OscillatorType;
  /** 大きさ 0〜1 (音量の設定を掛ける前) */
  gain: number;
};

/** 音ごとの中身と、続けて鳴らさない間 (ms)。早送りで同じ音が重ならないように */
export const SOUNDS: Record<
  SoundKind,
  { tones: Tone[]; noise?: { dur: number; gain: number; cutoff: number }; gapMs: number }
> = {
  tap: { tones: [{ f: 880, f2: 660, dur: 0.045, type: 'triangle', gain: 0.22 }], gapMs: 40 },
  order: {
    tones: [
      { f: 420, dur: 0.06, type: 'square', gain: 0.14 },
      { f: 630, at: 0.07, dur: 0.08, type: 'square', gain: 0.14 },
    ],
    gapMs: 120,
  },
  battle: {
    tones: [{ f: 110, f2: 55, dur: 0.28, type: 'sine', gain: 0.5 }],
    noise: { dur: 0.22, gain: 0.25, cutoff: 500 },
    gapMs: 1500,
  },
  capture: {
    tones: [
      { f: 392, dur: 0.1, type: 'triangle', gain: 0.3 },
      { f: 523, at: 0.1, dur: 0.1, type: 'triangle', gain: 0.3 },
      { f: 784, at: 0.2, dur: 0.22, type: 'triangle', gain: 0.3 },
    ],
    gapMs: 1500,
  },
  done: {
    tones: [
      { f: 659, dur: 0.11, type: 'sine', gain: 0.32 },
      { f: 988, at: 0.11, dur: 0.24, type: 'sine', gain: 0.32 },
    ],
    gapMs: 800,
  },
  notice: {
    tones: [
      { f: 740, dur: 0.09, type: 'sine', gain: 0.3 },
      { f: 740, at: 0.16, dur: 0.12, type: 'sine', gain: 0.3 },
    ],
    gapMs: 1500,
  },
  error: { tones: [{ f: 196, f2: 147, dur: 0.16, type: 'sawtooth', gain: 0.16 }], gapMs: 300 },
};

let ctx: AudioContext | undefined;
let master: GainNode | undefined;
const lastAt: Partial<Record<SoundKind, number>> = {};

function ensure(): AudioContext | undefined {
  if (ctx) return ctx;
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return undefined;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.connect(ctx.destination);
  } catch {
    ctx = undefined;
  }
  return ctx;
}

/** はじめて押したときに音の用意をする (それまでは鳴らせない) */
export function unlockAudio(): void {
  const c = ensure();
  if (c && c.state === 'suspended') void c.resume();
}

/** いま鳴らしてよいか (設定・間) を決めるだけ。試験からも使う */
export function shouldPlay(kind: SoundKind, now: number, s: FeedbackSettings = settings): boolean {
  if (!s.sound || s.volume <= 0) return false;
  const prev = lastAt[kind];
  if (prev !== undefined && now - prev < SOUNDS[kind].gapMs) return false;
  return true;
}

export function play(kind: SoundKind): void {
  const now = performance.now();
  if (!shouldPlay(kind, now)) return;
  if (!ctx || !master || ctx.state !== 'running') return; // まだ押していない
  lastAt[kind] = now;
  const def = SOUNDS[kind];
  const t0 = ctx.currentTime + 0.005;
  // 音量 30 で 0.3 × 0.5 = 0.15。耳に強くならないよう全体を半分にしている
  master.gain.value = (settings.volume / 100) * 0.5;
  for (const tone of def.tones) {
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    const at = t0 + (tone.at ?? 0);
    o.type = tone.type ?? 'sine';
    o.frequency.setValueAtTime(tone.f, at);
    if (tone.f2) o.frequency.exponentialRampToValueAtTime(tone.f2, at + tone.dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(tone.gain, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + tone.dur);
    o.connect(g).connect(master);
    o.start(at);
    o.stop(at + tone.dur + 0.02);
  }
  if (def.noise) {
    const n = Math.floor(ctx.sampleRate * def.noise.dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ctx.createBufferSource(),
      f = ctx.createBiquadFilter(),
      g = ctx.createGain();
    src.buffer = buf;
    f.type = 'lowpass';
    f.frequency.value = def.noise.cutoff;
    g.gain.value = def.noise.gain;
    src.connect(f).connect(g).connect(master);
    src.start(t0);
  }
}

/** ボタンを押した音と、音の用意を画面全体に付ける */
export function installButtonSound(): () => void {
  const onDown = () => unlockAudio();
  const onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement | null)?.closest?.(
      'button, [role="menuitem"], [role="tab"]',
    ) as HTMLButtonElement | null;
    if (el && !el.disabled) play('tap');
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onDown, true);
  document.addEventListener('click', onClick);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onDown, true);
    document.removeEventListener('click', onClick);
  };
}
