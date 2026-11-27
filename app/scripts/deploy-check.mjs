/* global console, process */
// Cloudflare に置く前の確かめ (npm run deploy:build の後半)。外には何も送らない。サーバー部
// 1. 帯のデータを server/src/strips.data.ts に書き出す  2. 画面の組み立て (web/dist) を確かめる
// 3. 画面の index.html・sw.js を毎回確かめさせる _headers を書く  4. 次に打つ命令を出す
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripsSource } from './embed-strips.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '..');
const dist = resolve(app, 'web/dist');
const fail = (t) => {
  console.error(`だめ: ${t}`);
  process.exit(1);
};

writeFileSync(resolve(app, 'server/src/strips.data.ts'), stripsSource());
console.log('帯のデータを書き出した (server/src/strips.data.ts)');

if (!existsSync(join(dist, 'index.html'))) fail('web/dist/index.html がない (画面の組み立てが済んでいない)');
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dist);
const js = files
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
// Cloudflare の組み立ての印: 同じ出どころにつなぐ。ギフトの欄 (公開しない) は入らない
if (!js.includes('/ws')) fail('画面が /ws につながない (VITE_SERVER=same で組み立てていない?)');
if (js.includes('最強のコード')) fail('公開しないギフトの欄が入っている (VITE_PUBLIC=1 でない)');
const big = files.filter((f) => statSync(f).size > 25 * 1024 * 1024);
if (big.length) fail(`25 MB を超えるファイル (Workers の静的ファイルの上限): ${big.join(', ')}`);
if (files.length > 20000) fail(`ファイルが多すぎる: ${files.length}`);

writeFileSync(
  join(dist, '_headers'),
  ['/', '/index.html', '/sw.js', '/manifest.webmanifest']
    .map((p) => `${p}\n  Cache-Control: no-cache\n`)
    .join(''),
);
const toml = readFileSync(resolve(app, 'server/wrangler.toml'), 'utf8');
if (!/\[assets\][^[]*directory = "\.\.\/web\/dist"/.test(toml))
  fail('wrangler.toml の [assets] が web/dist を指していない');

console.log(`画面のファイル ${files.length} 個、よし。`);
console.log('次に打つ命令 (ユーザー本人。はじめてなら npx wrangler login から):');
console.log('  cd server && npx wrangler deploy --dry-run   (外に送らない確かめ)');
console.log('  cd server && npx wrangler deploy             (置く)');
