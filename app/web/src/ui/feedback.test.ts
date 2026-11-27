import { describe, expect, it } from 'vitest';
import { newBattles, reactionOf } from './feedback';
import { DEFAULT_SETTINGS, normalizeSettings, shouldPlay, SOUNDS } from './sound';
import type { BattleView } from '../worker/protocol';

const ME = 7;
const log = (kind: string, countries: number[], hex = 100) => ({ kind, countries, hex });

describe('出来事 → 演出と音 (reactionOf)', () => {
  it('都市の占領: 誰の物でも輪は出す。音は自分に関わる物だけ', () => {
    expect(reactionOf(log('cityCaptured', [3, 4]), ME)).toEqual({
      fx: 'capture',
      sound: undefined,
      pulse: undefined,
    });
    expect(reactionOf(log('cityCaptured', [ME, 4]), ME)).toMatchObject({ fx: 'capture', sound: 'capture' });
    expect(reactionOf(log('cityCaptured', [3, ME]), ME)).toMatchObject({ fx: 'capture', sound: 'capture' });
  });
  it('建物の完成・研究の完了は自分の国だけ', () => {
    expect(reactionOf(log('built', [ME]), ME)).toMatchObject({ fx: 'built', sound: 'done', pulse: 'home' });
    expect(reactionOf(log('built', [3]), ME)).toEqual({});
    expect(reactionOf(log('research', [ME], -1), ME)).toMatchObject({ sound: 'done', toast: 'research' });
    expect(reactionOf(log('research', [3], -1), ME)).toEqual({});
  });
  it('数の多い記録 (降伏・補充) には何も出さない', () => {
    expect(reactionOf(log('surrender', [ME, 3]), ME)).toEqual({});
    expect(reactionOf(log('reinforce', [ME]), ME)).toEqual({});
  });
  it('宣戦は自分に関わるときだけ知らせる。自分が出した申し入れには鳴らさない', () => {
    expect(reactionOf(log('war', [3, ME], -1), ME)).toMatchObject({ sound: 'notice', toast: 'mil' });
    expect(reactionOf(log('war', [3, 4], -1), ME)).toEqual({});
    expect(reactionOf(log('peaceOffer', [3, ME], -1), ME)).toMatchObject({ sound: 'notice' });
    expect(reactionOf(log('peaceOffer', [ME, 3], -1), ME)).toEqual({});
  });
  it('遊ぶ国がない (見ているだけ) ときは音を鳴らさない', () => {
    expect(reactionOf(log('built', [1]), 0)).toEqual({});
    expect(reactionOf(log('cityCaptured', [1, 2]), 0).sound).toBeUndefined();
  });
});

describe('新しく始まった戦い (newBattles)', () => {
  const b = (id: number): BattleView => ({
    id,
    hex: id * 10,
    attacker: 1,
    defender: 2,
    amphibious: false,
    startTick: 0,
  });
  it('はじめの一覧 (読み込みのすぐあと) では何も出さない', () => {
    expect(newBattles([b(1), b(2)], undefined)).toEqual([]);
  });
  it('前に見た番号にない戦いだけ返す', () => {
    expect(newBattles([b(1), b(2), b(3)], new Set([1, 2])).map((x) => x.id)).toEqual([3]);
    expect(newBattles([b(1)], new Set([1, 2]))).toEqual([]);
  });
});

describe('音の設定', () => {
  it('はじめは 音 = 入・小さめの音量・演出 = 入', () => {
    expect(DEFAULT_SETTINGS.sound).toBe(true);
    expect(DEFAULT_SETTINGS.volume).toBeLessThanOrEqual(40);
    expect(DEFAULT_SETTINGS.effects).toBe(true);
  });
  it('こわれた設定は はじめの値に直す。音量は 0〜100 に収める', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ sound: 'yes', volume: 'loud' })).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ volume: 250 }).volume).toBe(100);
    expect(normalizeSettings({ volume: -5 }).volume).toBe(0);
    expect(normalizeSettings({ sound: false, effects: false })).toMatchObject({
      sound: false,
      effects: false,
    });
  });
  it('切ってあるとき・音量 0 のときは鳴らさない', () => {
    expect(shouldPlay('error', 1e9, { ...DEFAULT_SETTINGS, sound: false })).toBe(false);
    expect(shouldPlay('error', 1e9, { ...DEFAULT_SETTINGS, volume: 0 })).toBe(false);
    expect(shouldPlay('error', 1e9, DEFAULT_SETTINGS)).toBe(true);
  });
  it('どの音も 1 秒より短く、大きさは 0.5 以下', () => {
    for (const def of Object.values(SOUNDS)) {
      for (const t of def.tones) {
        expect((t.at ?? 0) + t.dur).toBeLessThan(1);
        expect(t.gain).toBeLessThanOrEqual(0.5);
      }
    }
  });
});

describe('BGM (11/16)', () => {
  it('はじめは入・音量 25。前の版の設定 (bgm なし) は入として読む。音量は 0〜100 に丸めて、audio の volume は 0.6 まで', async () => {
    const { normalizeSettings } = await import('./sound');
    const { bgmLevel } = await import('./bgm');
    const old = normalizeSettings({ sound: true, volume: 30, effects: true });
    expect(old.bgm).toBe(true);
    expect(old.bgmVolume).toBe(25);
    expect(normalizeSettings({ bgmVolume: 150 }).bgmVolume).toBe(100);
    expect(normalizeSettings({ bgmVolume: -3, bgm: false }).bgm).toBe(false);
    expect(bgmLevel({ bgm: true, bgmVolume: 100 })).toBe(0.6);
    expect(bgmLevel({ bgm: true, bgmVolume: 25 })).toBe(0.15);
    expect(bgmLevel({ bgm: false, bgmVolume: 100 })).toBe(0);
    // 曲: はじめは歌なし、知らない key も歌なし
    expect(old.bgmTrack).toBe('inst');
    expect(normalizeSettings({ bgmTrack: 'vocal' }).bgmTrack).toBe('vocal');
    expect(normalizeSettings({ bgmTrack: 'x' }).bgmTrack).toBe('inst');
  });
});
