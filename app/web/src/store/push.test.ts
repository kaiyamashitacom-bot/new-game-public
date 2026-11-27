// 通知 (Q9) の小さな決まり: 鍵の読み方・iPhone の見分け・種類の既定
import { describe, expect, it } from 'vitest';
import { PUSH_KINDS, keyBytes, pushSupport } from './push';

const nav = (ua: string, extra: Partial<Navigator> = {}) => ({ userAgent: ua, platform: 'iPhone', maxTouchPoints: 5, ...extra }) as unknown as Navigator;
const win = (o: { standalone?: boolean; secure?: boolean; push?: boolean }) =>
  ({
    matchMedia: () => ({ matches: !!o.standalone }),
    isSecureContext: o.secure ?? true,
    ...(o.push ? { PushManager: 1, Notification: 1 } : {}),
  }) as unknown as Window;

describe('通知', () => {
  it('base64url の鍵をバイトに', () => {
    expect([...keyBytes('AQID_w')]).toEqual([1, 2, 3, 255]);
  });

  it('iPhone はホーム画面から開いていなければ案内', () => {
    expect(pushSupport(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), win({ push: true }))).toBe('ios');
    expect(pushSupport(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', { serviceWorker: {} } as Partial<Navigator>), win({ standalone: true, push: true }))).toBe('ok');
    expect(pushSupport(nav('Mozilla/5.0 (Macintosh)', { platform: 'MacIntel', maxTouchPoints: 0, serviceWorker: {} } as Partial<Navigator>), win({ secure: false, push: true }))).toBe('insecure');
  });

  it('種類はサーバーの 3 つ (PROTOCOL 22 章)、既定はみな入', () => {
    expect(PUSH_KINDS.map((k) => k.key)).toEqual(['attacked', 'proposal', 'notice']);
    expect(PUSH_KINDS.every((k) => k.on)).toBe(true);
  });
});
