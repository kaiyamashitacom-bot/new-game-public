# HANDOVER — 見た目部

> 2026-11-11 22:00 JST 初代 (`local_2186f330-a32f-4a81-8d31-d2be0e33954f`)。窓口は総合受付 `local_d480bec2-a952-4fcf-aa95-8c9c3c3e26a1`。続きの人はここから。

## できている物 (`art/README.md` に一覧)
- `REVIEW.md` (いまの画面の良くしたい点、写し `shots/`)・`STYLE.md` (1〜10 章。9 章 段階 2、10 章 横向き)・`HANDOFF_UI.md` (段 A〜F と 6〜8 章)・`QUESTIONS.md` (7 問、21:50 にすべておすすめで決定)
- 見本: `mockups/index.html` (いま と 案、段階 1)・`mockups/stage2.html` (段階 2 の地図と補給)・`mockups/landscape.html` (スマホ横向きの配置と建国画面。手伝いの作業役が作った)
- アイコン: `icons/` 部隊 27・レベル 4・建物 16・防御物 11・地図の印と資源 10・補給と灰燼弾 6・新時代 9・紋章 24・旗 8 + 札の形 `counter.svg`。一覧 `icons/index.html`
- 道具: `node art/tools/render.mjs` (本物の地図データから見本の PNG と位置の JSON、約 15 秒)・`node art/tools/icons.mjs`・`tools/palette.mjs` (色の表)

## 決まり (タスクの指示)
- 書くのは `art/` だけ。`app/` のコードは書き換えない (入れるのは開発部 (画面) 2 代目 `local_f3de814a-e68b-497b-9397-842cbe27f8ed`)。コミットは `art/` だけ、push・公開はしない
- 重くなる案 (影・ぼかし・大きな画像・`backdrop-filter`) は避ける。iPhone 16 で地図 48 fps
- 外の素材は無料の物だけ、出どころと条件を STYLE 8 章に。いまは何も使っていない
- 会話の使用量 75% で、この HANDOVER を書いて総合受付に知らせて止まる

## 22:30 JST 追記
- 足した見本: `vision.html` (高山・峠・霧・監視塔)・`found_steps.html` (旗と顔)・`research.html` (研究の画面)・`market.html` (相場)。HANDOFF_UI は 9〜12 章 (段 G〜K)
- 開発部 (画面) 2 代目は段 A・B を入れた (71b1eb3)。見比べた写しは `shots/ab_*.jpg`。引いた絵が暗いのは 24 か国の色が古いまま (nation_colors.json の当てはめ待ち)
- 鉄道がまっすぐの件 (REVIEW C11) は worldgen の道の作り方のせい。開発部 (画面) が中身に伝えた

## 23:21 JST 追記
- 足した見本: `units.html` (部隊のコマ 31 種・状態・寄り具合)・`buildings_big.html` (大きな建物)・`bulk_build.html` (一括の建設・攻撃された工事)・`img/walls.png` `img/gate.png` (壁と城門。ユーザーに直接送った)。HANDOFF_UI は 16 章まで、STYLE は 17 章まで
- 建設隊 (作業員) は 23:03 のユーザーの決定で入れない。`units/32_construction`・`badges/working`・`badges/alone_warning` は使わない (ファイルは残してある)
- 段階 3 の見本 `stage3.html` (留守の指示・作戦の線・朝刊・年表) と段階 4 の見本 `stage4.html` (外交・提案・講和・チャット・協約会議・兵器の輸出) を手伝いの作業役 2 つに作らせている最中
- **セッションどうしの送信は上限で止まっている** (ユーザーがこのセッションに書くと解ける)。それまでの知らせは共有メモ `side-session-notes/local_d480bec2-…/art_*.md` に置いている
- PNG の作り方: `art/mockups/walls.html?save` を、手元の受け口 (scratchpad の `saver/saver.py`、127.0.0.1:4197、`art/mockups/img/` の決まったファイル名だけ書く) から開く

## 次にやること
0. (済) stage3.html・stage4.html (HANDOFF_UI 17・18 章)、(済 11/12 07:14) 資源の相場・研究の画面の縦向き・留守の帳簿とつながりの詳しい表示 (HANDOFF_UI 19 章)。頼まれていた見本はこれで全部
1. 開発部 (画面) が段 C〜K を入れたら、写しをもらって見本と比べる
2. 相場のルールの気になる点 (HANDOFF_UI 11 章の最後) を総合受付経由で設計部へ
3. 資源の相場の側 (相場のパネルの「資源の値段」)、研究の画面の縦向きの絵は描いていない
