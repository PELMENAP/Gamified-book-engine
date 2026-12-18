#!/bin/sh
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -d dist ] || exit 0
exec node tools/leakcheck.ts dist
