#!/bin/sh
# Makes .work/<task> on branch task/<task>, with its own node_modules. Usage: tools/dev/worktree.sh <task> [base]
set -eu
task=$1; base=${2:-main}
root=$(cd "$(git rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
dir="$root/.work/$task"
if [ ! -d "$dir" ]; then
  if git -C "$root" show-ref --verify --quiet "refs/heads/task/$task"; then git -C "$root" worktree add -q "$dir" "task/$task"
  else git -C "$root" worktree add -q -b "task/$task" "$dir" "$base"; fi
fi
if [ ! -d "$dir/node_modules" ]; then
  # A copy-on-write clone where the disk supports it, a plain copy elsewhere.
  cp -cR "$root/node_modules" "$dir/node_modules" 2>/dev/null || cp -R "$root/node_modules" "$dir/node_modules"
fi
echo "$dir"
