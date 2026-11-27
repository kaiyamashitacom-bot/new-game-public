/* global console, process */
// 帯のデータ (packages/data/world/strips/) を Cloudflare の組み立てに入れる形 (server/src/strips.data.ts) に書き出す。
// npm run deploy:build から呼ぶ。帯のデータが変わったら、これで作り直す (試験 server/test/strips.test.ts が古いと落ちる)。サーバー部
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, '../packages/data/world/strips');
const out = resolve(here, '../server/src/strips.data.ts');

export function stripsSource() {
  const files = readdirSync(dir)
    .filter((f) => !f.startsWith('.'))
    .sort();
  const lines = files.map(
    (f) => `  ${JSON.stringify(f)}: ${JSON.stringify(readFileSync(resolve(dir, f)).toString('base64'))},`,
  );
  return [
    '// 書き出した物 (scripts/embed-strips.mjs)。手で直さない。帯のファイル (gzip はそのまま) を base64 で。サーバー部',
    'export const STRIP_FILES: Record<string, string> = {',
    ...lines,
    '};',
    '',
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(out, stripsSource());
  console.log(`帯のデータを書き出した: ${out}`);
}
