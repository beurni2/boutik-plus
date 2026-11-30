#!/usr/bin/env bash
# Clones one neighbour repository beside this checkout for the cross-app
# proofs (run it from the directory that holds the checkout).
#
# A batch is built on the same branch name in every repository, so a run for
# that branch, pushed or proposed, is proved against the neighbour's branch of
# the same name: the batch is checked as it will be released together. Every
# other run uses the neighbour's main, and so does a branch of that name that
# does not yet hold the neighbour's main (an older batch left behind).
#
# HEAD_REF is the branch this run is for (github.head_ref || github.ref_name).
# The commit used is printed, so a red run names what it was proved against.
set -euo pipefail
name="$1"
url="https://github.com/beurni2/${name}"
ref=main
if [ -n "${HEAD_REF:-}" ] && [ "${HEAD_REF}" != main ] \
  && git check-ref-format --branch "${HEAD_REF}" >/dev/null 2>&1 \
  && git ls-remote --exit-code --heads "$url" "refs/heads/${HEAD_REF}" >/dev/null; then
  ref="${HEAD_REF}"
fi
git clone --quiet --filter=blob:none --no-checkout "$url" "$name"
if [ "$ref" != main ] && ! git -C "$name" merge-base --is-ancestor origin/main "origin/${ref}"; then
  echo "::notice::${name}: its branch ${ref} does not hold its main yet, so the proofs use its main"
  ref=main
fi
git -C "$name" checkout --quiet --detach "origin/${ref}"
echo "${name} at ${ref} $(git -C "$name" rev-parse HEAD)"
