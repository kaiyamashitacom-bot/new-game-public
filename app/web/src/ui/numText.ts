// 大きな数の書き方 (11/16 ユーザーの一覧「10000 → 1万、10000万 → 1億、10000億 → 1兆」)。
// お金・資源・人口など、画面に出る大きな数はここの bigNum でそろえる (ledger の shortNum・market の fmtMoney もこれを呼ぶ)。
// 形: 1 万より小さいと「9,876」。1 万からは単位をつけて上から 3 桁 (「1.23万」「12.3万」「123万」「1,234万」「1.23億」「1.23兆」)。
// 端は切り捨て (99,999,999 は「9,999万」で「10,000万」にはならない)。負は「−」(全角の引き算の印) を前に付ける。

const UNITS: readonly (readonly [number, string])[] = [
  [1_000_000_000_000, '兆'],
  [100_000_000, '億'],
  [10_000, '万'],
];

/** 単位で割った数を 3 桁で (10 より小さいと小数 2 桁、100 より小さいと 1 桁。末尾の 0 は落とす) */
function head(a: number, u: number): string {
  if (a < u * 10) return trim((Math.floor((a * 100) / u) / 100).toFixed(2));
  if (a < u * 100) return trim((Math.floor((a * 10) / u) / 10).toFixed(1));
  return Math.floor(a / u).toLocaleString('ja-JP');
}
const trim = (s: string) => s.replace(/\.?0+$/, '');

/** 大きな数 → 「1,234」「1.23万」「1.23億」「1.23兆」 */
export function bigNum(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const a = Math.round(Math.abs(n));
  const sign = n < 0 && a > 0 ? '−' : '';
  for (const [u, name] of UNITS) if (a >= u) return `${sign}${head(a, u)}${name}`;
  return `${sign}${a.toLocaleString('ja-JP')}`;
}

/** 増減の形: +450 / −30 / ±0 / +1.2万 */
export function signedNum(n: number): string {
  if (Math.round(n) === 0) return '±0';
  return (n > 0 ? '+' : '−') + bigNum(Math.abs(n));
}
