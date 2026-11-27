# HANDOVER — 開発部 (サーバー)

> **2 代目へ** (2026-11-12 18:5x JST、初代が書き直した)。窓口は総合受付 `local_d480bec2-a952-4fcf-aa95-8c9c3c3e26a1` (区切りの報告は 2〜3 行)。
> 総合受付の頼み (18:4x): **段階 3a の sim 側もサーバー部が作る**。中身 4 代目 `local_7d76ce12-0de3-4bef-b3d5-d21c00d3da39` は 2a (補給・霧・CPU 経済・自動の開拓・任せる・ギフト) で手いっぱい。
> **3b (置き場所の契約・公開・本物のログイン・通知・外への通信) は作らない** (💴 Q9・Q10・Q11・Q29、ユーザーが決める)。手元 (localhost と LAN) まで。ファイルの削除・お金・パスワード・外への公開はユーザーだけが決める (`app/server/data/world.sqlite` も消さない)。

## 0. 決まり

- 作業フォルダ `../new-game` (git、main に直接)。中身 4 代目・画面 3 代目も同じフォルダで作業中: **自分のファイルだけ `git add`**。コミットは `git -c user.name=reizw -c user.email=you@example.com commit`、末尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- 書く所: `app/server/`、sim の**新しいファイル** (`app/packages/sim/src/away/`・これから `operations/`・`news/`・`history/` など)。`step`・world の型・保存・指紋・SIM_COMMANDS など 4 代目と同じ所を変えたら `dev-sim/PARALLEL_2A_2B.md` に 1 行 + 4 代目に知らせる (いままでの共有部分の変更は 97c1928 の 6 ファイル、22 行だけ)
- 同じ入力なら同じ結果。sim の中で時計・乱数を使わない (eslint が止める)。試験を足す
- 命令の形ができたら画面 3 代目 `local_371da2e7-4ac8-4e72-b282-5689151b9adc` に直接 (画面は S3-16 を待っている)。形は `app/server/PROTOCOL.md` に足す
- 試験: `cd app && npx vitest run packages server` (約 60 秒、209 個 + 重い 12 は SLOW)。`npx eslint packages/sim server`・`npx tsc -p packages/sim`・`npx tsc -p server`・`npx prettier --write <自分のファイル>` (共有ファイルに prettier をかけるときは diff が自分の行だけか確かめる)
- 決まっていないことはおすすめで進め、`design/TO_DEV_SIM.md` に「server:」で記録 (設計部 2 代目 `local_d8cb79ea-36fc-4fa7-8455-3d1491ef1c59` に聞いてもよい)。区切りごとにここに 1〜3 行。**会話が 90% で、ここを 3 代目向けに書き直して止まる**

## 1. いまある物

| 物                       | 場所                                                | 中身                                                                                                                                                                                                                                                                                 |
| ------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 世界の部屋 (S3-01)       | `server/src/room.ts`                                | sim の `step` を呼ぶだけ。差し口 `ports.ts` (Clock・Alarm・Store・Conn・Auth)。手元は `main.local.ts` (Node の時計・setTimeout・`store.sqlite.ts`・自前の `ws.ts`・`dev/devLogin.ts`)。試験は `store.memory.ts` + `test/helpers.ts` の `FakeTime` (時刻を手で進めてアラームを鳴らす) |
| 時計 (S3-02)             | `server/src/clock.ts`                               | 今の刻み = (今 − 始まり − 止まっていた長さ) ÷ 5 秒。つないでいる間は 1 刻みずつ、だれもいない間は 10 分ごと、1 回 360 刻みまで。予定 (`dueAt`) より 10 分を超えて遅れたら、その長さを止まっていた扱い + `serverLog` の `outage`                                                      |
| 保存 (S3-03)             | room.ts の `writeSnapshot`・`restore`・`prune`      | `day` (いまの 1 つ、24 刻みごと) と `full` (4,320 刻みごと、8 つ + 17,280 刻みごとを 7 つ)、命令の記録 (通し番号・当てる刻み・role)。起動で full + 命令 → day の指紋を確かめ、違えば `halted` で止まって待つ。写しは丸ごと 1 つ (区画ごとの差分書きは置き場所が決まってから)         |
| つなぎ方 (S3-04)         | `protocol.ts`・`wire.ts`・`views.ts`・`PROTOCOL.md` | 画面 → JSON、サーバー → バイト列 (見出し JSON + 型付き配列、2 KB を超えたら gzip)。Worker の FromWorker と同じ形が多い。命令は ack / reject (+ commandResult)。1 人 1 秒 20・1 刻み 40。つなぎ直しは 120 刻み以内なら差分                                                            |
| 霧 (S3-06)               | `server/src/fog.ts`                                 | GAME_RULES 10 章の形を自前で (部隊の半径の表・町 2・都市 3・建物 1・自国のマスのとなり・地形 ±・隠れる地形・戦場の相手)。8 国 1.3 ms/刻み。sim に `visibleHexes` が入ったら差し替える (S2-30、4 代目)                                                                                |
| 開発用のログイン (S3-05) | `server/src/dev/devLogin.ts`                        | localhost だけ (`--lan` で家の LAN も)。main.local.ts からだけ読む (試験で確かめている)。ログインの差し口がない部屋は hello を断る                                                                                                                                                   |
| ギフトコード (S3-05)     | `server/src/gift.ts`                                | 最強は `--admin 名前` の人だけ → `redeemGift { gift: 'admin', pack }` role admin。配る用はサーバーが 10 文字を作り、1 回きり・期限・取り消し → `{ gift: 'friend', codeId, pack }` role server。表は store の meta `gifts`。**sim の redeemGift は 4 代目の作業 (2a S2-38)**          |
| 画面の頼みの物           | `server/src/plan.ts`                                | infra の `wall`・`tracePlan`・`bigBuildings`・`foundCheck.look`                                                                                                                                                                                                                      |
| 留守の指示・軍 (S3-08)   | `packages/sim/src/away/state.ts`                    | `World.stage3.nations[国]` = { away, armies, unitOrders, policy, autoReply, fellBack, report }。命令 setAway (role server か自国)・setArmy・disbandArmy・setAwayOrder (hold・holdLine・advance・fallback)・setAwayPolicy・setAutoReply                                               |
| 交代の守り (S3-07)       | `packages/sim/src/away/run.ts`                      | `awayTactics` (毎刻み: 退く線・結束 20 で退く) と `awayDay` (国の 1 日: 留守の指示 → 指示のない部隊を前線に並べ首都 4・自国の正式な領土を比 1.5 で取り返す → 講和の自動の答え)。宣戦・敵国のマスへの攻め込み・講和の判断はしない。試験 `packages/sim/test/away.test.ts`              |
| サーバーの交代           | room.ts の `checkAway`・`setAwayCmd`                | どの端末もつないでいない国に現実 5 分で setAway on (role server)、hello で off。`away: true` (main.local.ts で入れてある)。自国に `awayState` を送る                                                                                                                                 |

## 2. 次にやること (STAGE3「進める順」の残り。上から)

1. **S3-08 の残り**: 「目標へ進む」の途中の敵のマスは比 1.2 以上のときだけ攻める (下回ると自国のマスで待って毎日見直す。`estimateAttack` を使う)。生産・建設の列が空のときの補い (方針 `policy` の重み。ログアウト中は 13 章の「守りの補い」= 歩兵・対戦車・砲兵、研究はしない、お金が 30 日分の収入を切ったら止める)。閉じる前の「留守の指示が空の軍が 2 つ」は画面の仕事
2. **S3-10 作戦の線** (GAME_RULES 19 章 ①、STAGE3「3a の詰め」): 軍に `frontLine` (60 マスまで) と `setArrows { army, stages: [{ target, startAt?, stop: { strength?, supply? } }] }` (3 段まで、既定 兵力 40%・補給 50%)。並べ方は 14 章の守りの点数、ゲーム 1 日に 1 回。優先の順の 1 番 (away/run.ts の「1 作戦の線」の所に足す)。作戦の線のある軍は任せられない (S2-36 と合わせる)
3. **S3-11 朝刊と留守の報告**: 出来事に `score` (19 章 ②) と `audience` (全員 / 国 / 見えている国)、号 = `{ nation, from, to, front, home, friends, margin }`、文はひな形 `data/newspaper.json` (まだない。設計部に聞くか、おすすめで作る)。2 面のもとは `stage3.nations[国].report`。号はサーバーで国ごとに作って保存 (store に表を足す)。霧の外の敵の動きは入れない
4. **S3-13 年表と国境の早送り**: ゲーム 1 日ごとに持ち主が変わったマス `[{ hex: u32, owner: u16 }]` (sim の `changedHexes` から、サーバーで集めて store へ。30 日ごとに圧縮)。点数 30 以上の出来事。1 年 約 150 KB の目安
5. **S3-12 滅亡と再開・地図の広がり** (`insertChunkColumns` と世界づくり部の暁の大陸 `world/data/strips/`、`world/HANDOFF_DEV.md` 11 章) → **S3-09 人どうしの建国と保護** (同じ刻みの 2 人は通し番号の小さい方、もう片方は理由つきで断る。追いつきの手当て) → **S3-14 更新の日** (save.ts に版ごとの読み替え、版をまたいだ作り直しはしない)
6. サーバーの小物: 「時刻の決まった出来事」で早く起きる (`nextEventTick`、TO_DEV_SIM 頼み 4)、管理する人の道具 (止める・動かす `setPaused` はある、まるごとの写しから戻す)

## 3. 気をつけること

- 試験の中 (vitest の変換) では、`@game/data`・`@game/sim` から読んだ定数を何十万回も読むと遅い (fog.ts で 22 ms → 1 ms にした。ループの前に手元へ写す)
- room の命令の記録は `CommandRow.role` も残す (作り直しで同じ封になる)。サーバーが出す命令の player 欄は `#server`
- `setAway` は封の country を**その国**にして出す (applyOne が国 0 の命令を先に断るため)
- 世界づくりは重い (約 1 秒)。試験は `realWorld` を 1 回作って `structuredClone`
- `World.places` (地名) は保存に入らない (TO_DEV_SIM に書いた)
- 検証部 `local_7795b008-89fd-43b5-924b-b09a7116c547` に確かめを頼んである (共有メモ `server_1815_to_qa.md`)。答えはまだ

## 4. 区切りの記録

- 11/12 18:0x 区切り 1 (82b2a34): S3-01〜S3-04・S3-06・開発用ログイン。18:2x SLOW の S3-02 (2,880 刻み) 通った
- 18:2x 区切り 2 (7a24961): 霧を速く・8 人の重さ (1 人 1 刻み 約 2.3 KB)・battleInfo・交代の印
- 18:3x 区切り 3 (68b2a4d): ギフトコード。区切り 4 (84f3074): 画面の頼み (wall・tracePlan など)
- 18:5x 区切り 5 (97c1928): sim の away/ (S3-08・S3-07)、サーバーの away と awayState。全部の試験 209 個通る
- 11/12 18:4x 区切り 6 (検証部 qa/REPORT_STAGE3A.md の V1・V2・V4): 圧縮と写しの形を差し口 `Codec` に (手元は codec.ts の `nodeCodec`。room.ts などは node: を読まない試験つき)、SQLite の保存をひとりじめのロックで開く (2 つ目は「ほかのサーバーが同じ保存を使っている」で止まる)、霧の試験は Fog の答えと送った部隊をちょうど突き合わせる。試験 22 個。V3 の dist は `npm run server` のたびに組み立て直すので古くても困らない
- 11/12 20:1x 区切り 7: S3-08 の残り (目標へ進むは比 1.2・交代中の列の補い `away/fill.ts`) と S3-10 作戦の線 (`setFrontLine`・`setArrows`、`away/ops.ts`、共通の部品 `away/front.ts`)。試験 `away_ops.test.ts` 8 個。全部 270 個通る。PROTOCOL 12 章。S3-11・S3-13 は中身 2b に回った (総合受付 19:3x)
- 11/12 20:2x 区切り 8: S3-12 (再開の待ち 12 か月・研究の半分と図面の持ち越し、地図の広がり: sim `away/grow.ts`・worldgen `strip.ts`・room の `growMap`・7 日ごとの条件・`admin` の道具) と S3-09 (同じ刻みの 2 人・保護の国境 10 マス・追いつきの手当て、`away/restart.ts`)。PROTOCOL 13 章。全部 283 個通る。残り: S3-14 更新の日、帯の国・建物 (世界づくり部待ち)
- 11/12 20:2x 区切り 9: S3-14 更新の日のサーバー側 (予告 24 時間前・その時刻に止めて写し・新しい版で作り直さずに読み直す・止めた長さは数えない、`admin` の announceUpdate・cancelUpdate、`updateNotice`)。sim の側は中身 2b (aa85578)。PROTOCOL 14 章。試験 `server/test/update.test.ts`。全部 297 個通る。**3a の進める順はこれで全部**。残りの小物: `nextEventTick`・まるごとの写しから戻す管理の道具・帯の国と建物 (世界づくり部待ち)
- 11/12 20:3x 区切り 10: 置き場所の候補 A の見積もり `server/HOSTING_ESTIMATE_A.md` (f0d3e5b。無料の DO の計算時間の上限が 10 ms か 30 秒か未確定)。朝刊・年表をサーバーの保存につないだ (store の `archive`、hello で `newspaper`、`history` の問い合わせ、毎日の国境の差分と 30 日ごとの写し)。PROTOCOL 15 章、試験 `news.test.ts`。全部 305 個通る
- 11/12 20:3x 区切り 11: 写しから戻す管理の道具 (`admin` の snapshots・restore、store の `deleteCommandsFrom`)。**直した穴**: `growthOf` が読むだけの所 (管理の答え・7 日ごとの確かめ) で `world.stage3.growth` を作り、step の外で指紋を変えていた (作り直しで halted になりうる) → 読むだけの形に。PROTOCOL 16 章、試験 `restore.test.ts`。全部 306 個通る。残り: `nextEventTick` (sim の頼み 4 のまま)
- 11/12 20:4x 区切り 12: 帯の国・町・はじめの建物・道 (世界づくり部 47a070a) を S3-12 につないだ (worldgen `strip.ts` の settleStrip、`server/src/strips.local.ts` の localGrow、RoomOptions は `strip` → `grow`)。`nextEventTick` (server `events.ts`)。書き込みを減らす (dueAt 1 分ごと・nextSeq 256 ずつ・いまの写し 120 刻みごと)。全部 321 個通る
- 11/12 20:4x 区切り 13: 中身 4 代目の sim の redeemGift (cd06310) に合わせた: 配る用の品ごとの選びを作るときに確かめる・命令に贈り物の名前・sim が断ったらコードを戻す。試験 gift.test.ts で sim の効き目 (giftsUsed・世界の記録) まで確かめる
- 11/12 21:2x 区切り 14: 検証部 H1 (留守と開拓の欄が出ない) を直した: awayState は留守の命令がなくても空の形で送る、ledger に Worker と同じ足しの欄 (`ledgerExtra.ts`)。sim の見るための関数は「なければ作る」物があるので、サーバーで呼ぶときは作った入れ物を消す (指紋を変えない)。試験 `views.test.ts`
- 11/12 21:3x 区切り 15: 検証部の確かめ 2 (qa/REPORT_STAGE3A.md) への答え: H1 は e2cc5c1。表 14 は `entry.test.ts` (公開の入り口 index.ts からたどるファイルに dev/・*.local.ts・codec・store.sqlite・ws・node: がない)。表 12 の早送りはサーバー側はある (history の owners、69a7884) ので画面待ち。表 5 の 1 刻みの重さは sim の分。H2・H3 は画面の分
- 11/12 21:4x 区切り 16: 命令の受け口を sim の一覧から自動で (COMMANDS_2B・STAGE3_COMMANDS、試験 commands.test.ts が web の SIM_COMMANDS と突き合わせる)。2b の知らせと問い合わせ (naval・depots・research・designPreview・refitOptions・wmdCheck、views2b.ts の peek で世界を変えない)。PROTOCOL 18 章。全部 341 個通る
- 11/12 22:0x 区切り 17: 検証部 H4 (任せた部隊の印・様子が出ない) を直した: views.ts の unitInfo に Worker と同じ自国の部隊の欄 (delegate + delegateStatus・parts・carryDays・halted・unreached・trainBlock・pace)。試験 commands.test.ts
- 11/12 22:0x 区切り 18: Worker とサーバーの型を比べた。国に wmd を足し、部隊・国の欄はそろった。画面の serverClient の PASS に research・designPreview・refitOptions・wmdCheck がない (画面の仕事、共有メモ server_2150_to_ui_qa.md)
- 11/12 23:0x 区切り 19: 世界の速さ (admin の `setSpeed`、×0.5・×1・×2・×4)。時計の `msPerTick` を保存し、変えるときは始まりの時刻を数え直す (`rebaseSpeed`)。記録 meta `speeds`、sim の `announceSpeed` で世界の記録と朝刊 1 面、全員に `speed`。予告中の更新の日は刻みを数え直して予告し直す。PROTOCOL 19 章、試験 `speed.test.ts` (指紋は命令の記録どおり)
- 11/12 23:1x 区切り 20: Q11 の入り方 (招待リンク + 端末の鍵)。`invite.ts` の InviteAuth (meta accounts にハッシュだけ、鍵 256 ビット、招待 1 回きり 7 日・取り消し、端末を足すリンク 15 分、一覧・名前・端末ごと/人ごとに外す)、`sha256.ts` (同期、Node の部品なし)。main.local は `--admin 名前` で最初の招待をコンソールに。PROTOCOL 20 章、試験 `invite.test.ts`
- 11/12 23:2x 区切り 21: Q10 Cloudflare の作りかえ (置くのはユーザー)。`worker.ts`・`do.ts` (寝る形の WebSocket、つないでいる間は setTimeout・いない間は DO のアラーム)・`store.do.ts` (DO の SQLite、写しは 1 MB ずつ・あとで gzip)・`pack.ts`・`codec.web.ts` (自前のバイト列 + CompressionStream)・`replayLimit` (起動はいまの写しから、手元で 0.1 秒台)・`wrangler.toml`。手順と測り方は `HOSTING_CLOUDFLARE.md`。帯 (strips) は Cloudflare ではまだ。試験 `cloudflare.test.ts`・`entry.test.ts`
- 11/12 23:3x 区切り 22: Q9 ブラウザ通知 (`push.ts`: VAPID の鍵をサーバーで作る、RFC 8291 の暗号・RFC 8292 の印、留守の国に攻められた・提案・更新の予告、30 分に 1 回・1 日 30 回、送り口はブラウザの受け口だけ。手元は --push のときだけ送る)。Q29 退会 (`leave` → コンピューターの国、removePerson も) と眠った国 (現実 14 日で守りだけ、つなぐと目を覚ます)。名前「嵐の環」(`welcome.worldName`)。刻みの知らせの speed をいまの速さに。PROTOCOL 21〜23 章、試験 `push.test.ts`
- 11/12 23:4x 区切り 23: 画面も同じ Worker で配る (`[assets]` = web/dist、/ws・/health だけ Worker が先)。画面は `VITE_SERVER=same` の組み立てで同じ出どころの /ws へ (App.tsx の SERVER の数行だけ)。出どころは同じなら ALLOWED_ORIGINS は空でよい。帯は `strips.ts` (置き場所によらない作り) + `strips.data.ts` (書き出し `scripts/embed-strips.mjs`) で DO の中でも作る。`npm run deploy:build` (`scripts/deploy-check.mjs`)。HOSTING_CLOUDFLARE.md の置く手順を命令だけに。試験 `strips.test.ts`
- 11/13 00:3x 区切り 24: 世界の作り直し `WORLD_RESET` (do.ts の checkReset: 番号がなければ書くだけ、大きければ deleteAll + deleteAlarm して新しい世界と招待、同じか小さければ消さない)。いまは "1" (消えない)。"2" にして置くのはユーザーが決めたとき。試験 cloudflare.test.ts
- 11/13 00:4x 区切り 25: 管理する人の `resetWorld { confirm: '世界を消す' }` (その場で作り直す)。Store に `resetAll(keepMeta)` (メモリ・SQLite・DO)、InviteAuth の `keepAdminsOnly`、room の `resetWorld` (みな 4002 で切る・新しい種・速さはそのまま)、DO は地図を先に解く。残す meta は `RESET_KEEP_META` (accounts・vapid・worldReset)。PROTOCOL 24 章、試験 `reset.test.ts`
- 11/13 01:1x 区切り 26: 帳簿に飛び地 `exclave`・きょう取った数 `walkClaim` (ledgerExtra.ts)。相場 `market` (views2b.ts の marketMsg、web の worker/market.ts を使う、peek で world.market を作らない、作り直しで記録を忘れる)。buildBatch・株・最強の倍率と切るコードは受け口・ギフトの表がもう合っていた。試験 `ledger4.test.ts`
- 11/16 09:1x 区切り 27 (枝 feat/chat): ゲームの中のチャット。`chat.ts` (整える・連投・200 通・通報)、room の `chatMsg`・`chatAdmin` (全体・国どうし・同盟、管理する人は通報の一覧と片付け)。伏せ字・ミュート・消すはユーザーの決定で作らない。画面 `ChatHost.tsx` (右下の丸ボタン + 読んでいない数、パネル、管理の画面の「チャット」のタブ `ChatReportsTab`)。App.tsx は 1 行。PROTOCOL 25 章、試験 `chat.test.ts`・`web/src/ui/chat.test.ts`
- 11/16 10:4x 区切り 28 (枝 feat/stage5d): 段階 5 の 3 つ。sim に `cycle.ts`・`cycleMul.ts` (景気の波)・`worldEvents.ts` (世界の出来事 12)・`straits.ts` (海峡の封鎖)・`mods.ts` (一時の効き目)・`stage5d.ts` (入口と命令)。海峡の場所は `world/tools/straits.mjs` → `world/data/straits.json` (ザルド海峡など 3 か所、運河の候補はこの地図にない)。RULES_VERSION 13。画面 `Stage5Host.tsx` (出来事のカード・海峡の一覧) と帳簿の景気の行。PROTOCOL 26 章
- 11/16 22:3x 区切り 29 (枝 fix/catchup-loops): 1 回の呼び出しで回す刻みを、どこでも MAX_TICKS_PER_WAKE (60) までに。room.ts の更新の日 (`wake` の `while (catchUp(u.at) > 0)`) は 1 回ぶんだけ計算し、その時刻の刻みまで追いついていなければ beginUpdate を次の起き上がりへ (予告の時刻が過ぎていれば schedule がすぐ起こす)。setSpeed の `while` もやめて 1 回ぶんだけ。rebaseSpeed は今の位置 (刻みの数) を保つので、残りの遅れは新しい速さでもそのまま次で計算する。試験 `catchup.test.ts` (起動し直しの open では計算しない・更新の日・速さを変える。どれも 1 回 60 刻みまで。アラームを 1 回ずつ鳴らす StepTime)
- 11/20 区切り 30 (枝 fix/lag2、ユーザー「サーバーラグいから軽くして」): 送る側の重さを 2 つ。(1) 外交の形 (sendOwn の diplo) が人ごと 1 日に 1 回 全部の国への援助の道を探していた → 行には道を入れず、国の欄を開いたときに 1 国だけ `aidRoute` で聞く (PROTOCOL 27 章、AidBox)。画面が聞いた道は sim のその日の覚えに入れない (`aidRoutePeek`。前は画面が先に覚えると、その日のあとの sendAid がやり直しとずれるおそれがあった)。(2) 首都が押さえられた国があるあいだ、flush が毎刻み国の一覧と国の中身 (sendOwn) を作り直していた → capitalHeldSince が変わったときだけ (陥落までの残りは画面が刻みから数える)。手元で 6 年育てた世界 (部隊 440) に 3 人つないで 1 刻み 12.4 → 11.1 ms (送る側 −30%)。(2) は首都が押さえられているときだけ効く。sim の答えは変えていない。試験 `lag.test.ts`。sim の道さがし・開拓の手伝いの重さは e22c6e7 (総合受付) が先に直していたので、そちらはやっていない。残りの重い所: 自動開拓の画面 (autoColonizeView の候補さがし、sendOwn ごと)・霧 (siteSources が刻みごとに地図を全部見る)・コンピューターの作戦 (scanBorders)・道さがし (findPath)
