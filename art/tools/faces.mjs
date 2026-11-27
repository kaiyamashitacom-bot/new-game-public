// 見た目部: 指導者の顔の部品 (建国の手順 6。STAGE2 S2-15)。node art/tools/faces.mjs
//   → art/icons/faces/<部品>/<名前>.svg (96×96、1 つずつ) と art/icons/faces.js (見本のページが組み合わせる)
// 決まり: 平らな色の形だけ。実在の人物・軍の記章・国の印に似せない (帽子・襟に記章を描かない)。
// 色は CSS の変数: --skin 肌 / --skin2 肌の陰 / --hair 髪とひげ / --coat 服 / --coat2 服の陰 / --hat 帽子 / --line 線
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'art/icons/faces');
const F = (cls, dd) => `<path class="${cls}" d="${dd}"/>`;

// 重ねる順: 服 → 首 → 耳 → 輪郭 → 髪の後ろ → 目・眉・口 → ひげ → 眼鏡 → 髪の前 → 帽子
export const PARTS = {
  coat: {
    suit: ['背広とネクタイ', F('coat', 'M8 96c2-14 12-21 26-24l14 10 14-10c14 3 24 10 26 24Z') + F('shirt', 'M38 73l10 9 10-9-4 23h-12Z') + F('tie', 'M45.5 80h5l1.6 16h-8.2Z')],
    tunic: ['詰め襟の軍服 (記章なし)', F('coat', 'M8 96c2-14 12-21 26-24h28c14 3 24 10 26 24Z') + F('coat2', 'M36 70h24v7c-4 3-8 4-12 4s-8-1-12-4Z') + F('button', 'M46.6 84h2.8v2.8h-2.8Z M46.6 91h2.8v2.8h-2.8Z')],
    open: ['開いた襟の軍服 (記章なし)', F('coat', 'M8 96c2-14 12-21 26-24l14 14 14-14c14 3 24 10 26 24Z') + F('shirt', 'M36 72l12 14 12-14-2 24H38Z') + F('coat2', 'M34 72l14 14-6 2-10-14Z M62 72 48 86l6 2 10-14Z')],
    civil: ['えりの高い上着', F('coat', 'M8 96c2-14 12-21 26-24h28c14 3 24 10 26 24Z') + F('coat2', 'M38 70h20l2 6H36Z')],
  },
  head: {
    oval: ['卵形', F('skin2', 'M40 60h16v16H40Z') + F('skin', 'M20.5 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z M66.5 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z') + F('skin', 'M48 18c12 0 20 9 20 24 0 15-9 26-20 26s-20-11-20-26c0-15 8-24 20-24Z')],
    square: ['角ばったあご', F('skin2', 'M39 60h18v16H39Z') + F('skin', 'M20 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z M67 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z') + F('skin', 'M48 18c12 0 21 8 21 23 0 11-2 18-6 22-4 4-9 5-15 5s-11-1-15-5c-4-4-6-11-6-22 0-15 9-23 21-23Z')],
    round: ['丸顔', F('skin2', 'M39 60h18v16H39Z') + F('skin', 'M19.5 45a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z M67.5 45a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z') + F('skin', 'M48 19c13 0 22 9 22 23 0 15-10 25-22 25S26 57 26 42c0-14 9-23 22-23Z')],
    long: ['面長', F('skin2', 'M41 62h14v14H41Z') + F('skin', 'M21.5 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z M65.5 44a4.5 6 0 1 0 9 0a4.5 6 0 1 0-9 0Z') + F('skin', 'M48 16c11 0 18 9 18 25 0 17-8 29-18 29s-18-12-18-29c0-16 7-25 18-25Z')],
  },
  face: {
    stern: ['きびしい', F('line', 'M36 37h9v2.2h-9Z M51 37h9v2.2h-9Z') + F('line', 'M38.5 42.5h4v3h-4Z M53.5 42.5h4v3h-4Z') + F('skin2', 'M46 44l-2 9h7Z') + F('line', 'M42 58h12v1.8H42Z')],
    calm: ['おだやか', F('line', 'M36 37.5c3-1.6 6-1.6 9 0v1.8c-3-1.3-6-1.3-9 0Z M51 37.5c3-1.6 6-1.6 9 0v1.8c-3-1.3-6-1.3-9 0Z') + F('line', 'M38.6 43a2 1.6 0 1 0 4 0a2 1.6 0 1 0-4 0Z M53.4 43a2 1.6 0 1 0 4 0a2 1.6 0 1 0-4 0Z') + F('skin2', 'M46 44l-2 9h7Z') + F('line', 'M42 57.5c4 1.6 8 1.6 12 0v1.6c-4 1.4-8 1.4-12 0Z')],
    tired: ['疲れた', F('line', 'M36 38l9-1.6v2l-9 1.6Z M51 36.4l9 1.6v2l-9-1.6Z') + F('line', 'M38.5 43h4v2.4h-4Z M53.5 43h4v2.4h-4Z') + F('skin2', 'M37 47h7v1.2h-7Z M52 47h7v1.2h-7Z M46 44l-2 9h7Z') + F('line', 'M42 58.6h12v1.6H42Z')],
  },
  hairBack: {
    none: ['なし', ''],
    bun: ['後ろでまとめる', F('hair', 'M40 12a8 7 0 1 0 16 0a8 7 0 1 0-16 0Z')],
    long: ['長い', F('hair', 'M26 40c0-16 9-25 22-25s22 9 22 25v28c-4 4-8 4-11 2V40H37v30c-3 2-7 2-11-2Z')],
  },
  hair: {
    short: ['短く分ける', F('hair', 'M28 38c-1-14 8-22 20-22s21 7 20 20c-6-6-14-9-26-8-4 1-9 4-14 10Z')],
    crew: ['刈り上げ', F('hair', 'M29 34c0-11 8-17 19-17s19 6 19 17c-5-4-12-5-19-5s-14 1-19 5Z')],
    slick: ['なでつけ', F('hair', 'M28 40c-2-15 7-24 20-24 12 0 21 7 21 20-2-2-5-4-9-5-9-2-20-1-26 3-3 2-5 4-6 6Z')],
    wavy: ['波打つ', F('hair', 'M27 40c-2-16 8-25 21-25s23 9 21 25c-2-4-4-8-7-9-2 3-5 4-8 3-3 3-7 3-10 0-3 2-7 2-9-1-4 2-6 5-8 7Z')],
    receding: ['生え際が上がる', F('hair', 'M27 42c-1-10 1-17 6-21 1 6 3 10 3 14-3 1-6 4-9 7Z M69 42c1-10-1-17-6-21-1 6-3 10-3 14 3 1 6 4 9 7Z')],
    bald: ['なし (つるつる)', ''],
    bob: ['肩までの切りそろえ', F('hair', 'M26 46c-2-19 7-30 22-30s24 11 22 30c-1 6-2 10-4 13h-4V34c-6-4-22-4-28 0v25h-4c-2-3-3-7-4-13Z')],
    side: ['横に流す', F('hair', 'M28 40c-2-16 8-24 21-24 12 0 20 8 19 20-8-5-18-7-30-5-4 2-7 5-10 9Z M44 17c6 2 12 6 16 12-6-2-12-3-18-2Z')],
  },
  beard: {
    none: ['なし', ''],
    thin: ['細い口ひげ', F('hair', 'M40 55.5c3-1.4 5.4-1.6 8-.6 2.6-1 5-.8 8 .6v1.6c-3-1-5.4-1-8 0-2.6-1-5-1-8 0Z')],
    full_mustache: ['整えた口ひげ', F('hair', 'M38 56c2-3 6-4 10-2.6 4-1.4 8-.4 10 2.6l-.8 1.8c-3-1.4-6-1.6-9.2-.6-3.2-1-6.2-.8-9.2.6Z')],
    beard: ['あごひげと口ひげ', F('hair', 'M29 48c1 12 8 22 19 22s18-10 19-22c-3 3-5 5-8 6-2-2-6-3-11-3s-9 1-11 3c-3-1-5-3-8-6Z M42 59h12v2H42Z')],
    goatee: ['あごだけ', F('hair', 'M42 61h12c0 4-2 8-6 8s-6-4-6-8Z M41 56c3-1.4 5-1.6 7-.8 2-.8 4-.6 7 .8v1.4c-3-1-5-1-7-.2-2-.8-4-.8-7 .2Z')],
    sideburns: ['もみあげ', F('hair', 'M28 40h4v14l-3 2c-1-5-1-11-1-16Z M68 40h-4v14l3 2c1-5 1-11 1-16Z')],
  },
  glasses: {
    none: ['なし', ''],
    round: ['丸めがね', `<path class="frame" fill-rule="evenodd" d="M35 43a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0Z M36.5 43a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z M50 43a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0Z M51.5 43a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z"/>` + F('frame', 'M46 42.4h4v1.2h-4Z')],
    square: ['角めがね', `<path class="frame" fill-rule="evenodd" d="M34 39h11v8H34Z M35.4 40.4h8.2v5.2h-8.2Z M51 39h11v8H51Z M52.4 40.4h8.2v5.2h-8.2Z"/>` + F('frame', 'M45 41.5h6v1.2h-6Z')],
  },
  hat: {
    none: ['なし', ''],
    peaked: ['つばの帽子 (記章なし)', F('hat', 'M24 28c0-8 11-13 24-13s24 5 24 13l-2 4H26Z') + F('hat2', 'M26 31h44v4H26Z') + F('line', 'M30 34.6c6 3 12 4 18 4s12-1 18-4v2.2c-6 2.6-12 3.6-18 3.6s-12-1-18-3.6Z')],
    beret: ['ベレー帽', F('hat', 'M23 30c0-9 12-14 26-14 13 0 22 5 22 11 0 3-3 5-8 6H27c-3-1-4-2-4-3Z')],
    side_cap: ['舟形の帽子', F('hat', 'M28 27l20-9 20 9-2 5H30Z') + F('hat2', 'M30 30h36v3H30Z')],
    fedora: ['中折れ帽', F('hat', 'M30 28c0-8 7-12 18-12s18 4 18 12v3H30Z') + F('hat2', 'M18 31c8-3 19-4 30-4s22 1 30 4l-2 3c-8-2-18-3-28-3s-20 1-28 3Z') + F('line', 'M30 27h36v2.4H30Z')],
    fur: ['毛皮の帽子', F('hat', 'M25 32c-1-11 9-18 23-18s24 7 23 18Z') + F('hat2', 'M24 30h48v6H24Z')],
  },
};
// 肌・髪・服の色の組 (平らな色。暗い画面に合わせて落ち着いた明るさ)
export const SKIN = [['#e8c4a6', '#d4a988'], ['#d6a67e', '#bf8c64'], ['#b98457', '#a06f45'], ['#8d5b3a', '#76492e'], ['#6a4129', '#553220']];
export const HAIR = ['#2a2420', '#4a3426', '#7a5a3a', '#a98a5e', '#8a8a86', '#d8d4cc'];
export const COAT = [['#3d4a3a', '#2f3a2d'], ['#3a4256', '#2c3344'], ['#4a3e33', '#3a3028'], ['#55585c', '#43464a'], ['#1f2328', '#16191d']];

export const STYLE = `.skin{fill:var(--skin,#d6a67e)}.skin2{fill:var(--skin2,#bf8c64)}.hair{fill:var(--hair,#4a3426)}.coat{fill:var(--coat,#3d4a3a)}.coat2{fill:var(--coat2,#2f3a2d)}.shirt{fill:#e6e1d4}.tie{fill:var(--coat2,#2f3a2d)}.button{fill:#bdb8b0}.line{fill:var(--line,#2a2420)}.frame{fill:#1b1d20}.hat{fill:var(--hat,#3d4a3a)}.hat2{fill:var(--hat2,#2b3429)}`;
export const ORDER = ['coat', 'head', 'hairBack', 'face', 'beard', 'glasses', 'hair', 'hat'];

if (import.meta.url === `file://${process.argv[1]}`) {
  let n = 0;
  for (const [part, list] of Object.entries(PARTS)) {
    fs.mkdirSync(path.join(OUT, part), { recursive: true });
    for (const [name, [title, inner]] of Object.entries(list)) {
      const body = inner;
      fs.writeFileSync(path.join(OUT, part, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><title>${title}</title><style>${STYLE}</style>${body}</svg>\n`);
      n++;
    }
  }
  const js = { PARTS, SKIN, HAIR, COAT, STYLE, ORDER };
  fs.writeFileSync(path.join(ROOT, 'art/icons/faces.js'), `// faces.mjs が書いた。指導者の顔の部品\nwindow.FACES = ${JSON.stringify(js)};\n`);
  console.log('顔の部品', n);
}
