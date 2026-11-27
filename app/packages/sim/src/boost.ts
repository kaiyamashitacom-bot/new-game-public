// 最強のコードの倍率 (11/13 00:2x ユーザーの頼み)。読み込みの順で困らないよう、ほかのファイルを読まない
/**
 * 倍率 mul をかけた 1 日の進み (最強のコードの建設 ×1000・研究 ×1 億)。残り left を超えない。
 * 大きな数で桁があふれないよう、「残り ÷ 倍率 (切り上げ)」と比べて、届くなら残りをそのまま返す
 */
export function boosted(rate: number, left: number, mul: number | undefined): number {
  if (!mul || mul <= 1 || rate <= 0) return rate;
  if (left <= 0) return 0;
  return rate >= Math.ceil(left / mul) ? left : rate * mul;
}
