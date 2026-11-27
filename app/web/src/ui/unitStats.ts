// 部隊の種類ごとの数値 (GAME_RULES 5 章、data/units.json)。部隊のパネル・生産・研究の木で同じ形で見比べる。
// 数は表の値 (×1000 の整数) を読みやすく丸めるだけ。式は sim にある。
import type { UnitDef } from '@game/data';

export type StatRow = { key: string; label: string; value: string; hint: string };

const f1 = (milli: number) => (milli / 1000).toFixed(milli % 1000 === 0 ? 0 : 1);

/** 種類の数値の並び (いつも同じ順。見比べやすいように) */
export function statRows(d: UnitDef): StatRow[] {
  return [
    { key: 'speed', label: '速さ', value: `${f1(d.speed)} マス/日`, hint: '平地を道なしで進む速さ' },
    { key: 'soft', label: '軽攻', value: f1(d.soft), hint: '歩兵など柔らかい相手への打撃' },
    { key: 'hard', label: '重攻', value: f1(d.hard), hint: '戦車など硬い相手への打撃' },
    { key: 'defense', label: '防御', value: f1(d.defense), hint: '守るときに受け止める力' },
    { key: 'breakthrough', label: '突破', value: f1(d.breakthrough), hint: '攻めるときに受け止める力' },
    { key: 'armor', label: '装甲', value: f1(d.armor), hint: '相手の貫通がこれより低いと打撃が減る' },
    { key: 'piercing', label: '貫通', value: f1(d.piercing), hint: '相手の装甲を破る力' },
    { key: 'hardness', label: '硬さ', value: `${Math.round(d.hardness / 10)}%`, hint: '相手の重攻で撃たれる割合' },
    { key: 'width', label: '幅', value: String(d.width), hint: '戦場で占める幅' },
  ];
}

/** 種類の短い特徴 (表の値から。なければ空) */
export function traits(d: UnitDef): string[] {
  const t: string[] = [];
  if (d.vehicle) t.push('車両 (燃料を使う・攻めで地形の差を受けにくい)');
  if (d.mountainBonus > 0) t.push(`山・丘で攻守 +${Math.round(d.mountainBonus / 10)}%・山を速く歩く`);
  return t;
}

/** はやさ (マス/日 ×1000) の短い形 */
export function paceText(p: { min: number; max: number; via: 'rail' | 'road' | 'none' | 'sea' } | undefined, moving: boolean): string {
  if (!p) return '—';
  const via = p.via === 'rail' ? '鉄道' : p.via === 'road' ? '道路' : p.via === 'sea' ? '海' : '';
  if (moving || p.min === p.max) return `${f1(p.max)}${via ? ` (${via})` : ''}`;
  return `${f1(p.min)}〜${f1(p.max)}`;
}
