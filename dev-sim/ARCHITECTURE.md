# ARCHITECTURE — 中身 (sim) の作り

> 2026-11-17 開発部 (中身)。コードの今の形から書いた。使う形 (命令・問い合わせ) は `API.md`、試験は `TESTING_SIM.md`。
> 場所: `app/packages/sim/src` (ルール)・`app/packages/worldgen/src` (世界を作る)・`app/packages/data/src` (表)・`app/server/src` (サーバー)・`app/web/src/worker` (手元の Worker)。

## 1. 全体
- sim は「世界 (`World`) + 命令 → 次の世界」だけを作る。時計・乱数・画面・通信は持たない。
- 同じ世界と同じ命令の列なら、どの端末でも同じ結果 (同じ指紋 `stateHash`)。サーバー・Worker・試験はみな同じ sim を動かす。
- 世界を作るのは worldgen (`generateWorldFromData`)。数は data (`@game/data`) の表から読む。
- 画面には sim の形をそのまま送らない。Worker (`sim.worker.ts`) とサーバー (`room.ts`・`views.ts`・`views2b.ts`) が自分の国の分・見える分だけにして送る (5 章)。

## 2. モジュールの地図 (`app/packages/sim/src`)
### 入り口・状態・道具
| ファイル | 持つもの |
|---|---|
| `index.ts` | 入り口。画面・サーバーが使う物を export する (`SIM_VERSION`) |
| `tick.ts` | `step`・`advance`・`prepareWorld`・`countryHour`。1 刻みの順番 (3 章) |
| `tick2b.ts` | 2b の毎刻み (`tick2b`) と国の 1 日 (`day2b`) のつなぎ |
| `daily.ts` | 国の 1 日 (`countryDay`)・世界の 1 日 (`worldDay`)・掘り込み・維持が払えないときの解散 |
| `state.ts` | 世界の型 (`World`・`Unit`・`Country`・`BuildJob`・`Treaty`・`LogKind` など) |
| `state2b.ts` | 2b の状態 `World.b2` (艦・航空団・設計・灰燼弾・衛星) と、その保存・指紋 |
| `stage6state.ts` | 段階 6 の状態 (`World.s6`・`Country.s6`) |
| `world.ts` | 小さな道具: 地形の値・`atWar`・`Occupancy` (マスにいる部隊)・`addLog`・暦・`sortUnits`・`makeUnit` |
| `hex.ts` | 六角形の座標・区画・マスの層 (`HEX_FIELDS`)・区画の列の差し込み |
| `path.ts` | 道さがし (A*) と出発点の多い最短距離。重さは整数 |
| `fixed.ts` | ×1000 の整数の計算 (`mul`・`mulDiv`・`ratio`・`bonus`・`hash32`)。`makeRng` は worldgen 用 |
| `hash.ts` | 指紋 (`stateHash`・`mapHash`、FNV-1a 32 ビット) |
| `save.ts` | 保存と読み込み (`serialize`・`deserialize`・`SAVE_VERSION`) |
| `upgrade.ts` | `RULES_VERSION`・保存の版の読み替え・更新の日・世界の速さの知らせ |
| `mods.ts` | 段階 5 の一時の効き目と、安定度・緊張度を動かす小道具 |

### 命令
| ファイル | 持つもの |
|---|---|
| `commands.ts` | `Command` の型・`applyCommands`・`acceptCommands`・`orderUnit`・`declareWar`・`cannotDeclareWar` |
| `commands2b.ts` | 2b の命令 (`COMMANDS_2B`・`apply2b`) |
| `stage5d.ts` | 段階 5 の 3 つ (景気・世界の出来事・海峡) の命令と毎日の入口 |
| `stage6.ts` | 段階 6 の命令の入口と世界の 1 日 |
| `stage6b.ts` | 植民地・演習・連盟の参戦の命令の一覧 (`STAGE6B_COMMANDS`) |

### 陸・戦い・補給
| ファイル | 持つもの |
|---|---|
| `move.ts` | 移動と道さがし・入れるか (`canEnter`)・鉄道の移動 |
| `combat.ts` | 陸の戦い (比の形)・退き方・戦場の数字 |
| `occupy.ts` | 占領・首都の陥落・国が負ける・変わったマスの記録 (`Changes`) |
| `fort.ts` | 防御物・防壁と城門の通り方 |
| `fortfire.ts` | 防御物の自動の射撃 (毎刻み) |
| `defense.ts` | 防衛の木の効き目 (防御物の倍率) |
| `supply.ts` | 段階 1 の距離の補給 (試験の小さな世界)・補給の重さ |
| `logistics.ts` | 運ぶ形の補給と補充 (`world.logistics` の世界)・拠点 |
| `veterancy.ts` | 経験・段・訓練 |
| `merge.ts` | 部隊・艦を合わせる |
| `landing.ts` | 上陸に失敗した部隊・海の上に残った部隊の扱い |
| `delegate.ts` | 部隊を任せる |
| `rebels.ts` | 反乱軍 (`REBELS_OFF` で止められる。いまは false) |

### 海・空・誘導弾
| ファイル | 持つもの |
|---|---|
| `naval.ts` | 艦の移動・海戦・輸送船団・上陸 |
| `sealanes.ts` | 海の道 (港と港の線、敵の軍艦で細る・切れる) |
| `seacontrol.ts` | 制海 (区画ごとの海の力。毎刻み作り直す) |
| `air.ts` | 航空団・空域・制空・爆撃・空挺 |
| `airlanes.ts` | 空の道 (自国の空港どうしの線。飛び地への補給) |
| `formation.ts` | 編隊 |
| `missile.ts` | 誘導弾で建物を撃つ・落ちる処理 |
| `wmd.ts` | 灰燼弾と荒れ地 |
| `orbit.ts` | ミサイル発射炉・衛星・大陸間弾道ミサイル・衛星落とし |
| `orbit_stock.ts` | 衛星・弾の在庫 (`orbit.ts` から export) |
| `straits.ts` | 運河・海峡の封鎖 |

### 経済・建設・研究
| ファイル | 持つもの |
|---|---|
| `economy.ts` | 資源の帳簿と 1 日の計算 (`economyDay`・`ledger`) |
| `build.ts` | 建物・辺・防御物の建設、工期、開拓、建設の列 |
| `shape.ts` | 大きな建物の形と `world.bigBuildings` |
| `production.ts` | 生産の列・部隊の出る場所・弾薬の割合 |
| `production2b.ts` | 型で作る・船と飛行機を出す・改装 |
| `models.ts` | 部隊の型 (研究の型・自分の設計) と作れるか |
| `automodel.ts` | 生産の型の自動の切り替え |
| `design.ts` | 自分だけの兵器の設計 |
| `research.ts` | 研究の木・研究点・効き目 (`techEffect`) |
| `tech_buildings.ts` | 研究で開く建物・原子力 |
| `sell.ts` | 資源を売る |
| `boost.ts` | 最強のコードの倍率 (ほかを読まない) |
| `cycle.ts` / `cycleMul.ts` | 景気の波 / その倍率だけ (import の輪を作らない) |
| `worldEvents.ts` | 世界の出来事 |
| `heritage.ts` | 世界遺産 (数には効かない) |

### 国・政治・外交
| ファイル | 持つもの |
|---|---|
| `politics.ts` | 政治の仕組み・政変・安定度と厭戦 |
| `policy.ts` / `policy_ai.ts` | 国の歩み (方針の木) / 毎刻みの進みとコンピューターの選び方 |
| `found.ts` | 建国・引き継ぎ・歩いて開拓・飛び地 |
| `autocolonize.ts` | 自動の開拓 |
| `realm.ts` | 首都名・都市の名前・自分で遷都・解散・型の自動 |
| `diplomacy.ts` | 関係・提案・条約と条項・破棄・同盟・通行・戦勝の点 |
| `council.ts` / `league.ts` | 協約連盟 (会期・議案・制裁) / 毎日の動き (脱退・侵略の見張り・参戦) |
| `market.ts` | 株の市場と資源の相場 |
| `aid.ts` | 物資の援助・貸す・部隊の援助・義勇軍 |
| `colony.ts` | 植民地 |
| `exercise.ts` | 共同軍事演習 |
| `ultimatum.ts` | 最後通牒 |
| `surprise.ts` | 奇襲 |
| `mobilize.ts` | 最後の総動員 (総抵抗) |
| `vassal.ts` | 従属国 (保護国・傀儡国) と平和の合同 |
| `stage6mul.ts` | 段階 6 の倍率だけ |
| `stage6view.ts` | 段階 6 の画面の見え方 (`stage6View`) |
| `gift.ts` / `gift2b.ts` | ギフトコード (`redeemGift`) / その 2b の中身 |

### 見え方・記録
| ファイル | 持つもの |
|---|---|
| `fog.ts` | 霧・監視塔・衛星の視界・見える部隊と戦場 |
| `news/index.ts` | 朝刊 (記録に点数を付けて号を作る) |
| `history/index.ts` | 年表と国境の差分・早送り |

### コンピューター (`ai/`) と留守 (`away/`)
| ファイル | 持つもの |
|---|---|
| `ai/index.ts` | 戦術 (毎刻み)・作戦 (1 日)・戦略 (1 週)・講和 |
| `ai/army.ts` | 軍の数 (維持を収入の 40% まで) |
| `ai/economy.ts` | 建設・弾薬・鉄道の修理 (建設は 1 週に 1 回) |
| `ai/invasion.ts` | 輸送船団での上陸の計画 |
| `ai2b.ts` | 研究・設計・改装・海と空・灰燼弾の判断、国の性格 (`personaOf`) |
| `away/state.ts` | 留守の指示・軍・交代中の印 (段階 3 の命令) |
| `away/run.ts` | 交代中の国を動かす (退く線・守り) |
| `away/ops.ts` | 作戦の線と攻めの矢印 |
| `away/front.ts` | 前線の脅威・目標へ進む・線に並べる (共通の部品) |
| `away/fill.ts` | 交代中の列が空のときの守りの補い |
| `away/grow.ts` | 地図の広がり (帯を足す条件と `growMap`) |
| `away/restart.ts` | 滅んだあとの再開・人どうしの建国 |

## 3. 1 刻みの中の順番 (`tick.ts` の `step`)
処理の順は固定。並べ替えると結果 (指紋) が変わる。
0. `sortUnits` — 部隊を番号の順にそろえる
1. 命令 — `applyCommands` (国の番号 → seq の順。建国・引き継ぎは別の道) → `seaControlTick` (この刻みの制海を 1 回作る)
2. 移動 — `moveUnits` (部隊の番号順)。敵のマスに入ったら `occupy`、ぶつかったら `startBattle`、防壁なら防壁と戦う
3〜4. 戦い・占領 — `resolveBattles` (全戦場を計算してからまとめて反映) → `strandedAtSea` → `fortFire` → `tick2b` (方針の進み・自動の開拓・任せた部隊・荒れ地 (0 時)・衛星と誘導弾・海・空) → `checkCapitals` (首都 72 刻み) → `colonize` (部隊で取る)
5. 戦術 — `aiTactics` → `awayTactics`
6. 国の 1 日 — 国の番号 % 24 がいまの時の国だけ: `countryDay` → `awayDay` → コンピューター (反乱軍を除く) なら `aiArmyDay`、運ぶ形の世界ならさらに `aiEconomyDay`。作戦 `aiDay` (`aiOperations`・`invasionStep`・週 1 回の `aiStrategy`) と `aiWalkClaimDay` は、段階 1 の世界では同じ時、運ぶ形の世界では 12 時間ずらす (国の番号 + 12 の時)
7. 世界の 1 日 (0 時だけ) — `removeRebels` (止めたとき) → `worldDay` (世界遺産・反乱軍の後片付け・軍備の拡大の緊張・平和の緊張) → `diploDay` → `stage6Day` (最後通牒・奇襲・従属国) → `councilDay` (連盟の `leagueDay` も) → `stage5dDay` (月はじめは景気と出来事の月の処理、毎日 景気・出来事・海峡) → `marketDay` → `aidDay` → `exerciseDay`
8. 掘り込みと結束の戻り — `entrench` → 戦っていない陸の部隊の結束を戻す (糧食・維持・研究 `orgRecovery`)
9. `world.tick++`、`StepResult` を返す (変わったマス・区画は番号の順)

### 国の 1 日 (`daily.ts` の `countryDay`)
`seaLanesDay` → `airLanesDay` → `exclaveDay` → (反乱軍はここで `logisticsDay` だけ) → `politicsDay` → `economyDay` → `colonyDay` → `mobilizeDay` → `stage5dCountryDay` → `researchDay` → `day2b` (コンピューターは `ai2bDay`、人は `delegateDay`、そのあと衛星・海・空の 1 日) → `buildDay` → `productionDay` → `trainingDay` → 補給: 運ぶ形の世界は `logisticsDay` → `armyDisbandDay`、段階 1 の世界は `computeSupply` → 回復・補充 → `armyDisbandDay`

### 刻みの間合い
| 間合い | 何が動くか |
|---|---|
| 毎刻み | 命令・移動・戦い・占領・防御物の射撃・海と空・誘導弾・衛星・方針の進み・任せた部隊の下がる決まり・戦術・掘り込み・結束 |
| 国ごとに 1 日 1 回 (国の番号 % 24 の時) | 帳簿・建設・生産・研究・補給・補充・政治・植民地・訓練・作戦 |
| 世界の 1 日 (0 時) | 緊張度・外交・段階 6・連盟・景気と出来事と海峡・株・援助・演習 |
| 国ごとに 1 週 1 回 (日 % 7 = 国の番号 % 7) | 戦略 (`aiStrategy`)・コンピューターの建設 (`ai/economy.ts`)・コンピューターの提案 (`diplomacy.ts`)・灰燼弾の判断・発射炉・植民地の自動・義勇軍の判断 |
| 世界の 7 日ごと (日 % 7 = 0) | 株の配当・52 週の記録・コンピューターの売り買い (`market.ts`) |
| 毎月 1 日 | 景気の月の処理・世界の出来事が起こるか (`stage5dDay`) |
| 暦の 1 年ごと (1 月 1 日) | 軍備の拡大の緊張 (`armyGrowthTension`、運ぶ形の世界) |
| 会期ごと (8,640 刻み、`world.council.next`) | 協約連盟の総会 |

## 4. 決まった計算 (どの端末でも同じ)
- 数はみな整数。小数の表は data の読み込み (`milli` = `Math.round(x * 1000)`) だけで ×1000 の整数にする。sim の中の割り算のあとは `Math.floor` (`fixed.ts`)。
- 運は使わない。同点は「番号の小さい方」。乱数の代わりが要るときは `hash32` (決まった計算)。`makeRng` は worldgen だけ。
- ESLint (`app/eslint.config.js`) が `packages/sim/src`・`packages/worldgen/src` で止める物:
  - `Math.` の `sin` `cos` `tan` `asin` `acos` `atan` `atan2` `exp` `expm1` `log` `log2` `log10` `log1p` `pow` `hypot` `cbrt` `sinh` `cosh` `tanh` `random`
  - `Date.now`・`performance.now`・`new Date`、累乗の `**`
  - 大域の `window` `document` `self` `fetch` `setTimeout` `setInterval`
- 決まった順: 部隊は番号の順 (`sortUnits`)、国は番号の順、命令は国 → seq の順、マスは区画の番号 → 区画の中の順 (`forEachHex`)。`Map`・`Set` を回すときも、結果に効くなら番号で並べてから。
- 計算のための入れ物 (`WeakMap` の cache。`seacontrol.ts`・`sealanes.ts`・`supply.ts`・`diplomacy.ts` など) は保存しない。作り直しても同じ答えになる物だけ置く。制海は刻みの中で `seaControlTick` が作り直す (画面が刻みのあいだに作った物を使わない)。
- 問い合わせの `〜Of` (入れ物がなければ作る) を step の外で呼ぶと指紋が変わる。サーバーは `views2b.ts` の `peek` で包む。
- Chrome 系と Safari 系で同じ指紋になることは `RESEARCH.md` の試しで確かめた。

## 5. 指紋と保存
### 指紋 (`hash.ts`)
- `stateHash(world)`: FNV-1a 32 ビット。地図 (`mapHash`)・種・刻み・緊張度・補給・部隊・国・戦争・戦場・列・拠点・条約・記録の数などを、決まった順で混ぜる。2b は `hash2b`。
- **新しい欄は使ったときだけ指紋に入れる**: `if (world.aid) …`・`if (u.volunteer) …`・`if (c.policy) …` のように、ない (undefined) なら何も混ぜない。こうすると、その仕組みを使わない世界と今までの保存は前と同じ指紋のまま。首都名などの見た目だけの欄は入れない。
- 足したら試験で確かめる: 使わない世界の指紋が前と同じ (`landsupply.test.ts` の止めた `testWorld` の指紋 `15261519`、`seacontrol_hash.test.ts` の 2 つ)・保存の前後で同じ。

### 保存 (`save.ts`)
- `serialize` は構造化複製できる素の値 (IndexedDB・サーバーの store にそのまま)。マスの層は区画ごとに 625 マス分だけ詰める。`version` (= `SAVE_VERSION`) と `rules` (= `RULES_VERSION`) を入れる。
- 使っていない欄は書かない (`...(world.aid ? { aid } : {})`)。読むときも同じ。
- `deserialize` は `upgradeSave` で古い版を読み替える。読めなければ `SaveVersionError`。読み込みのあと `settleOldSeaOrders` (消えた `sea` の命令の途中の部隊を直す)。

### 版
| 版 | いま | 上げるとき |
|---|---|---|
| `SAVE_VERSION` (`save.ts`) | 5 | 保存の形を変えたとき。`upgrade.ts` の `UPGRADES[前の版]` に読み替えを 1 つ足す (いまは 3 → 4・4 → 5。読める最も古い版 3) |
| `RULES_VERSION` (`upgrade.ts`) | 24 | 表・決まりを変えて世界の結果が変わるたび。行のコメントに何を変えたか書く |
- 欄を足すだけ (ない = 使っていない) なら `SAVE_VERSION` は上げない (2b のあとの欄はみなこの形)。
- 命令の記録からの作り直しは同じルールの版の中だけ (`canReplay`)。
- 更新の日 (サーバーが進める): 予告 `announceUpdate` → その刻みで止めて `serialize` → 新しい sim で `deserialize` → (帯を足すならここで `growMap`) → `finishUpdate` → 指紋と写しを取り直す。

### 新しい仕組みを足すときの手順
1. `state.ts` (か `state2b.ts`・`stage6state.ts`) に省ける欄 (`?`) で足す。
2. `save.ts` の `serialize`・`deserialize` に「あるときだけ」で足す。
3. `hash.ts` に「あるときだけ」で足す。
4. 命令なら一覧 (`〜_COMMANDS`) に入れる。サーバーは一覧から受ける。Worker の `SIM_COMMANDS` は手で足す。
5. `RULES_VERSION` を +1 して行に書く。
6. 試験: 使わない世界の指紋が前と同じ・保存の前後で同じ・同じ命令で同じ指紋。

## 6. 表 (`app/packages/data`)
`src/index.ts`・`src/stage2.ts`・`src/stage5d.ts`・`src/stage6a.ts` が読んで、名前を付けて export する。
| ファイル | 中身 (export の名前) |
|---|---|
| `json/terrain.json` | 地形・都市・川・道 (`terrains`・`TERRAIN`・`terrainByKey`・`cityTerrain`・`riverRule`・`infraRule`) |
| `json/units.json` | 部隊の種類 44 (陸・海・空・在庫。`unitDefs`・`unitTypeByKey`) |
| `json/rules.json` | 時間・暦・幅・移動・回復・緊張度・コンピューター (`rules` は ×1000、`plain` はそのまま) |
| `json/combat.json` | 陸の戦いの数 (`combat`) |
| `json/supply.json` | 段階 1 の距離の補給 (`supplyRules`) |
| `json/found.json` | 建国・色・名前の長さ (`found`) |
| `json/stage1.json` | 段階 1 だけの設定 (`stage1`) |
| `json/nations.json` / `sketch.json` / `names.json` | 予備の生成用の国・文字の地図・地名の部品 (`nations`・`sketch`・`nameParts`) |
| `json/stage2/buildings.json` | 建物の一覧・工期・研究所・作業所 (`buildingsTable`) |
| `json/stage2/fortifications.json` | 防御物 (城門は最後。`fortsTable`、`hpScale` 10) |
| `json/stage2/resources.json` | 資源・人口・税・弾薬・部隊の維持 (`resourcesTable`) |
| `json/stage2/logistics.json` | 運ぶ形の補給・幹線・港・海の道 (`logisticsTable`) |
| `json/stage2/politics.json` | 政治の仕組み・政変・安定度・遷都 (`politicsTable`) |
| `json/stage2/veterancy.json` | 経験と段 (`veterancyTable`) |
| `json/stage2/vision.json` | 視界と監視塔 (`visionTable`) |
| `json/stage2/tech.json` | 研究の節 (`techTable`) |
| `json/stage2/design.json` | 設計の点と重さ (`designTable`) |
| `json/stage2/wmd.json` | 灰燼弾・誘導弾の数 (`wmdTable`) |
| `json/stage3/newspaper.json` | 朝刊の点数・見出し (`newspaperTable`) |
| `json/stage4/diplomacy.json` | 関係・提案・条項・ひな形・戦勝の点 (`diplomacyTable`) |
| `json/stage4/market.json` | 株の市場 (`marketTable`) |
| `json/stage4/council.json` | 協約連盟 (`councilTable`、会期 8,640 刻み) |
| `json/stage5/aid.json` | 援助・義勇軍 (`aidTable`) |
| `json/stage5/policy.json` | 国の歩み (`policyTable`) |
| `json/stage5/economy.json` | 景気の波 (`cycleTable`) |
| `json/stage5/events.json` | 世界の出来事 (`worldEventsTable`) |
| `json/stage5/blockade.json` | 海峡の封鎖 (`blockadeTable`) |
| `json/stage5/heritage.json` | 世界遺産の種類 (`heritageTable`) |
| `json/stage6/colony.json` / `exercise.json` | 植民地 / 演習 (`colonyTable`・`exerciseTable`) |
| `json/stage6/ultimatum.json` / `surprise.json` / `mobilize.json` / `vassal.json` | 最後通牒・奇襲・総動員・従属国 (`ultimatumTable`・`surpriseTable`・`mobilizeTable`・`vassalTable`) |
| `world/` | 世界づくり部の地図 (`map.bin.gz`・`roads.bin.gz`) と国・町・区域・はじめの建物・性格・遺産・海峡 (`worldNations`・`worldSites`・`worldZones`・`worldStartBuildings`・`worldProfiles`・`worldMeta`・`worldHeritage`・`straitDefs`)。帯は `world/strips/` (`npm run sync-world` で写す) |

## 7. 画面へ届く道
### 手元 (Worker: `web/src/worker/sim.worker.ts`・`protocol.ts`)
- 画面 → Worker (`ToWorker`): `newWorld` `view` `setSpeed` `command` `save` `load` `saveInfo` `autoSave` `fog` `overlay` `buildCheck` `buildPreview` `prodCheck` `tracePlan` `traceBuild` `foundCheck` `foundColors` `takeOverCandidates` `countryStats` `warCheck` `battleInfo` `research` `market` `army` `diplo` `diploCheck` `designPreview` `refitOptions` `wmdCheck` `newspaper` `history` `replay` `chat` `admin` `giftCreate` `giftList` `giftRevoke` `redeem` `device` `push`、開発用 `devGrowMap` `devAdvance` `devSkyDemo` `devPlace` `devGift`
- Worker → 画面 (`FromWorker`): `map` `tick` `ownership` `countries` `log` `units` `unitSummary` `supply` `foundMask` `fogMask` `infra` `bigBuildings` `battles` `battleInfo` `peaceOffers` `player` `commandResult` `ledger` `buildQueue` `prodQueue` `prodEstimates` `buildOptions` `buildPreview` `tracePlan` `batchProgress` `depots` `awayState` `research` `policy` `designPreview` `refitOptions` `naval` `seaLanes` `airLanes` `stage5` `wmdCheck` `market` `armyList` `diplo` `diploCheck` `editions` `history` `replayFrame` `updateNotice` `foundCheck` `foundColors` `takeOverCandidates` `warCheck` `countryStats` `saveInfo` `saved` `devAdvanced` `worldSpeed` `adminState` `adminLog` `gifts` `deviceKey` `deviceLink` `devices` `invite` `people` `pushKey` `pushState` `chat` `chatError` `chatReports` `error`
- 命令は `SIM_COMMANDS` にある kind だけ受ける (`API.md` 3.11)。時刻 → 刻みは `MS_PER_TICK_AT_X1` (= 3,600,000 ÷ 720) と速さで Worker が数える。
- Worker とサーバーが同じ形を作るための部品: `worker/diplo.ts` (`buildDiploView`・`diploCheck`)・`worker/market.ts` (`buildMarketView`)・`worker/armyList.ts` (`armyList`)。`worker/walls.ts` (防壁のつながり)・`shade.ts` (陰)・`saveStore.ts` (IndexedDB) は Worker だけ。

### サーバー (`app/server/src`)
- 画面 → サーバー (`ClientMsg`、`protocol.ts`): `hello` `view` `command` `ping` `leave` `foundCheck` `foundColors` `takeOverCandidates` `warCheck` `countryStats` `battleInfo` `research` `market` `army` `diplo` `diploCheck` `designPreview` `refitOptions` `wmdCheck` `tracePlan` `overlay` `history` `redeem` `giftCreate` `giftList` `giftRevoke` `admin` `device` `push` `chat`
- サーバー → 画面 (`ServerMsg`): `welcome` `map` `tick` `ownership` `countries` `log` `units` `unitSummary` `infra` `bigBuildings` `tracePlan` `battles` `player` `ledger` `peaceOffers` `supply` `foundMask` `ack` `reject` `commandResult` `pong` `foundCheck` `foundColors` `takeOverCandidates` `warCheck` `countryStats` `battleInfo` `serverLog` `newspaper` `history` `adminState` `deviceKey` `deviceLink` `devices` `invite` `people` `pushKey` `pushState` `left` `chat` `chatError` `chatReports` `speed` `updateNotice` `error` `gifts` `awayState`。下の `sendOwn` の物 (`buildQueue` `prodQueue` `naval` `depots` `seaLanes` `airLanes` `stage5` `policy` `research` `market` `armyList` `diplo`) は Worker と同じ形で、`ServerMsg` の型には書かずに送っている。
- 命令: `command { id, cmd, country? }` → `SERVER_COMMANDS` にあれば記録して `ack { id, tick }` と `commandResult`。次の刻みで sim に渡し、sim が断ると `reject { code: 'sim', reason }`。受け口の断り (`unknownCommand` `noCountry` `notYourUnit` `taken` `tooMany` ほか) は `REJECT`。1 人 1 秒 20・1 刻み 40 まで。
- 刻みのあと (`room.ts`): つないでいる人ごとに `tick` → `ownership` → `countries` → 見ている区画の `infra` → `units`・`unitSummary` (`sendView`) → 見える `log` → `sendOwn`。
- `sendOwn(x, me, fog, force?)`: 前と同じなら送らない (`once`)。`battles` (霧) → `bigBuildings` → (生きている国だけ) `ledger` (+ `ledgerExtra`) → `buildQueue` → `prodQueue` → `naval` (霧) → `depots` → `seaLanes` → `airLanes` → `stage5` → `policy` → 開いているときだけ `research`・`market`・`armyList` → `diplo` (1 ゲーム日に 1 回作り、変わったら) → `awayState` → `peaceOffers` → 重ね表示が補給なら `supply`。
- 霧はサーバーの `fog.ts` (`Fog`) が国ごとに作る。sim の形を作る関数は `views.ts` (`countryViews` `unitsMsg` `mapMsg` `ownershipMsg` `infraMsg` `battlesMsg` `visibleLog`)・`views2b.ts` (`researchMsg` `marketMsg` `diploMsg` `navalMsg` `policyMsg` `seaLanesMsg` `airLanesMsg` `depotsMsg` `stage5Msg` ほか、`peek` で包む)・`plan.ts` (`tracePlan` `bigBuildingsMsg` `foundLook`)。
- 時計は `clock.ts` (1 刻み = 現実 5 秒 × 速さ)。1 回の起き上がりで計算する刻みには上限がある (Cloudflare の計算時間のため)。
