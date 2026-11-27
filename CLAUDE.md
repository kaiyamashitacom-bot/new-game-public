# new-game (嵐の環 / Stormring)

ブラウザで遊ぶ国づくりの戦略ゲーム。いくつもの部署 (Claude のセッション) が同時に作業している。

## フォルダの地図
- `app/` コード (npm workspaces。コマンドはここで打つ)
  - `packages/sim/src/` ゲームの中身 (刻みの計算)。ルールを変えたら `upgrade.ts` の `RULES_VERSION` を上げる
  - `packages/data/src/json/` 数値の表 (rules・units・combat・found など)
  - `packages/worldgen/` 世界の地図づくり
  - `web/src/` 画面 (React + pixi.js)。`server/src/` サーバー (Cloudflare Workers + Durable Objects)
  - 試験: `packages/*/test/`・`server/test/`・`web/src/**/*.test.ts(x)`
- 文書: `design/` 設計部・`dev-sim/` 中身・`dev-ui/` 画面・`qa/` 検証部・`world/` 世界づくり・`art/` 絵
- `.worktrees/<名前>/` 部署ごとの作業の写し (枝 `feat/…`・`fix/…`)

## 大きな文書は全部読まない
`design/GAME_RULES.md` (286 KB)・`HANDOVER_ARCHIVE.md` (103 KB、11/18 までの記録)・`dev-ui/HANDOVER_DEV_UI.md` (79 KB)・`dev-sim/HANDOVER_DEV_SIM.md` (45 KB) は、
grep で要るところを探して前後だけ読む。`HANDOVER.md` (19 KB) は今の状況と 11/19 からの記録で、新しい出来事は末尾。

## GitHub
main は GitHub の非公開リポジトリ `kaiyamashitacom-bot/new-game` (origin)。部署はクラウドのセッションで動かす方針なので、main に commit したら `git push origin main`。
main への push と PR で GitHub Actions が型と全部の試験を回す (`.github/workflows/test.yml`、1 回 9 分ほど)。

## 試験
- `cd app && npm run -s test:brief -- <試験ファイル…>` (通れば 1 行、落ちたら要点だけ)。`npx vitest` は直接打たない
- 作業中は関係する試験だけ。全部は commit の前に 1 回。SLOW・SLOW2B・SLOW10 の重い試験は回さない
- 回すのは試験係のサブエージェント `test-runner` に頼むと、本体の会話が短く済む
- 型: `cd app && npm run -s typecheck`

## commit
共有の main では `git add` を先にしない。`git diff` で自分の行だけかを見てから、`git commit -m … -- <自分のファイル>` でパスを付けて 1 回で。stash・reset・枝の切りかえはしない。

## 置く (deploy)
skill `/deploy` (中身は `.claude/skills/deploy/deploy.sh`)。main の HEAD の写しで 型 → 試験 → deploy:build → wrangler deploy → 4173 を組み直す。
`wrangler deploy` を単独で打たない (4173 用の組み立てが本番に出る)。WORLD_RESET はユーザーが決めたときだけ。
