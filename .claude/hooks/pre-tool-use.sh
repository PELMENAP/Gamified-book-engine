#!/bin/sh
subject=$(node -e '
let raw = ""
process.stdin.on("data", (chunk) => { raw += chunk })
process.stdin.on("end", () => {
  const input = JSON.parse(raw).tool_input ?? {}
  process.stdout.write(String(input.file_path ?? input.command ?? ""))
})
') || exit 2
cleaned=$(printf '%s' "$subject" | sed 's/\.env\.example//g')
pattern='(^|[/[:space:]"'"'"'=])(book/notes(/|[[:space:]"'"'"']|$)|\.env(\.[A-Za-z0-9_-]+)?([[:space:]"'"'"']|$)|keys/)|\.(pem|key)([[:space:]"'"'"']|$)'
if printf '%s' "$cleaned" | grep -Eq "$pattern"; then
  echo "Blocked: protected path (book/notes, .env, keys, *.pem, *.key); see docs/SECURITY.md section 8." >&2
  exit 2
fi
exit 0
