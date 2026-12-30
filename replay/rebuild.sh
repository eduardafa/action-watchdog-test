#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
release='{"name":"tj-actions/changed-files","tag":"v45.0.4","sha":"4edd678ac3f81e2dc578756871e4d00c19191daf"}'
id=tj-actions__changed-files@v45.0.4
node rebuild/build.ts "$work/work" "$work/built-$id" "$release"
node rebuild/compare.ts "$work" "$work/clean" "[$release]"
PLANT=1 node rebuild/compare.ts "$work" "$work/tampered" "[$release]"
cp "$work/clean/$id.json" replay/rebuild-clean.json
cp "$work/tampered/$id.json" replay/rebuild-tampered.json
echo "Work files left in $work"
