import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** 版の印 (コミットの短い番号 + 組み立てた時刻)。iPhone で新しい版になったかを見分ける */
function buildId(): string {
  let rev = 'nogit';
  try {
    rev = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    if (execSync('git status --porcelain -- .', { encoding: 'utf8' }).trim()) rev += '+';
  } catch {
    // git がなくても組み立てられるように
  }
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${rev} ${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  define: { __BUILD_ID__: JSON.stringify(buildId()) },
  // 本番の組み立ての配信 (vite preview) でも毎回確かめさせる (Safari が古い index.html を使い続けないように)
  preview: { headers: { 'Cache-Control': 'no-cache' } },
});
