#!/bin/sh
# Merges task/<task> into main, one at a time, only when it is clean. Run it from anywhere in the repository.
# Usage: tools/dev/merge.sh <task> <through> [builder|author|lead]
#   through  the last step whose acceptance tests must pass, or "none"
#   builder  may not change the spec, the acceptance tests or the registry; author may change tests; lead may change anything
set -eu
task=$1; through=$2; role=${3:-builder}
root=$(cd "$(git rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
dir="$root/.work/$task"; lock="$root/.work/.merge-lock"
fail() { echo "NOT MERGED: $1" >&2; exit 1; }
[ -d "$dir" ] || fail "no worktree $dir"
[ -z "$(git -C "$dir" status --porcelain)" ] || fail "uncommitted changes in $dir"
waited=0
until mkdir "$lock" 2>/dev/null; do
  sleep 5; waited=$((waited + 5)); [ "$waited" -lt 1500 ] || fail "another merge has held $lock for 25 minutes"
done
trap 'rmdir "$lock"' EXIT INT TERM
git -C "$dir" merge -q --no-edit main || { git -C "$dir" merge --abort; fail "conflict with main: merge main into your branch, resolve, commit, try again"; }
changed=$(git -C "$dir" diff --name-only main...HEAD)
[ -n "$changed" ] || { echo "nothing to merge"; exit 0; }
if echo "$changed" | grep -qE '(^|/)(node_modules|plugins|dist|data)(/|$)'; then fail "it tracks node_modules, plugins, dist or data"; fi
case $role in
  builder) locked='^(spec/|SPEC\.md|tests/(acceptance|mutants|fixtures)/|tests/registry\.ts)' ;;
  author) locked='^(spec/|SPEC\.md|packages/[^/]*/src/|sources/)' ;;
  *) locked='^$' ;;
esac
bad=$(echo "$changed" | grep -E "$locked" || true)
[ -z "$bad" ] || fail "a $role may not change: $bad"
cd "$dir"
npm run -s typecheck || fail "typecheck"
npm run -s test:unit || fail "unit tests"
if [ "$through" != none ] && [ -f tools/verify.ts ]; then npm run -s verify -- --through "$through" || fail "verify --through $through"; fi
[ -z "$(git -C "$root" status --porcelain)" ] || fail "main checkout is not clean"
[ -z "$(git status --porcelain)" ] || fail "the checks left files behind: $(git status --porcelain)"
git -C "$root" merge -q --ff-only "task/$task"
echo "MERGED $task: $(git -C "$root" log --oneline -1)"
