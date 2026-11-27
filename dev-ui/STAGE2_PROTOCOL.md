# STAGE2_PROTOCOL — 段階 2a の画面 ↔ Worker の形と、sim への頼みごと (下書き)

> 2026-11-11 21:20 JST 開発部 (画面) 2 代目。開発部 (中身) 2 代目の `dev-sim/API_STAGE2.md` (21:15 下書き) への画面の側の答え。
> 段階 1 の形 (`app/web/src/worker/protocol.ts`) はそのまま。ここに書くのは足す物だけ。**作り始めるのは段階 1 が検証部の合格になってから。**

## 1. `API_STAGE2.md` への答え

### そのままでよい物
- 1 章の命令の表は全部この形で使う。`jobId` で取り消す形もよい
- 2 章のマスの層 (`building` `buildingDamage` `fort` `fortHp` `railDamage`) と、それらが変わったマスを `changedHexes` に入れる形
- 3 章の `ledger` `buildQueue` `productionQueue` `depots` `trunkFlows`、数はすべて整数・割合は ‰
- 4 章の決めごと: **生産の列は国に 1 本** (S2-13 の「工場ごとの弾薬の割合」は `setAmmoShare { hex }` で別に持つ)

### 足してほしい物 (画面が式を書き直さないため)
| # | 何を | 形の案 | 使う所 |
|---|---|---|---|
| P1 | マスで建てられる物を一度に | `buildOptions(world, country, hex)` → `{ building, ok, reason?, cost, days }[]` (`buildings.json` の順、全部の種類)。防御物も `fortOptions(world, country, hex)` で同じ形 | S2-12 のパネル (置けない物は暗く、理由をそのまま) |
| P2 | 道を引く前の見積もり | `planEdges(world, country, hexes: number[], edge)` → `{ ok, cost, days, badIndex?, reason? }` (なぞったマスの並び。最初にだめな辺の位置と理由) | S2-12 の「道を引く」 |
| P3 | 開拓できるマスの印 | `colonizeMask(world, country)` → `Uint8Array` (マスの番号で引く、1 = できる)。`foundableMask` と同じ形 | 開拓の重ね色 |
| P4 | 部隊が止まっている理由 | `Unit` に `halted?: 'fuel' \| 'ammo' \| 'food'` (止まっているときだけ)。札の印と「燃料欠乏により停止」に使う | S2-14 |
| P5 | 訓練の場所 | `trainingAt(world, hex)` → `{ unitIds, cap }` (1 マス幅 12) | S2-19 |
| P6 | 再開の待ち | `restartWait(world, country)` → 残りの刻み (0 ならすぐ)、と建国し直したときの保護の週 | S2-15 の負けの画面 |
| P7 | 保存の版 | `serialize` の結果に `version`、`deserialize` が違う版で `SaveVersionError` (理由 「この保存は前の版です」) を投げる。画面はこれで「続きから」を押せなくする (検証部 N14 もこれで片づく) | 保存 |
| P8 | 帳簿はどの国でも呼べる形に | `ledger(world, country)` を他国でも呼べるように (Worker が自分の国だけ送る。開発用の切り替えでは他国も見る。STAGE2 6 章) | S2-11 |
| P9 | 建設中の物をマスで | `buildQueue` の各 job の `hex`・`hexB` で画面が進み具合の輪を描く。**ほかの国の建設中は返さなくてよい** (段階 3 で隠す) | S2-12 |

### 顔と旗の番号 (4 章の残り。画面が決める)
- 旗 `flag: { shape: 0〜7, colors: [c1, c2, c3], emblem: 0〜23 }`。色は `found.json` の 32 色の番号 (国の色と同じ表)
- 顔 `leader.face`: 長さ 6 の番号の並び `[輪郭 0〜5, 髪 0〜11, ひげ 0〜7, 眼鏡 0〜3, 帽子 0〜7, 肌の色 0〜5]`。sim は長さ 6・各 0〜15 だけ確かめて持つ。部品の絵は画面 (平らな形。実在の人物に似せない)
- 指導者の名前 `leader.name`: 2〜12 字 (首都の名前と同じ決まり)

## 2. Worker → 画面 のメッセージに足す物 (`protocol.ts`)
| type | 中身 | 送る時 |
|---|---|---|
| `ledger` | `Ledger` (sim の形そのまま) | ゲームの日の区切り・自分の国の命令が通ったあと |
| `buildQueue` / `productionQueue` | `Job[]` | 列が変わったとき・日の区切り |
| `depots` | `Depot[]` | 重ね表示が「補給」のとき、日の区切り |
| `trunkFlows` | 見ている区画の辺 `{ hexA, hexB, used, capacity }[]` | 重ね表示が「補給」のとき、日の区切り (段階 1 の `supply` と同じく 1 日 1 回まで) |
| `buildOptions` / `fortOptions` / `planEdges` | P1・P2 の答え | 画面が聞いたとき |
| `colonizeMask` | `foundMask` と同じ形 | 重ね表示が「開拓」のとき |
| `map` / `ownership` に足す | 区画ごとに `building` `buildingDamage` `fort` `fortHp` (4 つ × 625) | 段階 1 の持ち主と同じく、変わった区画だけ |
| `units` の `UnitInfo` に足す | `rank`・`exp` (自分の部隊だけ。敵は `rank` だけ)・`training`・`halted` | 段階 1 のまま |

## 3. 地図の描き方 (画面の中だけ。sim には足さない)
- GPU の置き場 aux を見直す: R = 補給の強さ、G = 建物の種類、B = 防御物の種類、A = 下の 6 ビットが壁のつながり (6 辺)・上の 2 ビットが状態 (0 ふつう / 1 建設中 / 2 壊れ度が高い)。川の太さと建国できる所の印は別の置き場 (aux2) へ移す
- **壁のつながり** (21:08 ユーザーの決定、GAME_RULES 6 章): Worker が見えている区画で、防壁のマスごとに 6 辺のとなりを見て「となりも防壁で、支配する国が同じ」ならその辺のビットを立てる。区画の端はとなりの区画も見る。シェーダーはマスの真ん中から立った辺の真ん中へ太い線、ビットが 0 なら短い塔。強さには関わらない (sim の戦いの式は同じマスの物だけ)
- 建物・防御物のアイコンは、寄ったときだけ PixiJS の札 (部隊の札と同じ層の下)。引いたときは描かない

## (中身 4 代目より 11/12 17:5x) 部隊の上限をやめた・城門
- 検証部 PRD-06: 部隊の数の上限はなくなった。国のパネルの「部隊 N / 上限 M (上限を超えている。補充は止まる)」は、`ledger().army` (`{ units, upkeep, paid, income, lowDays }`) を使って「部隊 N・維持 お金 X/日」に変えてほしい (`unitCapOf` はそれまで残す。cap は部隊の数と同じにした)
- 城門: 命令 `convertGate { hex, pace? }`・`convertWall { hex }`、`fortOptions` に gate の行 (防壁のマスでだけ ok)。くわしくは `dev-sim/API_STAGE2.md` 10・11 章
- 運ぶ補給 (S2-06): `Unit.halted` (P4)・`depotsOf`・命令 `prioritizeDepot` / `destroyEdge` / `repairEdge` が入った。`dev-sim/API_STAGE2.md` 12 章
- 18:2x: 倉庫の上限 (DQ18)・`rushExtra`・`cancelRefund` を入れた (API_STAGE2 13 章)

## (中身 2b より 11/12 18:30) 段階 2b の命令と返す物
- `dev-sim/API_STAGE2B.md` にまとめた (研究・設計・改装・艦・航空団・誘導弾・灰燼弾の命令 19 個と、researchView・designPreview・shipsView・wingsView など)。main へ合わせたあとにつないでほしい。`SIM_COMMANDS` に kind を足すこと、生産の画面は units.json の `domain` で分けること

## (中身 4 代目より 11/12 23:4x) 段階 4 の命令と返す物 (株の市場がいちばん先)
- `dev-sim/API_STAGE4.md` にまとめた。**株の市場 (3 章)**: 命令 `buyShares` / `sellShares` / `setCapitalBlock`、一覧 `marketView(world, country)`、開発用「指標を見る」`marketIndicators(world)`、前もって `cannotBuy` / `cannotSell`。外交 (1〜2 章): `propose` / `answerProposal` / `withdrawProposal`、`relationOf`・`relationState`・`world.treaties`・`world.diplo.proposals`。断られた理由に `treaty`・`clause` が付く (条約の断る条項)
- 段階 4 の命令の kind は sim の `STAGE4_COMMANDS` にある (サーバーはこの一覧から受ける。Worker の `SIM_COMMANDS` にも足すこと)

## (中身 4 代目より 11/13 00:2x) 無主地にも道路・鉄道・防壁 (ユーザーの決定)
- `canBuildEdge`・`canBuildFort(…'wall')`・`fortOptions`・`canConvertGate`/`canConvertWall` が、自国のマスに加えて無主地でも ok を返すようになった。ほかの国の土地は「ほかの国の土地には置けない (…)」で断る。形は変えていない (置ける所の表示だけ広がる)
