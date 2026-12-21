#!/usr/bin/env bash
# DOES THE LIVE SERVICE STILL RUN MAIN?  live-watch.sh <service> <base-url> <input>...
#
# Each deploy proves the live Worker is the bundle THAT job built; nothing
# proved it built main. A stale or unmerged build with the same contracts
# version kept every check green. This asks the live Worker which commit it
# was built from (`release` on /health, stamped at bundle time) and goes red
# unless that commit and main have NO difference in what the service is built
# from (the inputs passed here: its folder, the packages it builds from, the
# lock file, the workspace manifests, the shared TypeScript base, the build
# plan) — each must exist in main, or the watch is red. A release that is not a known commit,
# or « dev » (built outside the pipeline), is red too.
#
# A web page has no /health: its deploy writes `release.json` ({release,
# canon}) beside the page, and WATCH_PATH=/release.json asks that file instead.
# A page deployed before the stamp existed answers 404 there, which is red: it
# cannot say what it was built from.
#
# The media service also answers how its last photo-bin sweep ended
# (`corbeille: {issue, balayage}` on /health). WATCH_CORBEILLE=1 asks it: red
# when the last sweep stopped short or threw, and red when the last outcome is
# older than WATCH_CORBEILLE_MAX_H hours (default 30: the sweep runs every hour,
# so 30 hours with no new outcome is a sweep that has stopped)
# — a sweep that stops running leaves its last « complet » behind forever. A
# service that cannot read its own outcome answers « illisible »: red too. No
# outcome yet (no run since the deploy) is said, not red.
#
# Prints only the service name, the canon, the two short commits and the
# verdict — never the /health body (the repository is public).
# Needs a checkout with main's history (fetch-depth: 0). WATCH_MAIN overrides
# the ref compared against (default origin/main; the proof uses a local one).
set -uo pipefail

SERVICE="${1:?service name}"
BASE="${2:-}"
shift 2 || true
[ "$#" -ge 1 ] || { echo "$SERVICE: RED — no inputs named for the comparison"; exit 1; }
MAIN_REF="${WATCH_MAIN:-origin/main}"
WATCH_PATH="${WATCH_PATH:-/health}"
MAIN="$(git rev-parse --verify --quiet "${MAIN_REF}^{commit}")" || { echo "$SERVICE: RED — cannot read $MAIN_REF here"; exit 1; }
red() { echo "$SERVICE: canon=${CANON:-?} live=${LIVE_SHORT:-?} main=${MAIN:0:7} — RED: $1"; exit 1; }
# A path in neither commit has no difference, so a misspelled or renamed input
# would read « OK » forever: every input must exist in main.
for p in "$@"; do
  git cat-file -e "$MAIN:$p" 2>/dev/null || red "input $p is not in main"
done

[ -n "$BASE" ] || red "its address is not configured, so nobody can say what runs live"
BODY="$(mktemp)"
CODE="$(curl -sS -m 20 -o "$BODY" -w '%{http_code}' "${BASE%/}${WATCH_PATH}" 2>/dev/null)" || CODE="000"
[ "$CODE" = "200" ] || red "$WATCH_PATH answered $CODE"
read_field() { node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; process.stdout.write(typeof v === "string" ? v : ""); } catch { }' "$BODY" "$1"; }
CANON="$(read_field canon)"
# A version, or nothing: the watch never echoes free text from a live answer.
[[ "$CANON" =~ ^[0-9A-Za-z.+-]{1,32}$ ]] || CANON="?"
RELEASE="$(read_field release)"
# The sweep's outcome as one word from a fixed set, and its age in whole hours:
# nothing the live answer wrote is ever printed as it came.
SWEEP=""
if [ "${WATCH_CORBEILLE:-}" = "1" ]; then
  SWEEP="$(node -e '
    let c;
    try { c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).corbeille; } catch { process.stdout.write("illisible"); process.exit(0); }
    if (c === undefined) { process.stdout.write("absent"); process.exit(0); }
    const issue = c !== null && typeof c === "object" ? c.issue : undefined;
    const t = c !== null && typeof c === "object" && typeof c.balayage === "string" ? Date.parse(c.balayage) : NaN;
    if (!["complet", "coupe", "echec"].includes(issue) || !Number.isFinite(t)) { process.stdout.write("illisible"); process.exit(0); }
    process.stdout.write(issue + " " + Math.floor((Date.now() - t) / 3600000));
  ' "$BODY")"
fi
rm -f "$BODY"
case "$RELEASE" in
  ''|dev) red "the live service names no release (built outside the pipeline)" ;;
esac
[[ "$RELEASE" =~ ^[0-9a-f]{7,40}$ ]] || red "the live release is not a commit"
LIVE_SHORT="${RELEASE:0:7}"
git cat-file -e "${RELEASE}^{commit}" 2>/dev/null || red "the live release is not a commit of this repository"

git diff --quiet "$RELEASE" "$MAIN" -- "$@" || red "main has changed what this service is built from since the live release — a deploy is owed"

if [ "${WATCH_CORBEILLE:-}" = "1" ]; then
  MAX_H="${WATCH_CORBEILLE_MAX_H:-30}"
  read -r ISSUE AGE <<<"$SWEEP"
  case "$ISSUE" in
    absent) echo "$SERVICE: photo bin — no sweep outcome yet (no run since the deploy)" ;;
    complet) [ "$AGE" -le "$MAX_H" ] || red "the photo bin was last swept ${AGE} h ago — the hourly sweep has stopped running" ;;
    coupe) red "the last photo-bin sweep stopped at its page bound (${AGE} h ago) — old photos are piling up" ;;
    echec) red "the last photo-bin sweep failed (${AGE} h ago)" ;;
    *) red "the photo-bin sweep outcome cannot be read" ;;
  esac
fi
echo "$SERVICE: canon=${CANON:-?} live=$LIVE_SHORT main=${MAIN:0:7} — OK: live runs main (no difference in what it is built from)"
