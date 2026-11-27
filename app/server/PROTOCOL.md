# PROTOCOL — 画面 ⇄ 手元のサーバー (段階 3a、STAGE3 S3-04)

> 2026-11-12 開発部 (サーバー) 初代。型の正本は `app/server/src/protocol.ts` (画面は `import type { ServerMsg, ClientMsg } from '@game/server/protocol'`、読むのは `import { decodeFrame } from '@game/server/wire'`)。
> **段階 1・2 の Worker の `FromWorker` と同じ名前・同じ形の知らせが多い**。画面は「Worker の代わりにサーバーから受ける」差し替えで動くようにしてある。違う所は 4 章。

## 1. つなぎ方

- 起動: `cd app && npm run server` → `ws://127.0.0.1:8787/ws` (保存は `app/server/data/world.sqlite`)。スマホで試すときは `npm run server -- --lan` (同じ家の LAN から入れる。外には出さない)
- `GET http://127.0.0.1:8787/health` → `{ tick, sessions, halted }`
- ブラウザ → サーバー: **JSON の文字** (`ClientMsg`)。サーバー → ブラウザ: **バイト列** (`ws.binaryType = 'arraybuffer'`)。1 通ずつ `await decodeFrame(ev.data)` で `ServerMsg` に戻す (大きい物は gzip、`DecompressionStream` で解く。型付き配列はそのまま `Uint16Array` などで届く)
- ページの出どころ (Origin) は localhost・127.0.0.1 (と `--lan` のときの家の LAN) だけ受ける

## 2. はじめの流れ

1. つないだら `{ type: 'hello', version: 1, lastTick: -1, devName: 'あきら' }` (開発用のログイン。**localhost のときだけ**。名前 1〜16 文字。合言葉はない)。lastTick = 前に受けた最後の刻み (はじめては -1)
2. `welcome { protocol, player, country, tick, msPerTick: 5000, nextTickIn, simVersion, saveVersion, mapVersion, resume }`
   - country = 自分の国 (0 = まだない → 建国 `foundCountry` か、開発用に `setPlayer` でもとからある国を選ぶ)
   - resume = true なら地図はそのまま (つなぎ直しで 120 刻み以内)、変わった区画の `ownership` だけ来る。false なら次に `map`
3. 続けて `map` (resume でないとき)・`countries`・`player`・`tick`・`log` (見てよい直近 200)・`serverLog`・`battles`・`ledger`・`buildQueue`・`prodQueue`・`peaceOffers`・`unitSummary`
4. 画面は `view { chunkIds, hexPx }` を送る (見ている区画、64 まで。hexPx < 5 なら部隊は送らずまとめの数だけ) → `infra` (新しく見た区画)・`units`

## 3. 刻みごと (5 秒に 1 回。だれもいない間は世界はサーバーで 10 分ごとにまとめて進む)

`tick` → `ownership` (変わった区画、全員) → `countries` (変わったとき) → `infra` (変わった区画のうち見ている所) → `units` (見ている区画) → `unitSummary` → `log` → 自国の物 (`battles`・`ledger`・`buildQueue`・`prodQueue`・`peaceOffers`、変わったときだけ)

## 4. Worker との違い

|                                                                          | Worker (段階 1・2)                   | サーバー                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 命令                                                                     | `{ type: 'command', cmd, country? }` | `{ type: 'command', id, cmd }` (id はブラウザが付ける番号)。`country` は開発用の `setPlayer` だけ                                                                                                                               |
| 命令の答え                                                               | `commandResult`                      | すぐ `ack { id, tick }` (当てる刻み) か `reject { id, code, reason }`。sim が刻みの中で断ったら、その刻みのあとで `reject { code: 'sim' }`。どちらにも `commandResult { id, kind, ok, reason }` も同じ時に送る (今の画面のため) |
| 止めているときの即受け付け                                               | `acceptCommands` ですぐ              | ない (必ず次の刻み、最大 5 秒)。動かした直後の進む線は ack を待たずに描いてよい (reject なら消す)                                                                                                                               |
| 時間の速さ・セーブ・新しい世界・開発用の地図の広げ・devAdvance・devPlace | ある                                 | **ない** (世界は 1 つ、現実の時計で進む。`tick.speed` はいつも 1)                                                                                                                                                               |
| 部隊 `UnitInfo`                                                          | 全部の欄                             | 自国の部隊は全部。**ほかの国の部隊は見えている物だけ**、`strength`・`org` は自分と戦っている相手のときだけ (ないときは欄がない)。`order`・`target`・`next`・`path` は自国だけ (ほかは idle / -1)                                |
| `map.fields.shade`                                                       | ある                                 | **ない** (見た目だけなので画面が `map.bin.gz` から作るか、なければ 8)                                                                                                                                                           |
| `infra.wall` (防壁のつながり)                                            | ある                                 | **ある** (18:3x から。霧の中の敵の防御物は 0 で来て、つながりにも入らない)                                                                                                                                                      |
| `countries[].isPlayer`                                                   | 遊ぶ人の国                           | 人が遊んでいる国 (だれか)。**自分の国は welcome / player の country**                                                                                                                                                           |
| `countryStats`                                                           | 全部                                 | ほかの国の `units`・`cap` は -1                                                                                                                                                                                                 |
| `supply` (重ねる色)                                                      | 全部                                 | 自国の支配するマスだけ (ほかは 0)                                                                                                                                                                                               |
| `battleInfo`                                                             | 全部                                 | 自分の戦場と、見えるマスの戦場だけ (ほかは info が undefined)                                                                                                                                                                   |

## 5. ブラウザ → サーバー (`ClientMsg`)

`hello`・`view`・`command`・`ping { t }` (→ `pong { t, serverTime }`)・聞くだけ: `foundCheck { hex }`・`foundColors`・`takeOverCandidates`・`warCheck { target }`・`countryStats { country }`・`overlay { kind }`・`buildCheck { hex }`・`prodCheck`・`buildPreview { hex, key, what, rot }` (答えは Worker と同じ形)

## 6. 断る理由 (`reject.code`、表は `REJECT`)

`notLoggedIn` ログインしていない / `badMessage` 読めない / `oldVersion` 画面の版が古い / `noCountry` 遊ぶ国がまだない / `notYourUnit` 別の国の部隊 / `notYourCountry` 別の国の命令 / `unknownCommand` サーバーでは使えない / `tooMany` 多すぎる (1 人 1 秒に 20・1 刻みに 40) / `taken` ほかの人が遊んでいる国 / `halted` 世界が止まっている (作り直しの確かめで止めた) / `sim` sim が断った (reason に sim の理由)。段階 4 で条約の理由を足す

## 7. つなぎ直し

- 切れたら、最後に受けた `tick` を覚えておき、つなぎ直して `hello { lastTick }`。120 刻み (現実 10 分) 以内なら `welcome.resume = true` で差分だけ、それより前なら `map` から送り直す
- 遅れの目安: `ping` を 5 秒ごとに送り、`pong` までが 1 秒を超えたら琥珀の印 (S3-16)

## 8. サーバーの出来事 `serverLog { entries: [{ at, tick, kind, text }] }`

- `outage`: 「通信途絶 3 時間。世界の時は止まっていた」(サーバーが 10 分を超えて止まると、世界の時計も止めた扱い。猶予・保護は減らない)
- `restoreMismatch`: 起動のとき作り直しの指紋が合わず、世界を止めて待っている (`halted`)

## 9. ギフトコード (GAME_RULES 20 章、S3-05 の 3a)

- 遊ぶ人: `redeem { id, code }` (自分の国に。大文字小文字・空白・ハイフンは見ない) → `ack { id, tick }` か `reject { id, code: notAdmin | badCode | codeUsed | codeExpired | noCountry }`。中身は sim が次の刻みで入れる
- 「最強」(SAIKYO・SHIGEN・KENKYU・BUTAI・MAMORI) は管理する人だけ (手元は `npm run server -- --admin あきら` の `あきら`)。ほかの人は `notAdmin`
- 管理する人だけ: `giftCreate { name, pack: { items: [{ item: 'support'|'research'|'units'|'defense', ... }] }, expiresAt? }`・`giftList`・`giftRevoke { codeId }` → `gifts { codes }` (文字・中身・期限・使った国と日時・取り消し)。ほかの人には `error`
- 品ごとの選び (20:4x、sim の redeemGift = dev-sim/API_STAGE2.md 15 章と同じ。作るときに確かめる): `{ item: 'support', days: 30 | 60 }`・`{ item: 'research', mode: 'a' | 'b' }`・`{ item: 'units', unit: 'infantry' | 'mediumTank', count: 1 | 2 }`・`{ item: 'defense', protect: true | false }`。使うと贈り物の名前が世界の記録に出る。sim が断ったときは、コードは使っていない扱いに戻る。管理の記録 (`world.adminLog`) は送らない

## 10. 18:3x に足した物 (画面 3 代目の頼み)

- `tracePlan { mode, hexes, line, pace }` → `tracePlan` (Worker の TracePlan と同じ形)。建てるときは画面が `buildEdge` (1 辺ずつ)・`buildMany`・`destroyEdge`・`repairEdge` を送る (`traceBuild` はない)
- `bigBuildings` (Worker と同じ形、変わったときだけ)、`foundCheck.look` (建国の下見)
- `player` は国があるときだけ送る (国のない人に `player { country: 0 }` は送らない。自分の国は welcome.country)
- 命令に `prioritizeDepot`・`destroyEdge`・`repairEdge` を足した

## 11. 留守の指示と軍 (S3-08・S3-07、sim の `away/state.ts`。18:5x)

遊ぶ人の命令 (`{ type: 'command', id, cmd }` の cmd):

- `{ kind: 'setArmy', army?, name?, units: [部隊の番号] }` — army なしで新しい軍 (1 国 10 まで、名前なしは「第 n 軍」)。1 つの部隊は 1 つの軍にだけ (ほかの軍から外れる)
- `{ kind: 'disbandArmy', army }`
- `{ kind: 'setAwayOrder', army? | unit?, order }` — order は次のどれか (null で消す):
  - `{ kind: 'hold' }` このマスから動かない (部隊は出したときのマスに戻る)
  - `{ kind: 'holdLine', line: [マス 1〜60] }` 線の上に並ぶ (軍だけ。部隊を線のマスに順に割り当てる)
  - `{ kind: 'advance', hex }` 目標へ進む (敵のマスなら攻める)。着いたら止まる
  - `{ kind: 'fallback', line, strength?: ‰ (既定 500), cohesion?: 0〜100 (既定 30) }` 減ったら線へ退く (それまでは守りに入る)
  - 軍に入っている部隊には部隊ごとの指示を出せない (軍に出す)
- `{ kind: 'setAwayPolicy', policy: 'defend' | 'expand' | 'economy' }`
- `{ kind: 'setAutoReply', rules: [{ kind: 'peace', when?: [{ fromAI?: boolean }], answer: 'accept' | 'reject' | 'hold' }] }` (上から最初に当たった規則。なければ保留)
- 留守の指示が効くのは**交代中** (どの端末もつないでいない状態が現実 5 分 → サーバーが `setAway`)。指示のない部隊はコンピューターが守りだけ (前線に並べる・首都に 4 師団・取られた自国のマスを比 1.5 で取り返す。宣戦・敵国のマスへの攻め込み・講和の判断はしない)
  サーバー → 画面: `awayState { nation, state }` (自国だけ。まだ何も出していない国にも空の形で送る (21:2x、検証部 H1)。state = `{ away, armies, unitOrders, policy, autoReply, fellBack, report: [{ tick, text }] }`。report は留守の報告 = 朝刊の 2 面のもと)
  - 「目標へ進む」(20:1x): 途中の敵の部隊のいるマスは**比 1.2 以上**のときだけ攻める。下回ると手前の自国のマスで待って毎日見直す (留守の報告に「手前で待機」)。部隊のいない敵のマスはまとめて進む
  - 列が空のときの補い (20:1x、交代中だけ): 生産 = 歩兵・対戦車・砲兵をいまの割合で (方針 守り 3・広げる 2・経済 1 つ。維持は収入の 40% まで)。建設 = 電力が足りなければ発電所 (経済の方針はいつも 1 つ)・戦争中は前線の脅威の高いマスに塹壕 (守り 2・ほか 1)。研究はしない。お金が 30 日分の収入を切ったら足さない

## 12. 作戦の線 (S3-10、19 章 ①。20:1x)

軍に描く。**留守かどうかによらず**、国の 1 日 (ゲーム 1 日に 1 回) に動く。作戦の線のある軍は留守の指示・コンピューターの守りより先 (13 章の優先の順の 1)。

- `{ kind: 'setFrontLine', army, line: [マス 1〜60] }` — 前線の線 (`line: []` で消す)。軍の部隊を線の上に並べる: 数が足りればどのマスにも 1 つ、余りは脅威 (となりの敵の幅 + 1、14 章の守りの点数) の高いマスから。同じなら線の順。向かっている先はそのまま (毎日並べ直しても揺れない)
- `{ kind: 'setArrows', army, stages: [{ target, startAt?: 刻み, stop?: { strength?: %, supply?: % } }] }` — 攻めの矢印 3 段まで (`stages: []` で消す。出し直すと 1 段目から)。startAt までは待つ。段の目標のマスを自国が支配したら次の段。止まる条件 (軍の平均。既定 兵力 40%・補給 50%) を切ったら残りの段をやめて前線の線へ戻る (留守の報告に出る)。矢印の攻めは描いたとおり (比を見ない)
- 状態は `awayState.state.armies[]` の `front?: [マス]`・`arrows?: { stages, stage }` (stage = いまの段、全部終えたら stages.length)
- 軍の部隊は毎日並べ直されるので、**手で動かすときは軍から外す** (`setArmy` で入れ替え)

## 13. 滅亡と再開・人どうしの建国・地図の広がり (S3-12・S3-09。20:2x)

- **再開**: 滅んだ人も `foundCountry` / `takeOverCountry` をそのまま出す (サーバーは滅んだ国の番号で記録する)。滅んでから**ゲーム 12 か月 (365 日 = 現実 約 12 時間)** は `reject` (`再開まで あと N 日`)。通ると研究済みの節の半分 (済んだ順の前から) と設計の図面を全部持ち越す。引き継げる国は `takeOverCandidates` (コンピューターの国のうち小さい方の半分)
- **人どうしの建国**: 同じ刻みに近くを選んだ 2 人は、通し番号の小さい方が建国し、もう片方は `近くに新しい国ができました (場所を選び直してください。名前と旗はそのまま)`。建国の保護中の人の国の国境から 10 マス以上 (`建国の保護中の国の国境に近すぎる`)。世界が始まって 5 年をこえたら、建国の時に「世界のふつうの研究」の半分をもらう (追いつきの手当て)
- **地図の広がり**: サーバーがゲーム 7 日ごとに 3 つの条件 (建国できる場所が 人の国 × 2,000 マスを下回った / 国のない人の建国の印が空だった / 人の国が 4 つ増えた) を見て、あてはまれば「次の更新の日に 1 本」の印を立て `serverLog { kind: 'growth' }`。足すと `serverLog { kind: 'mapGrown' }` と、つないでいる全員に `welcome` (mapVersion が 1 上がる、resume: false) → `map { reason: 'grow' }` (区画が 4 × 20 増える。もとの区画の番号・並びの中の位置は変わらない) を送り直す。帯は東の嵐の帯の岸 (もとの列 950) に入り、2 本目からはその東。暁の大陸の帯 (1〜3 本目) は世界づくり部の国・町・はじめの建物・道つき (帯 2 でオルセン古王国、帯 3 でティラナ首長国とオルセンの東の土地。国の番号は世界の次の番号に付け替える。`countries` も送り直す)。4 本目からは種から作る無主地の帯
- 管理する人の道具 (`--admin 名前` の人だけ。ほかは `error`): `{ type: 'admin', op }` — `status` / `pause` / `resume` (世界を止める・動かす。止めた間は数えない) / `growMap` (帯を 1 本足す。S3-14 の更新の日の手順の中で使う) / `growthHold` / `growthResume` (広げるのを止める・戻す)。答え `adminState { paused, growth: { strips, pending, reasons, held, checkedTick } }`

## 14. 更新の日 (S3-14。20:2x。sim の道具は中身 2b の `upgrade.ts`)

- 管理する人: `{ type: 'admin', op: 'announceUpdate', at: ミリ秒, note? }` — `at` は**いまから 24 時間より後**。sim の命令 `announceUpdate { at: 刻み, note }` を role admin で記録 (世界の記録 `updateNotice` = 朝刊に出る)。取り消しは `op: 'cancelUpdate'`
- 全員へ `updateNotice { update: { at, atTick, note, state } | null }` (予告・止めた・消えた。hello のときも送る)。state: `announced` = 予告中 / `stopped` = 止めて写しを取った (新しい版を待つ)
- その時刻にサーバーは: 地図を広げる印があれば帯を足す → 世界を止める → まるごとの写し → `serverLog { kind: 'update' }`。あとは新しい版のサーバーで立ち上げ直す
- 立ち上げ直すと、保存の meta のルールの版・保存の版が違えば、**命令の記録からは作り直さず**いちばん新しい写しを新しい版で読み (deserialize が版を読み替える)、世界の記録 `updateDay` と `serverLog { kind: 'updateDay' }` を出して動かす。止めていた長さは数えない (保護・猶予が減らない)
- 版を上げずに戻すときは `op: 'resume'` (予告も消える)

## 15. 朝刊と年表 (S3-11・S3-13。20:3x。sim の道具は中身 2b の `news/`・`history/`、dev-sim/API_STAGE2B.md 5 章)

- **朝刊**: hello のあと、前に閉じた刻み (`seen`) から 120 刻みより長くたっていれば、`newspaper { editions: Edition[] }` (古い順。現実 1 日を超えたら まとめの号 + 1 日ごとの号 7 つまで)。号はサーバーが国ごとに作って保存する (霧: いま見えているマスと、公開の出来事だけ)。はじめての人には送らない
- **問い合わせ** `{ type: 'history', what, from?, to?, day? }` → `history { what, ... }`
  - `world` → `years` (世界史: 点数 30 以上の公開の出来事) / `nation` → `years` (自国の国史)
  - `editions` → `editions` (保存した自国の号。`from`〜`to` は号の終わりの刻み、新しい方から 50 まで)
  - `owners` (`from`〜`to` は日) → `owners { base: { day, data } | null, diffs: [{ day, data }], days }`。`base.data` = その日の持ち主 (Uint16 をマスの番号の順に) を gzip した物 (`DecompressionStream('gzip')` で解く)。`diffs` は日ごとの差分 (6 バイトずつ、`decodeDiff` → `applyDiff`)。`days` = 早送りで描く日 (`replayDays`)。起点の写しは 30 日ごと
  - `headline` (`day`) → `headline` (早送りを止めた所の見出し)
- 保存 (store の `archive`): 号 = (`edition`, 国, 号の終わりの刻み)、国境の差分 = (`owners`, 0, 日)、30 日ごとの写し = (`ownersBase`, 0, 日)

## 16. まるごとの写しから戻す (管理する人の道具。20:3x)

- `{ type: 'admin', op: 'snapshots' }` → `adminState.snapshots: [{ id, tick, createdAt, date }]` (まるごとの写し、新しい順。6 時間ごと 8 つ + 1 日ごと 7 つ)
- `{ type: 'admin', op: 'restore', id, confirm: id }` — 確かめに**同じ番号を 2 回** (画面は 2 回聞く。「戻すと、この時刻より後の命令は消えます」)。違えば `error`
- 戻すと: その刻みより後の命令・写しを消し、世界の時計を戻した刻みに合わせる (戻した分は止まっていた長さに入る)。`serverLog { kind: 'restored' }`、つないでいる全員に `welcome` → `map { reason: 'load' }` を送り直す

## 17. 帳簿の足しの欄 (21:2x、検証部 H1)

- `ledger.ledger` に Worker と同じ足しの欄: `govChange?`・`labs`・`workshops`・`auto` (自動の開拓の欄、sim の `autoColonizeView`)・`wmd`。サーバーは世界を変えずに作る (`server/src/ledgerExtra.ts`)

## 18. 段階 2a・2b の命令と知らせ (21:4x、画面 3 代目の知らせ)

- **命令の受け口**: 段階 1・2 の命令 + sim の一覧 `COMMANDS_2B`・`STAGE3_COMMANDS` を**自動で**受ける (sim に 2b・3 の命令が増えれば、そのまま受ける)。遊ぶ人からは受けないもの: `setAway`・`announceUpdate`・`redeemGift` (`redeem` から)・`setPlayer` (開発用は別に受ける)。試験 `commands.test.ts` が web の `SIM_COMMANDS` と突き合わせる (画面が送る命令をサーバーが受けないと落ちる)
- **知らせ** (Worker と同じ形、`server/src/views2b.ts`):
  - `naval { ships, wings, zones, wastes }`: 自国の物と、見えているマスの物だけ
  - `depots { items }`: 自国の補給の拠点
  - `research { view, designs, models, refits }`: 研究の画面が開いているあいだだけ (`{ type: 'research', open }` で開く・閉じる)
- **問い合わせ**: `designPreview { node, alloc }`・`refitOptions { unitIds }`・`wmdCheck { carrier, target }` → 同じ名前の答え
- Worker にあってサーバーにない物: `fogMask` (サーバーは霧の外の物を送らないので要らない)・`replayFrame` (早送りは `history` の owners で画面が描く)・`saveInfo`/`saved` (保存はサーバー)・`adminLog`・`devAdvanced`
- 22:0x (検証部 H4): `units` の自国の部隊に、Worker と同じ欄を足した。`delegate` (任せた任務 + 様子の 1 行 `status`)・`parts` (糧食・燃料・弾薬の足り具合)・`carryDays`・`halted`・`unreached`・`trainBlock`・`pace`
- 22:0x: `countries` の国に `wmd` (持っている灰燼弾の数、どの国のも見える。Worker と同じ)。Worker とサーバーの型を比べて、部隊 (`UnitInfo`) と国 (`CountryView`) の欄はそろった。地図の `shade` (見た目だけの陰) はサーバーは送らない (画面の shade.ts で作れる)

## 19. 世界の速さ (23:0x、総合受付の頼み。管理の画面は画面 3 代目)

- **変える**: `{ type: 'admin', op: 'setSpeed', speed }`。speed は `0.5`・`1`・`2`・`4` (×1 = 現実 1 時間でゲーム 1 か月 = 1 刻み 5 秒。×2 = 2.5 秒、×4 = 1.25 秒、×0.5 = 10 秒)。管理する人だけ。ほかの値は `error`
- **答え**: `adminState` に `speed`・`msPerTick` (1 刻みの現実の長さ、ミリ秒)・`speeds` (変えた記録の新しい 10 件、古い順。`{ at (現実の時刻), tick, speed, by (管理する人) }`)。`status` でも同じ欄が来る
- **全員へ**: `{ type: 'speed', speed, msPerTick, tick, nextTickIn }` (画面の刻みの間の動きはこの長さで)。`welcome.msPerTick` もいまの速さの長さ。サーバーの出来事 `serverLog` (kind `speed`) に「世界の速さ: ×1 → ×2」。世界の記録 `log` に kind `worldSpeed` (霧に関係なく全員、朝刊 1 面の点数 40、見出し「世界の速さが変わる」、本文「世界の速さが ×2 になった (現実 1 時間でゲーム 2 か月)。」)
- **続く**: 速さは保存の meta `clock` (`msPerTick`) に入り、起動し直しても・落ちてから作り直しても同じ。変えた記録は meta `speeds` (最大 50 件)
- **変わらない物**: 世界は刻みの数で進むので、同じ命令なら同じ結果 (指紋)。速さは世界の中身に入らない (sim の命令 `announceSpeed` は記録を書くだけ、遊ぶ人からは受けない)。いまの刻みと刻みの途中の割合はそのまま、そこから先を新しい長さで数える。止めている間に変えてもよい (止めた長さは数えない)
- **現実の時刻のままの物**: 留守の交代 (つながりが切れて現実 5 分)・通信途絶 (現実 10 分)・更新の日の時刻。更新の日を予告してあれば、速さを変えたときに刻みを数え直して予告し直す (`updateNotice` の `atTick` が変わり、世界の記録にもう一度「更新の日の予告」)
- **速さで意味が変わる物**: 朝刊の「現実 1 日ごとの号」は 17,280 刻みで切る (sim の表)。×2 なら現実半日ごとの号になる。1 回に起きてまとめて進める上限 360 刻みは、×4 では現実 7.5 分ぶん (遅れれば続けて起きる)

## 20. 入り方: 招待リンク + 端末の鍵 (Q11 ユーザーの決定。23:1x。画面は画面 3 代目)

- **作り**: `server/src/invite.ts` の `InviteAuth` (WorldRoom の `accounts`)。保存は meta `accounts` (人・端末・使われていないリンク)。鍵とリンクの鍵は**ハッシュ (SHA-256) だけ**を保存し、鍵そのものはサーバーに残らない。乱数は 256 ビット (`globalThis.crypto.getRandomValues`)。合言葉は預からない。Node の部品を使わない (公開の組み立てに入る。`sha256.ts` も同じ)
- **鍵の形**: 端末の鍵 `key_` + 43 文字、招待 `inv_` + 43 文字、端末を足すリンク `add_` + 43 文字
- **入る**: `hello` に `token` (端末の鍵) か `invite` (招待か端末を足すリンクの鍵)。招待で入ったときは welcome の前に `{ type: 'deviceKey', key, player, label, device }` → 画面はこの鍵を端末に残し (localStorage など)、次から `token` で入る。断るときは `error` と切る (4001)。`devName` (開発用) は今のまま手元だけ (公開の入り口 `index.ts` からは dev/ をたどらない、試験 `entry.test.ts`)
- **リンクの形 (画面へのおすすめ)**: `https://(画面)/#invite=inv_…`。`#` の後ろはサーバーへのアクセスの記録に残らない。読んだら `history.replaceState` でアドレスから消す
- **遊ぶ人の名前**: `p:u1` のような番号 (命令の記録・国の持ち主)。管理用の名前 (例「たろう」) を変えても変わらない
- **最初の管理する人**: 起動の設定 `--admin 名前`。その人の端末がまだ 1 台もないときだけ、起動したときに招待をコンソールに出す (前に出した使っていない招待は取り消す)。管理する人はその人 (と、今までの `admins` の設定)。管理する人を増やす道具はまだない
- **管理する人の道具** (`admin` の op。済んだら `{ type: 'people', people, links }` を返す。鍵もハッシュも入らない):
  - `invite { label, days? }` → `{ type: 'invite', link }` (`link.token` はこのときだけ)。期限 1〜30 日、既定 7。1 回きり。名前は人どうしで重ならない
  - `invite { person, days? }` → その人の端末を足す招待 (端末をみな失ったとき)
  - `cancelInvite { link }` (リンクの番号 l…)・`people` (一覧だけ)
  - `renamePerson { person, label }`・`removeDevice { person, device }` (その端末のつなぎを切る)・`removePerson { person }` (その人のつなぎをみな切る。国は退会と同じくコンピューターの国になる (Q29、21 章)。自分は外せない)
  - 一覧の 1 人 `PersonRow`: `id`・`player`・`label`・`admin`・`createdAt`・`lastSeenAt` (最後につないだ時刻)・`devices [{ id, addedAt, lastSeenAt, via: invite | addDevice }]`・`country`・`countryName?`・`leader?` (指導者の名前)・`online`
  - `links`: 使われていないリンク `{ id, kind: invite | addDevice, person?, label?, admin?, createdAt, expiresAt, by }`
- **自分の端末** (招待で入った人): `{ type: 'device', op: 'addLink' }` → `{ type: 'deviceLink', link }` (1 回きり・15 分。前の 1 本は取り消す)。`op: 'list'` → `{ type: 'devices', devices, current }`。端末は 1 人 10 台まで
- **あとでパスキー**: 入り方は `Auth` の差し口 (`authenticate(hello) → { player, device?, deviceKey? } | { reject } | null`、null = 次の入り方へ)。パスキーは同じ人 (`Person`) に「入り方」を足す形にできる

## 21. 名前・退会・眠った国 (Q29 と名前、ユーザーの決定 11/12 23:10。23:3x)

- **名前**: 世界もゲームも「嵐の環」(Stormring)。`welcome.worldName` (= `WORLD_NAME.ja`)。通知の題も「嵐の環」
- **退会**: `{ type: 'leave', confirm: 'leave' }` (画面は 2 回聞く) → `{ type: 'left', country }` と `player { country: 0 }`
  - 国はコンピューターの国になる (サーバーが setPlayer を出す)。その人の通知の購読も消える。招待の入り方の人は残り、また建国・引き継ぎができる
  - 管理する人の `removePerson` も、その人の退会になる
- **眠った国**: 現実 14 日 (`DORMANT_AFTER_MS`) つながらない国。守りだけ: サーバーが留守の方針を「守り」にし、作戦の矢印をやめる
  - サーバーの出来事 (kind `dormant`) に出る。保存の meta `dormant`
  - その人がつなぐと目を覚ます (方針は守りのまま。変えるのは遊ぶ人)
  - 滅ぶまで国は残る
- **預かる物**: 招待の入り方の人 (管理用の名前・端末の鍵のハッシュ)、遊ぶ人の番号、国の番号、通知の購読 (送り口と鍵)。合言葉もメールも預からない

## 22. ブラウザ通知 (Q9: Web Push、23:3x。画面の service worker は画面 3 代目)

- **送る時**: 留守の国 (その国の人がだれもつないでいない) にだけ送る。種類は次の 3 つ
  - `attacked` (攻められた): 宣戦された・都市や首都を取られた・爆撃・誘導弾・灰燼弾・上陸・海の戦い。世界の記録で自国が主語でない物
  - `proposal` (提案が来た): 講和の申し入れ・条約の提案
  - `notice`: 更新の日の予告
- **送る決まり**: 同じ種類は 30 分に 1 回、1 人 1 日 30 回まで。送り先は購読の送り口だけで、ブラウザの作り手の受け口 (fcm.googleapis.com・_.push.services.mozilla.com・_.push.apple.com・*.notify.windows.com) に限る。404・410 が返ったら、その購読を消す
- **鍵**: VAPID の鍵 (ECDSA P-256) はサーバーが初めて聞かれたときに作り、保存の meta `vapid` に入れる。外のサービスは使わない
- **知らせの言葉**:
  - `{ type: 'push', op: 'key' }` → `{ type: 'pushKey', key }`。key は base64url で、`pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })` に渡す
  - `{ type: 'push', op: 'subscribe', sub: subscription.toJSON(), kinds? }` → `{ type: 'pushState', subscribed, kinds }`。kinds を省くと全部。1 人 5 端末まで
  - `{ type: 'push', op: 'unsubscribe', endpoint? }`。endpoint を省くと、その人の全部を消す
  - `{ type: 'push', op: 'test' }`: 自分に試しの通知を送る
- **届く中身**: RFC 8291 の aes128gcm で暗号にした JSON `{ title: '嵐の環', body (世界の記録の文), kind, tick }`
  - service worker の `push` で `event.data.json()` を読み、`showNotification(title, { body, tag: kind })` で出す
- **手元**: 購読は受ける。送るのは `npm run server -- --push` のときだけ (`--push-subject` に画面の URL)
- **Cloudflare**: いつも送る。VAPID の sub は `VAPID_SUBJECT` で、なければ `ALLOWED_ORIGINS` の 1 つ目、それもなければ画面の出どころ。Apple の送り口は sub が正しい URL でないと断る

## 23. Cloudflare の置き場所での違い (Q10、23:2x。くわしくは HOSTING_CLOUDFLARE.md)

- 入り口は同じ `/ws` で、つなぎ方の言葉も同じ
- 送る 1 通は圧縮しない (wire の先頭はいつも 0)
- DO が寝ていた間のつなぎは `4002 reconnect` で閉じる。画面は端末の鍵で、すぐにつなぎ直す
- 開発用のログイン (`devName`) はない。入り方は招待リンク + 端末の鍵だけ
- 地図を広げる帯 (`growMap`) は、組み立てに入れた帯のデータから DO の中で作る (手元と同じ帯)
- 画面は同じ Worker が配り、同じ出どころの `/ws` につなぐ (Cloudflare の組み立て `VITE_SERVER=same` は `?server=1` なしでサーバーの世界)。ほかの出どころの `/ws` は `ALLOWED_ORIGINS` にある物だけ
- 11/13 00:3x: 世界の作り直し `WORLD_RESET` (wrangler.toml)。保存の番号より大きい番号で DO が起きたら、保存を全部消して新しい世界にする (つないでいた画面は切れ、端末の鍵も使えなくなる。新しい招待から入り直す)。HOSTING_CLOUDFLARE.md

## 24. 世界を作り直す (管理する人のボタン、ユーザーの決定 11/13 00:4x。画面は画面 3 代目)

- `{ type: 'admin', op: 'resetWorld', confirm: '世界を消す' }` (`RESET_CONFIRM`)。管理する人だけ (ほかは `error` 管理する人だけ)。文字が違えば `error` (確かめの文字が違う)。**元には戻せない** (画面は 2 回聞き、文字を打たせる)
- 置き直さずに、その場で次をする
  - 世界・命令・写し・遊ぶ人 (国の持ち主)・朝刊と国境の記録・留守・眠った国・ギフト・通知の購読・更新の日の予告を消す
  - 新しい種 (前の種 + 1) で新しい世界を作る。世界の速さはそのまま
- **残す物**: 管理する人 (端末の鍵ごと。いまの鍵のまま入り直せる。国はなくなるので建国から)・VAPID の鍵・サーバーの出来事 (kind `resetWorld` に「作り直した」)。ほかの人と使われていない招待は消える (入るには新しい招待が要る)
- つないでいる人は、みな `error` (管理する人が世界を作り直した) のあと `4002 reset` で切れる。画面は端末の鍵でつなぎ直す (ほかの人の鍵は 4001 で断られる)
- 手元の Node (メモリ・SQLite) と Cloudflare (DO の SQLite) で同じ (試験 `reset.test.ts`)
- 管理する人も消える最後の手は、Cloudflare の `WORLD_RESET` (置き直し。HOSTING_CLOUDFLARE.md)
- 11/13 01:1x: `ledger.ledger` に `exclave` (飛び地のマスの番号の列、sim の Country.exclave) と `walkClaim { count, cap }` (きょう部隊で取った空き地の数と上限、sim の walkClaimToday) を足した (Worker と同じ。中身 b3421fe・画面 c87fb01)
- 11/13 01:1x: 相場のパネル (S4-11): `{ type: 'market', open, dev? }` で開いているあいだ `{ type: 'market', view }` を送る (Worker と同じ形。web の `worker/market.ts` の buildMarketView をそのまま使う)。`dev` (指標) は管理する人だけ。資源の値段の 52 週の記録はサーバーの中で覚える (起動し直すと消える。Worker と同じ)。まとめて建てる `buildBatch`・`cancelBuildMany`・株の命令は段階 4 の一覧 (STAGE4_COMMANDS) から受ける

## 25. チャット (ユーザーの決定 11/16「チャットは追加」「通報のみで」。中身は `src/chat.ts`、画面は `web/src/ui/ChatHost.tsx`)

- サーバーの世界だけ (一人で遊ぶ手元の Worker にはない)。世界 (sim) の外で、保存は Store の meta (`chat`・`chatReports`)。世界を作り直すと消える
- 安全の仕組みは**通報だけ** (伏せ字・ミュート・管理する人が文を消す、は作らない。ユーザー 11/16)。長さと連投の上限はサーバーを守るために置く
- 送る: `{ type: 'chat', op: 'send', ch, to?, text }`
  - `ch: 'all'` 全体 (つないでいる人みな。国がなくても送れる)
  - `ch: 'pair', to: 相手の国` 国どうし (自国と相手の国の人だけ。相手の国に遊ぶ人がいなければ断る)
  - `ch: 'ally'` 同盟 (自国と、送った時に同盟の約束が効いている国 `alliesOf`。同盟がなければ断る)
- 受ける: `{ type: 'chat', lines: [ChatLine] }` (新しい 1 通。見られる人へ)。`ChatLine = { id, at, tick, ch, to?, from (人の番号), name (人の名前), fc (国、0 = なし), cn (その時の国の名前), text }`
- 全部: `{ type: 'chat', op: 'history' }` → `{ type: 'chat', full: true, lines, you }` (見える分、古い順)。画面はつないだとき・国が変わったときに聞く
- 決まり (断ると送った人にだけ `{ type: 'chatError', message, op }`)
  - 長さ 200 字まで (サロゲートの組は 1 字)。NFKC にし、制御文字・向きを変える字を消し、改行は 4 行まで。空は断る。言葉はそのまま (伏せ字なし)
  - 連投: 前から 2 秒は送れない、30 秒に 5 通まで (人ごと。起動し直すと数え直し)
  - 残すのは最近の 200 通だけ
- 通報: `{ type: 'chat', op: 'report', id, reason? }` (見えている文だけ・自分の文はだめ・同じ文は 1 回・片付くまで 1 人 10 件・理由 100 字)。管理する人のつないでいる画面へ `{ type: 'chatReports', reports }`。中身は全員の出来事 (serverLog) には出さない。通報は 100 件まで残す
- 管理する人: `{ type: 'admin', op: 'chatReports' }` (一覧)、`op: 'chatDismiss', id` (通報の番号。一覧から外す。文はそのまま)。済むと管理する人へ `chatReports`。画面は管理の画面の「チャット」のタブ
- 試験 `chat.test.ts` (サーバー)・`web/src/ui/chat.test.ts` (画面の中身)

## 26. 段階 5 の 3 つ: 景気の波・世界の出来事・運河と海峡 (STAGE5_NEW_RULES 4・5・7 章、11/16 枝 feat/stage5d)

- サーバー → 画面: `{ type: 'stage5', economy, events, straits }` (変わったときだけ。Worker の `sendStage5` と同じ形。sim の `cycleView`・`eventsView`・`straitsView`)
  - `economy`: `null` (はじめの月の 1 日より前) か `{ world: { level, target, stage, parts }, forecast: { target, wave: 'up' | 'down' }, nation: { level, raw, target, stage, stageName, parts, stim, nextStim, publicCost } | null }` (数は ×1000。100,000 = ふつう)
  - `events`: `{ open: [自分が選ぶ出来事], recent: [最近 6 件] }`。1 件 = `{ id, key, name, text, tick, due, daysLeft, targets, hex, options: [{ key, name, effect }], answer, done }`
  - `straits`: `[{ id, kind: 'strait' | 'canal' | 'isthmus', name, hex, owner, mode: 'open' | 'toll' | 'closed', targets, pending, mine, power, blocksMe, tollMe }]`
- 命令 (`command` の `cmd`。sim の `STAGE5D_COMMANDS`、遊ぶ人から受ける)
  - `{ kind: 'answerEvent', id, option }` (0 = ①。選ぶ国だけ・1 回)
  - `{ kind: 'setStraitMode', strait, mode, targets? }` (targets: 'war' | 'others' | [国 3 つまで]。3 日で効く)
  - `{ kind: 'economyPolicy', policy: 'public' | 'tighten' }` (180 日に 1 回)
- 世界の記録の新しい種類: `worldEvent` (全員・朝刊 35)、`economyWorld` (世界が不況・過熱、全員・30)、`economy` (国の段階、自国・15)、`strait` (封鎖・通行料・開く、全員・30)。協約会議の議案に `unblock` (封鎖の解除)
- 試験 `server/test/stage5.test.ts`、sim `packages/sim/test/stage5d.test.ts`、海峡は `packages/worldgen/test/straits.test.ts`

## 27. 援助の道を 1 国だけ聞く (11/19 ラグの直し、枝 fix/lag)

- 画面 → `{ type: 'aidRoute', seq, target }`: 外交の画面で国の欄を開いたときと、1 ゲーム日ごと (AidBox)。Worker も同じ
- 答え `{ type: 'aidRoute', seq, check: { target, block, route?, cap?, strength? } }`。block (送れない理由) があれば道は探さない。route は 'land'・'sea'・'none'、cap は 1 日の量 (×1000)、strength は海の線の太さ (‰)
- 外交の形 `diplo` の `aid.rows` には、もう route・cap・strength を入れない (前は人ごと 1 日に 1 回 全部の国への道を探していた)
- 画面が聞いた道は sim のその日の覚えに入れない (`aidRoutePeek`)。その日のあとの命令 (sendAid) が、画面を開いたかどうかで違う道を使わないように
