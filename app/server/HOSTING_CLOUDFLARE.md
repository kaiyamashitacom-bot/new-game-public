# 嵐の環 (Stormring) を Cloudflare に置く手順と、測る手順 (Q10。サーバー部、11/12 23:2x)

ユーザーの決定 (11/12 23:10): Cloudflare Workers + Durable Objects の無料プラン。
**アカウントを作る・置く (deploy)・公開するのはユーザー本人です。** 開発部は手元で作って試験するところまでです。
見積もりは `HOSTING_ESTIMATE_A.md`。

## できている物 (手元の Node の試験で確かめ済み)

| 物             | ファイル                                    | 中身                                                                                                                                        |
| -------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 入り口         | `src/worker.ts`                             | `/ws`・`/health` を世界の DO 1 つ (名前 `stormring`) へ渡す。`ALLOWED_ORIGINS` で画面の出どころを絞る                                       |
| 世界の DO      | `src/do.ts`                                 | `WorldDO`。寝る形の WebSocket (`ctx.acceptWebSocket`)。だれかつないでいる間は setTimeout で刻み、だれもいない間は DO のアラーム (10 分ごと) |
| 保存           | `src/store.do.ts`                           | DO の SQLite (`ctx.storage.sql`)。写しは 1 MB ずつの行。書くときは圧縮しないまま、すぐあとで gzip に書きかえる                              |
| 写しの形       | `src/pack.ts`・`src/codec.web.ts`           | 自前のバイト列 (型付き配列 + JSON)。圧縮は CompressionStream。送る 1 通は圧縮しない                                                         |
| 起動の作り直し | `room.ts` の `replayLimit` (DO は 600 刻み) | まるごとの写しから遠ければ、いまの写し (10 分ごと) を指紋で確かめて使う。手元の試験で 0.1〜0.2 秒                                           |
| 入り方         | `src/invite.ts`                             | 招待リンク + 端末の鍵だけ (開発用のログインは入らない。試験 `entry.test.ts`)                                                                |
| 設定           | `wrangler.toml`                             | DO `WorldDO` (SQLite の物)、地図のデータ、`ADMIN_LABEL`・`ALLOWED_ORIGINS`・`SEED`                                                          |

手元の Node の形 (`npm run server`、`main.local.ts`・`store.sqlite.ts`・`codec.ts`) はそのまま残っています。`codec.ts` は自前のバイト列の写しも読めます。

## 画面も同じ Worker で配る (11/12 23:4x)

- 画面 (`app/web` の組み立て `web/dist`) は、同じ Worker の静的ファイル (`wrangler.toml` の `[assets]`) で配る。`/ws`・`/health` だけ Worker が先に受ける
- Cloudflare の組み立て (`VITE_SERVER=same`) の画面は、`?server=1` なしで、同じ出どころの `wss://<同じ host>/ws` につなぐ。手元の 1 台で遊ぶ形 (`npm run dev`) と `npm run server` + `?server=1` の形はそのまま
- 同じ出どころなら `ALLOWED_ORIGINS` は空のままでよい (ほかの出どころからの /ws は断る)
- 地図を広げる帯は、組み立てに入れたデータ (`src/strips.data.ts`、100 KB ほど) から DO の中で作る (手元のファイルからと同じ帯。試験 `strips.test.ts`)

## 置く手順 (ユーザー本人が打つ命令)

```
cd app
npm run deploy:build
cd server
npx wrangler login
npx wrangler deploy --dry-run
npx wrangler deploy
npx wrangler tail
```

- `npm run deploy:build`: 画面を組み立て (公開の形・同じ出どころにつなぐ形)、帯のデータを書き出し、確かめる (外には送らない)
- `wrangler login` ははじめての 1 回だけ。`--dry-run` は外に送らない確かめ
- 置く前に `wrangler.toml` の `ADMIN_LABEL` に管理する人の名前を書く。`wrangler tail` に出る `#invite=inv_…` を、置いた所のアドレスの後ろに付けて開く

## 測る手順 (置いたあと)

ずっと分からないのは、無料の DO の計算時間の上限が 10 ms なのか 30 秒なのか、です (見積もり「次に確かめること」)。次の 4 つを測ってください。

1. **起動の長さ**
   - `npx wrangler tail` を開いたまま、30 分ほど誰もつながずに置きます。DO が寝て、アラームで起き直します。
   - ログの `起動 N ms (刻み T)` を見ます。`/health` の `startMs` でも見られます。
   - 30 秒 (30000) より十分小さければよし。
2. **1 回に起きたときの計算**
   - ログの `通信途絶` が出ないことを確かめます (出るなら、アラームの予定より 10 分以上遅れて起きています)。
   - `/health` の `tick` が、現実 1 時間で 720 くらい進むことも見ます (×1 のとき)。
   - 計算時間の上限に当たると、DO が `exceeded CPU` で止まり、ログに出ます。
3. **無料の枠**
   - Cloudflare の管理画面 → Workers & Pages → Durable Objects で、1 日の数を見ます。
     - 要求の数 (10 万まで)
     - 動いていた長さ (13,000 GB-s まで)
     - 書いた行 (10 万まで)
     - 読んだ行 (500 万まで)
   - 見積もり: 書いた行は 1 日に数千、動いていた長さは 1 人がずっとつないでいても 128 MB × 24 時間 = 11,000 GB-s ほど。
4. **WebSocket**
   - 画面から入り、刻みが 5 秒ごとに届くことを確かめます。
   - 10 分つながずに置いてから開き直し、端末の鍵でそのまま入れることも確かめます。

測った数は、この文書の下に書き足してください (開発部が見積もりを直します)。

## 世界を作り直す (WORLD_RESET、ユーザーの決定 11/13 00:3x)

- `wrangler.toml` の `[vars]` の `WORLD_RESET` (いまは `"1"`)。DO は起きたとき、保存してある番号と比べる
  - 保存に番号がない (今までの世界): 消さずに、いまの番号を書くだけ
  - 保存の番号より**大きい**: `ctx.storage.deleteAll()` で全部消す (世界・命令・写し・アカウント・通知の購読・アラーム)。新しい世界を作り、管理する人の最初の招待をログに出し、ログに「世界を作り直した (WORLD_RESET=…)」
  - 同じか小さい: 消さない (寝て起きたとき。置き直した直後に古い版が起きたときも)
- **元には戻せない**。番号を上げて置くのは、ユーザーが「作り直す」と決めたときだけ (次は `"2"`)
