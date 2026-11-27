# TESTING_SIM — 中身 (sim・worldgen・サーバー・Worker) の確かめ方

> 2026-11-17 書き直し (開発部 中身)。試験の場所は `app/vitest.config.ts` の 3 つ: `packages/*/test/**/*.test.ts`・`web/src/**/*.test.{ts,tsx}`・`server/test/**/*.test.ts` (いま 147 ファイル)。
> 画面の手での確かめは `app/TESTING_STAGE1.md`・`app/TESTING_STAGE2A.md`。中身の作りは `ARCHITECTURE.md`。

## 1. 回し方
```bash
cd app
npm test                                   # vitest run (全部。SLOW の物はとばす)
npx vitest run packages/sim/test/aid.test.ts   # 1 ファイルだけ
npx vitest run packages/sim/test/diplomacy.test.ts -t "S4-01"   # 名前で絞る
npm run lint                               # eslint . (sim・worldgen の禁止の関数もここで止まる)
npm run typecheck                          # tsc を sim・worldgen・data・web・server の順に
```
- ふだんは触ったところに関わる試験だけ回し、全部はコミットの前に 1 回。
- `npm run format` (prettier --write) は全部のファイルを書きかえるので、共有の main では回さない。

### 重い試験 (環境変数で開く。ふだんは回さない)
| 変数 | ファイル | 中身 |
|---|---|---|
| `SLOW=1` | `packages/worldgen/test/run.test.ts` | 遊ぶ人なしで 10 年 (ふだんは 60 日)。固まらない・戦争・滅亡・2 回で同じ指紋 |
| `SLOW=1` (`SITES=0,3` で候補地を絞る) | `packages/worldgen/test/found_hold.test.ts` | 建国して放っておいても、保護のあとの最初の戦争で首都が 240 日もつ (表 7.6) |
| `SLOW=1` | `packages/worldgen/test/seeds.test.ts` | 種 5 つで最初の宣戦の日・宣戦の数が同じにならない (表 7.8) |
| `SLOW=1` (`OUT=ファイル`) | `packages/worldgen/test/history_size.test.ts` | 1 年の国境の差分の大きさ |
| `SLOW=1` | `server/test/clock.test.ts` | 1 刻みずつとまとめての指紋を 2,880 刻みで (ふだんは 480) |
| `SLOW10=1` (`SEED=44` か `SEED=def` で 1 つ、`SEEDS_OUT=ファイル`) | `packages/worldgen/test/seeds10.test.ts` | 種 6 つで 10 年 (1 つの種で 10〜20 分) |
| `SLOW2B=1` (`YEARS=n`、`OUT=ファイル`) | `packages/worldgen/test/stage2b_run.test.ts` | 2b の世界を n 年 (既定 10。ふだんは 30 日) |
| `PROF=1` (`TICK=n`・`OUT=ファイル`) | `packages/worldgen/test/prof2b.test.ts` | 開発用: 重い刻みの国の 1 日を 1 つずつ測る |
| `DBG=ファイル` | `packages/sim/test/newera.test.ts` | 開発用: 途中の値を書き出す |
例: `cd app && SLOW=1 SITES=0,3 npx vitest run packages/worldgen/test/found_hold.test.ts`

## 2. 指紋を決め打ちしている試験
指紋 (`stateHash`) を文字で決めている試験。sim を直してこれが変わったら、「使わない世界の結果を変えてしまった」しるし。新しい欄を「使ったときだけ」入れているか (`ARCHITECTURE.md` 5 章) を先に見る。
| ファイル | 決めている指紋 |
|---|---|
| `packages/sim/test/landsupply.test.ts`「止めた試験の世界の指紋は前と同じ」 | 止めた `testWorld()` (`packages/sim/test/helpers.ts`) の指紋 `15261519`。そのあと 2 日進めても `airLanes` を持たない |
| `packages/sim/test/seacontrol_hash.test.ts` | 海の戦争のない世界 `2def89dc` (`HASH_PEACE`)・陸だけの戦争の世界 `434612ec` (`HASH_LAND_WAR`) |
- ほかの多くの試験は「同じ命令で 2 回動かして同じ指紋」「保存の前後で同じ指紋」を見る (決め打ちではない): `save`・`stage2_state`・`upgrade`・`aid`・`sealanes`・`landsupply`・`colony`・`exercise`・`stage6`・`policy`・worldgen の `run`・`fromData`・`stage2b_run`、サーバーの `clock`・`speed`・`views` ほか。
- 試験の道具: `packages/sim/test/helpers.ts` (`testWorld`・`addUnit`・`setWar`・`road`・`country`)・`battle2b.ts` (`battle`)。

## 3. 時間切れのとき
- ほかの作業 (ほかの人の試験・組み立て) と重なると、重い試験が時間切れ (vitest の既定 5 秒、または試験ごとの上限) になることがある。中身の誤りではないことが多い。
- 落ちたファイルだけを 1 つずつ回し直す: `npx vitest run <落ちたファイル>`。それで通れば重さのせい。通らなければ本当の誤り。
- 重いのは worldgen の世界づくり部の世界を使う物 (`run`・`fromData`・`found`・`found2`・`stage2b_run`・`straits`・`economy_start`) と、サーバーの `ws`・`perf`・`clock`・`cloudflare`。

## 4. 試験の一覧
### data
| ファイル | 確かめること |
|---|---|
| `packages/data/test/stage2.test.ts` | 段階 2 の表が全部読めて形が正しい |

### sim: 地図・移動・戦い
| ファイル | 確かめること |
|---|---|
| `hex.test.ts` | 六角形の座標・区画・となり・回り込み・区画の列を差し込んでも番号が変わらない |
| `move.test.ts` | 移動と道さがし (地形・道路・鉄道・幅・断る理由) |
| `combat.test.ts` | 戦い・退き方・占領・首都の陥落・講和の申し入れ |
| `combat_table.test.ts` | GAME_RULES 6 章の目安の表 17 行 (決着の日数・勝つ側) |
| `war.test.ts` | 宣戦の決まり (1 週 2 つまで・緊張度・宣戦ごとの緊張) |
| `highmountain.test.ts` | 高山: 入れない・補給が通らない・領土に数えない |
| `transport.test.ts` | 段階 1 の `sea` の命令は受けない・輸送船団からの上陸の戦い・古い保存の `sea` の途中の部隊 |
| `invasion.test.ts` | コンピューターの上陸は輸送船団で |
| `landing_stuck.test.ts` | 上陸に失敗した部隊が海の上に残らない |
| `treaty.test.ts` | 条約のデータの形 (段階 2 の講和) |
| `smoke.test.ts` | sim が読み込める |

### sim: 補給
| ファイル | 確かめること |
|---|---|
| `supply.test.ts` | 段階 1 の距離の補給 |
| `logistics.test.ts` | 運ぶ形の補給と補充 (`world.logistics`) |
| `landsupply.test.ts` | 囲まれた飛び地への補給 (同盟国・通行の許可の陸、空港どうしの空の道)、城門は同盟国の補給を通す、指紋 `15261519` |
| `exclave_starve.test.ts` | 飛び地の師団が飢えで消えない (10% まで) |
| `exclave_air.test.ts` | 空港で飛び地を本土扱いに |
| `claim.test.ts` | 部隊で取る・飛び地・任務「空き地を取る」 |

### sim: 建設・防御物
| ファイル | 確かめること |
|---|---|
| `build.test.ts` | 建物と建設 |
| `big.test.ts` | 大きな建物の形と向き・造船所 2 マス・大要塞 4 マス |
| `airport.test.ts` | 空港は一直線の 3 マス |
| `construction.test.ts` | 作業所・工期・一括の建設・攻撃された工事 |
| `batch.test.ts` | まとめて建てる・まとめて取り消す・安定のコード |
| `freeland.test.ts` | 無主地に線の物と防壁を置ける |
| `fort.test.ts` | 防御物と戦い |
| `gate.test.ts` | 城門 |
| `defense.test.ts` | 防衛の木の効き目 |
| `demolish_lab.test.ts` | 研究所を自分で壊す |

### sim: 生産・経済・部隊
| ファイル | 確かめること |
|---|---|
| `production.test.ts` | 生産の列 |
| `economy.test.ts` | 資源と帳簿 |
| `army.test.ts` | 部隊の維持 (上限なし)・コンピューターの軍の数 |
| `money34.test.ts` | お金の稼ぎ (Q34 = A) |
| `sell.test.ts` | 資源を売る |
| `ai_economy.test.ts` | コンピューターの経済 (建設・弾薬・鉄道の修理・借金をしない) |
| `veterancy.test.ts` | 経験と訓練 |
| `merge.test.ts` / `merge_ships.test.ts` | 部隊を合わせる / 艦を合わせる |

### sim: 研究・設計
| ファイル | 確かめること |
|---|---|
| `research.test.ts` | 研究・研究所の日数・大きな国の研究の速さ |
| `rules2b.test.ts` | 2b の決まり 6 つ (産業の木・原子力ほか) |
| `design.test.ts` | 設計と改装 |
| `newera.test.ts` | 隠しの時代・誘導弾・灰燼弾 |
| `techeffect.test.ts` | 研究の効き目 (陸・海・掘り込み・結束・経済・補給) |
| `ai2b.test.ts` | コンピューターの研究・設計・海と空 |

### sim: 海・空・宇宙
| ファイル | 確かめること |
|---|---|
| `naval.test.ts` | 海戦の目安・潜水艦と輸送船団・上陸・海の道 |
| `air.test.ts` | 空の部隊と空域 |
| `formation.test.ts` | 編隊と空中戦の様子 |
| `orbit.test.ts` | 発射炉・衛星・大陸間弾道ミサイル |
| `sealanes.test.ts` | 海の道 (細る・切れる・貿易と飛び地) |
| `sealanes_long.test.ts` | 海の道の長さの上限 1,500 マス |
| `seacontrol.test.ts` | 制海 (区画ごとの海の力と効き目) |
| `seacontrol_hash.test.ts` | 制海を入れても海の戦争のない世界の指紋は同じ (決め打ち 2 つ) |

### sim: 国・政治・方針・建国・留守
| ファイル | 確かめること |
|---|---|
| `politics2.test.ts` | 安定度・厭戦・遷都と滅亡 |
| `politics5.test.ts` | 政治の仕組み 7 つ |
| `policy.test.ts` | 国の歩み (日数・葉・政治の幹・効き目・コンピューター・指紋) |
| `realm.test.ts` | 国名・首都名・都市の名前・遷都・解散・型の自動 |
| `stage5d.test.ts` | 景気の波と世界の出来事 |
| `autocolonize.test.ts` | 自動の開拓 |
| `delegate.test.ts` | 部隊を任せる |
| `away.test.ts` / `away_ops.test.ts` | 留守の指示と交代 / 目標へ進む・守りの補い・作戦の線 |
| `restart.test.ts` | 人どうしの建国・滅んだあとの再開 |
| `grow.test.ts` | 地図の広がり (帯を足してもマスの番号・持ち主・部隊が同じ) |

### sim: 外交
| ファイル | 確かめること |
|---|---|
| `diplomacy.test.ts` | 関係・条約の条項・提案・破棄・講和・同盟・通行・図面 |
| `council.test.ts` / `league.test.ts` | 協約会議 / 協約連盟 (脱退・制裁・侵略の認定) |
| `market.test.ts` | 株の市場と資源の相場 |
| `aid.test.ts` | 物資の援助・貸す・部隊の援助・義勇軍・指紋 |
| `colony.test.ts` | 植民地 |
| `exercise.test.ts` | 共同軍事演習 |
| `stage6.test.ts` | 最後通牒・奇襲・総動員・従属国・合同 |

### sim: 霧・朝刊・ギフト・保存
| ファイル | 確かめること |
|---|---|
| `fog.test.ts` | 霧と監視塔 |
| `news.test.ts` | 朝刊と留守の報告・年表と国境の早送り |
| `gift.test.ts` / `gift2b.test.ts` | ギフトコード (role で効くか) / 2b の中身 |
| `save.test.ts` | 保存 → 読み込みで同じ指紋・同じように進む |
| `stage2_state.test.ts` | 段階 2 の層・帳簿・列も保存に入る、違う版は読まない |
| `upgrade.test.ts` | 更新の日: 古い版 (3) を読んで 1,000 刻み動く・読める最も古い版・作り直しは同じルールの版の中だけ・予告は管理する人だけ |

### worldgen (`packages/worldgen/test/`)
| ファイル | 確かめること |
|---|---|
| `worldgen.test.ts` | 地図を作る・国を置く (予備の生成) |
| `fromData.test.ts` | 世界づくり部のデータから作る (速さ・同じ指紋・層) |
| `found.test.ts` / `found2.test.ts` | 建国 (候補地・断る理由・引き継ぎ) / 本番の建国・`foundableMask` と `canFoundAt` が同じ |
| `economy_start.test.ts` | はじめの建物と在庫 |
| `reach_start.test.ts` | はじめの部隊は補給の届く所に |
| `heritage.test.ts` | 世界遺産 30 か所 |
| `straits.test.ts` | 運河・海峡の封鎖 (本番の地図) |
| `run.test.ts` | 遊ぶ人なしで 60 日 (SLOW で 10 年) |
| `stage2b_run.test.ts` | 2b の世界で 30 日 (SLOW2B で年) |
| `seeds.test.ts` / `seeds10.test.ts` | 種でゆらす / 種 6 つで 10 年 (SLOW10) |
| `found_hold.test.ts` / `history_size.test.ts` / `prof2b.test.ts` | SLOW・PROF のときだけ (1 章) |

### サーバー (`server/test/`)
| ファイル | 確かめること |
|---|---|
| `commands.test.ts` | 命令の受け口: Worker の `SIM_COMMANDS` と sim の一覧を全部受ける |
| `clock.test.ts` | 時計と進め方・保存と作り直し・1 刻みずつとまとめて同じ指紋 |
| `catchup.test.ts` | 1 回の起き上がりで計算する刻みの上限 |
| `speed.test.ts` | 世界の速さ (×0.5〜×4) で同じ命令なら同じ指紋 |
| `update.test.ts` | 更新の日 (予告 → 止めて写し → 読み直し) |
| `restore.test.ts` / `reset.test.ts` | 写しから戻す / 世界を作り直す |
| `grow.test.ts` / `strips.test.ts` | 地図の広がり / 帯のデータ (Cloudflare の組み立て) |
| `views.test.ts` | 画面へ送る物を作っても指紋が変わらない |
| `query.test.ts` | 聞くだけの知らせ (infra の壁・tracePlan・建国の下見) |
| `freewall.test.ts` / `roadsync.test.ts` | 無主地の防壁と霧 / 道路・鉄道の差分 |
| `diplo.test.ts` / `ledger4.test.ts` | 外交の画面 / 帳簿の飛び地と相場 |
| `sealanes_msg.test.ts` / `airlanes_msg.test.ts` / `policy_msg.test.ts` / `stage5.test.ts` | 海の道・空の道・国の歩み・段階 5 の知らせがサーバーでも届く |
| `news.test.ts` | 朝刊と年表をサーバーの保存に |
| `events.test.ts` | 時刻の決まった出来事で早く起きる・書き込みを減らす |
| `ws.test.ts` / `perf.test.ts` | 本物の WebSocket で 2 人・霧・断る / 8 人の重さ |
| `store.test.ts` / `store_commands_order.test.ts` / `cloudflare.test.ts` / `entry.test.ts` | 保存 (SQLite・DO)・命令の記録の順・Cloudflare の作り・入り口 |
| `gift.test.ts` / `invite.test.ts` / `push.test.ts` / `chat.test.ts` | ギフトコード・招待と端末の鍵・通知・チャット |

### 画面 (`web/src/`)
| ファイル | 確かめること |
|---|---|
| `worker/diplo.test.ts` | 外交の画面へ送る形 (`buildDiploView`) と画面の字 |
| `worker/walls.test.ts` | 防壁のつながり |
| `map/hexMath.test.ts` / `map/camera.test.ts` / `map/SeaLaneLayer.test.ts` | 東西の回り込みをまたぐ線 / カメラと sim と同じ式 / 引いた地図でも海の道を描く |
| `ui/calendar.test.ts` / `ui/timeText.test.ts` / `ui/numText.test.ts` | 暦と現実の時間 / 建設の残りの字 / 大きな数の字 |
| `ui/ledger.test.ts` / `ui/resources.test.ts` / `ui/market.test.ts` / `ui/troubles.test.ts` | 帳簿・資源・相場・困ることの一覧 |
| `ui/research.test.ts` / `ui/gov.test.ts` / `ui/unitStats.test.ts` / `ui/buildPlan.test.ts` | 研究の節・政治の説明・部隊の数値・建築のメニュー |
| `ui/feedback.test.ts` / `ui/defeat.test.ts` / `ui/splashScene.test.ts` / `ui/orientation.test.ts` | 演出と音・負けの画面・起動の絵・横向き |
| `ui/admin.test.ts` / `ui/chat.test.ts` / `store/deviceKey.test.ts` / `store/push.test.ts` | 管理の画面・チャット・招待のリンク・通知 |

## 5. Safari (iPhone) と同じ結果になるか
- sim は整数だけで計算し、端末で結果が変わる関数を使わない (ESLint で止める。`ARCHITECTURE.md` 4 章)。Chrome 系と Safari 系で同じ指紋になることは `RESEARCH.md` の試しで確かめた。
- 画面で確かめるなら: 同じ世界・同じ命令で進めて `stateHash(world)` を PC の Chrome と iPhone の Safari で比べる。
