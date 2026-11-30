#!/bin/bash
# 10 分ごとに GitHub の main を見て、新しい記録があれば公開リポジトリに写す。
# クラウドの部署が GitHub に送った記録も写せるように、GitHub の main を写す。
#
# 写し専用の別の clone から打つ (macOS は launchd から Desktop のフォルダを開かせないため):
#   ~/Library/Application Support/stormring-publish/repo  (この clone は reset --hard するので、作業には使わない)
#   置きかえの表 scripts/publish-private-patterns.txt (git に入れない) もその clone に写して置く
# この Mac の launchd (~/Library/LaunchAgents/com.stormring.publish-public.plist) が打つ。
# 記録: ~/Library/Logs/stormring-publish.log。止めるとき:
#   launchctl bootout gui/$(id -u)/com.stormring.publish-public
# ユーザーの頼み: 11/30「毎回写して」
{
  set -uo pipefail
  export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
  ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  LOG="$HOME/Library/Logs/stormring-publish.log"
  case "$ROOT" in
    */stormring-publish/repo) ;;
    *) echo "写し専用の clone (…/stormring-publish/repo) からだけ打つ (ここは $ROOT)" >&2; exit 1 ;;
  esac
  main() {
    if ! git -C "$ROOT" fetch -q origin main; then
      echo "$(date '+%m/%d %H:%M') GitHub から取れなかった"
      return
    fi
    git -C "$ROOT" reset -q --hard origin/main
    OUT="$(bash "$ROOT/scripts/publish-public.sh" 2>&1)"
    case "$OUT" in
      *"送る物はありません"*) ;; # 変わりなしは記録しない
      *) echo "$(date '+%m/%d %H:%M') $OUT" ;;
    esac
  }
  main >> "$LOG" 2>&1
  exit 0
}
