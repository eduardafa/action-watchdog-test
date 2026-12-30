#!/bin/sh
# Commits a folder and pushes it. Usage: save.sh TITLE FOLDER
# The tag check and the rebuilds can finish together, so it retries on top of the other's commit.
set -eu
git add "$2"
if git diff --cached --quiet; then echo 'nothing new to save'; exit 0; fi
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -qm "$1 $(date -u '+%Y-%m-%d %H:%M') UTC"
for i in 1 2 3 4; do
  if git push -q; then echo saved; exit 0; fi
  sleep "$i"
  git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' pull -q --rebase
done
echo 'could not push'
exit 1
