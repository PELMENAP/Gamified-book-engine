#!/bin/sh
input=$(cat)
case "$input" in
  *'"stop_hook_active":true'* | *'"stop_hook_active": true'*) exit 0 ;;
esac
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -n "$(git status --porcelain 2>/dev/null)" ] || exit 0
if output=$(pnpm check 2>&1); then
  exit 0
fi
printf '%s\n' "pnpm check failed; fix the failure or report it:" >&2
printf '%s\n' "$output" | tail -n 40 >&2
exit 2
