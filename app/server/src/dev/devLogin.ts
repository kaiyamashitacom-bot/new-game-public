// 開発用のログイン (STAGE3 S3-05)。手元 (localhost) だけ。名前を入れるだけで入れる。合言葉・アカウントは作らない。
// このファイルは main.local.ts からだけ読む (公開の組み立てには入れない。試験 server/test/devlogin.test.ts で確かめる)。
import type { Auth, ConnInfo } from '../ports';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopback(addr: string): boolean {
  return LOOPBACK.has(addr);
}

/** 名前: 1〜16 文字、空白だけはだめ、制御文字なし */
export function cleanName(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.normalize('NFC').trim();
  if (!t || [...t].length > 16) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

/**
 * lan = true のときだけ、同じ家の LAN (192.168.x.x など、手元のアドレス) からも入れる (スマホで試す用)。
 * ふつうは localhost だけ
 */
export function devLogin(opts: { lan?: boolean } = {}): Auth {
  return {
    authenticate(hello, info: ConnInfo) {
      if (!isLoopback(info.remoteAddress) && !(opts.lan && isPrivateLan(info.remoteAddress)))
        return { reject: '開発用のログインは手元 (localhost) だけ' };
      const name = cleanName(hello.devName);
      if (!name) return { reject: '名前を 1〜16 文字で' };
      return { player: `dev:${name}` };
    },
  };
}

/** 家の中のアドレス (10/8・172.16/12・192.168/16・fe80::/10) */
export function isPrivateLan(addr: string): boolean {
  const a = addr.replace(/^::ffff:/, '');
  if (/^10\./.test(a) || /^192\.168\./.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return /^fe80:/i.test(a);
}
