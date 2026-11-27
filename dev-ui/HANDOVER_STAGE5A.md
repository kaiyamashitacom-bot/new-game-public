# 引き継ぎ: STAGE5 の 2 つ (S5-06 政治の仕組みを足す・S5-08 世界遺産)

> 2026-11-16 JST 開発部 (dev-ui のセッション)。総合受付の頼み (design/STAGE5_NEW_RULES.md 6 章・8 章、ユーザーの答え「3 つ足す」)。
> 枝 `feat/stage5a` (worktree `.worktrees/stage5a`)。main へのまとめ・置き直しは総合受付。RULES_VERSION は 12 → **13** (まとめるときに総合受付がそろえる)。

## 1. S5-06 政治の仕組みを足す (7 つ)

作った物:
- `packages/data/src/json/stage2/politics.json`: 連邦制 `federal`・商業共和制 `mercantile`・軍政 `military` の 3 行。7 つ全部に欄 `manpowerCap`・`colonizePerDay`・`sellPrice`・`tradeRelMul`・`occupiedStabMul`・`startRelation`・`changeDaysMul`・`volunteerTension`・`econSwing` (値は設計書 6-2 の表のまま)。
- `found.json` の `govs` に 3 つ。`resources.json` の動員率に 3 つ。
- sim の読み方 (政治の名前で分けていた所を、表の欄を読む形に):

| 欄 | どこで | 決めたこと |
|---|---|---|
| `stability` | `politics.ts` `govStabilityBase` (基準 = 70 + 差)・`found.ts` (建国のはじめの安定度) | 立憲君主制の建国は 80 から (前は 70 から始まって 80 へ戻っていた)。軍政は 60 から・60 へ戻る |
| `wearinessMul` | `politics.ts` 厭戦 | 民主制 ×2 は前と同じ値。連邦制・商業共和制 ×1.5 |
| `occupiedStabMul` | `politics.ts` の「占領された自国の都市 1 つ −0.2」に掛ける | 設計書の「占領した都市の安定度の下がり」は、今の sim にある唯一の都市の安定度の項 (取られた自国の都市) と読んだ |
| `changeDaysMul` | `politics.ts` `govChangeDays` | **前と後の政治の大きい方** (連邦制へ移るのも、連邦制から出るのも 135 日) |
| `manpowerCap` | `economy.ts` 兵員の上限 | 研究の差と足してからかける |
| `colonizePerDay` | `autocolonize.ts` (自動の開拓)・`build.ts` (手の開拓の 1 日の上限) | 遊ぶ人の国だけ (コンピューターの国の上限はそのまま) |
| `sellPrice` | `sell.ts` `sellPriceFor` (売る命令と帳簿の値段) | あふれた分の自動の売りは前のまま (economy の別の所) |
| `tradeRelMul` | `diplomacy.ts` 関係の毎日 (資源の取り決め) | 2 国の大きい方 |
| `startRelation` | `found.ts` 建国のとき、生きている国 (反乱軍を除く) 全部と | **建国のときだけ**。もとからある 24 か国どうしは今のまま 0 から。立憲 +10・独裁 −20 も建国では効くようになった |
| `volunteerTension`・`econSwing` | データだけ | 3 章 (義勇軍)・5 章 (景気の波) を作る人が読む |

- 動員率は設計書に数がないので開発部のおすすめ: 連邦制 5%・商業共和制 4% (さらに上限 −10%)・軍政 7%。
- 画面: 建国の 4 と 政変の一覧に、表の値から作った得意・不得意の 1 行 (`web/src/ui/ledger.ts` `govNote`)。政変の確認に日数 (`govChangeDaysOf`)。
- コンピューターの国は政変しない (今のまま)。新しい 3 つは建国と政変だけで現れる。
- 試験: `packages/sim/test/politics5.test.ts` (7 つの行・軍政の 60 と関係 −10・立憲の 80 と +10・商業共和制の売値 375 と兵員 ×0.9・連邦制の開拓 +1 と政変 135 日・厭戦の倍率・指紋)、`web/src/ui/gov.test.ts`。

## 2. S5-08 世界遺産 (効き目なし)

作った物:
- `world/tools/heritage.mjs` (世界づくり部の道具の形。`node world/tools/heritage.mjs` → `world/data/heritage.json`)。地図は変えない。同じ地図なら毎回同じ。
  - `app/scripts/sync-world.mjs` に `heritage.json` を足し、`app/packages/data/world/heritage.json` に写した。
  - **設計書からの変え (この地図に合わせた)**: いちばん小さい島でも 431 マスあり 50 マス以下の島がないので、浮き島は「2,000 マスより小さい島 (国の首都・都市・町のない島)」。凍土は氷原から 21 マス以上離れていて接する所がないので、氷の回廊は「氷原にいちばん近い凍土 (いちばん近い距離 + 3 マスまで)」。湖は 1 つしかない (ケシュ湖) ので、鏡の湖は 1 か所で、足りない 2 つは設計書のとおり古都の跡で埋めた (古都の跡 8)。
  - 名前 = 40 マス以内でいちばん近い名前つきの地物 (大河・山脈・海峡・湖・湾・湿地・首都・都市・町) + 種類の語。湖・湾・湿地は楕円の縁から測る。同じ名前は方角を前に (天柱山脈の白峰 → 東・西)。なければ近い国の響き (NAME_LANGS) で作る (いまは使われていない)。
  - はじめは 30 か所とも持ち主なし (いまの国は小さいので)。
- `packages/data/src/json/stage5/heritage.json`: 9 種の名前・まとめ (遺跡 / 自然)・カードの 1 行の説明。`@game/data` の `worldHeritage`・`heritageTable`。
- sim `packages/sim/src/heritage.ts`: 本物の地図 (行 500・列 1000 以上) のときだけ。毎日 (`worldDay`) 遺産のマスの持ち主 (owner) を前の日と比べ、変わったら世界の記録 `heritage` (朝刊の欄外 点数 10・audience all・国史に残る。世界史は 30 以上なので入らない)。**ゲームの数には何も効かない**。
  - 状態 `world.heritage = { owner: number[] }` は本物の地図の世界で最初の日に作る (古い保存は「まだ覚えていない」で読み、最初の日は記録を出さない)。保存・読み込み (`save.ts`) と指紋 (`hash.ts`、ある時だけ `-50` の後に持ち主) に入れた。試しの小さい地図では作らないので、今までの指紋は変わらない。
  - 帳簿 `ledger().heritage` = 自国の世界遺産の数 (Worker もサーバーの room.ts も sim の ledger をそのまま送るので両方に届く)。
- 画面:
  - `web/src/map/HeritageLayer.ts`: 種類ごとの平らなアイコン 9 種 (マス幅 2.5 px から)・名前の札 (9 px から)。霧に関係なく全員に見える。外交の斜線の下。
  - `web/src/ui/Heritage.tsx`: マスを押したときのカード (選んだ場所の欄の中: 名前・種類・説明・持ち主・「数には何も効かない」) と「世界遺産 30」の一覧 (名前・種類・持ち主、押すとその場所へ)。持ち主は地図の持ち主の層から読む (サーバーでも地図と一緒に届く)。
  - 帳簿に「自国の世界遺産 n」と「世界遺産の一覧」のボタン (本物の地図のときだけ)。
- 試験: `packages/worldgen/test/heritage.test.ts` (30 か所・9 種・名前が違う・どの 2 つも 30 マス以上・陸のマス・最初の日は記録なし・持ち主が変わると記録・次の日は出ない・保存と読み込みで同じ指紋・小さい地図は状態を作らない)。

## 3. 確かめたこと

- 全部の試験 (`cd app && npm test`、SLOW は回していない): 125 ファイル・628 本が通る。
- 手元の画面 (この worktree の組み立て、5187 の vite preview、`?debug`):
  - 建国の画面に 7 つ、それぞれ得意・不得意の 1 行。
  - 軍政で建国 → 帳簿の安定度 60・政治「軍政」・「自国の世界遺産 0」。
  - 一覧 30 件 → 押すとその場所へ飛ぶ。
  - 地図の印と名前の札 (霧の中でも見える)。
  - マスを押すとカード。
  - スマホ横 (844×390) でも一覧が収まり、行は 44px 以上。
  - 写真は共有のメモ `side-session-notes/local_d480bec2…/stage5a/`。
- 確かめていないこと:
  - サーバーの世界での見え方 (sim の ledger・地図の持ち主・世界の記録はサーバーにもそのまま流れる作りだが、サーバーを立てて見てはいない)。
  - 持ち主が変わったときの朝刊の欄外を画面で見ること (試験では記録の中身まで確かめた)。
  - iPhone 本体。

## 4. 残り・気づいたこと

- 世界史 (年表) は点数 30 以上なので、遺産の持ち主の移りは国史にだけ残る。世界の年表にも残すなら、点数を上げるか世界史の決まりに種類を足す。
- 帯 (暁の大陸) には遺産を置いていない (本土だけ)。
- `politics.ts`・`economy.ts` はもとから prettier にそろっていない (自分の行以外は直していない)。
