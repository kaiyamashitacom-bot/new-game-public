---
name: deploy
description: new-game の main の HEAD を Cloudflare (本番) と 4173 に置く。部署の作業が main に入って置くとき (聞かずに置いてよい決まり) や、ユーザーが「置いて」「deploy して」と言ったときに使う。
context: fork
agent: general-purpose
model: sonnet
---

new-game の main の HEAD を本番 (Cloudflare) と 4173 に置きます。

## 手順
1. 置く物が main に commit されているかを確かめる (`git -C ../new-game log --oneline -3`)。置きたい変更が commit 前なら、置かずにそう返す。
2. `bash ../new-game/.claude/skills/deploy/deploy.sh` を打つ (5 分ほどかかる。timeout は 600000)。
   - HEAD の写しを作り、型 → 試験 → `deploy:build` → `wrangler deploy` → 4173 用の組み立て、の順で全部やる。ほかの部署の作りかけは混ざらない。
   - 試しだけなら `--dry-run` (外には送らず、4173 も変えない)。
3. どこかで止まったら (型・試験・組み立ての誤り)、直さずに、止まった段と出力の要点を返す。

## 決まり
- `wrangler deploy` を単独で打たない。必ずこのスクリプトから (4173 用の dist を本番に置いて、入口が一人遊びの画面になった事故があった)。
- WORLD_RESET (世界を消す) は上げない。ユーザーが決めたときだけ。
- 置いたあと、人がつないでいる間は世界の DO が古い版のまま動くことがある。気になるときは `npx wrangler tail` の scriptVersion で確かめる。

## 返し方 (短く)
- 置いた版 (commit の短い番号) と Cloudflare の Version ID
- 試験の 1 行 (通過・落ちの数)
- 4173 を新しくしたか
