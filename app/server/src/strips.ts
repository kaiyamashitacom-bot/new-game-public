// 帯の作り方 (S3-12)。置き場所に左右されない部分: 帯のファイル (gzip は解いたあとのバイト列) を名前で引いて、n 本目の帯を世界に足す
// (国・町・はじめの建物・道つき)。暁の大陸のない本目は worldgen の種から (無主地の帯)。
// 手元は strips.local.ts (ファイルを読む)、Cloudflare は strips.data.ts (組み立てに入れたデータ、do.ts)。サーバー部
import { growMap, growthOf, type World } from '@game/sim';
import { generateStrip, settleStrip, stripFromData, stripNationIds, type StripNations } from '@game/worldgen';

type Meta = { layers: string[]; strips: { n: number; file: string; width: number; height: number }[] };

/** read(名前) = そのファイルのバイト列 (.gz は解いたあと)。なければ undefined */
export function makeGrow(
  read: (file: string) => Uint8Array | undefined,
  log: (t: string) => void = () => {},
): (n: number, w: World) => string | null {
  const json = <T>(f: string): T => {
    const b = read(f);
    if (!b) throw new Error(`${f} がない`);
    return JSON.parse(new TextDecoder().decode(b)) as T;
  };
  return (n, w) => {
    let meta: Meta | undefined;
    try {
      meta = json<Meta>('dawn_meta.json');
    } catch (e) {
      log(`暁の大陸の帯を読めない (種から作る): ${(e as Error).message}`);
    }
    const s = meta?.strips.find((x) => x.n === n);
    const bytes = s && read(s.file);
    if (!meta || !s || !bytes || s.height !== w.map.height) {
      growMap(w, generateStrip(w.seed, n, w.map.rows));
      return null;
    }
    const roads = read(`dawn_${n}_roads.bin.gz`);
    if (!read('dawn_nations.json')) {
      growMap(w, stripFromData(bytes, meta.layers, s.width, s.height));
      return null;
    }
    const set: StripNations = {
      nations: json('dawn_nations.json'),
      buildings: json<{ buildings: StripNations['buildings'] }>('dawn_start_buildings.json').buildings,
      profiles: json<{ profiles: StripNations['profiles'] }>('dawn_profiles.json').profiles,
    };
    const ids = stripNationIds(w, set, n, growthOf(w).nations ?? {});
    const cols = stripFromData(bytes, meta.layers, s.width, s.height, { owners: ids, roads });
    const cx = growMap(w, cols, { keep: true, nations: ids });
    const made = settleStrip(w, n, set, ids, cx, roads, s.width, s.height);
    if (made.length) log(`帯 ${n} 本目の国: ${made.map((id) => w.countries[id].name).join('・')}`);
    return null;
  };
}
