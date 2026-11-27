import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { borrowTopApis, hostRotated, isFramed, shouldHost } from './ui/orientation';
import './ui/app.css';

// スマホは外の頁が入れ物になり、ゲームは iframe の中で動かす (縦向きのロックでも横画面。ui/orientation.ts)。
// 入れ物の頁ではゲームを読み込まない (App は読み込むだけで招待の鍵をアドレスから消すので、あとから読む)
if (shouldHost()) hostRotated();
else {
  if (isFramed()) borrowTopApis();
  void import('./ui/App').then(({ App }) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
}
