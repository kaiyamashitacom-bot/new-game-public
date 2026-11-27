# art/ — 見た目部

地図の見た目と、部隊・建物の絵を「今風のすっきり」のまま磨く部署。コードは書き換えず、案を開発部 (画面) が入れる。

| ファイル | 中身 |
|---|---|
| `mockups/index.html` | **ユーザーに見せる絵**。「いま」と「案」を並べた地図 (世界・地方・マス・スマホ) と部隊の札・色。ブラウザで直に開ける |
| `mockups/stage2.html` | 段階 2 の地図 (建物・防御物・つながる壁・資源・海と空・補給の重ね表示) |
| `mockups/landscape.html` | スマホ横向き (852×393) の画面の配置と建国画面、縦向きの形 |
| `mockups/vision.html` | 高山・峠・霧・監視塔と見える範囲 |
| `mockups/found_steps.html` | 建国の手順 5 旗・6 指導者の顔 (顔の部品の組み合わせ) |
| `mockups/research.html` | 研究の画面 (兵器の木・産業の木・隠しの時代、PC と横向き) |
| `mockups/market.html` | 相場のパネル (株の市場、段階 4) |
| `mockups/units.html` | **部隊のコマ** 31 種・新時代 9 種・32 色の見やすさ・状態・寄り具合 3 段・横向き |
| `mockups/buildings_big.html` | 大きな建物 (2〜4 マス) の絵・向き・状態 |
| `mockups/bulk_build.html` | 一括の建設 (なぞる・一直線・工期)・建設の列 |
| `mockups/img/walls.png` `gate.png` | 壁と城門のデザイン (スマホで見る用の PNG。作り方は `walls.html` `gate.html`) |
| `mockups/stage3.html` | 段階 3: 留守の指示・作戦の線・朝刊・年表・つながりの様子 |
| `mockups/stage4.html` | 段階 4: 外交・提案・講和の条項・チャット・協約会議・図面の売り買い |
| `mockups/market_resources.html` | 相場の「資源の値段」の側 (段階 4) |
| `mockups/research_portrait.html` | 研究の画面のスマホ縦向き |
| `mockups/stage3_extra.html` | 国の帳簿の「留守の指示」・つながりの詳しい表示 |
| `icons/index.html` | アイコンの一覧 (部隊 27 種・レベル 4 段・建物 16・防御物 11・地図の印と資源 10) |
| `REVIEW.md` | いまの画面を見て、良くしたい点 (写しは `shots/`) |
| `STYLE.md` | 見た目の決まり (色・線・寄り具合ごとに見せる物・字・札・アイコン・スマホ) |
| `HANDOFF_UI.md` | 開発部 (画面) が入れる手順 (どのファイルのどこを変えるか) |
| `QUESTIONS.md` | ユーザーに選んでもらいたいこと (7 つ、21:50 にすべておすすめで決定) |
| `tools/` | `render.mjs` 見本の地図を描く (`node art/tools/render.mjs`、約 15 秒) / `icons.mjs` アイコンを書き出す / `palette.mjs` 色の表 / `faces.mjs` 顔の部品 |

外の素材は使っていない (字は端末の字、絵は見た目部が描いた SVG)。
