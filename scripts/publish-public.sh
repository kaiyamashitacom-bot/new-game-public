#!/bin/bash
# 公開リポジトリ (kaiyamashitacom-bot/new-game-public) に、今の HEAD の中身を写して push する。
# レースゲーム (blueprint-racing/scripts/publish-public.sh) と同じやり方。
# - 履歴は持っていかない (元の記録の書き手・この Mac の名前を出さないため)。公開側は 1 回の写しごとに 1 つの記録
# - 個人のメールアドレスとこの Mac のフォルダの場所を消してから送る
# - BGM (魔王魂) の音のファイルは送らない (素材そのものの再配布は魔王魂の決まりで禁止)。使い方の動画も送らない
# - 記録 (commit) されていない作りかけは送らない。HEAD の写しだけ
# 使い方: `bash scripts/publish-public.sh [写す記録]` (省くと HEAD)。
# 毎回の写しは scripts/publish-watch.sh が 10 分ごとに origin/main を見て打つ (この Mac の launchd)
# ユーザーの頼み: 11/27「이쪽 게임도 레포 하나 만들어서 공개레포로 만들어」、11/30「毎回写して」
set -euo pipefail

PUBLIC_REPO="kaiyamashitacom-bot/new-game-public"
PUBLIC_URL="https://github.com/$PUBLIC_REPO.git"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="${1:-HEAD}"
SHA="$(git -C "$ROOT" rev-parse --short "$REF")"
SUBJECT="$(git -C "$ROOT" log -1 --format=%s "$REF" | perl -CS -pe 's/^(.{0,100}).*/$1/')" # 文字の途中で切らない

# 0. 公開側がもうこの記録の写しなら、取ってこずに終わる
if gh api "repos/$PUBLIC_REPO/commits/main" -q .commit.message 2>/dev/null | grep -q "元の記録 $SHA"; then
  echo "公開リポジトリはもう $SHA の写しです。送る物はありません"
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1. 公開側を取ってくる (空のリポジトリなら新しく始める)
git clone -q "$PUBLIC_URL" "$WORK/pub" 2>/dev/null || { mkdir -p "$WORK/pub" && git -C "$WORK/pub" init -q -b main && git -C "$WORK/pub" remote add origin "$PUBLIC_URL"; }
cd "$WORK/pub"
if git log -1 --format=%B 2>/dev/null | grep -q "元の記録 $SHA"; then
  echo "公開リポジトリはもう $SHA の写しです。送る物はありません"
  exit 0
fi

# 2. 中身を HEAD の写しに入れかえる (.git だけ残す)
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
git -C "$ROOT" archive --format=tar "$REF" | tar -x -C .

# 3. 送らない物を抜く
rm -f app/web/public/bgm/*.mp3 qa/video/*.mp4
mkdir -p app/web/public/bgm
cat > app/web/public/bgm/README.md <<'EOF'
# BGM

BGM：魔王魂 (https://maou.audio/)。音のファイルは魔王魂の決まり (素材の再配布の禁止) により、このリポジトリには入れていません。
遊ぶときに音を鳴らすには、魔王魂のサイトから「シャイニングスター」(歌あり・歌なし) を取ってきて、次の名前でこのフォルダに置いてください。

- maoudamashii_14_shining_star.mp3
- maoudamashii_inst_14_shining_star.mp3
EOF

# 4. 個人の情報を消す
# 消す文字と置きかえる文字は、git に入れない scripts/publish-private-patterns.txt に置く
# (1 行に「消す文字<TAB>置きかえる文字」。上から順に、文字どおりに置きかえる)。
PATTERNS="$ROOT/scripts/publish-private-patterns.txt"
if [ ! -f "$PATTERNS" ]; then
  echo "$PATTERNS がありません (git に入れない置きかえの表)。この Mac で作ってから打ってください" >&2
  exit 1
fi
while IFS=$'\t' read -r from to; do
  [ -z "$from" ] && continue
  case "$from" in \#*) continue ;; esac
  grep -rlIF --exclude-dir=.git -- "$from" . | while read -r f; do
    FROM="$from" TO="$to" perl -0pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$f"
  done || true # 見つからない時の grep の 1 で止めない
done < "$PATTERNS"
LEFT=0
while IFS=$'\t' read -r from to; do
  [ -z "$from" ] && continue
  case "$from" in \#*) continue ;; esac
  if grep -rnIF --exclude-dir=.git -- "$from" .; then LEFT=1; fi
done < "$PATTERNS"
# 置きかえの表に無い物も、よくある形は止める (この Mac のホームの場所・個人のメール・鍵の形)
if grep -rnIE --exclude-dir=.git \
  -e "/Users/[A-Za-z0-9._-]+/" \
  -e "[A-Za-z0-9._%+-]+@(gmail|yahoo|icloud|outlook|hotmail)\.[a-z.]+" \
  -e "(gh[p]_|gh[o]_|github[_]pat_|xox[bp]-|AKIA[0-9A-Z]{16})" .; then LEFT=1; fi
if [ "$LEFT" = 1 ]; then
  echo "個人の情報が残っているので送りません。上の行を直してください" >&2
  exit 1
fi

# 5. 記録して送る
git add -A
if git diff --cached --quiet; then
  echo "中身に変わりがありません"
  exit 0
fi
ID="$(gh api user -q .id)"
git -c user.name=kaiyamashitacom-bot -c user.email="$ID+kaiyamashitacom-bot@users.noreply.github.com" \
  commit -q -m "$SUBJECT" -m "元の記録 $SHA の写し" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q -u origin main
echo "公開リポジトリに送りました: $(git rev-parse --short HEAD) (元の記録 $SHA)"
