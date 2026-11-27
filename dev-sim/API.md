# API — 画面 (Worker)・サーバーから sim を使う形

> 2026-11-17 書き直し (開発部 中身)。コードの今の形から作った。`API_STAGE2.md`・`API_STAGE2B.md`・`API_STAGE4.md` はここへまとめた。
> 中身の作り (処理の順・決まった計算・指紋と保存・表・画面への届け方) は `ARCHITECTURE.md`、試験は `TESTING_SIM.md`。
> いまの版: `RULES_VERSION` 24 (`upgrade.ts`)・`SAVE_VERSION` 5 (`save.ts`)・`SIM_VERSION` 1 (`index.ts`)。

## 0. 決まり
- 画面・サーバーは `@game/sim` (`app/packages/sim/src/index.ts`) から import する。世界を作るのは `@game/worldgen`、表は `@game/data`。
- sim は時計・乱数・画面・通信を使わない。世界を変える入り口は `step(world, commands)` だけ (止めている間は `acceptCommands`)。
- 数はみな整数。兵力・結束・資源・お金・関係などは × 1000、割合は ‰。画面は割り算しない。
- マスの番号 = 区画の番号 × 1024 + 区画の中の位置 (0〜624)。区画は 25 × 25 (`CHUNK`・`CHUNK_HEXES`・`CHUNK_STRIDE`)。
- 1 刻み = ゲーム 1 時間。1 日 = 24 刻み (`TICKS_PER_DAY`)。×1 の速さで 1 刻み = 現実 5 秒 (720 刻み = 現実 1 時間 = ゲーム 1 か月)。
- 名前が `〜Of(world…)` の関数 (`researchOf`・`b2`・`diploOf`・`marketOf`・`councilOf`・`aidOf`・`coloniesOf`・`exercisesOf`・`straitsOf`・`s6Of`・`wmdOf`・`autoColonizeOf` など) は、入れ物がなければ世界に作る。step の外で呼ぶと指紋が変わる。サーバーは `views2b.ts` の `peek` で呼んだあと消す。Worker の `worker/diplo.ts` はこれらを呼ばない。

## 1. 世界を作る
| 関数 | 中身 |
|---|---|
| `gunzip(bytes)` (worldgen) | gzip を解く (DecompressionStream) |
| `generateWorldFromData(bytes, seed?, { jitter?, roads? }?)` (worldgen) | 世界づくり部の地図 (`@game/data/world/map.bin.gz` を解いた物) から世界を作る。戻り値は `World & { places: PlaceName[] }` |
| `prepareWorld(world)` | 作った直後に 1 回: 全部の国の補給を測る。Worker・サーバー (`do.ts`・`main.local.ts`) とも `generateWorldFromData` のあとに呼ぶ |
| `generateWorld({ seed, … })` (worldgen) | 予備・試験用: 文字の下書きから地図ごと作る |
| `generateStrip(seed, n, rows?)` + `growMap(world, columns, opts?)` | 地図の帯 (区画の列 4 本) を東の嵐の帯の岸に足す。サーバーは更新の日に step の外で呼ぶ |
| `insertChunkColumns(layout, atOrderIndex, columns)` | 区画の列を差し込む (もとのマスの番号は変わらない。列の数字はずれる) |

## 2. 進める
```ts
const r = step(world, [{ country, seq, cmd, role? }]);   // 1 刻み
r.world         // 同じ world (書きかえた物)
r.rejected      // Rejection[]: 捨てた命令と理由 (日本語 1 行)
r.changedHexes  // 持ち主・支配が変わったマス (番号の順)
r.changedChunks // 部隊が動いた・増えた・消えた区画 (番号の順)
r.removedUnits  // 消えた部隊の番号
r.defeated      // 負けた国 { country, by }
r.log           // この刻みに増えた世界の記録 (LogEntry)
```
| 関数 | 中身 |
|---|---|
| `step(world, commands?)` | 1 刻み。命令 → 移動 → 戦い … の順 (`ARCHITECTURE.md` 2 章) |
| `advance(world, n)` | 命令なしで n 刻み (試験・まとめて進める用) |
| `acceptCommands(world, list)` | 止めている間に命令をすぐ受け付け、`Rejection[]` を返す。時間は進めない。次の step の命令と同じ結果。建国で変わったマスは changedHexes に出ないので画面は読み直す |
| `countryHour(country)` | 国の 1 日の処理をする時 (0〜23 = 国の番号 % 24) |
| `dateOf(tick)` / `dateText(tick, withHour?)` | 刻み → 暦 `{ year, month, day, hour }` /「協約暦 18 年 3 月 14 日 06:00」 |
| `WORLD_SPEEDS` | 世界の速さ `[0.5, 1, 2, 4]`。速さはサーバーの時計だけで、世界の中身には入れない |

- 封 `CommandEnvelope = { country, seq, cmd, role? }`。`country` = 出した国、`seq` = 受け付けた順 (国の番号 → seq の順で処理)。`role` = `'player' | 'server' | 'admin'` (サーバーが付ける。なし = player)。
- `Rejection = { country, seq, kind, reason, unitId?, treaty?, clause?, item?, jobId? }`。`treaty`・`clause` は条約の断る条項で断ったとき。`item` は `buildBatch` の何番目か、`jobId` は `cancelBuildMany` の工事。

## 3. 命令 (`Command`)
送る国 = 封の `country`。死んだ国の命令は「その国はもうない」で断る (建国・引き継ぎを除く)。条約の断る条項 (`treatyBlock`) はほとんどの命令の前に見る。「送る」の欄: 自 = 自分の国 (生きている)。

### 3.1 陸の部隊・戦争・国 (`commands.ts`)
| kind | 欄 | 送る | 中身 |
|---|---|---|---|
| `move` / `attack` | `unitIds, target` | 自 | 動く / 攻める。どちらも `orderUnit` を通る (海の上の部隊・郷土守備旅団の外・立て直し中は断る) |
| `hold` | `unitIds` | 自 | その場で止まる |
| `declareWar` | `target, surprise?` | 自 | 宣戦。先に `cannotDeclareWar(world, from, target)`。`surprise` = 奇襲 (`cannotSurprise`) |
| `proposePeace` | `target` | 自 | 講和 (`peaceAllowed` を満たすときだけ。すぐ結ぶ) |
| `answerPeace` | `from, accept` | 自 | コンピューターからの申し入れ (`world.peaceOffers`) に答える |
| `renameCountry` | `name, color` | 自 | 国名と色 (`colorTaken` で似た色を断る) |
| `setPlayer` | `isPlayer` | 自 (開発用) | 遊ぶ人の国にする。サーバーは遊ぶ人から受けない (`SERVER_ONLY`) |
| `foundCountry` | `capitalHex, name, color, capitalName, gov?, flag?, leader?` | 0 か滅んだ国 | 建国。先に `canFoundAt`・`foundingPlan`。滅んでから 12 か月は `restartBlock` で断る。`flag { shape, colors[3], emblem }`・`leader { name, face[] }` は形の確かめと保持だけ |
| `takeOverCountry` | `country` | 0 か滅んだ国 | `takeOverCandidates(world)` の国を引き継ぐ |

### 3.2 建設 (`build.ts`)
| kind | 欄 | 中身 |
|---|---|---|
| `build` | `hex, building, rot?, dir?, pace?` | 建物 (`buildings.json` の key)。`dir` は `rot` の前の名前。大きな建物は `rot` で向き |
| `buildEdge` | `hexA, hexB, edge: 'road'\|'rail', pace?` | 道路・鉄道を 1 辺 |
| `buildFort` | `hex, fort, rot?, pace?` | 防御物 (`fortifications.json` の key。1 マス 1 つ。大要塞は `rot`) |
| `buildMany` | `fort, hexes, pace?, replace?` | 1 マスの防御物をまとめて (置けないマスはとばす)。見積もり `planBuildMany` |
| `buildBatch` | `items: BatchItem[], pace?` | まとめて建てる (`{ what: 'building'\|'fort'\|'edge', key, hex, hexB?, rot?, pace? }`)。断った物は `Rejection.item`。画面はまだ使っていない |
| `cancelBuildMany` | `ids?, batch?` | まとめて取り消す。断った工事は `Rejection.jobId` |
| `repair` | `hex, pace?` | 壊れた建物を直す |
| `demolish` | `hex, what: 'building'\|'fort'` | 自分で壊す |
| `convertGate` / `convertWall` | `hex, pace?` / `hex` | 防壁 → 城門 / 城門 → 防壁。見積もり `canConvertGate`・`canConvertWall` |
| `destroyEdge` / `repairEdge` | `hexA, hexB` | 自国の鉄道を壊す / 壊れた鉄道を直す (`canRailWork`) |
| `colonize` | `hex` | となりの無主地を開拓 (`canColonize`・`colonizeMask`) |
| `rushBuild` | `jobId` | 急ぎに上げる (差額は `rushExtra`) |
| `cancelBuild` | `jobId` | 取り消す (戻りは `cancelRefund`) |
- `pace` = `'rush' | 'normal' | 'slow'` (`BuildPace`)。

### 3.3 生産・補給・訓練・政治
| kind | 欄 | 中身 |
|---|---|---|
| `queueProduction` | `unitType, count, model?, deliverTo?` | 生産の列の最後に足す。`unitType` = `units.json` の key、`model` = 研究の節の key か `'d' + 設計の番号`、`deliverTo` = 部隊の援助の相手 |
| `editProduction` | `jobId, op: 'remove'\|'up'\|'down'` | 列の取り消し・並べ替え |
| `setSpawn` | `item: jobId \| 'default', hex` | 作った部隊の出る都市・町 |
| `setAmmoShare` | `hex, permille` | 軍需工場ごとの弾薬の割合 (0〜1000) |
| `prioritizeDepot` | `hex, on` | 拠点の「優先」 |
| `train` / `stopTrain` | `unitIds` | 訓練 (平和な間だけ)。先に `cannotTrain`・`trainingAt` |
| `changeGov` | `gov` | 政変 |
| `redeemGift` | `gift: 'admin'\|'friend', nation, pack, codeId?, name?` | ギフトコード。`admin` は role `admin` だけ、`friend` は role `server` か `admin` だけ。`pack` = 最強の名前か `{ items: GiftItem[] }` |

### 3.4 段階 2b (`commands2b.ts`、一覧 `COMMANDS_2B`)
| kind | 欄 | 中身 |
|---|---|---|
| `research` | `node, op?: 'add'\|'remove'\|'up'\|'down'\|'front'` | 研究の列 |
| `setResearchBudget` | `money` | 研究予算 (お金/日) |
| `shutdownReactor` / `startReactor` | `hex` | 原子力の安全停止 / 動かす |
| `designWeapon` / `deleteDesign` | `node, name, alloc` / `id` | 自分だけの設計。下見 `designPreview` |
| `refit` | `unitIds, to` | 改装 (`to` = 部隊の key・研究の節の key・`'d' + 番号`)。先に `cannotRefit` |
| `shipMove` | `shipIds, target` | 艦を動かす |
| `loadShip` / `landShip` | `shipId, unitIds` / `shipId, target` | 輸送船団に積む / 浅い海から上陸 |
| `airMission` | `wingIds, mission, hex, supplyUnit?` | 空の任務 (`superiority` `intercept` `support` `strategic` `naval` `transport` `recon` か `none`) |
| `airBase` | `wingIds, hex, carrier?` | 航空団の基地 (空港のマス / 空母) |
| `paradrop` | `unitIds, wingId, target` | 空挺の降下 |
| `missileStrike` | `brigade, target, edgeDir?` | 誘導弾で建物・鉄道の辺を撃つ (`cannotMissile`) |
| `buildWmd` / `dismantleWmd` | なし | 灰燼弾を作る / 解体 (`cannotBuildWmd`) |
| `launchWmd` | `carrierId, targetHex` | 灰燼弾を使う (`cannotLaunchWmd`。確認 2 回は画面) |
| `launch` | `site, payload: 'satellite'\|'icbm'\|'asat', zone?, target?, edgeDir?, sat?, wmd?` | ミサイル発射炉から打ち上げ (`cannotLaunch`) |
| `satWatch` / `satRetire` | `sat, zone` / `sat` | 衛星の見張る空域 / 衛星を外す |
| `startPolicy` / `cancelPolicy` / `repickPolicy` | `key` / なし / `trunk` | 国の歩み (方針の木)。先に `cannotPolicy` |
| `mergeUnits` / `mergeShips` | `unitIds` / `shipIds` | 同じマスの同じ種類を 100% まで詰める |
| `formFlight` / `disbandFlight` / `flightMission` | `name, wingIds` / `id` / `id, mission, hex` | 編隊 |
| `sellResource` | `res, amount` | 資源を売る (`sellLeftToday`・`sellPriceFor`) |
| `setDelegate` | `target, on, mission?, hex?, boldness?, retreat?` | 部隊を任せる。`mission` = `hold` `push` `advance` `colonize` `claim` |
| `setAutoColonize` | `on?, policy?, mark?, reserve?, slots?` | 自動の開拓 (`policy` = `round` `resource` `toward`) |
| `announceUpdate` | `at, note?` | 更新の日の予告。role `admin` か `server` だけ |
| `announceSpeed` | `speed` | 世界の速さを変えた知らせ。role `admin` か `server` だけ |

### 3.5 留守・作戦の線 (段階 3a、`away/state.ts`、一覧 `STAGE3_COMMANDS`)
| kind | 欄 | 中身 |
|---|---|---|
| `setAway` | `nation, on` | 交代中の印。role `server` か自分の国だけ |
| `setArmy` / `disbandArmy` | `army?, name?, units` / `army` | 軍を作る・入れ替える / なくす |
| `setAwayOrder` | `army? \| unit?, order: AwayOrder \| null` | 留守の指示 (`hold` `holdLine` `advance` `fallback`) |
| `setAwayPolicy` | `policy: 'defend'\|'expand'\|'economy'` | 留守の方針 |
| `setAutoReply` | `rules: AutoReplyRule[]` | 外交の自動の答え (`kind` = ひな形の key・`'*'`・`'allyCall'`・`'council'`) |
| `setFrontLine` | `army, line` | 作戦の線 (`[]` で消す) |
| `setArrows` | `army, stages: ArrowStage[]` | 攻めの矢印 (3 段まで) |

### 3.6 外交・市場・連盟 (一覧 `STAGE4_COMMANDS`。`buildBatch`・`cancelBuildMany` と市場・会議の命令も入っている)
| kind | 欄 | 送る | 中身 |
|---|---|---|---|
| `propose` | `target, template, clauses?, days?, filed?` | 自 | 提案。`template` = `diplomacy.json` の key (`nonAggression` `alliance` `passage` `trade` `peace` `tech` `blueprint` `council`) |
| `answerProposal` | `id, accept` | 受けた国 | 受けると条約を結ぶ |
| `withdrawProposal` | `id` | 出した国 | 取り下げ |
| `breakTreaty` | `id` | 自 | 条約を破棄 (罰あり) |
| `seize` | `id` | 受け取る国 | 賠償の未払いの差し押さえ |
| `answerAllyCall` | `enemy, join` | 同盟国 | 参戦するか |
| `leaveAlliance` | `id` | 自 | 同盟を 30 日後に解く |
| `requestSample` | `design` | 自 | 図面の見本の試験 (結果は `designSample`) |
| `buyShares` / `sellShares` | `share, count` | 自 | 株 (`cannotBuy`・`cannotSell`) |
| `setCapitalBlock` | `on` | 自 | 資本の封鎖 |
| `submitMotion` | `motion: MotionInput` | 加盟国 | 議案 (`sanction` `sanction2` `sanction3` `disarm` `ceasefire` `recognize` `wmdReduce` `expel` `join` `aggression` `unblock`) |
| `supportMotion` | `id, on` | 加盟国 | 議案を支持 |
| `setVote` | `id, vote: 'yes'\|'no'\|'abstain'` | 加盟国 | 前もって票 |
| `leaveCouncil` | `leave` | 自 | 脱退の予告 (180 日) / 取り消し・加盟の申請 |
| `joinLeagueWar` | `aggressor` | 加盟国 | 侵略の認定のあと被害国の側で参戦 (一覧は `COUNCIL_COMMANDS`・`STAGE6B_COMMANDS`) |

条項 `ClauseInput` (提案・最後通牒の `clauses`):
| kind | 欄 |
|---|---|
| `nonAggression` / `alliance` / `statusQuo` | なし |
| `passage` | `grantor?` (なしはおたがい) |
| `trade` | `from, give, giveAmt, get, getAmt` |
| `reparation` / `royalty` | `payer, res, perDay, days` |
| `payment` | `payer, res, amount` |
| `territory` | `from, hexes` |
| `demilitarized` | `country, hexes` |
| `armyCap` | `country, what, max` (`what` = `land` `sea` `air` か部隊の key) |
| `tech` | `from, node` |
| `blueprint` | `from, design, lease?` |
| `puppet` | `country` (講和だけ。段階 6) |

### 3.7 国と軍の小さな機能 (`realm.ts`、一覧 `REALM_COMMANDS`)
| kind | 欄 | 中身 |
|---|---|---|
| `renameCapital` | `name` | 首都名 |
| `namePlace` | `hex, name` | 自国の都市・町の名前 (`world.placeNames`) |
| `moveCapital` | `hex, capitalName?` | 自分で遷都 (先に `cannotMoveCapital`) |
| `disbandUnits` | `unitIds?, shipIds?, wingIds?` | 解散 |
| `setAutoModel` | `on` | 生産の型の自動の切り替え |

### 3.8 援助・義勇軍 (段階 5、`aid.ts`、一覧 `AID_COMMANDS`)
| kind | 欄 | 中身 |
|---|---|---|
| `sendAid` | `to, res, amount, days` | あげる (days 0 = 1 回)。先に `aidBlock`・`aidQuote`・`aidRoute` |
| `stopAid` | `id` | やめる |
| `setAidAccept` | `mode: 'all'\|'friends'\|'none'` | 受け取りの設定 |
| `offerLoan` / `answerLoan` | `to, res, amount, days, repay: 'money'\|'same'` / `id, accept` | 貸す / 答える (受けた国) |
| `sendVolunteers` | `to, units, count?` | 義勇軍 (`volunteerBlock`・`volunteerCap`)。units が空なら sim が count 個選ぶ |
| `recallVolunteers` | `units` | 戻す |

### 3.9 段階 5 の世界 (`stage5d.ts`、一覧 `STAGE5D_COMMANDS`)
| kind | 欄 | 中身 |
|---|---|---|
| `answerEvent` | `id, option` | 世界の出来事の選び |
| `setStraitMode` | `strait, mode: 'open'\|'toll'\|'closed', targets?` | 海峡・運河の形 (`targets` = `'war'`・`'others'`・国の番号の列) |
| `economyPolicy` | `policy: 'public'\|'tighten'` | 公共の工事 / 引き締め |

### 3.10 段階 6 (`stage6.ts`・`colony.ts`・`exercise.ts`、一覧 `STAGE6_COMMANDS`・`STAGE6B_COMMANDS`)
| kind | 欄 | 送る | 中身 |
|---|---|---|---|
| `ultimatum` | `to, clauses, days?, dropAlliance?, leaveCouncil?, borderHexes?` | 自 | 最後通牒 (`cannotUltimatum`) |
| `answerUltimatum` / `withdrawUltimatum` | `id, accept` / `id` | 受けた国 / 出した国 | 答える / 取り下げ |
| `totalResistance` | `on` | 自 | 最後の総動員 (`cannotResist`) |
| `makeProtectorate` | `hexes?` か `from, size`, `name, gov?` | 自 | 保護国をつくる (30 日後。`protectorateRegion` で下見) |
| `vassalOrder` | `vassal, order: 'production'\|'research'\|'gov', …` | 本国 | 従属国への指図 |
| `releaseVassal` | `vassal` | 本国 | 独立させる |
| `declareIndependence` | なし | 傀儡国 | 独立の宣言 |
| `answerIndependence` | `puppet, accept` | 本国 | 独立の交渉に答える |
| `proposeMerge` / `answerMerge` / `cancelMerge` | `target` / `id, accept` / `id` | 自 / 入る国 / どちらも | 平和の合同 (`mergeCheck`) |
| `setColony` | `hex, on` | 自 | 植民地にする / 本土に戻す (`colonyCandidates`) |
| `setColonyRule` | `id, rule: 'light'\|'normal'\|'heavy'` | 自 | 治め方 |
| `proposeExercise` | `zone, sea?, partners, units?, ships?, count?` | 自 | 共同軍事演習 (`exerciseZones`・`exerciseZoneOk`) |
| `answerExercise` | `id, accept, units?, ships?, count?` | 呼ばれた国 | 答える |

### 3.11 受け口 (どこで受けるか)
- サーバー (`room.ts`): `SERVER_COMMANDS` = 段階 1・2 の一覧 + `COMMANDS_2B` + `STAGE3_COMMANDS` + `STAGE4_COMMANDS` + `REALM_COMMANDS` + `AID_COMMANDS` + `STAGE6B_COMMANDS` + `STAGE6_COMMANDS` + `STAGE5D_COMMANDS` から `SERVER_ONLY` (`setAway` `announceUpdate` `announceSpeed` `redeemGift` `setPlayer`) を除く。sim に命令を足したら、一覧に入っていればサーバーは自動で受ける。
- Worker (`web/src/worker/protocol.ts` の `SIM_COMMANDS`): `COMMANDS_2B` + 手で並べた一覧。**11/17 の時点で `setColony` `setColonyRule` `proposeExercise` `answerExercise` `joinLeagueWar` `buildBatch` `cancelBuildMany` が入っていない** (手元の世界では「まだ使えない」と返る。サーバーの世界では通る)。

## 4. 問い合わせ (読むだけ)
特に書かない限り world を書きかえない。理由を返す関数は「できる = null」。

### 4.1 地図・マス (`hex.ts`・`world.ts`)
| 関数 | 中身 |
|---|---|
| `colOf(layout, id)` / `rowOf(layout, id)` / `hexAt(layout, col, row)` | マスの番号 ⇄ 世界の通しの列・行 (列は回り込む、行の外は -1) |
| `chunkOf(id)` / `isHex(layout, id)` | 区画の番号 / 使える番号か |
| `neighbor(layout, id, dir)` / `neighbors(layout, id, out)` / `opposite(dir)` / `directionTo(layout, a, b)` | となり (6 方向) |
| `distance(layout, a, b)` | マスの数 (東西の回り込みを考える) |
| `hexToPixel` / `colRowToPixel` / `pixelToColRow` / `pixelToHex` | 画面の位置 (web の `map/hexMath.ts` も同じ式) |
| `forEachHex(layout, fn)` | 全部のマスを決まった順で |
| `riverEdgeSize(layout, a, dir)` | 辺の川の太さ (0〜3) |
| `createLayout(columns, rows)` | 空の地図 |
| `terrainAt(world, h)` / `isLandHex` / `isWaterHex` | 地形の値 (都市は都市の値で上書き) / 陸か / 水か |
| `countryName(world, id)` / `atWar(world, a, b)` / `warsCount(world, c)` | 国名 (0 = 無主地) / 戦争中か / 戦争の数 (反乱軍を除く) |
| `chunksControlledBy(world, country)` | 支配するマスのある区画 |
| `placeNameOf(world, hex)` | 都市・町の名前 (首都名 → 遊ぶ人が付けた名前 → 世界づくり部の地名) |
| `SITE` | `{ none: 0, town: 1, city: 2, capital: 3 }` |
- マスの値は `world.map.hex.*` (区画ごとの見え方は `world.map.chunks.get(id)`): `terrain` `river` `riverSize` `owner` `controller` `infra` `site` `roads` `rails` (6 辺のビット) `zone` `flags` `deposit` `population` `food` `building` (0 なし、表の順 + 1) `buildingDamage` (0〜100) `fort` `fortHp` (耐久 × 10、`FORT_HP_SCALE`) `railDamage` (6 辺のビット)。一覧は `HEX_FIELDS`。
- `world.supply[h]`: 補給の強さ %。

### 4.2 移動 (`move.ts`)
| 関数 | 中身 |
|---|---|
| `planPath(world, u, target, attack, maxNodes?)` | 道 (マスの列) か null |
| `stepCost(world, unitType, from, to, dir)` | 1 歩の重さ ×1000 (入れなければ -1) |
| `canEnter(world, country, h, attacking)` | 入れるか (戦争の相手のマスは攻撃のときだけ。通行の許可・演習も見る) |
| `moveFraction(world, u)` | 次のマスまでの進み 0〜1000 (札を動かす用) |
| `isCoastal(world, h)` | 海に面しているか |
| `mayPass(world, country, controller)` | 通行の許可でよその土地に入れるか |
| `wallExitOk(world, u, from, to)` | 防壁のマスから出られるか (入ってきたマス・となりの城門だけ) |

### 4.3 戦い・霧 (`combat.ts`・`fog.ts`・`occupy.ts`)
| 関数 | 中身 |
|---|---|
| `battleNumbers(world, new Occupancy(world), battle)` | 戦場の数字と予想 (`attackS` `defendT` `defRatio` `defTicksLeft` `attTicksLeft` など) |
| `unitsInBattles(world, occ)` | 戦場にいる部隊の番号 |
| `estimateAttack(world, occ, units, target)` | 攻める前の見積もり (守る側の減り ÷ 攻める側の減り × 1000。コンピューター用) |
| `visibleHexes(world, country, satellites?)` | `Uint8Array` (0 見えない / 1 見える / 2 近くから見える)。同盟国の分も合わせる |
| `unitVisibleTo(world, country, u, mask)` / `visibleUnits(world, country)` | 部隊が見えるか / 見える部隊の番号 |
| `visibleShips(world, country, mask?, noSat?)` | 見える艦の番号 |
| `visibleBattles(world, country, mask?)` | `[{ battle, full }]` (自分・同盟国の戦場は full) |
| `unitVision(type)` / `watchtowerRadius(world, h)` | 視界の基準 / 監視塔の半径 |
| `satVisionZones(world, country)` / `ownSatZones` / `satelliteWorking` | 衛星で見える空域 |
| `country.capitalHeldSince` | 首都を支配されはじめた刻み (-1 = なし) |

### 4.4 補給・運ぶ形の補給 (`supply.ts`・`logistics.ts`)
| 関数 / 欄 | 中身 |
|---|---|
| `supplyOf(world, u)` | 部隊の補給の足り具合 |
| `isCut(world, h)` | 囲まれている (届かない) か |
| `supplyPercent(d)` | 重さ → 強さ % |
| `unitNeeds(type)` | `[糧食, 燃料, 弾薬]` (× 1000/日) |
| `depotsOf(world, c)` | 拠点 `{ hex, country, food, fuel, ammo, priority }` (× 1000)。全部は `world.depots` |
| `depotSpots(world, c)` | 拠点になる所 `{ hex, kind: capital\|city\|town\|port\|railEnd\|airport, warehouse, … }` |
| `supplyReach(world, country)` | 補給の届くマスか (末端 20 以内) を返す関数 |
| `supplyPassOf(world, country)` | 補給の道すじが通れるほかの国 (同盟国・通行の許可をくれた国) |
| `wallBlocksSupply(world, country, h, pass?)` | 防壁・城門で補給が止まるか |
| 部隊の欄 | `supplyFood` `supplyFuel` `supplyAmmo` (0〜1000、前の日の分)・`carry?` (× 1000、携行)・`halted?: 'fuel'\|'food'\|'ammo'`・`act?` |
- `world.logistics` が true の世界 (世界づくり部の世界) だけ運ぶ形。試験の小さな世界は段階 1 の距離の形。

### 4.5 海の道・空の道・制海・制空 (`sealanes.ts`・`airlanes.ts`・`seacontrol.ts`・`air.ts`・`naval.ts`)
| 関数 | 中身 |
|---|---|
| `seaLanesView(world, viewer, seen?)` | 海の道 `SeaLaneView[]` `{ owner, partner, from, to, path, strength ‰, threats?, escorts?, control? }` |
| `lanesOf(world, country)` / `laneThreat(world, owner, lane)` / `laneStrength` | 国の線 / 細らせている艦と太さ |
| `lanePorts` / `tradePorts` / `lanePath(world, from, to)` | 線の端の港 / 海の道すじ |
| `tradeLaneShare(world, a, b)` | 貿易の 2 国の海の道の太さ ‰ |
| `airLanesView(world, viewer, seen?)` | 空の道 `AirLaneView[]` (空港どうし) |
| `usableAirports(world, country)` / `airLaneThreat` / `airLaneMul(control)` | 使える空港 / 線の制空 / 制空 → 太さ |
| `seaZonesView(world, viewer, shipSeen?)` | 区画ごとの制海 `SeaZoneView[]` |
| `seaControl(world, zone, country)` / `seaControlOf(world, zone, parties)` / `seaPower(world, zone, country)` | 制海 ‰ / 2 国の側で / 自分と相手の点 |
| `landingMul` / `bombardMul` / `laneControlMul` | 制海 → 上陸・艦砲射撃・海の道の倍率 |
| `airControl(world, zone, country)` / `airEffect(world, zone, country)` | 空域の制空 ‰ / 爆撃・地上支援の効き目 ‰。空域 = 区画 (`chunkOf`)、真ん中 `zoneCenter(zone)` |
| `wingsView(world)` | 航空団 `{ id, country, unitKey, model, base, carrier, strength, mission, resting, … }` |
| `airFightsView(world)` | 空中戦の様子 |
| `reconZones(world, country)` | 偵察の任務の空域 |
| `shipsView(world)` | 艦 `{ id, country, unitKey, model, hex, strength, order, target, retreating, cargo, … }`。数値は `shipDef(world, s)` |
| `sailable(world, h)` / `seaPath(world, from, to)` / `inPort(world, sh)` | 艦が通れる海 / 海の道さがし / 港にいるか |
| `airportsOf(world, country)` / `wingsAt(world, base)` | 空港と置ける数 / 基地の航空団の数 |
- 霧の中のほかの国の艦・航空団を除くのは Worker・サーバーの仕事 (`views2b.ts` の `navalMsg`)。

### 4.6 建設 (`build.ts`・`shape.ts`・`fort.ts`)
| 関数 | 中身 |
|---|---|
| `canBuildAt(world, country, hex, key, rot?)` | `BuildCheck = { ok, reason?, cost, days }` |
| `canBuildEdge` / `canBuildFort` / `canRailWork` / `canConvertGate` / `canConvertWall` / `canColonize` | それぞれの確かめ (`BuildCheck`) |
| `buildOptions(world, country, hex)` / `fortOptions(world, country, hex)` | そのマスで建てられる物を全部 (表の順・理由つき・大きな物は置ける向き `rot`) |
| `planEdges(world, country, hexes, edge)` | なぞった並びの見積もり (最初にだめな辺と理由) |
| `planBuildMany(world, country, key, hexes, pace, replace?)` | 防御物の一括の見積もり `{ ok, reason?, hexes, skipped, cost, startNow, days }` |
| `planBuildBatch(world, country, items)` | まとめて建てる見積もり |
| `colonizeMask(world, country)` | 開拓できるマスの印 (`Uint8Array`) |
| `buildQueue(world, country)` | 建設の列 (`waiting`・`blocked`・`progressPermille` つき) |
| `buildPower(world, country)` / `jobRate(world, j)` / `paceCost(cost, pace)` | 建設力 / 工事の枠 / 工期の費用 |
| `rushExtra(world, jobId)` / `cancelRefund(world, jobId)` | 急ぎの差額 / 取りやめの戻り (資源の単位) |
| `shapeCells(layout, hex, shape, rot)` / `shapeOf(key)` | 大きな建物の形のマス (`SHAPE_ROTS` は `@game/data`) |
| `bigAt(world, h, kind)` / `bigCells(world, b)` / `bigWork(world, b, country)` | `world.bigBuildings` (`{ key, hex, rot }`) の引き方・マス・働き ‰ |
| `airportAt` / `airportHexes` / `airportWork` | 空港 (前の名前。`bigAt` などと同じ) |
| `fortAt(world, h)` / `fortController(world, h)` / `isWallHex` / `isGateHex` / `wallBlocks` | 防御物の引き方 (壁のつながりを描くとき城門も壁として数えてよい) |
| `techBuildCheck(world, country, hex, key)` | 研究で開く建物の理由 (canBuildAt に出る) |
| `fortFullHp(world, country, key)` | 建て終えた防御物の耐久 |

### 4.7 生産・経済・帳簿 (`production.ts`・`production2b.ts`・`economy.ts`・`models.ts`・`sell.ts`)
| 関数 | 中身 |
|---|---|
| `ledger(world, country)` | 帳簿 `LedgerView`: `res[k] = { stock, cap?, wasted?, sellPrice?, sellLeft?, inPerDay, outPerDay }`・`debt` `debtCap` `overDebt` `powerRatio` `stability` `warWeariness` `manpowerCap` `gov` `army { units, upkeep, paid, income, lowDays }` `soldMoney` `heritage`。どの国でも呼べる (送るのは自分の国だけ) |
| `productionQueue(world, country)` / `productionEstimate(world, country, unitKey)` | 生産の列 / 1 部隊の日数の見積もり |
| `producibleModels(world, country)` | 作れる型 `[{ unit, model?, name, domain }]` |
| `productionLock(world, country, unitKey, model?)` / `modelLock` | 列に入れられない理由 |
| `defOf(world, type, model?)` / `modelStats` / `designClassOf(unitKey)` | 型の数値 / 設計の分類 |
| `unitUpkeepMoney(type)` / `armyUpkeepOf(world, c)` | 維持のお金 (× 1000/日) |
| `manpowerCapOf(people, gov)` / `peopleOf(world, country)` | 兵員の上限 / 人口 |
| `buildingId(key)` / `labMulOf(n)` / `workshopMulOf(n)` | 建物の番号 / 研究所・作業所の倍率 |
| `orbitStockOf(world, country)` / `orbitStockRoom` | 衛星・弾の在庫 / 列にあと入る数 |
| `sellPriceFor(c, kind)` / `sellLeftToday(world, country, kind)` / `SELLABLE` | 売る値段 / きょう売れる残り |
| `cannotRefit(world, country, u, to, inBattle)` / `refitTarget(world, to)` | 改装 |
| `trainingAt(world, hex)` / `cannotTrain(world, u)` / `rankOf(exp)` | 訓練 `{ unitIds, cap, used }` / 理由 / 段 (0〜3) |
| `unitCapOf(world, country)` | 古い (部隊の上限はない。cap = 部隊の数)。画面は `ledger().army` を使う |

### 4.8 研究・設計・方針 (`research.ts`・`design.ts`・`policy.ts`)
| 関数 | 中身 |
|---|---|
| `researchView(world, country)` | 研究の画面 (`ResearchView`)。木: infantry armor artillery surface submarine air industry electronics defense doctrine newEra (newEra は開けるまで出さない) |
| `hasTech(c, key)` / `techEffect(c, key)` / `unitUnlocked(c, key)` / `buildingUnlocked(c, key)` | 研究したか / 効き目 ×1000 / 作れるか / 建てられるか |
| `cannotResearch(c, key)` / `researchSlots(c)` / `newEraWaiting(c)` | 理由 / 枠 / 時代を待っているか |
| `TECH_NODES` / `TECH_BY_KEY` | 研究の節 |
| `designPreview(world, country, node, alloc)` | 設計の下見 (つまみを動かすたびに呼んでよい) |
| `designsOf(world, country)` / `designClassView(world, id)` | 自分の設計 / ほかの国の設計は分類だけ |
| `policyView(world, country)` / `policyViewDaily(world, country)` | 国の歩み (画面へは 1 日に丸めた Daily) |
| `cannotPolicy(world, c, key)` / `policyEffect(c, key)` | 理由 / 効き目 |

### 4.9 外交 (`diplomacy.ts`・`council.ts`・`market.ts`・`aid.ts`・段階 6)
| 関数 / 欄 | 中身 |
|---|---|
| `relationOf(world, a, b)` / `relationState(world, a, b)` | 関係 × 1000 (−100000〜100000) / `'war' \| 'alliance' \| 'nonAggression' \| 'peace'` |
| `cannotDeclareWar(world, from, target)` / `warsStartedThisWeek(world)` | 宣戦できない理由 / 今週始まった戦争の数 |
| `treatyBlock(world, country, cmd)` | 条約で断るなら `{ reason, treaty, clause }` |
| `checkClauses(world, from, to, template, clauses)` | 提案の条項の確かめ |
| `victoryPoints(world, me, enemy)` / `peaceWeight(world, other, clauses, days)` | 戦勝の点 × 1000 / 講和の重さ × 1000 |
| `alliesOf(world, country)` | 同盟国 |
| `voteHalved` / `noNewTreaty` / `freeWarAgainst` | 破棄のあとの印 |
| `designSample(world, country, design)` | 見本の試験の結果 (済んでいなければ null) |
| `world.treaties` / `world.diplo` | 条約 `{ id, parties, clauses, start, end, template?, filed? }` / 関係・提案 `proposals`・参戦の呼びかけ |
| `councilView(world, country)` / `sanctionedBy` / `sanctionLevel` / `isMember` | 協約連盟 (会期 8,640 刻み) |
| `marketView(world, country)` / `marketIndicators(world)` / `shareName(world, s)` | 株と相場 (銘柄の番号 = 国 × 4 + 産業) |
| `cannotBuy` / `cannotSell` | 買えない・売れない理由 |
| `aidView(world, me)` / `aidBlock` / `aidRoute` / `aidQuote` / `volunteerBlock` / `volunteerCap` | 援助と義勇軍 |
| `stage6View(world, me)` | 最後通牒・従属国・本国・準備中の保護国・合同・奇襲の理由・総動員 |
| `resistView(world, me)` / `cannotUltimatum` / `ultimatumWeight` / `borderDemand` / `allianceTreatiesOf` | 総動員 / 最後通牒の下見 |
| `mergeCheck` / `puppetBlock` / `protectorateRegion` / `protectorateBlock` / `vassalsOf` / `overlordOf` | 従属国・合同 |
| `colonyView(world, country)` / `colonyCandidates` | 植民地 `{ colonies, candidates }` |
| `exerciseView(world, country)` / `exerciseZones(world, country)` | 演習 `{ list, links }` / 場所の候補 |
- 外交の画面の形は sim ではなく `web/src/worker/diplo.ts` の `buildDiploView` (Worker とサーバーの両方が使う)。

### 4.10 段階 5 の世界 (`cycle.ts`・`worldEvents.ts`・`straits.ts`・`heritage.ts`)
| 関数 | 中身 |
|---|---|
| `cycleView(world, country)` | 景気の波 |
| `eventsView(world, me)` | 世界の出来事 |
| `straitsView(world, me)` / `straitOwner` / `blockading` | 海峡・運河 |
| `heritageCount(world, country)` / `hasHeritage(world)` | 世界遺産 (数には効かない) |

### 4.11 誘導弾・灰燼弾・衛星 (`missile.ts`・`wmd.ts`・`orbit.ts`)
| 関数 | 中身 |
|---|---|
| `cannotMissile(world, country, brigade, target, edgeDir)` / `missileRange` | 誘導弾 |
| `wmdCount(world, country)` / `wmdOf` / `cannotBuildWmd` / `cannotLaunchWmd(world, country, carrier, target)` | 灰燼弾 (数はどの国のも見える) |
| `wasteShare(world, h)` | 荒れ地の働き ‰ (`world.b2.wastes`) |
| `orbitView(world, country)` / `satellitesPublic(world)` / `icbmsInFlight(world, country)` | 発射炉・衛星・飛んでいる弾 |
| `cannotLaunch(world, country, o)` / `cannotLaunchSite` / `launchSiteAt` | 打ち上げ |
| `reactorOff(c, h)` / `reactorSafe(world, c, h)` | 原子力の安全停止 |

### 4.12 建国・再開・地図の広がり (`found.ts`・`away/*`)
| 関数 | 中身 |
|---|---|
| `canFoundAt(world, hex)` / `foundingPlan(world, hex)` | 建国できるか / 領土と町 |
| `foundableMask(world)` / `foundableSites(world)` | 建国できるマスの印 / 場所の数 |
| `foundColors(world, except?)` / `colorTaken(world, color, except?)` | 32 色と使えるか |
| `foundingKit(world, hex)` / `foundingDanger` / `foundStartBuildings(world, hex)` | もらえる部隊と塹壕 / 危なさ / 自動で建つ物 |
| `takeOverCandidates(world)` | 引き継げる国 |
| `restartBlock(world, old)` / `foundBlock(world, hex)` | 再開の待ち / 人どうしの建国の決まり |
| `walkClaimToday(world, country)` / `claimable` | 部隊で取る数と上限 |
| `growthOf` / `growthReasons(world, opts?)` / `foundableCount` | 帯を足す理由 (サーバーが毎日見る) |
| `emptyNationAway()` / `nationAway` / `isAway` / `awayOrderOf` | 留守の状態 (`emptyNationAway` は世界に入れずに見せる用) |
| `autoColonizeView(world, country)` / `nextColonizeHexes` / `colonizeScore` / `colonizeCandidates` / `avoidHex` | 自動の開拓 (`status` = `reserve` `deficit` `debt` `slots` `queue` `none` `daily` `off` か null) |
| `delegateStatus(world, u)` | 任せた部隊の様子の 1 行 |

### 4.13 朝刊・年表 (`news/`・`history/`)
| 関数 | 中身 |
|---|---|
| `buildEditions(world, nation, from, to, opts)` / `buildEdition` | 朝刊の号 (`Edition`・`NewsItem`) |
| `eventScore(e)` / `canSeeEvent(e, nation, visible?)` / `headlineOf(world, e)` | 点数・見せてよいか・見出し |
| `worldHistory(world)` / `nationHistory(world, nation, minScore?)` / `headlineAt(world, day)` | 年表 |
| `ownersOf` / `diffOwners` / `encodeDiff` / `decodeDiff` / `applyDiff` / `replayDays` | 国境の差分と早送り |

### 4.14 保存・指紋・版 (`save.ts`・`hash.ts`・`upgrade.ts`)
| 関数 | 中身 |
|---|---|
| `serialize(world)` → `SaveData` | 素の値 (IndexedDB にそのまま)。`version` と `rules` が入る |
| `deserialize(data)` | 古い版は `upgradeSave` で読み替え。読めなければ `SaveVersionError` (`version` に読んだ版) |
| `saveSize(data)` | 大きさの目安 (バイト) |
| `stateHash(world)` / `mapHash(world)` | 指紋 (8 けたの 16 進) / 地図だけ |
| `oldestReadableVersion(SAVE_VERSION)` | 読める最も古い版 (いまは 3) |
| `canReplay(data)` | 命令の記録から作り直してよいか (ルールの版が同じとき) |
| `finishUpdate(world, fromRules)` | 新しい版で読んだあと、記録に「更新の日」 |

## 5. 世界の記録 (`world.log`、`LogEntry = { tick, kind, countries, hex, text }`)
`text` はそのまま出してよい (日付は画面が付ける)。`kind`: start war peace capitalFallen countryDefeated battleWon cityCaptured surrender reinforce mapGrown founded takeOver peaceOffer built produced rankUp govChange policy policyLeaf research newEra reactorAccident navalBattle sunk landing bombing missile wmd updateNotice updateDay worldSpeed autoColonize delegate disband halted unsupplied gift capitalMoved ultimatum surprise mobilize vassal merge rebels proposal treaty treatyEnded proposalRefused treatyBroken allyCall council colony exercise seized orbit heritage aid volunteer economy worldEvent economyWorld strait。
- `world.adminLog` (管理の記録) は遊ぶ人の画面へ返さない。

## 6. 国の決まり (画面が気をつけること)
- 反乱軍の国 (`Country.rebel === true`、名前「反乱軍」) が `world.countries` の最後に足されることがある。国の一覧・宣戦の相手・引き継ぎの候補からは外す (`cannotDeclareWar` も断る)。
- `stability`・`warWeariness` は 0〜100 の整数 (端数は `stabilityFrac`・`wearinessFrac`)。
- 建国で付いてくる部隊は保護のあいだ維持 0 (`Unit.upkeepFreeUntil`)。
- 義勇軍の部隊は `u.country` = 受けた国、`u.volunteer = { owner, host }`。郷土守備旅団は `u.homeGuard`。
