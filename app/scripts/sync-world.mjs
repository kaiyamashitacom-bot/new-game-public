/* global console */
// 世界づくり部のデータ (world/data) を app/packages/data/world に写す。world/data が変わったら `npm run sync-world`
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', '..', 'world', 'data');
const to = join(here, '..', 'packages', 'data', 'world');
mkdirSync(to, { recursive: true });
for (const f of [
  'map.bin.gz',
  'map_meta.json',
  'nations.json',
  'sites.json',
  'zones.json',
  'start_buildings.json',
  'nation_profiles.json',
  'passes.json',
  'roads.bin.gz',
  'roads_meta.json',
  'heritage.json', // 世界遺産 30 か所 (11/16 STAGE5 S5-08。world/tools/heritage.mjs)
  'straits.json',
]) {
  copyFileSync(join(from, f), join(to, f));
  console.log('写した', f);
}
// 足していく帯 (段階 3a S3-12、サーバー部。world/HANDOFF_DEV.md 11・13 章)。strips/ の全部
mkdirSync(join(to, 'strips'), { recursive: true });
for (const f of readdirSync(join(from, 'strips'))) {
  copyFileSync(join(from, 'strips', f), join(to, 'strips', f));
  console.log('写した', 'strips/' + f);
}
