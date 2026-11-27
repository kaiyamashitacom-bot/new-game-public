# HANDOVER — 開発部 (中身) 2b

> 枝 `claude/sim-stage2b-e14126` (worktree `.claude/worktrees/sim-stage2b-e14126`)。分担は `dev-sim/PARALLEL_2A_2B.md`。作り方・試験の回し方は `HANDOVER_DEV_SIM.md` と同じ (worktree では `cd app && npm ci --prefer-offline` が要った)。
> 2b の物はなるべく新しいファイル: `research.ts`・`tech_buildings.ts`・`models.ts`・`design.ts`・`production2b.ts`・`state2b.ts` (World.b2)・`commands2b.ts` (Command2b、applyOne の default から)。表は `data/src/json/stage2/tech.json`・`design.json`、`units.json` の id 13〜39。

## 区切りの記録
- 18:05 S2-20 研究 (45b7c31)。研究点 × 研究所の倍率、枠、分かれ道、研究で開く部隊・型・建物。試験 research.test.ts 8 つ
- 18:09 S2-21 設計・改装。designPreview (画面がつまみのたびに呼ぶ)・designWeapon・refit。3 つの型がそれぞれ別の場面でいちばん強い (design.test.ts)。エンジンの 1 段 = 突破 +2.5・速さ +0.08、重さの上限 45/60/75
- 18:15 S2-22 海: naval.ts (艦の移動・探知・海戦・退く/沈む・輸送と上陸・海の道 seaLaneShare を logistics の港どうしに)、tick2b.ts (tick・daily から 1 行)。DQB1 (探知の数)・DQB2 (段階 1 の sea 命令を残した)
- 18:20 S2-23 空: air.ts (空域 = 区画、airMission・airBase・paradrop、制空の度合い c、空の戦い・高射砲、戦略爆撃 (壊れ度・鉄道・建設中)、艦隊攻撃、地上支援と艦砲射撃を combat.ts strike に 2 行、空からの補給、偵察の空域 reconZones (霧 S2-30 用)。wmd.ts に荒れ地 (wasteShare、economy の働きと食料に)
- 18:24 S2-24: ai2b.ts (研究の選び方・8 章の枝の表・設計 3 つの型・改装・海と空の生産・空の任務・艦を敵の港の沖へ)。tick2b の day2b から (isAI)。worldgen/test/stage2b_run.test.ts (SLOW2B=1 YEARS=10 で 10 年)
- 18:29 S2-28・S2-29: 隠しの時代 (research の newEra・−20%・20% の上限・devCompleteResearch)、missile.ts (missileStrike・防空誘導弾・次の刻みに当たる、誘導弾の在庫は units.json の missileAmmo (domain stock) を生産)、wmd.ts の灰燼弾 (buildWmd 360 日・2 発・2 年に 1 発・launchWmd・迎え撃ち・強さ・荒れ地・反発・一斉の敵視・抑止は ai/index の宣戦に 1 行)。DQB3 (主力戦車の日数が表の 4 倍)
- 18:35 ギフト (S2-38) の 2b の中身 gift2b.ts (2a の redeemGift から呼ぶ)
- 19:0x 重さ: 世界づくり部の世界で 5 年 (`OUT=… SLOW2B=1 YEARS=5 npx vitest run packages/worldgen/test/stage2b_run.test.ts`、約 8 分)。1 刻みの最大 129 ms は 140 日目の 1 回きり、国 10 の 1 日。`PROF=1 OUT=… npx vitest run packages/worldgen/test/prof2b.test.ts` で測ると、温まった世界で 2b の 1 日は約 1 ms、重いのは aiOperations 25 ms とほかの国の 1 日 (補給など) 約 33 ms (2a)。5 年で海の戦い 59 刻み・爆撃あり・上陸 0 (コンピューターはまだ段階 1 の sea 命令、DQB2)。大きな国は 5 年で研究を全部 (DQB4)。爆撃の記録が毎刻み出ていたのを、大破のときだけに直した
- 20:07 段階 3a S3-11 朝刊 (news/)・S3-13 年表と早送り (history/)。1 年目の国境の差分は 1.5 KB (gzip 1 KB、history_size.test SLOW=1)
- 20:1x DQB1〜4 の答えを入れた (探知・主力戦車の日数・研究点の上の半分・隠しの時代は 2,880 日目から)
- 20:16 段階 3a S3-14 更新の日 (upgrade.ts: 版の読み替え・予告の命令・finishUpdate・canReplay)。API 6 章
- 20:26 S2-34 自動の開拓 (autocolonize.ts)。コンピューターの開拓は部隊を歩かせない形に。1 日の終わりに 24 か国まとめて動くので、候補さがしの表を国ごとに 1 回作る形にした (30 日で最大 530 ms → 500 未満)

## 次 (20:3x 時点)
- **S2-36/37 部隊を任せる** (総合受付 20:2x の頼み。STAGE2 S2-36・GAME_RULES 13 章「部隊を任せる」・14 章「遊ぶ人が任せた部隊」): `Unit.delegate?: { kind: hold|push|advance|colonize, home, hex?, boldness: 1200|1500|2000, retreat: { strength 500, cohesion 30, supply 500 }, state: task|falling|paused }`、命令 `setDelegate { target: 部隊の番号の列, on, kind, hex?, boldness?, retreat? }`。aiOperations (sim/src/ai/index.ts、2a の物) の守り・攻める場所・取り返すを「渡された部隊と担当の範囲」で呼べる形に分けて使い回す。宣戦・講和はしない。ログアウト中 (stage3 の away) は守りだけ。下がる決まりは毎刻み (aiTactics の刻み)、動く先は 1 日 1 回。新しいファイル `sim/src/delegate.ts` に、aiOperations の分け方は最小の変更で
- 試験の注意: main の worldgen/src/index.ts が未コミットの strip.ts を読むので、main にそれが入るまで worldgen・サーバーの試験は `cp ../new-game/app/packages/worldgen/src/strip.ts app/packages/worldgen/src/` してから回し、終わったら消す (コミットに入れない)
- `npx prettier --write packages` が `data/world/strips/dawn_meta.json` を書きかえるので、コミットの前に `git checkout` で戻す
- 窓口: 総合受付 `local_d480bec2-a952-4fcf-aa95-8c9c3c3e26a1`。区切りごとに「合わせてよい」(枝と commit)
- 20:30 S2-36 部隊を任せる (delegate.ts)。試験 delegate.test.ts 9 つ (済んだ形の (2) は aiOperations の式を試験で計算し直して比べる。コンピューターは攻める前に置き場所を並べ直すので同じ場面にしにくい)
- 21:06 検証部 G1・G2 (設計部 21:05): 自動の開拓は赤字で 180 日もたないときだけ止める、止まる理由を reserve / deficit / debt に分け、moneyDays を返す
- 22:12 検証部 S9: 任せた部隊を手で 1 マスへ動かし、行き先がいっぱいで入れない部隊が paused のまま戻らなかった → となりで 1 日待ったら task へ戻す (delegate.test (10))
- 22:30 検証部 B3: 試験 rules2b.test.ts (産業の木・原子力・湖・艦砲 3 隻・装甲 −10%・誘導弾の狙えない所)。抜けていた産業の効き 5 つ・湖の船を直した。大きな建物の形のずれは TO_DEV_SIM に。NAV-05 (sea 命令) は DQB2 の順待ち
- 22:33 設計部 B2: 基本の研究点に下限 15 (tech.json pointsFloor、basePoints)。研究予算の上限もこの値から。research.test「B2」
- 22:5x **NAV-05 (3) `sea` 命令を消した** (設計部 e13e573 / DQB2)。Command の `sea`・orderUnit の `sea`・move.ts の「港から自分で海へ出る」(embarking)・planSeaPath・コンピューターの段階 1 の上陸 (seaInvasion はいつも planInvasion。invasionStep も logistics の印なしで回す) を消した。サーバーの BASE_COMMANDS からも外した (送られても sim が「知らない命令」で断る)。部隊の Order `{ kind: 'sea' }` は「輸送船団からの上陸の途中」(landShip が付ける、path = [上がる陸のマス]) としてだけ残る。古い保存: deserialize の settleOldSeaOrders で、上陸の途中の形でない sea の部隊は、着く先のとなりの海 (番号のいちばん小さいマス) へ移して path = [着く先] にする (次の刻みからふつうの上陸。敵がいれば上陸の戦い。着く先が海に面していなければ着く先へそのまま置く)。試験 transport.test.ts を書き直し (sea を断る・船団からの上陸の戦い・古い保存の 2 つの形・上陸の途中はそのまま)。**合わせてよい** (枝 `claude/sim-stage2b-e14126`)。画面の web/src/worker/protocol.ts の SIM_COMMANDS からも `'sea'` を外した (サーバーの試験がこの一覧とサーバーの一覧を比べるため。画面はもう sea を送っていない)
