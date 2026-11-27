# 嵐の環 — 使い方の動画 (検証部 11/13)

ユーザーの頼み (11/13 15:5x)「使い方の動画作って」「LINE で送る用も」。最初の 10 分の遊び方。

| ファイル | 中身 |
|---|---|
| `stormring_guide.mp4` | LINE で送る用。H.264 (High)・1920×1080・30 fps・音なし・**4 分 20 秒・18.1 MB**。字幕は画面の下の帯に焼き込み |
| `stormring_guide.html` | 動画風のページ。同じ写真と字幕が自動で進む 1 枚の HTML (**3.1 MB**、写真は JPEG で埋め込み、外の CDN・通信なし)。iPhone の Safari で縦でも横でも見られる。画面を押すと止まる・進む、◀ ▶、章へ飛ぶ |
| `scenes.json` | 場面と字幕と長さ・枠 (両方ともここから作る) |
| `shots/` | 画面写真 23 枚 (iPhone 16 の横向き 852×393 を倍率 2.25 で、1917×884) |
| `tools/cdp.mjs` | 写真を撮る道具 (この Mac の Chrome を headless で、DevTools の口で動かす) |
| `tools/make_mp4.swift` | mp4 を作る (AVFoundation の AVAssetWriter。ffmpeg なし) |
| `tools/make_page.py` | HTML を作る (sips で JPEG にして埋め込む) |
| `tools/grab_frames.swift` | mp4 から何コマか取り出して確かめる |

## 中身 (8 章)
1. 入り方 — 招待のリンク → 「この端末を登録する」/ 設定 → 端末を足すリンク / ホーム画面のアプリはリンクを貼る (写っている字は作り物の例)
2. 建国 — 首都の場所 (★ おすすめ)・国名・色・政治・旗・指導者・首都の名前 → 建国を宣言する
3. 画面の見方 — 上のバー・左下の丸いボタン・地図の動かし方・帳簿
4. 建築 — 建築メニュー → なぞってまとめて置く (道路・鉄道・防壁は無主地にも) → 帳簿の建設タブ
5. 部隊と空き地 — 選ぶ・移動・空き地はすぐ取れる (となりも)・飛び地・1 日 40 マス
6. 研究 — 研究の木・節を選ぶ・列は 3 つ
7. 任せる — 「空き地を取る」(担当 8 マス)
8. 資源と相場 — 資源のタブ・相場 (株・資源の値段)

外交の画面 (画面 3 代目が作りかけ) は入れていない。

## 作り直し方
画面は手元の世界だけで撮る (Cloudflare の本番の世界・ユーザーの国には触らない)。

```bash
# 1) HEAD のきれいな写しを組み立てる (作りかけのファイルを混ぜない)
S=<scratchpad>; git archive HEAD app | tar -x -C $S/v   # node_modules は symlink
(cd $S/v/app/web && VITE_PUBLIC=1 npx vite build --outDir $S/v/dist_web)
(cd $S/v/app/server && npx vite build --config vite.config.ts --outDir dist_qa)
# 2) 手元のサーバー (新しい世界・管理する人 みどり) と画面
node $S/v/app/server/dist_qa/main.local.js --port 8787 --db $S/v/vid.sqlite --seed 1 --admin みどり > $S/v/server.log
(cd $S/v/app/web && npx vite preview --outDir $S/v/dist_web --port 4319 --host 127.0.0.1)
# 3) 撮る: node qa/video/tools/cdp.mjs launch <prof> → nav "http://127.0.0.1:4319/?server=1#invite=…" (招待はサーバーのログから。表に出さない) → click / eval / shot
# 4) 作る
swiftc -O qa/video/tools/make_mp4.swift -o $S/make_mp4 && $S/make_mp4 qa/video/scenes.json qa/video/shots qa/video/stormring_guide.mp4
python3 -I qa/video/tools/make_page.py qa/video/scenes.json qa/video/shots qa/video/stormring_guide.html
```

字幕だけ直すときは `scenes.json` を書きかえて 4) だけ。改行は `\n` で決める (1 行 38 字まで)。
