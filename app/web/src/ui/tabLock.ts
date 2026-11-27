// 同じ端末の 2 つめのタブで auto の保存を取り合わないための印 (検証部 18:2x の B)。
// Web Locks の 'kai-play' を持っているタブだけが遊べる (自動の保存をする)。2 つめのタブは「別のタブで遊んでいます」を出し、
// 「このタブで遊ぶ」で印を奪える (steal)。奪われたタブは止めて保存しない。Web Locks のない端末では何もしない (いつも遊べる)。

type Locks = { request: (name: string, opts: { ifAvailable?: boolean; steal?: boolean }, cb: (lock: unknown) => Promise<void>) => Promise<void> };
const locks = (): Locks | undefined => (typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: Locks }).locks : undefined);

let release: (() => void) | undefined;

/** 印を取る。取れたら true (onLost は奪われたとき 1 回)。steal = ほかのタブから奪う */
export function claimPlay(steal: boolean, onLost: () => void): Promise<boolean> {
  const L = locks();
  if (!L) return Promise.resolve(true);
  release?.();
  return new Promise((resolve) => {
    let got = false;
    L.request('kai-play', steal ? { steal: true } : { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return Promise.resolve();
      }
      got = true;
      resolve(true);
      // 持ちっぱなしにする (タブを閉じれば放す)
      return new Promise<void>((r) => (release = r));
    }).catch(() => {
      // 奪われた (AbortError)
      if (got) onLost();
      else resolve(false);
    });
  });
}
