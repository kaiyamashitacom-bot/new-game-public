/* global console, process */
// 試験を回して、結果を短く出す (Claude のトークンを減らすため)。通れば 1 行、落ちたら落ちた試験と要点だけ。
// 使い方: npm run test:brief -- packages/sim/test/research.test.ts   (引数なしで全部)
// SLOW の重い試験は回さない決まり。検証部・受付が回すときは ALLOW_SLOW=1 を付ける
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const slow = Object.keys(process.env).filter((k) => /^SLOW/.test(k) && process.env[k]);
if (slow.length && !process.env.ALLOW_SLOW) {
  console.error(`だめ: ${slow.join(', ')} が付いている (SLOW の試験は回さない。回すなら ALLOW_SLOW=1)`);
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'test-brief-'));
const out = join(dir, 'r.json');
const t0 = Date.now();
const r = spawnSync('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${out}`, ...process.argv.slice(2)], {
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
  shell: process.platform === 'win32', // Windows では npx は npx.cmd なので、shell を通さないと起動できない
});
const sec = ((Date.now() - t0) / 1000).toFixed(1);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

if (!existsSync(out)) {
  // 組み立ての誤りなどで結果が出なかった: 生の出力の最後だけ
  const raw = strip((r.stdout ?? '') + (r.stderr ?? '')).trim().split('\n');
  console.log(`試験の結果が出なかった (終了コード ${r.status})。出力の最後:`);
  console.log(raw.slice(-40).join('\n'));
  process.exit(r.status || 1);
}

const j = JSON.parse(readFileSync(out, 'utf8'));
rmSync(dir, { recursive: true, force: true });
const cwd = process.cwd();
const failedFiles = j.testResults.filter((f) => f.status === 'failed');
const head = `試験 ${j.numPassedTests} 通過 / ${j.numFailedTests} 落ち / ${j.numPendingTests + (j.numTodoTests ?? 0)} 飛ばし (${j.testResults.length} ファイル、${sec} 秒)`;
console.log(head);

for (const f of failedFiles) {
  const file = relative(cwd, f.name);
  const bad = f.assertionResults.filter((a) => a.status === 'failed');
  if (!bad.length) {
    // ファイルごと落ちた (読み込みの誤りなど)
    console.log(`\n✗ ${file}`);
    console.log(strip(f.message ?? '').trim().split('\n').slice(0, 12).join('\n'));
    continue;
  }
  for (const a of bad.slice(0, 10)) {
    console.log(`\n✗ ${file} › ${a.fullName}`);
    const msg = strip((a.failureMessages ?? []).join('\n'))
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    // 要点 (at で始まらない行) を 6 行まで、場所は node_modules の外の行を 3 つまで。長い行は切る
    const text = msg.filter((l) => !l.startsWith('at ')).slice(0, 6);
    const where = msg.filter((l) => l.startsWith('at ') && !l.includes('node_modules') && /:\d+:\d+\)?$/.test(l)).slice(0, 3);
    const cut = (l) => (l.length > 300 ? l.slice(0, 300) + ' …' : l);
    console.log(text.concat(where).map((l) => '  ' + cut(l)).join('\n'));
  }
  if (bad.length > 10) console.log(`  …ほか ${bad.length - 10} 件`);
}
process.exit(j.success ? 0 : 1);
