# world/tools — 地図を作る道具 (世界づくり部)

下書きから 1000 × 500 の六角形の世界地図を作り、地図データとプレビュー画像を書き出す。
Node.js だけで動く (外のライブラリは入れない)。

## 動かし方

```bash
node world/tools/gen.mjs
```

PC で約 5 秒。同じ下書きなら毎回まったく同じ地図になる。

## ファイル

| ファイル | 中身 | 直すとき |
|---|---|---|
| `sketch.txt` | 下書き。1 文字 = 横 10 列 × 縦 20 行。`~` 海、`#` 嵐の帯、大文字 = 国、小文字 = 植民地、数字 = 建国の候補地、`.` = 無主地 | 大陸の形や国の場所を変える |
| `features.mjs` | 手で決めた中身: 国の表・山脈・高原・気候・湿地・大河・湖・海峡・資源の地帯・世界の種 | 山や川や資源を動かす |
| `gen.mjs` | 地図を作る手順 (陸と海 → 高さ → 気候と地形 → 川 → 都市 → 資源 → 書き出し) | 作り方を変える |
| `render.mjs` | プレビュー画像 (PNG) と `world/preview/index.html` を作る | 色や絵を変える |
| `stage2.mjs` | 段階 2: 港に向く所・コンピューターの国のはじめの建物・経済の性格 | 建物の数や置き方を変える |
| `strip.mjs` | 足していく土地 (帯)。いまは暁の大陸 (帯 1〜3 本目)。`node world/tools/strip.mjs` → `world/data/strips/` (地図・国・町・はじめの建物・経済の性格・道) と `world/preview/strip_dawn.png`。本土の地図は変えない | 帯の形や国を変える (下書きは `features.mjs` の `DAWN`) |
| `smalllib.mjs` | コンピューターの国を小さな国にする (11/13。遊ぶ人の建国と同じ決まり: 60 マス・町 2・はじめの建物・在庫。数は app の found.json から読む)。`gen.mjs` と `strip.mjs` が使う。`BIG_NATIONS=1` で前の大きな国のまま | 決まりを変える (数は設計部の found.json) |
| `roadlib.mjs` | 道を引く決まり (本土の roads.mjs と帯の strip.mjs が使う)。はじめの建物にも道路を引く | 道の重さ・順を変える |
| `roads.mjs` | はじめの道路・鉄道 (首都 → 都市の鉄道、都市・町 → 網の道路)。`gen.mjs` の最後で動く。→ `world/data/roads.bin.gz`・`roads_meta.json`・`world/preview/roads.png` | 道の決まり (重さ・順) を変える |
| `describe.mjs` | `world/GEOGRAPHY.md` (地形と資源の場所の一覧) を書く | 一覧の形を変える |
| `straits.mjs` | 海峡・運河 (STAGE5 7-1 の決まり、開発部 11/16)。`node world/tools/straits.mjs` → `world/data/straits.json` (app へは `npm run sync-world`)。地図は変えない | 見つけ方の数を変える |
| `lib.mjs` | 六角形・乱数・ノイズ・PNG の小道具 | — |

## 出力

- `world/data/map.bin.gz` — 地図データ (1 マス 1 バイトのレイヤー 10 枚)。中身の説明は `world/data/map_meta.json`
- `world/data/nations.json`・`zones.json`・`sites.json`・`stats.json`・`start_buildings.json` (段階 2 のはじめの建物)・`nation_profiles.json` (国ごとの経済の性格)・`roads.bin.gz` と `roads_meta.json` (はじめの道路・鉄道)
- `world/GEOGRAPHY.md` — 山脈・川・砂漠・資源の場所と、国・候補地ごとの数字
- `world/preview/` — `terrain.png` (地形)・`political.png` (国)・`resources.png` (資源)・`population.png` (人口)・`food.png` (食料)・`detail_*.png` (寄った図)・`index.html` (全部をまとめて見るページ。画像を埋め込んであるので、この 1 ファイルをブラウザで開けば見られる)
