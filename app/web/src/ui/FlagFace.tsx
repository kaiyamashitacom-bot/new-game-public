// 建国の旗と指導者の顔 (STAGE2 S2-15・見た目部 HANDOFF_UI 10 章 段 H、art/mockups/found_steps.html)。
// 絵は art/icons/flags・emblems・faces の写し (平らな形。実在の国旗・人物に似せない)。sim は番号を持つだけ。
import { found } from '@game/data';
import faces from '../assets/faces.json';

const FLAG_SVG = Object.entries(import.meta.glob('../assets/flags/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, v]) => v);
const EMBLEM_SVG = Object.entries(import.meta.glob('../assets/emblems/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, v]) => v);

export const FLAG_SHAPES = Math.min(found.flag.shapes, FLAG_SVG.length);
export const EMBLEMS = Math.min(found.flag.emblems, EMBLEM_SVG.length);
export type FlagLook = { shape: number; colors: number[]; emblem: number };

/** 旗 (形 + 3 色 + 紋章)。色は found.json colors の番号 */
export function Flag({ flag, width = 48 }: { flag: FlagLook; width?: number }) {
  const c = (i: number) => found.colors[flag.colors[i]] ?? '#888888';
  const svg = (FLAG_SVG[flag.shape] ?? FLAG_SVG[0] ?? '').replace('<svg ', `<svg width="${width}" height="${(width * 2) / 3}" `);
  const em = (EMBLEM_SVG[flag.emblem] ?? '').replace('<svg ', `<svg width="${width * 0.38}" height="${width * 0.38}" `);
  return (
    <span className="flag-art" style={{ ['--f1' as string]: c(0), ['--f2' as string]: c(1), ['--f3' as string]: c(2), color: '#f4f1ea', width, height: (width * 2) / 3 }}>
      <span dangerouslySetInnerHTML={{ __html: svg }} />
      {em && <span className="flag-emblem" dangerouslySetInnerHTML={{ __html: em }} />}
    </span>
  );
}

type FacesData = { PARTS: Record<string, Record<string, [string, string]>>; SKIN: string[][]; HAIR: string[]; COAT: string[][]; STYLE: string; ORDER: string[] };
const F = faces as unknown as FacesData;
const keysOf = (part: string) => Object.keys(F.PARTS[part] ?? {});
/** sim の顔の番号 6 つ = [輪郭, 髪, ひげ, 眼鏡, 帽子, 肌] (dev-ui/STAGE2_PROTOCOL.md)。部品の数 */
export const FACE_SLOTS: { name: string; count: number }[] = [
  { name: '輪郭', count: keysOf('head').length },
  { name: '髪', count: keysOf('hair').length },
  { name: 'ひげ', count: keysOf('beard').length },
  { name: '眼鏡', count: keysOf('glasses').length },
  { name: '帽子', count: keysOf('hat').length },
  { name: '肌', count: F.SKIN.length },
];

/** 指導者の顔 (部品を ORDER の順に重ねる。髪の色・上着は番号から決まった形で選ぶ) */
export function Face({ face, size = 96 }: { face: number[]; size?: number }) {
  const [head, hair, beard, glasses, hat, skin] = face;
  const pick = (part: string, i: number) => {
    const ks = keysOf(part);
    return ks.length ? F.PARTS[part][ks[((i % ks.length) + ks.length) % ks.length]][1] : '';
  };
  const choice: Record<string, number> = { coat: hat, head, hairBack: hair, face: head, beard, glasses, hair, hat };
  const body = F.ORDER.map((p) => (p === 'hairBack' && hair % 2 === 1 ? '' : pick(p, choice[p] ?? 0))).join('');
  const sk = F.SKIN[skin % F.SKIN.length] ?? F.SKIN[0];
  const coat = F.COAT[hat % F.COAT.length] ?? F.COAT[0];
  const vars = `--skin:${sk[0]};--skin2:${sk[1]};--hair:${F.HAIR[(hair + skin) % F.HAIR.length]};--coat:${coat[0]};--coat2:${coat[1]}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="${size}" height="${size}" style="${vars}"><style>${F.STYLE}</style>${body}</svg>`;
  return <span className="face-art" dangerouslySetInnerHTML={{ __html: svg }} />;
}
