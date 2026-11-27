// 部隊の種類の絵 (art/icons/units・newera の写し) を CSS の mask で使う。研究の画面・部隊のパネル・生産の列で共通
import type { CSSProperties } from 'react';
import { unitDefs } from '@game/data';

const ICON_URL = import.meta.glob(['../assets/units/*.svg', '../assets/newera/*.svg'], { query: '?url', import: 'default', eager: true }) as Record<string, string>;
/** units.json の key → 絵のファイル名の頭 */
const KEY_FILE: Record<string, string> = {
  infantry: '01_', mountain: '02_', cavalry: '03_', motorized: '04_', mechanized: '05_', lightTank: '06_', mediumTank: '07_', heavyTank: '08_',
  artillery: '09_', antiTank: '10_', antiAir: '11_', engineer: '12_', airborne: '13_', paratrooper: '13_',
  destroyer: '14_', lightCruiser: '15_', heavyCruiser: '16_', battleship: '17_', carrier: '18_', submarine: '19_', convoy: '20_', minesweeper: '21_',
  fighter: '22_', tacBomber: '23_', heavyBomber: '24_', carrierAir: '25_', transportAir: '26_', reconAir: '27_',
  assaultGun: '28_', tankDestroyer: '29_', spArtillery: '30_', armoredCar: '31_',
  jetFighter: 'n01_', jetBomber: 'n02_', rotorAttack: 'n03_', rotorTransport: 'n04_', mbt: 'n05_', armoredInfantry: 'n06_',
  missileBrigade: 'n07_', missileAmmo: 'n07_', samBrigade: 'n08_', missileDestroyer: 'n09_',
};

export function unitIconByKey(key: string | undefined): string | undefined {
  const f = KEY_FILE[key ?? ''];
  if (!f) return undefined;
  const k = Object.keys(ICON_URL).find((p) => p.includes(`/${f}`));
  return k ? ICON_URL[k] : undefined;
}
export function unitIconUrl(type: number): string | undefined {
  return unitIconByKey(unitDefs[type]?.key) ?? unitIconByKey('infantry');
}
/** mask の style (色は background で) */
export function maskStyle(url: string | undefined, color: string): CSSProperties | undefined {
  if (!url) return undefined;
  const u = `url(${JSON.stringify(url)})`;
  return { WebkitMaskImage: u, maskImage: u, background: color };
}
