#!/bin/bash
# Claude が打つ Bash の命令を、打つ前に確かめる (PreToolUse)。止めるときは exit 2 と理由。
# 1. SLOW の重い試験は回さない (検証部・受付が回すときは ALLOW_SLOW=1)
# 2. vitest を直接打たず npm run test:brief を使う (出力を短く)。長い出力が要るときは --reporter を付ける
# 3. wrangler deploy は deploy:build と同じ命令の中でだけ (4173 用の dist を本番に置かないため)
cmd=$(jq -r '.tool_input.command // ""')

if [[ "$cmd" =~ (^|[[:space:]])SLOW[0-9A-Z]*= ]] && [[ "$cmd" != *ALLOW_SLOW=1* ]]; then
  echo "SLOW の重い試験は回さない決まり (重い試験は受付か検証部が回す。どうしても回すなら ALLOW_SLOW=1 を付ける)" >&2
  exit 2
fi

if [[ "$cmd" =~ vitest[[:space:]]+run ]] && [[ "$cmd" != *--reporter* ]] && [[ "$cmd" != *test-brief* ]]; then
  echo "vitest を直接打たない: app/ で npm run -s test:brief -- <試験ファイル> を使う (出力が短い)。生の出力が要るときだけ --reporter=default を付ける" >&2
  exit 2
fi

if [[ "$cmd" =~ wrangler[[:space:]]+deploy ]] && [[ "$cmd" != *--dry-run* ]] && [[ "$cmd" != *deploy:build* ]]; then
  echo "wrangler deploy は deploy:build と同じ命令の中でだけ打つ (4173 用の dist が本番に出る事故を防ぐ)。ふつうは .claude/skills/deploy/deploy.sh を使う" >&2
  exit 2
fi

exit 0
