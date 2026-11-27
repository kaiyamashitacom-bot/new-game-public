// BGM (11/16 ユーザー「裏で BGM を流したい」→ 魔王魂「シャイニングスター」。カラオケ版と歌入り版を設定で切り替える)。
// 曲: 魔王魂 (作詞作曲 森田交一) https://maou.audio/14_shining_star/ 。CC BY 4.0、著作表記「BGM：魔王魂」が要る (設定とはじめの画面に出す)。
// 規約で「曲単品の再配布は NG」なので、ファイルへのリンクはどこにも出さない (ゲームの中で鳴らすだけ)。ファイル名に maoudamashii を入れる (規約のお願い)。
// ブラウザの決まりで、はじめて画面を押したあとから鳴る。画面を隠すと止め、戻ると続きから。ファイルがなければ何もしない。
import { getSettings, onSettings, type FeedbackSettings } from './sound';

/** 曲 (設定の bgmTrack)。はじめは歌なし */
export const BGM_TRACKS = [
  { key: 'inst', name: '歌なし', file: 'bgm/maoudamashii_inst_14_shining_star.mp3' },
  { key: 'vocal', name: '歌あり', file: 'bgm/maoudamashii_14_shining_star.mp3' },
] as const;
export function trackOf(key: string): (typeof BGM_TRACKS)[number] {
  return BGM_TRACKS.find((t) => t.key === key) ?? BGM_TRACKS[0];
}
export const BGM_CREDIT = 'BGM：魔王魂';
export const BGM_SITE = 'https://maou.audio/';
/** 音量 100 でもこの割合まで (効果音より前に出ない) */
const MAX = 0.6;

/** 設定の音量 (0〜100) → audio の volume (0〜MAX) */
export function bgmLevel(s: Pick<FeedbackSettings, 'bgm' | 'bgmVolume'>): number {
  return s.bgm ? Math.round((s.bgmVolume / 100) * MAX * 1000) / 1000 : 0;
}

let audio: HTMLAudioElement | undefined;
let unlocked = false;
let missing = false;
let track = '';

function apply(s: FeedbackSettings): void {
  if (!audio) return;
  const t = trackOf(s.bgmTrack);
  if (t.key !== track) {
    // 曲を替えた: はじめから
    track = t.key;
    missing = false;
    audio.pause();
    audio.src = t.file;
  }
  if (missing) return;
  const v = bgmLevel(s);
  audio.volume = v;
  if (v > 0 && unlocked && !document.hidden) void audio.play().catch(() => {});
  else audio.pause();
}

/** App から 1 回呼ぶ。戻り値で片付け */
export function installBgm(): () => void {
  if (typeof Audio === 'undefined') return () => {};
  audio = new Audio();
  track = '';
  audio.loop = true;
  audio.preload = 'none';
  audio.addEventListener('error', () => (missing = true)); // ファイルがまだ置かれていない
  apply(getSettings()); // 曲を選ぶだけ (押すまでは鳴らない)
  const start = () => {
    unlocked = true;
    apply(getSettings());
  };
  const vis = () => apply(getSettings());
  window.addEventListener('pointerdown', start, { once: true });
  window.addEventListener('keydown', start, { once: true });
  document.addEventListener('visibilitychange', vis);
  const off = onSettings(apply);
  return () => {
    off();
    window.removeEventListener('pointerdown', start);
    window.removeEventListener('keydown', start);
    document.removeEventListener('visibilitychange', vis);
    audio?.pause();
    audio = undefined;
  };
}
