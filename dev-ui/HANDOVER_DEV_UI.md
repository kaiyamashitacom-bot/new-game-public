# HANDOVER — 開発部 (画面)

## スマホは縦向きのロックでもはじめから横画面 (11/16 ユーザー「横画面にして下さいを画面ロックでも初期で横画面」、総合受付の頼み。枝 feat/landscape)
- しくみ (`ui/orientation.ts`・`main.tsx`): スマホ (指で触る端末で画面の短い辺 600 以下) では、外の頁が入れ物になり、ゲームを同じ頁の iframe に入れる。端末が縦 (高さ > 幅) なら iframe を時計回りに 90 度回して画面いっぱいに出す (端末を左に倒すとそのまま読める)。本当に横にしたら回さない (iframe はそのまま、ゲームは読み込み直さない)。中のゲームからはいつも横長の画面 (812×375 など) に見えるので、@media・matchMedia・地図の座標は横画面のときと同じに動く。押す・なぞる・つまむの位置はブラウザが回した iframe の中の座標に直して渡す (map/input.ts は変えていない)。切り欠き・下の線の余白 (safe-area) は外の頁でよけて iframe を置く
- 入れ物の頁ではゲームを読み込まない (App は読み込むだけで招待の鍵 `#…` をアドレスから消すので、main.tsx で App をあとから読む `import()` にした)。招待の鍵は iframe へ渡して、外の頁のアドレスからは消す。中の頁が別の URL へ移ったら外の頁のアドレスもそろえる
- 通知: iframe の中からは許可を聞けないブラウザがあるので、中の頁は外の頁の `Notification`・`PushManager`・`navigator.serviceWorker` を借りる (`borrowTopApis`)。iframe には `allow="clipboard-read; clipboard-write; fullscreen; screen-wake-lock; web-share"`
- 「縦のまま遊ぶ」: `ui/OrientationSetting.tsx` を はじめの画面 (StartScreen) と 設定 (SettingsPanel、サーバーの世界) に。スマホだけに出る。横画面 / 縦のまま遊ぶ を選ぶと localStorage (`stormring.portraitOk`、前からの RotateHint と同じ鍵) に入れて頁を読み込み直す。縦のまま遊ぶを選んだ人は入れ物を使わず、いままでどおり縦。`?noframe` で入れ物を止められる (確かめ用)。PC・タブレットは入れ物を使わない (今のまま)
- ついでの直し: はじめの画面 (`.screen-cover`) は中央寄せで、横のスマホ (高さ 375) では上下が切れて「続きから」より下に届かなかった → 中身が高いときは上から並べて縦に流す (app.css 2 行)
- 確かめたこと (内蔵ブラウザのスマホのまね 375×812 と 812×375、PC 1024×768): 縦で回して中は 812×375、画面の (100, 600) を押すと中の (600, 275) に届く、地図を画面の下へ 150 なぞると中の右へちょうど 150 動く (縦は 0)、横へ変えると回さずに続く (読み込み直さない)、PC は入れ物なし、縦のまま遊ぶ → 読み込み直して縦の画面 → 横画面 → また回る、招待の鍵が iframe へ渡り外のアドレスから消える。試験 `orientation.test.ts` 3 (置き方の計算)。画面の写真は共有のメモの `landscape/`
- 確かめていないこと (本物の iPhone がないので): iPhone の Safari と ホーム画面から開いたときの見え方・切り欠きの余白・2 本指でつまむ (内蔵ブラウザのまねではマウスのホイールも iframe に届かず、つまむは試せなかった。座標の直しは 1 本指と同じしくみ)、回したままの字の入力 (キーボードは端末の向きのまま下から出る)、iframe の中からの通知の許可とホーム画面の通知、Android の向きの固定 (screen.orientation.lock) との組み合わせ
- 気づいたこと: 読み込み直した直後に「この端末の別のタブで遊んでいます」が出ることがある (Web Locks の印が前の頁から放れる前に取りに行く。入れ物の前からある。このタブで遊ぶで続けられる)

## 画面を見やすくする 5 つ (11/16 ユーザーの一覧、総合受付の頼み。枝 feat/uipolish)
- **1. 大きな数**: `ui/numText.ts` の `bigNum` 1 つにそろえた。1 万より小さいと「9,876」、1 万からは上から 3 桁で「1.23万・12.3万・123万・1,234万・1.23億・1.23兆」(端は切り捨て、99,999,999 は「9,999万」)。帳簿の `shortNum`・`signed` と相場の `fmtMoney` はこれを呼ぶ。上の帯の資源・帳簿・相場・軍隊の維持・補給の倉庫・建設と生産の費用・マスの札・外交の量と相場の目安・灰燼弾の費用の `toLocaleString` もこれに替えた
- **2. つながりの印**: `ui/NetMark.tsx`。上の帯の字「つながっている」をアンテナの棒 3 本の印に。つながっている = 緑 3 本 / 遅い = 黄 2 本 / つないでいる = 棒が順に点く / 切れた = 赤い × と赤いふち / 止まっている = 灰の縦 2 本 (一時停止の形)。押すか長押し (contextmenu) で字の説明 (遅れの ms・理由つき)、4 秒で消える。PC はマウスを乗せても出る (title)。app.css の古い `.net` の行は残してある (もう使っていない)
- **3. 困ることを赤で**: `ui/troubles.ts` (数えるだけ) と `ui/TroubleStrip.tsx`。上の帯の下の左に札: 赤 (丸に「!」) = 首都が取られかけ (あと何時間、72 刻み)・宣戦された (30 日のあいだ、いまも戦争中の相手だけ)・包囲 / 補給切れの部隊 (`unreached`)・止まった部隊 (`halted`)・借金が上限超え・部隊の維持費が払えない (`army.lowDays`)・食料切れ・兵員切れ。橙 (三角に「!」) = 借金が上限の 8 割・食料あと 30 日未満・兵員が歩兵 1 師団に足りない。押すと 首都へ飛ぶ / 部隊を選んでその場所へ / 帳簿 / 記録。PC は 4 枚まで、スマホは 1 枚 +「ほか N」で開く。記録 (LogPanel) は自国にとって悪い知らせ (宣戦された・都市 / 首都を取られた・反乱・沈んだ・補給切れ・止まった・解散) の行を赤い帯と「!」に (`isBadFor`、sim の addLog の countries の並びに合わせた)。上の帯の資源の足りない物・帳簿の借金の超えにも「!」の印
- **4. 縮めた地図の名前**: `map/LabelLayer.ts` の置き方を変えた。首都の星と、自国・陥落しかけの首都名を先に置く → 国名は大きい国から、重なるなら上か下へずらし、それでも重なれば出さない → ほかの首都名は星の 右 → 左 → 下 → 上 の空いた所、どこも重なれば名前だけ消す (星は残す)。マス幅 5 px 未満では首都名を 0.85 倍に
- **5. 外交の関係の色**: いつもの地図の国境を自国から見た関係の色に (敵 = 赤・同盟 = 青・不可侵 = 黄・自国 = 白、平和の国はいつもの色)。寄った地図は国の内側の帯 (シェーダー、関係のある国は引いた 2.5 px から・岸も)、いちばん引いた絵はふちのマス (atlas の colorRow)。関係は国の色の表 (uPal) の a に入れた (`atlas.setRelations`、シェーダーの `relOf`)。左下の札 `ui/RelationKey.tsx` が色の見本で、押すと「外交の地図」(国の塗りも関係の色、関係のない国は灰色)、もう一度で戻す。戦争は国の一覧の `atWarWith`、同盟・不可侵は外交の答え (DiploHost に `onRelations` を足した)。敵も同盟もないときは札を出さない
- App.tsx に足したのは: import 3・`diploRels` の state・`troubles` と `onTrouble` (return の前)・上の帯の下の `<TroubleStrip>`・`<RelationKey>`・LogPanel の `player`・DiploHost の `onRelations`。メニューの並びは変えていない
- 確かめたこと (手元の Worker、PC 1024×768・スマホ縦 375×812・横 812×375): 数の書き方 (食料 4.55万)、国境の関係の色と外交の地図 (関係は JS で入れて見た)、縮めた地図で国名と首都名が重ならない、困ることの札とつながりの印は一時的な見本 (`?uidemo`、コミットには入れていない) で 5 つの形と説明、札の「ほか N」で開く。画面の写真は共有のメモの `uipolish/`。試験 `numText.test.ts` 5・`troubles.test.ts` 4
- 確かめていないこと: 本物の宣戦・同盟・包囲・首都が取られかける場面 (保護 72 か月の間に作れず、内蔵ブラウザが隠れていて早送りが進まなかった)、左下の色の見本の札を本物の関係で出す、サーバーの世界の本物のつながりの印、iPhone の実機

## 外交の画面 S4-13 (11/13 08:0x〜11/14 12:0x JST、画面 3 代目 = 総合受付の頼み「外交」。チャット S4-08 は入れていない)
- **11/14 12:0x 直しと試験は 0eb2f3f、本番 4173 を 0eb2f3f で作り直した** (Cloudflare に置くのは総合受付)
- **作りかけは総合受付が 9708a84 で取り込んで公開した** (11/13 20:15。私は内蔵ブラウザの起動が 10 時間ほど止まり、その間に取り込まれた)。サーバーの `diplo`・`diploCheck` (server/src/views2b.ts の diploMsg は **web/src/worker/diplo.ts の buildDiploView・diploCheck をそのまま使う**)、眠った国・退会の札 (6335956)、外交をメインのボタンへ・縦の直し (6d5d4d1) も総合受付。このコミットは HEAD からの続き: 試験と、手元で全部通したときに見つけた直し
- 作り (app/web/src): `ui/diplo.ts` (DiploView の形・条項の 1 行の字 clauseText・並び・残りの「ゲーム ○ 日 (現実 あと 約 ○ 分)」・ひな形のはじめの条項・前もって薄くする templateBlock・取り決めの相場の目安)、`worker/diplo.ts` (sim から DiploView を作る。**world を書きかえない**: diploOf・councilOf・b2・researchOf は無いと作るので呼ばない。checkClauses の技術の条項が作る research は消して戻す)、`ui/DiploHost.tsx` (やりとり・届いた提案と参戦の呼びかけの札・答えの 1 行)、`ui/DiploScreen.tsx` (国 / 会議 / 図面 / 相場の札、国の一覧・選んだ国・条約の行・破棄 / 同盟を解く / 差し押さえ)、`ui/ProposalPanel.tsx` (右のパネルで条項カードの足し引き・地図でマスを選ぶ・講和の戦勝の点の帯・届いた提案の「中身を見る」→ 受ける / 断る / 直して出す)、`ui/CouncilTab.tsx`、`ui/BlueprintTab.tsx`、`map/DiploLayer.ts` (非武装の帯の斜線・組み立て中の領土 = 白いふち + 斜線)、`ui/diplo.css`。留守の指示 (LedgerPanel の AwayTab) に 同盟の参戦 (参戦する / しない / 保留)・同盟・不可侵・通行権・貿易・技術・図面・協約会議の票 (賛成 / 反対 / 棄権) を足した (講和の行はほかの決まりを消さずに書きかえる)
- 流れ: `{type:'diplo', open}` → Worker は 1 ゲーム日に 1 回と外交の命令のあと `{type:'diplo', view}` (閉じているときは届いた提案・参戦の呼びかけ・出した数が変わったときだけ)。`{type:'diploCheck', seq, target, template, clauses, days}` → `{type:'diploCheck', seq, check:{reason, weight, vp}}`。命令は sim の STAGE4_COMMANDS をそのまま (protocol の SIM_COMMANDS に足した)
- **このコミットの直し** (手元 812×375 で見つけた): 横画面の国の一覧で名前が 3 字 (48 px) で切れた → 横画面は一覧の横棒を外して 112 px / 指導者の顔のない国 (もとからある国) の提案の札で列がずれ国名が 1 字ずつ縦に並んだ → 顔の列なしの形 / 横画面で選んだ国の条約の欄が 100 px で破棄の確かめが切れた → 選んだ国の側を丸ごと縦に流す / 答えの 1 行が提案の札に重なった → 札の束の頭に / 講和の点と重さの説明が横画面の高さを取った → たたむ / 会議の議案の相手・図面の売る相手に「反乱軍」が出た → 外交の一覧の国だけ
- 確かめたこと (手元の Worker、協約暦 18 年から 2 年早送りして緊張度 38 で): 宣戦 → 一覧が 戦争 -50 → 講和の組み立て (いまの支配のまま・領土の条項を足すと地図で選ぶ・白い斜線・理由が sim の答えで変わる)、同盟・不可侵・講和を出す → 次の 0 時にコンピューターが答え (不可侵は締結・同盟と講和は断る) → 条約の行 (残り「ゲーム 728 日 (現実 あと 約 24 時間)」・守っている) → 破棄の確かめ → 破棄 → 関係 −30・提案のボタンが「条約を破って 30 日たっていない」で薄くなる、会議 (議案「制裁」を出す・支持・賛成)、図面 (見本の試験を頼む → 試験中、買う → 図面 + 1 回払いの提案が開き、破棄のあとなので sim の理由で出せない)、留守の指示 (参戦する・会議 反対・講和 受けるを順に変えてもほかが残る)。届いた提案と参戦の呼びかけの札は偽の DiploView を流して見た (手元で 2 年たってもコンピューターから自国への提案が来なかった)
- 試験 `worker/diplo.test.ts` 7: world を書きかえない、戦争の相手の戦勝の点・占領中のマス・講和の重さが点を超えると sim の propose と同じ理由、届いた / 出した提案と未払い・差し押さえ、条項の字・並び・残りの字・相場の目安
- 確かめていないこと: 本物の参戦の呼びかけ (同盟して相手が攻められる場面を作れず)、非武装の帯の斜線を本物の条約で、差し押さえを本物で、図面を本当に買う (コンピューターは同盟国で経済好き 7 以上にしか売らない)、サーバーの世界での行き来 (総合受付が貿易の提案を確かめた)、iPhone の実機
- 気づいたこと (中身の話。受付が決める): 手元の世界で 2 年たっても、関係の値がどの国とも 0 のまま・コンピューターから人の国への提案が 1 つも来なかった (S4-12 の「人の国へ 1 週に 1 つまで」が出ていないように見える。国 3 で見ただけ)。sim の断る文「自分の持っていないマスは渡せない」は、相手に渡させる領土でも同じ字なので、講和の画面では少し読みにくい
- 残り: 通行の許可の国の鉄道を自国と同じ色の線で (S4-13 の 1 行、作っていない)、チャット (S4-08、今回は入れない)、「返事の期限 30 分前」などの通知の種類 (S4-13 の最後の行、サーバーの通知の種類が要る)

## 資源の場所のタブ (11/13 00:5x JST、画面 2 代目 = 総合受付の頼み「資源の場所を表示するためのタブ」)
- **(このコミット)**: 下のボタン「資源」(PC・縦 = 右の道具の「補給」の下、横のスマホ = 左下の丸いボタンの「補給」の次)。入れると地図に産地を出し、一覧の札を開く。本番 4173 はまだ作り直していない
- ファイル (みな新しい): `map/ResourceLayer.ts` (地図の重ね表示)・`ui/ResourcePanel.tsx` (札)・`ui/resources.ts` (種類・色・距離・一覧と数・誰の土地かの字)・`ui/resources.css`・`ui/resources.test.ts` (4 つ)。共有のファイルは数行だけ: App.tsx (層を足す・開く閉じる・ボタン 2 つ・札を出す)、InfraLayer.ts (`rev` と `chunkEntries()` を足しただけ。描き方は変えていない)
- 地図: マスの幅 24 px 未満は色の点 (鉄 橙・石炭 紫・石油 青緑・ゴム 緑・アルミ 黄・光鉱 桃。量で少し大きく)。縁で持ち主: 白 = 自国、二重 = 空き地、黒 = ほかの国。24 px 以上は今までの InfraLayer のひし形に、選んだ種類だけ色の輪 (空き地は白い外輪も)
- 札: 種類 (全部 / 1 つずつ。ボタンに数)、持ち主 (自国・空き地・ほかの国、重ねて選べる・数つき)、一覧は首都から近い順 (同じなら量の多い順)。行 = 種類・量 (少中多)・誰の土地か (空き地は「空き地 — 部隊で取れる」、占領中は「○○が占領中」)・首都から N マス・「採掘中」(鉱山などが建っている)。押すと地図がそこへ飛び (寄りは 30 px 以上)、黄色い輪。120 行まで、残りは数だけ
- 置き場所: PC = 左の札 (上の帯の高さを測ってその下)、縦のスマホ = 下の板 (46dvh、押して飛ぶと自動でたたむ。マスの札 .panel が開いたら隠す)、横 812×375 = 左の札 (上 48〜下の丸いボタンの上。種類と持ち主は 1 段ずつ横に送る)。札を開いているあいだ左下の記録の行は隠す
- **霧**: App の fogMask (sim の visibleHexes) で、いま見えていないマスの産地は点にも一覧にも出さない (手元の試しの世界で 4,394 か所中 258 か所)。霧を消す (開発) と全部。**寄ったときの InfraLayer のひし形は今までどおり霧に関係なく出る** (GAME_RULES 10 章「地形などは霧に関係なく見える」に合わせた昔の作り)。ひし形も霧で隠すかは受付・設計部が決める
- 光鉱: 隠れた資源の印 (bit5) が付いていても出す (「鉱山は原子の研究のあと」の一言)。ほかの隠れた資源は出さない
- 作り直し: 6 刻みごと (と区画が届いたとき) に、届いている区画を全部なめて見える産地を作り直す (区画 800 で数 ms)
- **サーバーの世界**: サーバーは fogMask を送っていないので、霧で絞れず届いた産地を全部出す。霧で絞るなら サーバー部に「見えるマスの印を送る」か「霧の中の deposit を 0 にして送る」を頼む (受付が決める)。sim への頼みはない (deposit・building・持ち主は今の 'infra' と地図で足りた)
- 確かめたこと: 手元の世界で PC 1024×768・横 812×375・縦 375×812。点・種類と持ち主の絞り・数・空き地の行・一覧から飛ぶ・光鉱の行 (自国、マスの札でも持ち主が合う)・閉じると消える、横にはみ出しなし。確かめていないこと: iPhone の実機、サーバーの世界、ゲームを速く進めたときの重さ

## 相場のパネル S4-11 (11/12 23:5x JST、画面 2 代目 = 総合受付の頼み「株を自分で試したい」)
- **4fc5cd6**: 「相場」のパネル。中身 4 代目の S4-11 (31b602f、`dev-sim/API_STAGE4.md` 3 章) につないである。本番 4173 はまだ作り直していない (総合受付が作り直してユーザーに知らせる)
- ファイル (みな新しい): `ui/MarketPanel.tsx` (パネル)・`ui/MarketChart.tsx` (折れ線)・`ui/market.ts` (画面が読む形 MarketView・字・買える口と断る理由・見本の数 sampleMarket)・`ui/market.css`・`ui/MarketHost.tsx` (Worker / サーバーとのやりとり)・`worker/market.ts` (sim の marketView → MarketView)。共有のファイルは数行だけ: App.tsx (開く・閉じる・≡ の「相場」)、TopBar.tsx (onMarket)、protocol.ts (`market` の行き来・SIM_COMMANDS に buyShares・sellShares・setCapitalBlock)、sim.worker.ts (sendMarket)、serverClient.ts (PASS に market)
- 開く所: 上の帯の「相場」(PC・縦向き)、横向きのスマホは ≡ の「相場」。横 812×375 = 一覧 | 銘柄 の 2 列、PC 1100 以上 = 3 列目に持ち株のまとめ、縦 600 以下 = 一覧 → 押すと銘柄 (← 一覧)
- 流れ: 開くと `{type:'market', open:true, dev}` → Worker が開いているあいだ 1 ゲーム日に 1 回と命令のあと `{type:'market', view}`。売り買いは `command` の buyShares `{share, count}`・sellShares・setCapitalBlock `{on}`、答えは commandResult の理由をそのまま。断る理由は前もって sim の cannotBuy / cannotSell (1 口) をボタンの上に出す
- 銘柄は世界の 2 日目の 0 時にできる (それまで「銘柄は…できる」の字)。値段・配当・52 週の記録は 7 日ごとなので、試すときは `?debug=1` の「開発: 30 日進める」を押してから開く。`?debug=1` では銘柄に「開発: 指標 / 世界ができた日 / 目標の値段」
- 資源の値段は sim に記録がないので Worker が 1 週ごとに 52 週まで覚える (読み込み直すと消える)。目標の値段も出す
- **答えが 3 秒来ないと見本の数** (18 章の式で回した架空の数、「見本の数 (中身の入り待ち)」の札、ボタンは押せない)。**サーバーの世界はまだ見本**: サーバーの room.ts に `market` の受け口が要る (Worker の sendMarket と同じく buildMarketView を開いている人に 1 日 1 回)。命令 3 つは STAGE4_COMMANDS で通るはず (試していない)。サーバー部に頼むかは受付が決める
- 確かめたこと: 手元の世界で 30 日進めて、他国の銘柄を 10 口買う (お金 68,654 → 67,945)・10 口売る (98%、→ 68,640)、資本の封鎖 (確かめ → 封鎖中の帯 → やめるのボタン)、300 口の買いは sim が「1 つの銘柄を持てるのは 250 口 (25%) まで」で断る、資源の値段の一覧と折れ線。横・縦・PC の 3 つの大きさではみ出しなし
- 確かめていないこと: **戦争の相手の凍結を画面で** (宣戦が「緊張度が 30 に達していない」で断られて作れず。印・帯・売れないは試験と見本で見ただけ)、滅んだ国 (sim では銘柄が消えるので一覧から消えるだけ。「消えた N 口」の記録は sim に無い)、iPhone の実機、サーバーの世界
- 試験 `ui/market.test.ts` 7 (字・250 口・断る理由・sim の理由を優先・手数料・目盛り・見本)。全部の試験は 1 回: 落ち 4 (server cloudflare・perf と worldgen の時間の試験) は画面と関係なく、1 つずつ回すと通った

## いまの状態 (11/12 23:3x JST、画面 3 代目 (会話を消したあと)。次の代はまずここ)
- **11/13 02:0x 本番 4173 は c87fb01**。Cloudflare に置くのは総合受付
- **c87fb01 空き地を取る・飛び地・建設 1/20 の字** (中身 b3421fe・3ffdf1d、TO_DEV_UI 11/13 01:4x): 任せるの任務に「空き地を取る」(claim、手元で 6 部隊に出して「空き地を取る: 3 マス先の空き地へ」を見た)。飛び地は map/ExclaveLayer.ts (琥珀の内側のふち + 薄い塗り、6 px〜) と帳簿の「飛び地 n マス」、帳簿に「きょう部隊で取った空き地 n / 上限」(手元で 0 / 40)。どちらも Worker が帳簿 (LedgerView.exclave・walkClaim) に足している。**サーバーの帳簿 (server/src/ledgerExtra.ts) にはまだ無い**ので、サーバー部が同じ名前で足せば画面はそのまま出す。飛び地を地図で見るのは場面が作れず未確認。建設の残りは ui/timeText.ts: 工事は国の 1 日の区切り (sim の countryHour = 国の番号 % 24 時) に進むので、残り 1 日を切ったら「残り ○ 時間」、区切りの時ちょうどは列の知らせが 1 刻み遅れるので「まもなく終わる」、現実の時間 (いまの速さ、止めているときは ×1) を添える。見積もり (マスの建設の欄・なぞる帯) は「N 日 (現実 約 ○ 分)」。手元で国 3 の塹壕 (1 日) が 00:00「残り 3 時間」→ 02:00「1 時間」→ 03:00 で済むのを確かめた
- 11/13 00:5x 本番 4173 は 2a8fe28
- **2a8fe28 世界をリセット** (ユーザーの頼み 00:4x): 管理の「世界」タブのいちばん下 (AdminScreen の ResetSec)。消える物・残る物を並べる → 「リセットへ進む」→ 「世界を消す」と打つ (RESET_WORD) → `{ type: 'admin', op: 'resetWorld', confirm: '世界を消す' }`。App は送った時刻を覚え、`map` (reason new) が来たら管理を閉じて「新しい世界ができました…」(画面の上の notice、10 秒) → 建国の画面。15 秒来なければ管理の 1 行に「サーバーがまだ受け付けていないかもしれない」。**手元のサーバー (8788) には resetWorld がまだ無い** (サーバー部の 851e77f は Cloudflare の WORLD_RESET) ので、送る形と届かないときの一言、写しから戻したときの map new で「できました → 建国」へ進むところまでを確かめた。PROTOCOL に形が書かれたら合わせる
- 11/13 00:3x 本番 4173 は 7e7751e
- **7e7751e 建築のメニュー** (ユーザーの頼み 11/13 00:1x): 横向きは下の丸いボタン (範囲・記録・補給・**建築**・研究・≡)、縦・PC は地図の右の道具 (補給の上)。ui/BuildMenu.tsx に 線 (道路・鉄道・防壁)・防御物 (大要塞・城門は除く)・1 マスの建物 (大きな建物・小さな造船所は除く。マスのパネルから向きを決めて建てる)。選ぶと今のなぞる形 (TraceBar) に `{ building }` を足した物に入る: マスを続けて押す / 指でなぞる、もう選んだマスを押すと外す (App の unpickedRef で同じ指の動きでは足し直さない)。帯に 数・合計・日数・「建設力でいま始まる n」(防御物は sim の startNow)・「まとめて建てる」。メニューから始めたときは建てたあとも同じ物のまま、「種類を替える」でメニューへ。メニューの「さっきのまとめ: ○○ n つ」→ まとめて取り消す (cancelBuild を 1 つずつ)。1 マスの建物の見積もりは ui/buildPlan.ts (手元は Worker の canBuildAt、サーバーは ServerClient が buildCheck を 1 マスずつ聞いて貯める。答えはマスのパネルに渡さない)。サーバーへのまとめた命令は ServerClient.queueCmd で直近 1 秒 7 つまで (20 個で 0/1/2 秒に 7・7・6 を確かめた)。中身のまとめの命令 (建物の buildMany) が来たら Worker と ServerClient の building の traceBuild を 1 命令にする。置ける所の決まりの変更 (自国か無主の土地) は sim の理由がそのまま出る
  - 確かめた: 手元 812×375 で 塹壕 4 マスを押して → まとめて建てる (束 1 で 4 つ)、民需工場を押す・押し直して外す・なぞる → 5〜6 マス、まとめて建てる → 「さっきのまとめ」から取り消し、道路 11 辺のなぞり、縦 375×812 でメニューと帯。サーバー (8788) で 民需工場 10 マス → 6 置ける・4 「もう建物がある」で飛ばす → 6 つ build が通る
  - 残り: 置く前から「置ける所を明るく」はしていない (sim に建築の可否の面が無い。なぞったマスだけ金 / 赤)。手元で一度だけ、押しているうちに地図が 30 → 16 px に引いたことがあった (何で起きたか再現できず)
- **11/12 24:0x 本番 4173 は eb4679a** (相場のパネル 4fc5cd6 も入っている)
- **eb4679a ホーム画面のアプリ用にリンクを貼って入る** (ユーザーの頼み 23:5x。iPhone のホーム画面のアプリは Safari と保存場所が別で鍵がない): 「まだ登録されていない」・断られた画面のいちばん上に ui/JoinPaste.tsx (リンクを丸ごとでも inv_…/add_… だけでもよい = deviceKey.ts の inviteFromText、使えるときだけ「貼り付け」) → 「ようこそ → この端末を登録する」→ ServerClient.joinWith(鍵)。ホーム画面から開いたときの案内、断られた画面に「端末を足すリンクは 15 分で切れる。もう一度出してください」、通知の欄の iPhone の案内にも一言。リンクのボタンは「コピー」(clipboard が使えない http の LAN などは欄を選んで execCommand、だめなら長押しの案内)。手元の 812×375 で: 招待で登録 → 設定で端末を足すリンク → 鍵を消して読み込み直す → リンクを打って「入る」→ 登録 → 新しい端末 (d5) で入れた。使用済みの add_ だけを貼ると断りの文と貼る欄、そこへ新しい招待を貼ると入れた。本物の iPhone のホーム画面のアプリでは未確認
- 本番 4173 は 23090cd (worktree `…/3df5d04f-…/scratchpad/wt` を HEAD にして組み立てた)。題名は「嵐の環」、/sw.js と manifest も配っている
- 手元で試すサーバーは `npm run server -- --port 8788 --db <scratchpad>/x.sqlite --admin あきら`。起動のときにコンソールへ管理する人の招待 `#invite=inv_…` が出る。試しの画面は `vite preview --port 5183 --strictPort` (5182 はほかの代が使っていた)。内蔵のブラウザは 127.0.0.1 を断るので localhost で開く
- **06eb817 世界の速さ**: 管理の「世界」タブに ×0.5・×1・×2・×4 → 確かめの一言 (「全員の世界が速くなります / 遅くなります」) → `admin setSpeed`、最後に変えた記録。上の帯に ×1 でないときの印 (全員。welcome の msPerTick と speed の知らせから)。手元で ×2 にして、ほかの人の上の帯にも ×2 が出るのを確かめた
- **c7d99d9 Q11 招待リンク + 端末の鍵** (PROTOCOL 20 章): store/deviceKey.ts (アドレスの `#invite=inv_/add_` を読んで消す・鍵を IndexedDB に行き先ごと、使えなければ localStorage・リンクは ?server= を残し name・debug を外す)。ServerClient の hello は 招待 → ?name= (開発用。手元で人を替えるため鍵より先) → 鍵。4001 で断られたらつなぎ直さず、鍵で断られたら鍵を消す。画面: 招待を開くと「ようこそ → この端末を登録する → 建国へ」、登録していない端末・断られた端末の案内。管理に「遊ぶ人」タブ (招待を作る → リンクを写す、一覧 = 管理用の名前・国・指導者・端末の数・最後につないだ時刻・いまつないでいる点、端末ごと / 人ごとに外す、名前、端末を足す招待、使われていないリンクを取り消す)。設定 (ui/SettingsPanel.tsx、上の帯・≡ の「設定」) に自分の端末と「端末を足すリンクを出す」(15 分)。手元で 招待 → 登録 → 鍵で入り直す → たろうを招待 → たろうで登録 → 同じ招待は「使えない」→ 管理でたろうの端末を外す → たろうは「鍵は使えない (外された)」→ 次は「まだ登録されていない」まで通した
- **23090cd Q9 ブラウザ通知・名前** (PROTOCOL 22 章): 設定に通知の欄 (ui/NotifySection.tsx・store/push.ts): 押したときだけ許可、攻められた・提案が来た・更新の日の予告を入・切 (変えたら同じ sub で subscribe し直す)、試しに出す (この端末だけ)・サーバーから試し (op test)・やめる。iPhone・iPad はホーム画面から開いていないと「共有 → ホーム画面に追加」の案内。public/sw.js (push → showNotification、押すと画面を開く)・manifest.webmanifest (横向き)・アイコンは仮 (public/icons の金の輪。見た目部が描き直してよい)。題名・はじめの画面 (Stormring)・上の帯を「嵐の環」。手元のサーバーから pushKey が届くのは確かめた。**内蔵のブラウザは service worker の登録と通知の許可を断るので、許可 → 購読 → 届く は本物の Chrome・iPhone で未確認** (検証部の確かめが要る)
- **しくじり (23:3x)**: 引き継ぎ書のコミット 385b349 に、中身の代が `git add` していた段階 4 のファイル (sim の diplomacy.ts・state.ts・commands.ts・tick.ts など 17 個、data の stage4/diplomacy.json、dev-sim/API_STAGE4.md) が入ってしまった (共有の index を確かめずに commit した)。気づいたときには中身の 1ae674e がその上に載っていたので、歴史は書きかえずにそのまま。中身の作業は 385b349 + 1ae674e にある。これからは `git commit -- <自分のファイル>` で自分のファイルだけを入れる
- 前の状態 (23:1x): 本番 4173 は a70b196
- **a70b196 管理する人の画面「管理」(S3-05、ui/AdminScreen.tsx)**: サーバーの世界で管理する人 (手元のサーバーは `--admin 名前`) にだけ、上の帯の「管理」と横向きの ≡ メニューの「管理」。ServerClient が welcome のたびに `{type:'admin',op:'status'}` を聞き、adminState が来たら管理する人 (「管理する人だけ」の error なら違う人で、その断りは画面に出さない)。朝刊と同じ全画面、タブ 4 つ:
  - 世界: 止める / 動かす (pause・resume)、更新の日の予告 (datetime-local + ひとこと、24 時間より後でないと押せない) と取り消し (もう一度聞く)、止めたあとの「版を上げずに戻す」(resume)
  - 地図: 帯の数・次の更新の日に足すか・わけ・最後に見た日、広げるのを止める / 続ける (growthHold・growthResume)、帯を今足す (もう一度聞く → growMap)
  - 写し: `op:'snapshots'` の一覧 → 「ここへ戻す…」→ 1 回目「この時刻より後の命令は消えます」→ 2 回目「本当に戻す」→ `restore {id, confirm: id}` (そのあと一覧を聞き直す)
  - ギフト: 配る用のコードを作る (名前・① 支え 30/60・② 研究 a/b・③ 歩兵/中戦車 × 1/2・④ トーチカ/+保護・期限) と「見本の 5 つを作る」(GAME_RULES 20 章の表)、作ったコードの一覧 (文字・様子 まだ/使用済み/期限切れ/取り消し・使った国と人と時刻・写す・取り消す…)、最強のコード (前の GiftPanel。サーバーでは自分の国に redeem、手元は国を選んで devGift)、コードを使う
  - 遊ぶ人 (サーバーの世界) は上の帯の「コード」/ ≡ の「コードを使う」で小さな欄 (redeem → commandResult redeemGift の結果の 1 行)
  - 手元 (Worker) は `?debug=1` の「開発: ギフト」で「管理 (開発用)」(ギフトのタブだけ)。公開の組み立て (VITE_PUBLIC=1) で SAIKYO・最強・devGift の字が画面の束に無いのを確かめた (Worker の束の `case devGift: break` は前から)
  - 手元のサーバー 8788 (--admin あきら) で全部押して確かめた: 止める→動かす、予告→取り消し、広げるのを止める、帯を今足す (1 本)、見本の 5 つ・期限つきのコードを作る・取り消す、配る用を使う (2 回目は「もう使われたコード」、取り消したのは「コードが違う」)、最強 (管理する人は受け付け、ほかの人は「管理する人だけ」)、写しから戻す (2 回聞いて刻み 57 → 24)。管理する人でない人には「管理」も断りの文も出ない。横向き 844×390 のメニューと画面も見た
  - **気づいたこと (サーバー部の話)**: 写しから戻すと、サーバーの「人 → 国」の対応は戻らない。建国より前の写しに戻すと、welcome は country 25 のままで、世界にはその国が無いので、画面は国の無い「遊ぶ」画面になる (あきらで刻み 57 → 24 で起きた。読み込み直すと保護の表示は出た)。サーバー部に伝えるかは受付が決める
  - 入れる人を足す・外すは本番のログイン (Q11) のあと (作っていない)。試験 `ui/admin.test.ts` (見本の 5 つの形・品の文・コードの様子)
- 前の状態 (22:4x): 本番 4173 は 758b0c5 (11bb77b の組み立て)。作り方・試し方は下の「3 代目のまとめ」の 2〜3 行目 (worktree `…/3df5d04f-…/scratchpad/wt`、試しは `vite preview --port 5182`)
- 手元のサーバーで試すときは **8787 はほかの部署が使う**ので `npm run server -- --port 8788 --db <scratchpad の新しい .sqlite>` と `?server=ws%3A%2F%2F127.0.0.1%3A8788%2Fws&name=…`。古い保存は sim が変わると「作り直しの確かめで止めた」で動かない
- 開発用 (`?debug=1`): `__select(ids)`・`__units()`・`__ghosts()`・`__drawn()`・`__map()`・`__view`・`__client()`。国を替えるのは `{type:'command',cmd:{kind:'setPlayer',isPlayer:true},country:N}` (遊ぶ画面へ移る)。ギフトは `{type:'devGift',code:'SAIKYO',nation?}`。灰燼弾の通しの作り方は下の 22:0x の行
- 知らせ (SendMessage) は「ユーザーが最後に打ってから 14 回」で止まっていた。止まっているあいだは共有メモ (`side-session-notes/local_d480bec2-…/ui3_*.md`) に書いた

### 残り (おすすめの順)
1. **海戦・上陸・爆撃の印**を画面で見る (map/EventLayer.ts。世界の記録の navalBattle・sunk・landing・bombing・missile のマスに 5 日。爆撃の記録は「大破」のときだけで起きにくい)。**灰燼弾が当たって荒れ地** (naval の wastes、灰色の斜線) も見ていない (迎え撃たれた所まで通した)
2. S3-16 の残り: ログインの画面・管理の画面の本番の形は 3b (作らない)。サーバーの世界の地図の陰 (shade) は ServerClient で shadeByHex を使えば足せる (sim の MapLayout を map の columnOrder・chunks から作る)
3. 設計部 B2 の「研究予算を入れたときの見込みの日数」(sim の答え待ち)。中身 2b が `sea` を消したら、海の向こうへの move の断りが出るか確かめる
4. 小物: 改装・灰燼弾の確かめをサーバーの世界で通す、負けの画面の再開の待ち (UI2-13) を滅ぶ場面で見る、研究の「時代を待つ」を見る
- 検証部の最新の頼みはみな直してある (共有メモ ui3_2200_to_qa.md・ui3_2215_to_qa.md に確かめ直しの頼み)

> **2026-11-12 16:3x JST 2 代目 (`local_f3de814a-…`) のまとめ (会話の使用量 75% で止まった)。3 代目はまずこの章を読む。** 下はこれまでの記録 (古い順に追記)。

## 3 代目 (`local_371da2e7-…`、11/12 17:3x〜18:2x) のまとめ — 4 代目はまずここ (3 代目は使用量で 18:2x に止まった)
- 交代の基準は 90% (総合受付 17:47)。区切りごとにここへ書き足し、検証部 `local_7795b008-…` に直接確かめを頼む。中身は 2a = 4 代目 `local_7d76ce12-…` (main、`app/packages/sim` は触らない)、2b は別の枝
- 本番の組み立ては 2 代目の worktree をそのまま使っている: `WT=/private/tmp/claude-501/-Users-me-Desktop-kai-new-game/3df5d04f-dbab-4248-a9c2-26664c53e457/scratchpad/wt` → `git -C $WT checkout -q --detach $(git rev-parse HEAD) && cd $WT/app/web && npx vite build --outDir <repo>/app/web/dist --emptyOutDir`。消えていたら下の「本番の組み立ての作り方」で作り直す
- 試すとき: 自分の scratchpad に `vite build --outDir …/dist-test` → `vite preview --port 5182 --outDir …/dist-test`。建国は `?debug=1` で `__client().send({type:'command',cmd:{kind:'foundCountry',capitalHex:__map().foundingSites[0].hex, …}})` を色を替えて数回 (似た色は断られる)。Worker の生の返事は `__client().worker.addEventListener('message', …)`。札を大きく見るのは `__view.pixi.extract.base64({target: 札の Container, resolution: 6})` を img に
- 開発用 devPlace: `{type:'devPlace', hex, building?, fort?, big?:{key,rot}, damage?, controller?}` (防御物の番号は fortifications.json の並び + 1: 防壁 6・大要塞 10・城門 11)

### 3 代目で済んだもの (コミット)
- abdc16b 建国の手順 3: 横向きで色の丸がはみ出し、使えない 24 色が空の丸に見えて「次へ」が押せないままに見えていた。使える色だけ 48 px、使えない色は点 + 数、選んだ色の 1 行、手順ごとの「○○と次へ進める」、7 段の印 (済んだ所へ戻れる)。旗の 1 色めは旗をさわるまで国の色。844×390 で 7 手順を通して建国まで確かめた
- d16dede 段 M: 台のふちは外の辺だけ、22 px 未満はタイル + マス数、大要塞は占領されたマスだけ灰色、壊れ度の斜線。bigBuildings に taken・damage
- 23add18 段 L: 台の形 陸・海・空、関係のふち (self 金・enemy 赤・other 暗)、補給の印、戦い・動き・退きの印、自国の動いている部隊の点線
- 9541294 横向き: 部隊の一覧 3 列 (CSS mask の url は JSON.stringify で包む)、命令の輪を帯・パネルから逃がす、focusCell はパネル抜きの真ん中 (`visibleCenterOffset`)
- 615227b マスのパネルの持ち主に旗・指導者
- bdfc4f9 なぞって置く: 道路・鉄道 (planEdges)・防壁まとめて (planBuildMany → buildMany)、工期 3 つ、Shift で一直線、城門にする / 壁に戻す
- 418a072 帳簿に「建設」タブ (進み・工期・順番待ち・急ぎに・取りやめ、一括の束は 1 行)、研究所・作業所の行 (次の 1 つの倍率と維持、琥珀の !)、軍需工場の弾薬の割合 (setAmmoShare)
- 3958802 生産の出る場所 (setSpawn、地名は data/world/sites.json)
- c2e3489 城門の絵 (壁とつなぐ)、国のパネル「部隊 N・維持 X/日」(上限をやめた)、帳簿の部隊の維持の行
- 342e70b 運ぶ形の補給の部隊側 (届いた量・携行の日数・止まった理由、札の上の赤い丸)
- 7f6e9d8 補給の拠点 (DepotLayer、重ね表示「補給」のときだけ。拠点のマスのパネルに在庫と「優先する」prioritizeDepot)
- 3a5b022 なぞる形に「鉄道を壊す / 直す」(canRailWork を辺ごと)
- ca51b73 建設中の進みの輪 (JobLayer)
- f35a152 検証部 18:2x の直し: 2 つめのタブは自動の保存を止める (ui/tabLock.ts、Web Locks の kai-play、「このタブで遊ぶ」で奪う)、小さな飛行場 (rot −1) は bigCells の 1 マス、理由の文「○○を入れると次へ進める」、建設の列に急ぎの差額・取りやめで戻る量 (sim の rushExtra・cancelRefund)
- 9c4f785 段階 3a: 手元のサーバーにつなぐ (store/serverClient.ts、`?server=1&name=…`、はじめの画面の「開発用: 手元のサーバーにつなぐ」)。上の帯につながりの印。試すときは `cd app && npm run server` (止めるのは `pkill -f "node dist/main.local.js"`)。サーバーには tracePlan・wall が無い → サーバー部に頼んだ (18:3x)
- be96c6e 都市・町の名前 (sites.json)・首都名を星の右、dd6b4c0 段 E (国境の内側の帯・地形の記号、Mac で 1 枚 0.7 ms。iPhone の fps はまだ)、adb1647 壁の持ち主の色の筋、b0074a2 サーバーの tracePlan・wall をそのまま使う、2b8e422 `app/TESTING_STAGE2A.md`
- 段階 3a の sim (setArmy・setAwayOrder・setArrows・setAway・朝刊・年表) はサーバー部が作る (総合受付 18:29)。形ができたらサーバー部から直接届く
- ca51249 S3-08 留守の指示の画面 (ui/AwaySection.tsx・帳簿の「留守」タブ・開発用「留守のふり」)。軍を作る → 守る / 目標へ進む / 退く線 → 留守のふりで報告まで手元で確かめた。サーバーでの awayState はまだ試していない。次は S3-10 作戦の線 (サーバー部の次の代)
- 00f2fb8 検証部 C の直し (なぞったマスの赤の塗り直し・タブを奪ったあとの続きからの日付)。検証部は f35a152 まで通した (18:4x)
- 建設中の防壁を薄く描いた。残りの小物: 幹線の太さ (sim の trunkFlows 待ち)、記録 halted を大きな知らせに
- 20:2x 段階 2b (dev-sim/API_STAGE2B.md): aba2244 研究の画面 S2-25 (ui/ResearchScreen.tsx・木の並べ方は layout()、段 = 深さ・枝 = 列、PC は横・900px 未満は縦)、設計局 (ui/DesignBureau.tsx、つまみごとに designPreview)、改装 (ui/RefitSection.tsx、Worker の refitOptions)、生産は陸・海・空・在庫に分けて型を選ぶ、光鉱。f3b0bbb 海と空 S2-26 (map/NavalLayer.ts・ui/NavalPanel.tsx、Worker の naval)。手元で 設計 → 試作 30 日 → 生産の列、歩兵 → 山岳の改装、艦を動かす、戦闘機の制空 を確かめた (開発用 `__select(ids)`・`__units()`、国を替えるのは setPlayer)。航空団は空港の全部の団にまとめて任務を出す (1 団ずつ選ぶのはまだ)。海・空の戦いの印・爆撃の跡・灰燼弾の画面 (S2-29)・霧はまだ
- 本番 4173 は f3b0bbb。検証部の C 2 つ (S6 なぞったマスの赤・S7 続きからの日付) は 00f2fb8 で直してあり、f3b0bbb で置く影を STYLE 16 章の色 (白 20% / 赤 45% + ×) にした
- 20:3x c3588cd 作戦の線 S3-10 (留守のときの欄の「作戦の線」: 前線の線をなぞる → setFrontLine、矢印を足す → 地図で押す → setArrows 3 段まで、消す)。手元で軍が線・矢印へ動くのを確かめた。地図に線・矢印はまだ描いていない。本番 4173 は c3588cd。次: 朝刊 S3-11・年表 S3-13 (sim の news/・history/ が入っている)、航空団を 1 団ずつ選ぶ、海・空の戦いの印
- 20:3x〜 8a421b3 霧 S2-30 (Worker が visibleHexes で霧の中のほかの国の部隊・艦・団・区画のまとめを返さない。見えるマスは建国の面と同じ aux.a に入れ、シェーダーの uFog で暗くする。開発用「霧を消す」)。最後に見た所の札・監視塔の輪はまだ。a3f847b 末端の補給 DQ30 (重ね表示「補給」を 8 以内 濃い緑 / 8〜20 薄い緑 / 届かない所 薄い赤、届かない所の自分の部隊は札に糧食の印とパネルに「携行 あと n 日」)。c8877b1 朝刊・年表 (ui/NewspaperPanel.tsx、手元は Worker の buildEditions・worldHistory)、6b9c85c サーバーの newspaper・history・updateNotice (帯)・map reason grow。国境の早送り (owners) はまだ。本番 4173 は 6b9c85c
- 20:4x 0adde0f 自動の開拓 S2-35 (ui/AutoColonizeTab.tsx・map/AutoMarkLayer.ts、Worker が帳簿に autoColonizeView を足す)。手元で 入れる → 次に取るマスの点線 → 方向を指定で目印 → 次のマスが目印の方へ、止まっている理由 (予備のお金) まで確かめた。本番 4173 は 0adde0f
- 20:4x 部隊を任せる S2-37 (ui/DelegateSection.tsx・map/DelegateLayer.ts、UnitInfo.delegate、札の「任」)。手元で 3 部隊に 1 回で「押す」→ 印・範囲・様子の 1 行を確かめた (平和なので「押す: 待機」のまま)
- 20:4x 作戦の線と矢印を地図に (DelegateLayer.setOps、awayState の armies から)、航空団を 1 団ずつ選ぶ (NavalPanel のチェック)。本番 4173 はこのコミット
- 20:5x 8e7256c: 海・空の戦いの印・爆撃の跡 (map/EventLayer.ts、世界の記録の navalBattle・sunk・landing・bombing・missile・wmd のマスに 5 日)・荒れ地 (naval の wastes、灰色の斜線)。灰燼弾 (ui/WmdBox.tsx: 帳簿の欄・作る・解体。使うのは重爆撃機・噴進爆撃機の団か地対地誘導弾旅団 → 1 段目の確認 → 地図で狙う → wmdCheck の答えと輪 1・3・6 → 2 段目 → launchWmd、使われると一度だけ白く薄れる)、国のパネルの数・宣戦の確認の一言。開発用のギフト S2-38 (ui/GiftPanel.tsx、Worker の devGift が role admin で redeemGift)。手元で「最強」(研究 92 節・資源・部隊・守り) と灰燼弾の欄が出るまで確かめた。灰燼弾の節 (新時代、ギフトでも残す) は小さな国では 400 日でも終わらず、作る・使う・荒れ地・出来事の印は画面で通していない (平和で戦いも起きなかった)。本番 4173 は 8e7256c
- 21:1x 18bb7ee 検証部 F2 (霧の中のほかの国どうしの戦場を battles・battleInfo で返さない。設計部の決めが要るなら戻す) と G3 (ギフトは `npm run build:public` = VITE_PUBLIC=1 の組み立てで字ごと消える。3b の公開はこれで組む)。最後に見た敵の札 (App の ghostsRef、見ていた区画で消えたほかの国の部隊を薄い札と「○日前」で、30 日か見えるマスで消す) と監視塔の輪 (buildOptions.tower、EventLayer.setVision)。手元で 霧を消す → 戻す で 47 の札が出るのと、視界 6 の輪を確かめた。本番 4173 は 18bb7ee
- 21:2x 設計部 F2・G2 (TO_DEV_UI 末尾 21:05) に合わせた: 戦場の一覧は自国の戦場と見えている戦場だけ (同盟は sim にまだ無い)、見えているだけの戦場は battleInfo.hidden で数を「—」。自動の開拓の deficit・debt の文を足した (sim の 2b の直し待ち)。中身 4 代目が sim 側で戦場を絞ったら、Worker の battleSeen と hidden を sim の答えに置きかえる
- 21:2x〜 928d2a1 戦場は sim の visibleBattles、開拓の赤字は moneyDays。S3-16 の残り: つながりの印の「止まっている (更新の日)」、開発用「1 時間進める」(setAway → 720 刻み → 朝刊、手元で 2 面に留守の報告と自動開拓が載るのを確かめた)、年表の早送り (Worker の hist、このタブで開いた日から。サーバーの history owners の読み込みはまだ)。軍に任せる (setDelegate の target: army) は sim がまだ部隊の列だけなので、軍の部隊を選んで任せる形のまま。ログインの画面・管理の画面の本番の形は 3b (S3-16 の除外)
- 21:3x 検証部 21:28 (qa/REPORT_STAGE3A.md) の直し: H1 の画面側 (ServerClient が留守の状態を受けるまで空の形を渡す。開拓の欄はサーバーの ledger に auto が入るのを待つ = サーバー部)、H2 (foundCountry が断られたら foundCheck を聞き直す)、H3 (サーバーではメニューに保存を出さない)、横向きの帳簿のボタン 44 px。サーバーで留守のタブと 207×44 を確かめた
- 21:4x サーバーの早送り (ServerClient.runReplay、history owners)。サーバーの世界で「開拓」の欄が出るのを確かめた (e2cc5c1)。ただしサーバーは setAutoColonize を「この命令はサーバーでは使えない」で断る → サーバー部へ (research・setDelegate・設計・海と空の命令も同じか確かめてもらう)。手元で試すサーバーは 8787 がほかの部署のなので `--port 8788` と `?server=ws://127.0.0.1:8788/ws`
- 21:5x 検証部 CON-07 (マスのパネルの「まとめて置く」で 1 マスの防御物 9 つから選ぶ。手元で塹壕 16 マスを 1 回で建てる命令まで、工期で お金 20・3 日 → 32・2 日 に変わる、置けないマスは赤と × と理由) と UI2-13 (負けの画面の再開の待ち、takeOverCandidates.restart と サーバーの断りの理由)。負けの画面の待ちは、滅ぶ場面を作れず画面では見ていない
- 22:0x 灰燼弾を画面で通した: 新しい世界 → 開発用 setPlayer で国 10 → ギフト SAIKYO → 研究「灰燼弾」(264 日) → 特殊研究所 (devPlace building 24) → 1 発 (360 日) → 重爆撃機を生産 → 国 11 に宣戦 → 航空団のパネル「灰燼弾を使う…」→ 1 段目 → 首都を押す → 2 段目「届きます」と輪 → 使う → 迎え撃たれて「迎撃され失われる」。迎撃でも白く薄れていたのを「使用」の記録だけに直した。当たって荒れ地になる所と、海戦・爆撃の印は場面が起きず見ていない (爆撃の記録は大破のときだけ)。サーバーの世界で自動の開拓の入/切が通るのも確かめた (5f73b25 のあと)
- 22:1x サーバー部 追記 2 (共有メモ server_2150_to_ui_qa.md): ServerClient の PASS に research・designPreview・refitOptions・wmdCheck、サーバーの世界でも研究のボタン。サーバーで研究の木と設計局の見積もりが届くのを確かめた。地図の shade (陰) をサーバーの世界で作るのは見送り (shadeByHex に sim の MapLayout が要る。map の columnOrder・chunks から作る形にすれば足せる)
- 22:3x NAV-05: 画面はもともと sea 命令を直接送っていない (海の向こうへの move を sim が sea にしていた)。部隊のパネルに「輸送船団に積む」を足し、手元で 輸送船団を生産 → となりの部隊を積む → landShip で上陸 を通した。中身 2b が sea を消したら、海の向こうへの move は sim の理由で断られる。B2 の「研究点が少ない」の一言も足した (見込みの日数を並べるのは sim の答え待ち)
- 次 (おすすめの順): 研究の画面の「時代を待つ」(researchView().waiting)、研究の画面の「時代を待つ」(researchView().waiting)、年表の早送り
- (古い) 本番 4173 の dist は建設中の壁のコミットだった。検証部には建国・段 L・段 M の確かめを頼んだ (17:5x)

### 残り (おすすめの順)
1. 補給の残り: 記録 `halted` を「大きな知らせ」に入れるか、幹線の線は sim の `trunkFlows` 待ち。道路・鉄道の見積もり planEdges は工期 (pace) を見ていない (帯の工期は建てるときだけ効く)
2. 進みの輪が攻撃で下がったら赤く欠ける (2b の爆撃のあと)、一括に防壁以外の 1 マスの防御物 (BuildSection の「防壁をまとめて」の横に)
3. 中身に頼んだ物 (18:05): `cancelRefund`・`rushExtra` (取りやめで戻る量・急ぎの差額を押す前に出す)
4. 自動の開拓 S2-35・部隊を任せる S2-37・ギフト S2-38 (開発用の欄。TO_DEV_UI の「gift:」) は中身の S2-34・S2-36・redeemGift のあと (18:3x 時点で sim に無い)。段階 3a の画面の残り (STAGE3 S3-16: 留守の指示・作戦の線・朝刊・年表と早送り) はユーザーの許し 17:50 で進めてよい
5. 部隊の道すじが壁で通れないときの理由「壁で通れません」(sim の道さがしの答え)、壁の線に持ち主の色の筋 (見た目部 16 章)
6. 研究の画面 S2-25 (sim の tech.json 待ち)・霧と監視塔 (段 G)・段 E・段 F の残り・`app/TESTING_STAGE2A.md`
- 気づいたこと: 部隊の札は区画の受け取りが遅れて、寄った直後しばらく出ないことがある (受け取り 0)。新しい世界づくり 6〜9 秒

## いまの状態 (2 代目のまとめ)
- 担当は `app/web/` と `dev-ui/`。窓口は総合受付 `local_d480bec2-…`。開発部 (中身) は 3 代目が止まり、4 代目はユーザーが立ち上げるまで無い
- 確かめ: `cd app && npx tsc -p web && npx eslint web && npx vitest run web` (23 個)
- **本番の組み立ては、コミット済みの HEAD から作る** (中身の書きかけが混ざらないように): `WT=<scratchpad>/wt` に `git worktree` (作り方は下の「本番の組み立ての作り方」)。`git -C $WT checkout -q --detach $(git rev-parse HEAD) && cd $WT/app/web && npx vite build --outDir <repo>/app/web/dist --emptyOutDir`。ユーザーの iPhone は 4173 の vite preview (dist をそのまま配る) で見る。版の印ははじめの画面の下
- 試すときは別の口へ: `npx vite build --outDir <scratchpad>/dist-test --emptyOutDir && npx vite preview --port 5182 --outDir <scratchpad>/dist-test`。`?debug=1` で `__client()` `__view` `__map()`、建国は `__client().send({type:'command', cmd:{kind:'foundCountry', capitalHex, name, color, capitalName, gov, flag, leader}})`。capitalHex は `newWorld` の返事の `foundingSites[].hex` (Worker に `addEventListener('message')` を付けてから `__client().send({type:'newWorld', seed})`)。色は「似すぎた色」で断られるので何色か試す

### 2 代目で済んだもの
- 段階 1: UI-03・SAV-03 (c8efa60)・N14 (7f3b6dc)・画面に残る線/下見 (fbe2826)・版の印 (15a562f)
- 段階 2: 大きな建物の 1 枚の絵 (a0b3363)・影が指についてくる (3aaf8d5)・S2-11 帳簿 (ledger)・S2-12 建設のパネル (buildOptions・建設の列・壊す/直す・大きな建物の影と回す・影が指についてくる)・S2-13 生産の列・S2-15 建国の「この場所」と政治・S2-16 政治と記録の 3 つの切り替え・S2-19 段と訓練・部隊の数値 (速さ・攻め守り)
- 検証部 qa/REPORT_STAGE2A.md の画面の落ち: REG-14 速さ ×1/×5/×20/×80・UI2-01 縦の上の帯 2 行 (ca9de8d)、FND-01・UI2-10 建国の旗と指導者 (07c49c8、`ui/FlagFace.tsx`、絵は src/assets/flags・emblems・faces.json)。検証部に確かめ直しを頼んだ (07:3x、結果はまだ)
- 上の帯に自分の旗 (24 px) と指導者の顔 (26 px、名前は title)、世界の記録の行の頭に建国した国の旗 (6c54942)。`CountryView` に `flag`・`leader` を足した (もとからある国は無い)。本番の dist は 6c54942 で作り直し、内蔵ブラウザで上の帯に出るのを見た
- 見た目部の案: 段 A・B (色・国境・前線)・C (高さの陰・海の深さ)・L (部隊のコマ)・M (大きな建物を 1 枚の絵)・8 章 (スマホ横向きの配置)・防壁のつながり

### 残り (やる順のおすすめ)
1. 段 M の続き: 台の「外の辺だけ」の線、22 px 未満はタイル + マス数、大要塞は占領されたマスだけ灰色、壊れ度の斜線、研究所の維持が払えないときの琥珀の「!」(sim の支払いの状態が要る)
2. 段 L の続き: 海・空の台の形、ふちの色 (自国 金・敵 赤)、状態の印 (art/icons/badges)、動いている部隊の点線
3. 横向きの続き: 部隊の一覧を 3 列 (札 / 名前とバー / 命令)、建国画面の 7 段の印、命令の輪を帯・パネルから逃がす、focusCell をパネルを除いた真ん中に
4. 旗と顔の続き: 上の帯・記録は済み (6c54942)。残りは国の札・外交の画面に旗を出すこと。建国の手順を画面で押して最後まで通すのは未確認 (16:3x に試したら手順 3 の色で「次へ」が押せないまま。色を選ばないと進めないのか、落ちかを見る)。顔の 6 番号 → 部品の当て方は FlagFace.tsx の Face (上着・髪の色は番号から決めている。見た目部の見本と違えば直す)
5. 道路・鉄道を「なぞって」引く (sim の planEdges あり)、軍需工場ごとの弾薬の割合 (setAmmoShare)
6. sim 待ち: S2-32 (一括の建設・工期・城門。見た目部 15 章、城門の絵 art/mockups/img/gate.png)、研究の画面 (S2-25・見た目部 12 章、研究所の倍率の出し方は 22:46)、補給の重ね表示 (S2-14)、霧と監視塔 (段 G)
7. 段 E (国境の内側の帯・地形の記号)・段 F の残り、`app/TESTING_STAGE2A.md` (S2-17 の手順書)
- 気づいたこと: 新しい世界を作るのが 6.2 秒 (中身に伝えた、iPhone では数倍)。建設隊の絵 `src/assets/units/32_construction.svg` は読まない形で残してある (消すかはユーザー)


> 2026-11-11 18:32 JST (18:36・18:45・18:42・18:52・18:50 追記)。続きの人はここから。くわしい理由は `RESEARCH.md`、質問は `QUESTIONS.md`。

## 2 代目 (21:20 JST)
- 初代 `local_0452b89f-…` から引き継いだ (初代には頼まない)。窓口は総合受付 `local_d480bec2-…`
- c8efa60: 検証部 UI-03 の残り (はじめの画面のボタン 44px)・SAV-03 (閉じる知らせのあとの保存は Worker が消されて残らない → 変わっていれば実時間 5 秒ごと・建国 / 引き継ぎ・⏸・devAdvance の終わりに auto へ。1 回 約 30 ms。建国前の新しい世界は書かない)。検証部に確かめ直しを頼んだ
- 806ec2f: 段階 2a の形 `dev-ui/STAGE2_PROTOCOL.md` (中身 2 代目の `dev-sim/API_STAGE2.md` への答え、P1〜P9 を頼んだ)。作り始めは段階 1 の合格の後
- 21:2x の直し: fbe2826 (進む道の線・建国の下見が空にしても clear されず画面に残った)、d37e681 (パネルの backdrop-filter を外す、遅れた foundCheck を捨てる、新しい世界・続きからで選択と部隊を消す)、15a562f (版の印: はじめの画面の下と ?debug=1。`vite.config.ts` の `__BUILD_ID__`)、7f3b6dc (N14: 前の版の保存に印を付け「続きから」に使わない。sim の SaveVersionError)
- **ユーザーの決定 (21:2x): スマホは横画面を基本にする** (縦でも一応使える)。見た目部 `local_2186f330-a32f-4a81-8d31-d2be0e33954f` (`art/`) が横向きの配置案と絵の案を作り、`art/HANDOFF_UI.md` に入れ方を書く。**大きな作り直しは、その案とユーザーの選びが出てから**。それまでは配置に左右されない段階 2 の下ごしらえを進める
- 21:30 JST 検証部が段階 1 を「合格 (仮)」に → 段階 2 を始めた。建国画面 (S2-15) は設計部が「首都の場所を自分で決め、周りに一定の量の領土」を決まりにしてから
- S2-11 (517ef6f): 帳簿の形 `LedgerView` (protocol.ts)、上の帯の下に資源の列 `ResStrip` (PC 5 つ・スマホ 3 つ)、`LedgerPanel`。**sim の `ledger` はまだ無い** → 入ったら Worker で日の区切りと命令のあとに `{ type: 'ledger' }` を送る (名前が違えば Worker で並べ替える)。それまでは開発用 `__ledgerSample(国の番号)` で見本
- S2-12 の地図 (21:4x): Worker が S2-01 のマスの層 (building・buildingDamage・fort・fortHp・deposit) と防壁のつながり (walls.ts) を `{ type: 'infra' }` で区画ごとに送る (地図の後は全部、そのあとは持ち主が変わった区画 + となり、止めたままの命令の後は見ている区画 + となり)。`map/InfraLayer.ts` が寄ったとき (12 px〜) に建物・防御物・防壁 (つながった線 / 塔 / 耐久半分で途切れ) を描く。産地は 24 px〜 (建国画面では 12 px〜)。開発用 `{ type: 'devPlace', hex, building?, fort? }` で直接置いて見られる
- 設計部 21:30 の建国 (design/TO_DEV_UI.md): 段階 1 の直しは 357cac6。段階 2 の建国画面 (S2-15) は sim の `foundTerritory`・`foundingDanger` を待つ。21:36 の兵器の木 (S2-25) は 2b
- 部隊の数値 (ユーザーの頼み 21:3x): `ui/unitStats.ts` (表の値の並び・特徴・はやさの形) と `ui/UnitStatsCard.tsx` (種類の数値のカード。生産・研究の木でも同じ部品を使う)。部隊のパネルに「はやさ」の列 (Worker の `UnitInfo.pace`: 動いているときは次の 1 歩、止まっているときはこのマスから出る遅い〜速い) と「種類ごとの数値」(兵力・補給で変わる倍率つき)。レベル (16 章) と装備の型は sim の exp・型が入ったら mods に足す。見た目部の STYLE はまだ art/ に無い (21:4x)
- 見た目部の案 (art/HANDOFF_UI.md、21:50 に 7 問すべておすすめで決定): **段 A・B 済 (71b1eb3)**。前線は国 × 国の戦争の表 `atlas.tWar` (256×256、`setWars(countries)`、CountryView.atWarWith から)。次は 段 C (高さの陰・海の深さ: Worker で map.bin の高さから作り stat の R の上 4 ビットへ) → D 札 → E → F → 8 章 横向き。段ごとに iPhone の fps (総合受付へ)
- **横向きの配置 済 (f0797a4)**: app.css の末尾 `@media (orientation: landscape) and (max-height: 500px)`。上の帯 1 行 44 px (TopBar の `extra` に資源の列)、パネルは右の列、左下の `.map-btns` (範囲・記録・補給・≡ メニュー = 保存と保護の残り)。縦・PC はいまのまま。残り: 部隊の一覧を見本の 3 列 (札 / 名前・バー / 命令) に、建国画面の 7 段の印と「この場所 / おすすめ」の切りかえ (sim の foundTerritory などが要る)、OrderRing を帯・パネルから逃がす、focusCell をパネルを除いた真ん中に
- **S2-15 建国画面 (9a3400f)**: Worker の foundCheck に `look` (FoundSpotLook: 危なさ・部隊・塹壕・建つ物・産地の数)。FoundScreen に「この場所」と手順 4「政治の仕組み」(found.govs、gov を foundCountry に渡す)。地図は PreviewLayer に建つ物、InfraLayer.depositOnly で領土の中の産地だけ。残り: 旗と指導者の顔 (見た目部 HANDOFF_UI 10 章、art/mockups/found_steps.html・art/icons/faces/)、横向きの 7 段の印
- **段 C 済 (9dc287f)**: `worker/shade.ts` (map.bin の高さ → 陰 16 段、海は岸からの距離、湖 15) を MapFields.shade で送り、atlas の stat R の上 4 ビット。読むときは `& 15` (valuesAt・dispTerrain)
- **S2-19 済 (a 下のコミット)**: UnitInfo.rank (全部)・exp/training/trainBlock (自分だけ)、札の段の線、一覧の段、訓練ボタン (train/stopTrain)。SIM_COMMANDS に train・stopTrain・colonize
- 見た目部 HANDOFF_UI 11 章 (相場、段階 4) と 12 章 (研究の画面 S2-25、art/mockups/research.html) が増えた (d951135)。研究は sim の tech.json 待ち
- 設計部代理 (アイデア部) 22:46 で差し替え (design/TO_DEV_UI.md の最後、4702f70): 研究所は**上限なし**・1 つごとに ×1.2・維持が数で重くなる。「/ 15」と灰色はやめ。研究の画面に「研究所 5 (×2.49)」と「次の 1 つ: ×2.98・維持 +お金 120・電力 30/日」。国の帳簿の支出に「研究所の維持」1 行、払えないときは研究所のアイコンに琥珀の印。研究の日数はいまの倍率で割って切り上げ (22:45 のまま)。戦場の「決着まで」の現実の時間 → 済 (BattlePanel realTime)
- 設計部代理 22:48 (design/TO_DEV_UI.md の最後、b72962e): 大きな建物 (2〜4 マス) は、形の影を指の下に出し「回す」ボタンで向きを変える。置けないマスは赤 + 理由 1 行。マスの並びは sim の shapeCells をそのまま。1 マス占領で止まった建物は灰色 (大要塞は占領されたマスだけ灰色)。絵は見た目部。S2-12 の建設のパネルを作るときに入れる (sim の buildOptions・shapeCells 待ち)
- **S2-11 つないだ・S2-12 のパネル (23:0x)**: Worker の sendLedger (1 日 1 回 + 命令の後)、`{type:'buildCheck'}` → `buildOptions`、`buildQueue` (変わったときだけ)。`ui/BuildSection.tsx` を CellPanel の children に (自分の国のマスだけ)。防御物の耐久は sim が `× fortsTable.hpScale (10)` で持つ。残り: 道路・鉄道を「なぞって」引く (planEdges)、大きな建物の形の影と「回す」(22:48・見た目部 14 章)、建設中の進み具合の輪を地図に、研究所の倍率と維持の行 (22:46)
- **段 L 部隊のコマ (23:0x)**: `map/UnitLayer.ts` を作り直した。形は `src/assets/units/*.svg` (art/icons/units の写し) を import.meta.glob で読み、currentColor → #fff にして 96 px の canvas → Texture (Pixi v8 で SVG を直接 Texture.from すると四角になる)。`shapeTintFor` (輝度 0.18)。寄り 3 段 (点 5〜9・小 9〜30・大 30〜)、zIndex = 画面の y。Worker の UNIT_HEX_PX は 5。残り: 海・空の台の形、ふちの色 (自国 金・敵 赤)、状態の印 (badges/)、動いている部隊の点線 (13 章)
- 見た目部 HANDOFF_UI 15 章 段 N (6a95a55): 一括の建設 S2-33 (art/mockups/bulk_build.html。なぞる・一直線・下の帯の合計と工期 3 ボタン・建設の列のパネル・建設隊のコマ)。影は新しい PlacementLayer、置けるかはマスごとに sim の canBuildAt。**建設隊は 23:03 にユーザーが取りやめ** (79fb3e7)。効率は作業所 ×1.2 だけ、一括の建設 (壁だけ)・工期 3 つ・城門 (壁の上から作りかえ、絵は art/mockups/img/gate.png) はそのまま。sim の S2-32 待ち。建設隊の札の対応は外した (32_construction.svg はファイルだけ残っていて、glob で 32_ を外して読まない。消すかはユーザーに)
- **S2-13・S2-16 (23:2x)**: LedgerPanel にタブ「帳簿 / 生産 / 政治」。生産は Worker の `prodQueue` (変わったときだけ) と `{type:'prodCheck'}` → `prodEstimates`、命令 queueProduction・editProduction。政治は LedgerView.govChange (Worker が足す)・changeGov (確認つき)。記録は「宣戦・講和・陥落 / 建設・生産 / すべて」(LogPanel BUILD_KINDS)。残り: 工場ごとの弾薬の割合のつまみ (setAmmoShare、軍需工場のマスの建設の欄に)
- 開発部 (中身) は 3 代目 `local_20e78bda-234c-45f3-9eb6-5e4c4d03728d` に替わった (23:20)。ユーザーの指示 23:20: 段階 2 が終わったらセーブ、週の使用量 97% で止める、余裕があれば段階 3 (お金・公開・アカウントは作らない)
- **大きな建物 (sim a0b2c36、画面 23:5x)**: BuildOpt に rot・rots (SHAPE_ROTS)。rots > 1 を押すと BuildSection の place-box (向き・回す・ここに建てる)、Worker `{type:'buildPreview', hex, key, what, rot}` → shapeCells + canBuildAt/canBuildFort、PreviewLayer で金/赤。残り: 地図の InfraLayer で大きな建物を 1 枚の絵で描く (world.bigBuildings を送る・見た目部 14 章の絵)、指の下に影を追わせる (いまは選んだマスに固定)、占領で止まった建物を灰色
- 時の流れ (sim 742a8d2): 1 刻み = 現実 5 秒 (現実 1 時間 = ゲーム 1 か月)。保護 72 か月 → 上の帯は「保護 残り ○ か月」(30 日 = 1 か月)
- 新しい世界を作るのが 6.2 秒 (sim 89d6259 時点、段階 1 は 0.3 秒) → 中身に知らせた
- 見た目部 HANDOFF_UI 9 章 (段 G 高山・峠・霧・監視塔) と 10 章 (段 H 旗・顔) が増えた (b59e620)。高山 (地形 12) の色 #bdb8b0 は colors.ts に入れた (terrain.json の 12 はまだ。key が highMountain か alpine なら合う)
- 24 か国の色: 見た目部の art/mockups/img/nation_colors.json に替えるよう世界づくり部と中身に頼んだ (引いた絵が暗いのはこのため)
- 見た目部の問い C11 (鉄道が端から端まで直線): 描き方ではなく worldgen `nations.ts infraAndUnits` の A* (同じ地形が続くと最短がまっすぐ)。中身へ伝えた
- **本番の組み立ての作り方 (22:08〜)**: 中身が書きかけのまま `vite build` すると混ざる (CAPITAL_TERRAIN の件)。コミット済みから作る: `git worktree add --detach <scratchpad>/wt HEAD` → `ln -s <repo>/app/node_modules <wt>/app/node_modules` → `cd <wt>/app/web && npx vite build --outDir <repo>/app/web/dist --emptyOutDir`。次からは `git -C <wt> checkout --detach <新しい HEAD>` で
- 下ごしらえ済み: `worker/walls.ts` (防壁の 6 辺のつながり。区画の境もまたぐ。試験 walls.test.ts)
- 段階 2 の画面の作業: S2-11 帳簿 → S2-12 建設・防御物 (壁のつながりは画面だけ、STAGE2_PROTOCOL 3 章) → S2-13 生産 → S2-14 補給 → S2-15 建国 → S2-16 政治 → S2-19 レベル

## いまの状態
- 担当は `app/web/` だけ (地図の描画・部隊・時間の画面側・Worker・パネル)。`app/packages/` と app 直下の設定は開発部 (中身) の担当で触らない
- 開発用の画面: `cd app && npm run dev -w web` (私は `npx vite --host 127.0.0.1 --port 5180` で動かしていた)
- 確かめ: `cd app && npx tsc -p web && npx eslint web && npx vitest run web` (web の試験 12 個)
- コミットは `app/web` と `dev-ui` だけ。`app/package-lock.json` の pixi.js 分は開発部 (中身) の返事どおり私がコミットした (0a46128)

## 作り (app/web/src)
| 場所 | 中身 |
|---|---|
| `map/atlas.ts` | 区画 25×25 を GPU の置き場に敷き詰める。絵 stat (地形・川+町・道路・鉄道)、dyn (持ち主・支配 16 ビット)、aux (C 層: 補給。建物・防御物はここの G/B/A に足す)、page (区画の並び → 置き場)、over (引いたとき用の色、縮小版つき)、pal (国の色) |
| `map/shader.ts` `MapRenderer.ts` | 画面いっぱいの板 1 枚のシェーダー。式は sim の `hex.ts` と同じ (odd-r、とがった頭)。辺の向き → sim の方向は `DEFAULT_DIR_BITS = [0,5,4,3,2,1]` |
| `map/MapView.ts` | `<canvas>` 1 つの WebGL2 を、地図の板と PixiJS で分け合う (`pixi.init({context})` → 毎フレーム `resetState()` → `render({clear:false})`)。変わったときだけ描く |
| `map/camera.ts` `input.ts` | 東西の回り込み、いちばん引いても世界 1 周まで (UQ3)。Pointer Events: 1 本指 / 左ドラッグ = 動かす、2 本指 / ホイール = 拡大、タップ = 選ぶ、2 回たたく = 寄る、長押し / 右クリック = 命令の輪、Shift + ドラッグ / 「範囲」= 四角 |
| `map/UnitLayer.ts` `SummaryLayer.ts` `LabelLayer.ts` `BattleLayer.ts` | PixiJS の層: 部隊の札、引いたときの区画ごとの部隊の数、国名・首都、戦場の印 |
| `worker/sim.worker.ts` `protocol.ts` | Worker が時計を持ち `step` を回す (1 回 30 ms まで、残りは次へ)。止めている間の命令は `acceptCommands` ですぐ受け付け、建国などのあとは区画を全部送り直す。送る物: map / ownership (変わった区画) / units (見ている区画だけ) / unitSummary / battles / battleInfo / supply (重ね色のときだけ) / log / countries / tick |
| `ui/` | React: はじめの画面、建国画面 (sim の canFoundAt・foundingPlan・colorTaken、建国できる所の重ね色)、上の帯 (日付・速さ・緊張度・記録)、部隊・マス・戦場・記録のパネル、命令の輪、負けの画面 |

## 注意
- 世界は `generateWorldFromData` (世界づくり部の `@game/data/world/map.bin.gz`)。開発用の画面 (Vite) は `.gz` に `Content-Encoding: gzip` を付けるのでブラウザが解いた状態で届く。`worldMapBytes()` は先頭が gzip の印 (1f 8b) のときだけ解く
- 候補地の名前と危なさは `@game/data/world/zones.json` から
- PixiJS は片付けで WebGL の文脈を捨てる (loseContext) ので、`MapPane` は `<canvas>` を作るたびに新しくする (StrictMode の 2 回目で地図が消えないように)
- PixiJS と文脈を分け合うので、データの絵を送る前に `rawUnpack()` で UNPACK の設定を戻す (アルファを掛けると数字がこわれる)
- sim の形が変わると web の型が通らなくなる。開発部 (中身) は変えるときに知らせてくれる約束

## 開発用 (本番では出ない)
- 「開発: この国を動かす」(マスのパネル): `setPlayer` でもとからある国を遊ぶ人の国にする (建国が sim に入るまでのつなぎ)
- 「開発: 地図を広げる」: `generateStrip` + `insertChunkColumns`
- `window.__view` `__map()` `__client()` (DEV のときだけ)

## sim 待ち (入ったらつなぐ)
- 19:10 JST 時点でなし。頼んでいた物 (foundableMask・foundColors・moveFraction・acceptCommands・講和) はすべて sim から使っている
- はじめの持ち物の部隊の内わけは `App.tsx` の `STARTING_KIT` の文 (領土と保護の週は data/found.json)。data に部隊の内わけが入ったらそこから

## 確かめたこと
- 19:10 JST 止めたまま (00:00 のまま) 灰の島に建国 → 領土・部隊・記録・保護が出る (sim の acceptCommands)。色は sim の 32 色の表 (17 色が使えない)
- 18:50 JST 講和: 「講和を申し入れる」(戦争中の国のパネル) と、自分あての申し入れに「受ける / 断る」(画面の上)。sim の断る理由がそのまま出る
- 18:52 JST 建国: 世界づくり部のデータの世界で「ウルンガ東岸」→ ここに建国できる → 名前・色・首都名 → 建国を宣言 → 遊ぶ画面へ、上の帯に保護 残り 72 週、記録に建国の宣言。32 色のうち 19 色が使えない (sim の colorTaken)
- 18:2x JST ユーザーの iPhone 16 で S1-05 の地図: **48 fps**、「問題ない」(総合受付から。目安 30 fps 以上を満たす)

- 18:45 JST 戦場: 開発用に国 1 で全部の国に宣戦 → ×360 で 8 日 → 戦場 2 つ。印を押すと決着の予想と数字が出る
- 18:43 JST セーブ・ロード: 保存 6.1 MB (目安 10 MB 以内)、読み込み直して「続きから」で同じ日付・同じ自分の国、指紋も一致

## まだ確かめていないこと
- 1 刻みの計算がときどき 20 ms を超える (Mac で 21〜39 ms)。sim 側に知らせた

## S1-15 (19:15 JST)
- 手順書 `app/TESTING_STAGE1.md` を作った (総合受付の指示。app 直下だがこのファイルだけ開発部 (画面) が書く)。5 章の結果の表の画面の行は記入済み
- 19:40 JST 開発部 (中身) が 2・7.6・8 を記入 (d055fb8)。試験 88 個・型・lint 通過を確かめ、総合受付に「段階 1 を検証部に渡せる」と知らせた
- 部隊の上限は sim の `unitCapOf` で国のパネルに出した (e128e64)
- 長い確かめは本番の組み立て (`cd app/web && npx vite build && npx vite preview`、`?debug=1`) で。開発用の画面は開発部 (中身) の書きかえで読み込み直しが起きる

## 検証部の結果への直し (20:00 JST)
- qa/REPORT_STAGE1.md の UI-03 (A)・N6〜N11 を直した (d58b377)。検証部 `local_7795b008-89fd-43b5-924b-b09a7116c547` に知らせた。ユーザーの iPhone 16 の確かめはこのあと総合受付が頼む
- 上の帯の下の物は `.top-stack` → `.under-bar` に縦に並べる形 (App.tsx)。押す所の 44px は app.css の `@media (max-width: 899px), (pointer: coarse)`

## 次にやること
1. 開発部 (中身) の `dev-sim/API.md` と S1-16 (`canFoundAt`・`foundCountry`・`takeOverCountry`・保護) を待ち、上の「sim 待ち」の表を順につなぐ
2. sim の戦いの式が落ち着いたら、開発用「この国を動かす」で宣戦 → 戦場の印と数字を通しで確かめる
3. (済 18:43) S1-14 の画面側: `worker/saveStore.ts` (IndexedDB、手動 1 枠 + 自動)、上の帯の「保存」、はじめの画面の「続きから」
4. S1-15: `app/TESTING_STAGE1.md` の画面の操作の部分

## 開発部 (中身) とのやりとり
- 開発部 (中身) の最初のセッションは使用量で止まった (18:50 ごろ)。頼んでいてまだの物 (全マスの建国の可否・32 色の表・進み具合 0〜1・止めている間の命令の確かめ) は `dev-sim/HANDOVER_DEV_SIM.md` に書いてあり、後継が作る
- sim の入口の一覧は `dev-sim/API.md`
