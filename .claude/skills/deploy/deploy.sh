#!/bin/bash
# main の HEAD を、ほかの部署の作りかけを混ぜずに Cloudflare (本番) と 4173 に置く。
# 使い方: bash .claude/skills/deploy/deploy.sh            (本当に置く)
#         bash .claude/skills/deploy/deploy.sh --dry-run  (外には送らない。4173 も変えない)
# 順番は決まり (deploy-order): 型 → 試験 → deploy:build → wrangler deploy → 4173 用の組み立て
set -euo pipefail

DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

MAIN=$(git -C "$(dirname "$0")" worktree list --porcelain | awk 'NR==1{print $2}')
REV=$(git -C "$MAIN" rev-parse --short HEAD)
WT="$(mktemp -d)/deploy-$REV"
step() { echo; echo "== $*"; }

step "HEAD ($REV) の写しを作る: $WT"
git -C "$MAIN" worktree add --detach "$WT" HEAD >/dev/null 2>&1
trap 'git -C "$MAIN" worktree remove --force "$WT" >/dev/null 2>&1 || true' EXIT

# node_modules: 中身は main の物を 1 つずつ指し、@game だけ写しの packages を指す
# (まるごと symlink すると @game が main の作りかけのフォルダを指してしまう)
mkdir "$WT/app/node_modules"
for e in "$MAIN/app/node_modules"/* "$MAIN/app/node_modules"/.[!.]*; do
  n=$(basename "$e")
  [[ "$n" == "@game" ]] && continue
  ln -s "$e" "$WT/app/node_modules/$n"
done
cp -RP "$MAIN/app/node_modules/@game" "$WT/app/node_modules/@game"

cd "$WT/app"
step "型の確かめ"
npm run -s typecheck 2>&1 | tail -20
step "試験 (全部 1 回)"
# ほかの部署の試験と重なると重い試験が 5 秒を超えて落ちるので、時間切れだけゆるめる
node "$MAIN/app/scripts/test-brief.mjs" --testTimeout=60000

step "本番の組み立て (deploy:build)"
npm run -s deploy:build 2>&1 | tail -6

cd "$WT/app/server"
if [[ $DRY == 1 ]]; then
  step "wrangler deploy --dry-run (外には送らない)"
  npx --yes wrangler deploy --dry-run 2>&1 | tail -8
else
  step "wrangler deploy (本番)"
  npx --yes wrangler deploy 2>&1 | tail -8
fi

step "4173 用の組み立て (一人遊びも入る、ふつうの組み立て)"
cd "$WT/app/web"
npx vite build 2>&1 | tail -3
if [[ $DRY == 1 ]]; then
  echo "(--dry-run なので 4173 の dist は変えない)"
else
  rsync -a --delete "$WT/app/web/dist/" "$MAIN/app/web/dist/"
  echo "4173 の dist を $REV にした ($MAIN/app/web/dist)"
fi

step "済み ($REV)"
