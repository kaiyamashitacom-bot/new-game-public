// 手元のサーバーを 1 つの JS にまとめる (sim・worldgen・data を中に入れる)。node dist/main.local.js で動く。
// 公開の組み立て (3b) はまだない。作るときは main.local.ts を入り口にしない (開発用のログインが入らないように)。
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: 'src/main.local.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'main.local.js' } },
  },
  ssr: { noExternal: true, target: 'node' },
});
