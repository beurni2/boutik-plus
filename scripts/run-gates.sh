#!/usr/bin/env bash
# WO-B0.1 CI gates, run end-to-end with evidence. Every gate has a negative
# fixture and this script SHOWS each one failing once per run — if a negative
# fixture stops failing, the run itself fails (output captured under
# _evidence/ when EVIDENCE_DIR is set, otherwise printed).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EVIDENCE_DIR="${EVIDENCE_DIR:-}"
FAILED=0

log() { printf '\n=== %s ===\n' "$1"; }
capture() {
  # capture <name> <expected: pass|fail|<exit code>> <command...>
  # expected=fail requires exit code EXACTLY 1 (the gate-failure code): a
  # crashed or misinvoked gate (exit 2+) must never pass for a working
  # negative fixture (verifier finding, 2026-07-09).
  # An explicit NUMBER pins a specific non-zero code — used for the exit-2
  # "gate could not run" contract (empty scan, unclassified directory), which
  # is a different outcome from "gate ran and found a violation" and must not
  # be provable by the same expectation (AUDIT-B+1 F2).
  local name="$1" expected="$2"; shift 2
  local out rc
  out="$("$@" 2>&1)"; rc=$?
  if [ -n "$EVIDENCE_DIR" ]; then
    mkdir -p "$EVIDENCE_DIR"
    printf '$ %s\n%s\n(exit code: %d)\n' "$*" "$out" "$rc" > "$EVIDENCE_DIR/$name.txt"
  fi
  printf '%s\n(exit code: %d)\n' "$out" "$rc"
  if [ "$expected" = pass ] && [ $rc -ne 0 ]; then echo "GATE FAILED (expected pass): $name"; FAILED=1; fi
  if [ "$expected" = fail ] && [ $rc -ne 1 ]; then echo "GATE FAILED (expected the negative fixture to fail with exit 1, got $rc): $name"; FAILED=1; fi
  case "$expected" in
    ''|*[!0-9]*) ;;
    *) if [ $rc -ne "$expected" ]; then echo "GATE FAILED (expected exit $expected, got $rc): $name"; FAILED=1; fi ;;
  esac
}

cd "$ROOT"

log "typecheck (all workspace packages, incl. the Expo app shell)"
capture typecheck pass pnpm typecheck

log "tests (money gate, correlation hello-world, flags, service health, app catalog)"
capture tests pass pnpm test

log "consumption baseline — pinned computeWaterfall reproduces the §5.4 worked baseline"
capture baseline-check pass node scripts/baseline-check.mjs

log "gate: money-reconciliation — §5.4 baseline fixture quote (must pass)"
capture money-reconciliation-positive pass node scripts/gates/money-reconciliation.mjs gates/fixtures/quote.baseline.json

log "gate: money-reconciliation — NEGATIVE FIXTURE (independent-multiplication sellerNet, must fail)"
capture money-reconciliation-negative fail node scripts/gates/money-reconciliation.mjs gates/fixtures/negative/quote.independent-multiplication.json

# AUDIT-B+1 F8 — the identities alone cannot see a WRONG FEE RATE. This quote
# reconciles perfectly (7000 + 2000 + 2500 = 11500 = productSubtotal) while
# taking 20% from the seller instead of the pinned 5%: 1500 FCFA off the
# seller, and the old gate exited 0 on it. Caught now by recomputing against
# the pinned computeWaterfall.
log "gate: money-reconciliation — NEGATIVE FIXTURE (reconciles, but 20% seller fee — must fail)"
capture money-reconciliation-wrong-rate fail node scripts/gates/money-reconciliation.mjs gates/fixtures/negative/quote.wrong-seller-fee-rate.json

# PUBLICATION-REGLE — the two lines below replay a phone-verified onboarding
# over supplier-service, which is not deployed and which the offer Worker never
# calls; they say nothing about the live Worker. Who may publish there is the
# line after them, on the REAL offer Worker: the founder's key alone, for a
# supplier whose code he minted and did not revoke.
log "gate: unverified-cannot-publish — reference library (supplier-service, not deployed): phone-verified onboarding, verified supplier (must pass)"
capture unverified-cannot-publish-positive pass node scripts/gates/unverified-cannot-publish.mjs gates/fixtures/publish.verified-supplier.json

log "gate: unverified-cannot-publish — reference library (supplier-service, not deployed): phone-verified onboarding, NEGATIVE FIXTURE (unverified supplier publishing, must REFUSE CLOSED)"
capture unverified-cannot-publish-negative fail node scripts/gates/unverified-cannot-publish.mjs gates/fixtures/negative/publish.unverified-supplier.json

log "gate: PUBLICATION-REGLE — who may publish, on the REAL offer Worker: the founder only, for a supplier whose code he minted and did not revoke (must pass)"
capture publication-regle-seam pass pnpm --filter @boutik/offer-service --fail-if-no-match run test test/publication-regle.e2e.test.ts

log "gate: premium-frame-assets — canonical EXIF-free price-free assets (must pass)"
capture premium-frame-positive pass node scripts/gates/premium-frame-assets.mjs gates/fixtures/assets.premium-frame.json

log "gate: premium-frame-assets — NEGATIVE FIXTURE (EXIF-bearing derivative, must fail)"
capture premium-frame-exif-negative fail node scripts/gates/premium-frame-assets.mjs gates/fixtures/negative/assets.exif-bearing.json

log "gate: premium-frame-assets — NEGATIVE FIXTURE (price-overlaid asset, must fail)"
capture premium-frame-price-negative fail node scripts/gates/premium-frame-assets.mjs gates/fixtures/negative/assets.price-overlaid.json

log "gate: projection-identity-free — pinned contract shape (must pass)"
capture projection-identity-positive pass node scripts/gates/projection-identity-free.mjs gates/fixtures/projection.contract.json

log "gate: projection-identity-free — NEGATIVE FIXTURE (supplier identity + pickup leak, must fail)"
capture projection-identity-negative fail node scripts/gates/projection-identity-free.mjs gates/fixtures/negative/projection.identity-leak.json

# READINESS-REGLE — the four lines below replay fixtures over the REFERENCE
# LIBRARY (services/fulfillment-service), which the deployed offer Worker does
# not import; the live rule is the Worker's own FulfillmentDO. A mutation showed
# what that means: with that rule made to take ANY challenge, these four library
# lines stay green. They stay, labelled for what they prove. The line after
# them, on the REAL offer Worker, refuses a wrong challenge: miniflare, the book
# and Séra's door asked after every act.
# `run test <file>` goes through the package's pretest, so the Worker is
# bundled from the source being judged, never a bundle an earlier line left.
log "gate: readiness — REFERENCE LIBRARY (fulfillment-service, not the deployed Worker): happy path with live challenge (must pass)"
capture readiness-positive pass node scripts/gates/readiness-gate.mjs gates/fixtures/readiness.happy.json

log "gate: readiness — REFERENCE LIBRARY (fulfillment-service, not the deployed Worker): NEGATIVE FIXTURE (pickup task before readiness, must REFUSE CLOSED)"
capture readiness-pickup-before-negative fail node scripts/gates/readiness-gate.mjs gates/fixtures/negative/readiness.pickup-before.json

log "gate: readiness — REFERENCE LIBRARY (fulfillment-service, not the deployed Worker): NEGATIVE FIXTURE (buyerDropCode in readiness payload, must REFUSE CLOSED)"
capture readiness-drop-code-negative fail node scripts/gates/readiness-gate.mjs gates/fixtures/negative/readiness.with-drop-code.json

log "gate: readiness — REFERENCE LIBRARY (fulfillment-service, not the deployed Worker): NEGATIVE FIXTURE (expired challenge, must REFUSE CLOSED)"
capture readiness-expired-negative fail node scripts/gates/readiness-gate.mjs gates/fixtures/negative/readiness.expired-challenge.json

log "gate: READINESS-REGLE — « Produit prêt » on the REAL offer Worker: no readiness and no Séra fact before acceptance + a live challenge; a drop code or unknown field, an expired and a wrong challenge refused by name with nothing moved; a package readied under one challenge, one confirmation per order (must pass)"
capture readiness-regle-seam pass pnpm --filter @boutik/offer-service --fail-if-no-match run test test/readiness-regle.e2e.test.ts

log "mock certification — all three in-repo mocks 8/8 via the pinned @platform/certification suite (must pass)"
capture certify-mocks pass node scripts/certify-mocks.mjs

log "gate: no-seller-deposit — repo source (must pass)"
capture no-seller-deposit-positive pass node scripts/gates/no-seller-deposit.mjs

log "gate: no-seller-deposit — NEGATIVE FIXTURE (sellerDeposit field, must fail)"
capture no-seller-deposit-negative fail node scripts/gates/no-seller-deposit.mjs gates/fixtures/negative/no-seller-deposit

log "gate: no-seller-debit — repo source (must pass)"
capture no-seller-debit-positive pass node scripts/gates/no-seller-debit.mjs

log "gate: no-seller-debit — NEGATIVE FIXTURE (debitFcfa/deduct/retenue flow, must fail)"
capture no-seller-debit-negative fail node scripts/gates/no-seller-debit.mjs gates/fixtures/negative/no-seller-debit

log "gate: no-expo-token-leak — repo source + workflows + lockfile (must pass)"
capture no-expo-token-leak-positive pass node scripts/gates/no-expo-token-leak.mjs

log "gate: no-expo-token-leak — NEGATIVE FIXTURE (committed token literal, must fail)"
capture no-expo-token-leak-negative fail node scripts/gates/no-expo-token-leak.mjs gates/fixtures/negative/no-expo-token-leak

log "gate: single-level — repo source (must pass)"
capture single-level-positive pass node scripts/gates/single-level.mjs

log "gate: single-level — NEGATIVE FIXTURE (downline/recruit, must fail)"
capture single-level-negative fail node scripts/gates/single-level.mjs gates/fixtures/negative/single-level

# AUDIT-B+1 F2: the gate learned French, and the FIRST risk of teaching a gate
# French is that it starts failing an approved capability. Single-level
# parrainage is shipped and founder-designed; this asserts the gate still lets
# it through. A pattern that makes this fixture fail is a WRONG pattern.
log "gate: single-level — POSITIVE FIXTURE (single-level parrainage is legal, must pass)"
capture single-level-legal-parrainage pass node scripts/gates/single-level.mjs gates/fixtures/single-level-legal

# ── THE RETIRED NAMES (Ten Laws #10) ────────────────────────────────────────
# The same gate file, byte for byte, in every repository: the first step pins
# this copy to that file's sha256. The log lines here never spell the names:
# this script is one of the files the gate reads.
log "gate: retired-names — this copy is the shared file, byte for byte (sha256 pinned, must pass)"
RETIRED_NAMES_SHA256=c9c69f7a12d5596e56372dda80a2916f88da612b509a765192b2561cda74e97f
capture retired-names-sha256 pass bash -c 'printf "%s  scripts/gates/retired-names.mjs\n" "$1" | sha256sum -c -' _ "$RETIRED_NAMES_SHA256"

log "gate: retired-names — every tracked file, the left-out paths printed (must pass)"
capture retired-names-positive pass node scripts/gates/retired-names.mjs

log "gate: retired-names — NEGATIVE FIXTURE (the retired names as words, a catalog line, identifiers, must fail)"
capture retired-names-negative fail node scripts/gates/retired-names.mjs gates/fixtures/negative/retired-names

# Each file alone. The escaped spaces, the escape before the first word, an
# escaped line break between the words (\n, and \r\n), the HTML entity, the
# lowercase form, and a label or a template wrapped over two lines each have a
# file of their own, so each one is refused on its own merits.
for fx in retired-words.ts catalog.retired-line.json catalog.escaped-spaces.json catalog.escaped-lead.json catalog.escaped-linebreak.json catalog.escaped-crlf.json retired-markup.html retired-lowercase.ts retired-identifier.ts retired-wrapped-label.tsx retired-template.ts catalog.escaped-tab.json catalog.escaped-unicode-linebreak.json retired-concat.ts retired-jsx-space.tsx retired-tag.html retired-entity-decimal.html retired-entity-hex.html; do
  log "gate: retired-names — NEGATIVE FIXTURE ALONE ($fx, must fail)"
  capture "retired-names-negative-$fx" fail node scripts/gates/retired-names.mjs "gates/fixtures/negative/retired-names/$fx"
done

log "gate: retired-names — POSITIVE FIXTURE (ordinary French, the canon name with a possessive, must pass)"
capture retired-names-legal pass node scripts/gates/retired-names.mjs gates/fixtures/retired-names-legal

# The no-argument run reads every tracked file except the left-out paths, and
# no fixture run reads that list. This builds a throwaway git repository with
# the gate and one clean tracked file, plants the retired name in ONE tracked
# file at a time, and requires a refusal outside the list and a pass inside
# it, so both edges of the list are pinned.
SCOPE_TMP="$(mktemp -d)"
cleanup_scope() { rm -rf "$SCOPE_TMP"; }
trap cleanup_scope EXIT
SCOPE_LINE="$(printf 'Ouvrir Mo%s Shop' n)"
probe_scope() {
  # probe_scope <pass|fail> <the one tracked path that carries the name>
  local expected="$1" rel="$2" repo="$SCOPE_TMP/repo"
  rm -rf "$repo"; mkdir -p "$repo/scripts/gates" "$repo/$(dirname "$rel")"
  cp scripts/gates/retired-names.mjs "$repo/scripts/gates/retired-names.mjs"
  printf 'clean\n' > "$repo/clean.txt"
  printf '%s\n' "$SCOPE_LINE" > "$repo/$rel"
  git -C "$repo" init -q && git -C "$repo" add -A
  log "gate: retired-names — the name planted in $rel only, in a throwaway repository (must $expected)"
  capture "retired-names-scope-$(printf '%s' "$rel" | tr '/.' '__')" "$expected" bash -c 'cd "$1" && node scripts/gates/retired-names.mjs' _ "$repo"
}
for rel in apps/x.ts services/x.ts packages/x.ts scripts/x.sh README.md docs/runbooks/x.md; do probe_scope fail "$rel"; done
for rel in design-reference/x.jsx docs/Sera-Build-Spec.md; do probe_scope pass "$rel"; done
cleanup_scope
trap - EXIT

# AUDIT-B+1 F2 (verifier MAJOR 1) — EVERY PATTERN INDIVIDUALLY LOAD-BEARING.
# The fixtures fail on the SET of patterns. Measured: deleting the `solde…`
# pattern — the exact identifier this whole slice exists for — left every
# fixture red anyway, because siblings still fired. CI would not have noticed
# the law being un-enforced. This gate fails if ANY pattern stops being
# exercised by a fixture line.
log "gate: fr-pattern-coverage — every banned pattern is exercised by a fixture (must pass)"
capture fr-pattern-coverage pass node scripts/gates/fr-pattern-coverage.mjs

# The coverage gate had NO negative demonstration — the board proved it could
# pass, never that it could fail, which is how a hole in IT would ship. This
# corrupts the roster in a temp copy and requires a refusal.
log "gate: fr-pattern-coverage — NEGATIVE (a gutted roster must be refused)"
ROSTER_BAK="$(mktemp)"
cp gates/pattern-roster.json "$ROSTER_BAK"
restore_roster() { cp "$ROSTER_BAK" gates/pattern-roster.json; rm -f "$ROSTER_BAK"; }
trap restore_roster EXIT
node -e 'const f="gates/pattern-roster.json";const fs=require("fs");const r=JSON.parse(fs.readFileSync(f,"utf8"));const k=Object.keys(r)[0];r[k][0].regex="/zzgutted/";fs.writeFileSync(f,JSON.stringify(r,null,2));'
capture fr-pattern-coverage-negative fail node scripts/gates/fr-pattern-coverage.mjs
restore_roster
trap - EXIT

# AUDIT-B+1 F2 — THE FRENCH FIXTURES, SCANNED ONE FILE AT A TIME.
# Scanning the whole negative DIRECTORY cannot prove the French half works: the
# English fixture beside it fails too, so the directory stays red even if every
# French pattern is deleted. Measured — that mutation passed the directory scan.
# Each French fixture is therefore scanned ALONE, and its prose is written in
# French precisely so no English pattern can be what makes it fail.
log "gate: no-wallet-no-funds — FRENCH FIXTURE ALONE (soldeVendeur/crediter, must fail)"
capture no-wallet-no-funds-negative-fr fail node scripts/gates/no-wallet-no-funds.mjs gates/fixtures/negative/no-wallet-no-funds/solde-vendeur.fr.ts

log "gate: single-level — FRENCH FIXTURE ALONE (second level in French, must fail)"
capture single-level-negative-fr fail node scripts/gates/single-level.mjs gates/fixtures/negative/single-level/reseau-multi-niveau.fr.ts

log "gate: no-seller-deposit — FRENCH FIXTURE ALONE (cautionFcfa/acompte/arrhes, must fail)"
capture no-seller-deposit-negative-fr fail node scripts/gates/no-seller-deposit.mjs gates/fixtures/negative/no-seller-deposit/caution-vendeur.fr.ts

log "gate: no-emoji — app chrome (WO-6.0 ruling ①, must pass)"
capture no-emoji-positive pass node scripts/gates/no-emoji.mjs apps

log "gate: no-emoji — NEGATIVE FIXTURE (emoji in chrome, must fail)"
capture no-emoji-negative fail node scripts/gates/no-emoji.mjs gates/fixtures/negative/no-emoji

log "gate: phone-alias — repo source (must pass)"
capture phone-alias-positive pass node scripts/gates/phone-alias.mjs

log "gate: phone-alias — NEGATIVE FIXTURE (phone as DB key, must fail)"
capture phone-alias-negative fail node scripts/gates/phone-alias.mjs gates/fixtures/negative/phone-alias

log "gate: imaging-architecture — repo deps + imports (must pass)"
capture imaging-architecture-positive pass node scripts/gates/imaging-architecture.mjs

log "gate: imaging-architecture — NEGATIVE FIXTURE (tensorflow dep + onnx import, must fail)"
capture imaging-architecture-negative fail node scripts/gates/imaging-architecture.mjs gates/fixtures/negative/imaging-architecture

# A run over the whole product reads the ROOT manifest too, and no fixture run
# does (platform's no-ML gate keeps the same rule). This builds a throwaway
# layout with stub product roots and a root manifest carrying one banned dev
# dependency, and requires a refusal.
log "gate: imaging-architecture — a banned dependency in the ROOT manifest only (must fail)"
IMG_TMP="$(mktemp -d)"
cleanup_img() { rm -rf "$IMG_TMP"; }
trap cleanup_img EXIT
for dir in apps services packages; do
  mkdir -p "$IMG_TMP/$dir"
  printf 'export const stub = 0;\n' > "$IMG_TMP/$dir/stub.ts"
done
printf '{\n  "name": "root-manifest-probe",\n  "private": true,\n  "devDependencies": { "@tensorflow/tfjs": "4.22.0" }\n}\n' > "$IMG_TMP/package.json"
capture imaging-architecture-negative-root-manifest fail bash -c 'cd "$1" && node "$2/scripts/gates/imaging-architecture.mjs"' _ "$IMG_TMP" "$ROOT"
cleanup_img
trap - EXIT

# Server-side imaging and inference: one plant per form (an image library, an
# image option or binding call, a model call, a model or image binding in a
# Worker's settings), each refused alone.
for fx in gates/fixtures/negative/imaging-server/*/; do
  n="$(basename "$fx")"
  log "gate: imaging-architecture — NEGATIVE SERVER FIXTURE ALONE ($n, must fail)"
  capture "imaging-server-negative-$n" fail node scripts/gates/imaging-architecture.mjs "$fx"
done

# A whole-product run that reads no Worker settings, or no manifest, could not
# look: it must say so (exit 2), never pass.
log "gate: imaging-architecture — a whole-product run with no Worker settings file (exit 2)"
IMG_TMP="$(mktemp -d)"
trap cleanup_img EXIT
for dir in apps services packages; do
  mkdir -p "$IMG_TMP/$dir"
  printf 'export const stub = 0;\n' > "$IMG_TMP/$dir/stub.ts"
done
printf '{\n  "name": "no-settings-probe",\n  "private": true\n}\n' > "$IMG_TMP/package.json"
capture imaging-architecture-no-settings 2 bash -c 'cd "$1" && node "$2/scripts/gates/imaging-architecture.mjs"' _ "$IMG_TMP" "$ROOT"
cleanup_img
trap - EXIT

log "gate: imaging-architecture — a whole-product run with no manifest (exit 2)"
IMG_TMP="$(mktemp -d)"
trap cleanup_img EXIT
for dir in apps services packages; do
  mkdir -p "$IMG_TMP/$dir"
  printf 'export const stub = 0;\n' > "$IMG_TMP/$dir/stub.ts"
done
printf 'name = "no-manifest-probe"\n' > "$IMG_TMP/services/wrangler.toml"
capture imaging-architecture-no-manifests 2 bash -c 'cd "$1" && node "$2/scripts/gates/imaging-architecture.mjs"' _ "$IMG_TMP" "$ROOT"
cleanup_img
trap - EXIT

log "gate: no-wallet-no-funds — repo source (must pass)"
capture no-wallet-no-funds-positive pass node scripts/gates/no-wallet-no-funds.mjs

log "gate: no-wallet-no-funds — NEGATIVE FIXTURE (wallet/balance module, must fail)"
capture no-wallet-no-funds-negative fail node scripts/gates/no-wallet-no-funds.mjs gates/fixtures/negative/no-wallet-no-funds

log "gate: no-wallet-no-funds — an earner's balance named with its currency, ALONE (must fail)"
capture no-wallet-no-funds-negative-balance-with-unit fail node scripts/gates/no-wallet-no-funds.mjs gates/fixtures/negative/no-wallet-no-funds/earner-balance-with-unit.ts

log "gate: no-wallet-no-funds — an earner's balance as a whole word, or with « In » before its unit, ALONE (must fail)"
capture no-wallet-no-funds-negative-earner-balance-forms fail node scripts/gates/no-wallet-no-funds.mjs gates/fixtures/negative/no-wallet-no-funds/earner-balance-forms.ts

# AUDIT-B+1 F2 / M-GATE-03 — THE SCAN-COVERAGE PROOF.
# Every law gate scans an ALLOWLIST of roots, so a top-level directory nobody
# added was scanned by nothing and reported by nothing. This plants a directory
# with a live violation in it and requires exit 2 ("gate could not run") — not
# exit 0. Without this, the coverage fix would be a claim, not a fact.
log "gate: scan coverage — an UNCLASSIFIED top-level directory must break the build (exit 2)"
UNCLASSIFIED_DIR="$ROOT/zz-unclassified-coverage-probe"
cleanup_probe() { rm -rf "$UNCLASSIFIED_DIR"; }
trap cleanup_probe EXIT
rm -rf "$UNCLASSIFIED_DIR"; mkdir -p "$UNCLASSIFIED_DIR"
printf 'export const soldeVendeur = 0;\n' > "$UNCLASSIFIED_DIR/probe.ts"
capture scan-coverage-unclassified-dir 2 node scripts/gates/no-wallet-no-funds.mjs
cleanup_probe
trap - EXIT

log "gate: no-demo-in-app-graph — the DEMO supply adapter is absent from the app graph (SOURCE inference, must pass)"
capture no-demo-in-app-graph-positive pass node scripts/gates/no-demo-in-app-graph.mjs

# The MEASUREMENT beside the inference (cross-lane relay from OZ1, founder order
# 2026-07-24): `expo export` writes the real Metro/Hermes artifact and this greps
# it, so bundle absence stops being an argument about reachability. ~9s warm,
# ~20s cold. Red-proven: planting the demo fallback back into the resolver makes
# it exit 1 naming the data fingerprint.
# DEMO-TRACE-1 (AUDIT-B+2 F-88) — imports are RESOLVED from the importing file:
# the audit's escape (a file inside src/supply/ importing its sibling as
# './demo', `from` on its own line) passed the old text match.
log "gate: no-demo-in-app-graph — NEGATIVE FIXTURE (a sibling './demo' import across lines, must fail)"
capture no-demo-in-app-graph-negative fail node scripts/gates/no-demo-in-app-graph.mjs --app gates/fixtures/negative/no-demo-in-app-graph

log "gate: bundle-absence — the demo adapter is absent from the REAL exported bundle (measured, must pass)"
capture bundle-absence-positive pass node scripts/gates/bundle-absence.mjs

log "gate: fournisseur-bundle-absence — the fournisseur artifact carries NO offers client (founder capability ruling 2026-08-02, measured, must pass)"
capture fournisseur-bundle-absence-positive pass node scripts/gates/fournisseur-bundle-absence.mjs

log "gate: fournisseur-bundle-absence — NEGATIVE (the v2 root legitimately carries the offers client; the same scan must FAIL on it)"
capture fournisseur-bundle-absence-negative fail node scripts/gates/fournisseur-bundle-absence.mjs --root v2

# CLE-FONDATEUR-1 (AUDIT-B+2 F-01, F-86) — the founder's offer write key and
# photo revoke key are NOT in his console page, even with secrets of those old
# names still set; the retired names are wired nowhere; the page headers ride
# the export. Red-proven: the pre-slice code exported both planted keys into
# the page (measured 2026-09-26, JOURNAL).
log "gate: founder-keys-absent — no founder key in the REAL exported console page, headers present (measured, must pass)"
capture founder-keys-absent-positive pass node scripts/gates/founder-keys-absent.mjs

log "gate: founder-keys-absent — NEGATIVE (a planted key that IS inlined must be caught; the same scan must FAIL)"
capture founder-keys-absent-negative fail node scripts/gates/founder-keys-absent.mjs --negatif

log "gate: founder-keys-absent — NEGATIVE (a public name outside the six the app reads, source half only, must fail)"
capture founder-keys-absent-sources-negative fail node scripts/gates/founder-keys-absent.mjs --sources gates/fixtures/negative/founder-keys/unlisted-public-name

log "gate: founder-keys-absent — NEGATIVE (the retired photo upload key named in app source, source half only, must fail)"
capture founder-keys-absent-retired-upload-negative fail node scripts/gates/founder-keys-absent.mjs --sources gates/fixtures/negative/founder-keys/retired-upload-key

# ═══ POIDS-WEB-1 + COQUILLE-WEB-1 + DEMO-TRACE-1 (AUDIT-B+2 F-85, F-88) ═══
# The REAL pages are measured, scanned for what never ships and given their
# offline shell inside founder-keys-absent (console) and
# fournisseur-bundle-absence (supplier page) above, on the exports those gates
# already build. Below: every branch of those checks shown firing on fixtures.
# The checks write sw.js into the page they are given, so each run gets a copy.
PAGE_TMP="$(mktemp -d)"
cp -r gates/fixtures/web-size-dist "$PAGE_TMP/ok" && cp -r gates/fixtures/negative/web-page "$PAGE_TMP/e1" && cp -r gates/fixtures/negative/web-page-bandeau "$PAGE_TMP/bandeau" && cp -r gates/fixtures/negative/web-page-muette "$PAGE_TMP/muette" && cp -r gates/fixtures/negative/web-page-sans-empreinte "$PAGE_TMP/sans-empreinte"
log "gate: web-size — no signed ceiling (a fixture: both real pages are signed): measured and printed, never failed (must pass)"
capture web-size-unsigned pass node scripts/gates/web-size.mjs gates/fixtures/web-size-dist fournisseur --budgets gates/fixtures/web-size-budgets.unsigned.json
log "gate: web-size — a SIGNED ceiling the page is within (must pass)"
capture web-size-signed-within pass node scripts/gates/web-size.mjs gates/fixtures/web-size-dist fournisseur --budgets gates/fixtures/web-size-budgets.signed-generous.json
log "gate: web-size — NEGATIVE FIXTURE (a SIGNED ceiling the page is over, must fail)"
capture web-size-negative fail node scripts/gates/web-size.mjs gates/fixtures/web-size-dist fournisseur --budgets gates/fixtures/negative/web-size/budgets.signed-tiny.json
log "gate: web-artifact-checks — a clean page: nothing that never ships, measured, shell written (must pass)"
capture web-artifact-checks-positive pass node scripts/gates/web-artifact-checks.mjs "$PAGE_TMP/ok" fournisseur
log "gate: web-artifact-checks — NEGATIVE FIXTURE (a page carrying the retired E1 root's demo data, must fail)"
capture web-artifact-checks-negative fail node scripts/gates/web-artifact-checks.mjs "$PAGE_TMP/e1" fournisseur
log "gate: web-artifact-checks — NEGATIVE FIXTURE (the clean page plus the sandbox banner, escaped as the minifier ships it; must fail — PROFIL-PUBLIÉ)"
capture web-artifact-checks-bandeau fail node scripts/gates/web-artifact-checks.mjs "$PAGE_TMP/bandeau" fournisseur
log "gate: web-artifact-checks — NEGATIVE FIXTURE (a supplier's page that tells nobody where it stopped, must fail — ECRAN-ARRETE-1)"
capture web-artifact-checks-muette fail node scripts/gates/web-artifact-checks.mjs "$PAGE_TMP/muette" fournisseur
log "gate: web-artifact-checks — NEGATIVE FIXTURE (a supplier's page that does not know its own file's name, must fail — ECRAN-ARRETE-1)"
capture web-artifact-checks-sans-empreinte fail node scripts/gates/web-artifact-checks.mjs "$PAGE_TMP/sans-empreinte" fournisseur
rm -rf "$PAGE_TMP"
log "gate: web-offline-shell — proof of the shell writer (exact precache, versions by bytes, refusals; must pass)"
capture web-offline-shell-proof pass node scripts/gates/web-offline-shell-proof.mjs

log "gate: no-consumer-storefront — services/ + apps/ (must pass)"
capture no-consumer-storefront-positive pass node scripts/gates/no-consumer-storefront.mjs

log "gate: no-consumer-storefront — NEGATIVE FIXTURE (storefront/checkout/cart routes, must fail)"
capture no-consumer-storefront-negative fail node scripts/gates/no-consumer-storefront.mjs gates/fixtures/negative/no-consumer-storefront

log "gate: neutral-packaging — repo source (B+3: no supplier branding/contact on the exterior, must pass)"
capture neutral-packaging-positive pass node scripts/gates/neutral-packaging.mjs

log "gate: neutral-packaging — NEGATIVE FIXTURE (supplier branding/contact on the exterior, must fail)"
capture neutral-packaging-negative fail node scripts/gates/neutral-packaging.mjs gates/fixtures/negative/neutral-packaging

log "gate: proof-honesty — repo source (B+I-09: a proof photo is never sold as proof of ownership, authenticity or stock, must pass)"
capture proof-honesty-positive pass node scripts/gates/proof-honesty.mjs

log "gate: proof-honesty — NEGATIVE FIXTURE (a photo presented as proof of what it cannot show, must fail)"
capture proof-honesty-negative fail node scripts/gates/proof-honesty.mjs gates/fixtures/negative/proof-honesty

log "gate: French Voice copy-lint — supplier-app catalog (must pass)"
capture copy-lint-positive pass pnpm exec copy-lint apps/supplier-app/i18n/catalog.json

log "gate: French Voice copy-lint — NEGATIVE FIXTURE (veuillez/séquestre + marketing-in-money + Mooré-in-instruction, must fail)"
capture copy-lint-negative fail pnpm exec copy-lint gates/fixtures/negative/catalog.negative.json

# AUDIT-B+1 F12, verifier round 3 — THE GATE THAT MAKES THE PIN LIVE.
# The existing negative fixture above fails under BOTH the old and the new token
# list (it carries « Veuillez » and « séquestre »), so it discriminates nothing:
# reverting @platform/i18n to the pre-F12 package left every board GREEN while
# the audit's escape passed again — proven by execution. This fixture's ONLY
# violation is one of the stems F12 added, so if the i18n pin ever regresses
# this entry stops failing and the board goes red. Enforced by construction,
# not by discipline (§4).
log "gate: French Voice copy-lint — NEGATIVE FIXTURE (administrative register, F12 — must fail)"
capture copy-lint-administrative fail pnpm exec copy-lint gates/fixtures/negative/catalog.administrative-register.json

# AUDIT-B+2 F-90 (LISTER-VRAI-1, 2026-09-30) — the banned words in every form.
# §10.5 bans « séquestre » / "escrow", but the lint matched one spelling:
# « séquestrées », « escrowed » and « conformément aux » passed. The canon list
# gained their inflections (platform-contracts cfff2c5). This fixture's ONLY
# violations are those inflections — it PASSES under every earlier i18n pin
# (measured against 199bc2a and a418ca4) — so a pin regression turns the board
# red, the way the F12 fixture above guards F12.
log "gate: French Voice copy-lint — NEGATIVE FIXTURE (banned words in every form, F-90 — must fail)"
capture copy-lint-inflections fail pnpm exec copy-lint gates/fixtures/negative/catalog.inflections.json

# ACCENTS-INVISIBLES-1 (2026-11-27) — the banned words without their accent or
# with a hidden character. The canon lint now compares both sides folded
# (accents and invisible format characters removed; platform-contracts
# 34c1569). This fixture's ONLY violations are spellings the earlier pin lets
# through (measured against cfff2c5: 0 violations) — so a pin regression turns
# the board red, the way the F-90 fixture above guards F-90.
log "gate: French Voice copy-lint — NEGATIVE FIXTURE (no accent, hidden characters — must fail)"
capture copy-lint-accents fail pnpm exec copy-lint gates/fixtures/negative/catalog.accents.json


log "gate: no-ssh-lockfile — committed root lockfile (ssh-form git URLs must be 0, must pass)"
capture no-ssh-lockfile-positive pass node scripts/gates/no-ssh-lockfile.mjs pnpm-lock.yaml

log "gate: no-ssh-lockfile — NEGATIVE FIXTURE (ssh-form git URL, must fail)"
capture no-ssh-lockfile-negative fail node scripts/gates/no-ssh-lockfile.mjs gates/fixtures/negative/lockfile/pnpm-lock.ssh.yaml

# ═══ DEPLOI-VERROU-1 (AUDIT-B+2 F-17, F-84) — THE DEPLOY CHAIN STAYS LOCKED ═══
# Actions pinned to SHAs, no npx beside a token, permissions declared, no
# secret pasted into a script, every deploy starts with the main-only check,
# wrangler/eas-cli pinned exactly. Each negative fixture breaks ONE rule and
# is scanned alone, so every rule is shown failing by itself.
log "gate: deploy-chain-locked — the repo's workflows (must pass)"
capture deploy-chain-locked-positive pass node scripts/gates/deploy-chain-locked.mjs

log "gate: deploy-chain-locked — POSITIVE FIXTURE (a legal deploy workflow, must pass)"
capture deploy-chain-locked-legal pass node scripts/gates/deploy-chain-locked.mjs gates/fixtures/deploy-chain-legal.yml

for fx in gates/fixtures/negative/deploy-chain/*.yml; do
  n="$(basename "$fx" .yml)"
  log "gate: deploy-chain-locked — NEGATIVE FIXTURE ALONE ($n, must fail)"
  capture "deploy-chain-locked-negative-$n" fail node scripts/gates/deploy-chain-locked.mjs "$fx"
done

# The main-only step runs only on GitHub; this drives the REAL script against a
# local repository and a `gh` stand-in, and asserts it allows main's newest
# commit green in ci and refuses every other case, each with its reason.
log "gate: deploy-only-main — proof of the first step of every deploy (must pass)"
capture deploy-only-main-proof pass node scripts/gates/deploy-only-main-proof.mjs

# ═══ RELEASES STAY SAFE — the release chain, its guard, the publish rule, the daily watch ═══

# The release rules: a service release starts with its guard and waits in
# `production`; an app publish follows a green ci on main and never cancels;
# the rollback only rolls back; the board runs daily. One legal folder, and
# one negative folder per rule, each breaking that rule alone.
log "gate: deploy-chain-locked — POSITIVE FIXTURE (a legal set of release workflows, must pass)"
capture release-chain-legal pass node scripts/gates/deploy-chain-locked.mjs gates/fixtures/release-chain-legal

for fx in gates/fixtures/negative/release-chain/*/; do
  n="$(basename "$fx")"
  log "gate: deploy-chain-locked — NEGATIVE RELEASE FIXTURE ALONE ($n, must fail)"
  capture "release-chain-negative-$n" fail node scripts/gates/deploy-chain-locked.mjs "$fx"
done

# Exit 1 is not enough: each must-fail fixture above (and the server-imaging
# and public-name ones) must be refused for the rule it was written to break.
log "gate: fixture-reasons-proof — every must-fail fixture refused for its own reason (must pass)"
capture fixture-reasons-proof pass node scripts/gates/fixture-reasons-proof.mjs

# The guard, the publish decision and the watch run only on GitHub; each proof
# drives the REAL script against a local repository and local stand-ins.

log "gate: publish-decision — proof of the first step of every app publish (must pass)"
capture publish-decision-proof pass node scripts/gates/publish-decision-proof.mjs

log "gate: live-watch — proof of the « live runs main » watch, three times a day (must pass)"
capture live-watch-proof pass node scripts/gates/live-watch-proof.mjs

log "gate: watch-age — proof of the « last passed » line each watch prints first (must pass)"
capture watch-age-proof pass node scripts/gates/watch-age-proof.mjs

log "gate: public logs — live-check prints counts only (must pass)"
capture live-check-log-proof pass node scripts/gates/live-check-log-proof.mjs
capture rollback-proof pass node --test 'scripts/rollback/*.test.mjs'

# ═══ SCAN-SECRETS-1 (AUDIT-B+2 F-18) — DEPENDENCY + SECRET SCANNING ═══
log "gate: dependency-audit — pnpm audit --prod, high/critical outside the build-tooling allow-list (must pass)"
capture dependency-audit-positive pass node scripts/gates/dependency-audit.mjs

log "gate: dependency-audit — NEGATIVE FIXTURE (a high advisory on the offer Worker's zod — a runtime path — beside an allow-listed Expo one, must fail)"
capture dependency-audit-negative fail node scripts/gates/dependency-audit.mjs --fixture gates/fixtures/negative/dependency-audit/audit.runtime-high.json

log "gate: dependency-audit — NOT A REPORT (the gate could not run and must say so with exit 2, never pass)"
capture dependency-audit-not-a-report 2 node scripts/gates/dependency-audit.mjs --fixture gates/fixtures/negative/dependency-audit/not-a-report.json

log "gate: secret-scan — every tracked text file and zip member (must pass)"
capture secret-scan-positive pass node scripts/gates/secret-scan.mjs

log "gate: secret-scan — POSITIVE FIXTURE (names, references and placeholders only, must pass)"
capture secret-scan-legal pass node scripts/gates/secret-scan.mjs gates/fixtures/secret-scan-legal

for fx in gates/fixtures/negative/secret-scan/*; do
  n="$(basename "$fx")"
  log "gate: secret-scan — NEGATIVE FIXTURE ALONE ($n, must fail)"
  capture "secret-scan-negative-$n" fail node scripts/gates/secret-scan.mjs "$fx"
done

# A GitHub token and a private-key block are never committed, not even as
# fixtures (GitHub's own push protection reads them): they are written at run
# time from split literals, scanned alone, and deleted.
SECRET_TMP="$(mktemp -d)"
node -e 'const fs=require("fs");const d=process.argv[1];fs.writeFileSync(d+"/notes.md","token: gh"+"p_"+"A1b2C3d4E5".repeat(4)+"\n");fs.writeFileSync(d+"/deploy.pem","-----BEGIN "+"RSA PRIVATE KEY-----\nMIIB\n-----END "+"RSA PRIVATE KEY-----\n");' "$SECRET_TMP"
log "gate: secret-scan — NEGATIVE (a GitHub token, written at run time, must fail)"
capture secret-scan-negative-github-token fail node scripts/gates/secret-scan.mjs "$SECRET_TMP/notes.md"
log "gate: secret-scan — NEGATIVE (a private-key block, written at run time, must fail)"
capture secret-scan-negative-private-key fail node scripts/gates/secret-scan.mjs "$SECRET_TMP/deploy.pem"
rm -rf "$SECRET_TMP"

log "gate: mint-path entropy — command_id mint paths draw from the OS CSPRNG, zero Math.random (WO-6.10, inherited from canon; must pass)"
capture mint-path-entropy-positive pass node scripts/gates/check-mint-path-entropy.mjs

log "gate: mint-path entropy — NEGATIVE FIXTURE (a planted Math.random in a mint path must fail)"
capture mint-path-entropy-negative fail bash scripts/gates/show-mint-path-entropy-negative.sh

# ═══ DECLARED **AND** DERIVED — AND THE DIFFERENCE IS THE WHOLE GATE ═══
#
# CATEGORY-WIRE-1 first "fixed" this by DELETING the declaration: it replaced a
# hardcoded `--pinned-version 2.0.0` with the version read from the INSTALLED
# package, copying what platform-contracts did at canon v2.5.0. That copy was
# wrong, and a fresh-context verifier caught it.
#
# In platform-contracts the two operands are genuinely independent — the version
# comes from that repo's own `./package.json`, the manifest from its own
# committed `docs.manifest.json`, two hand-maintained files that CAN disagree.
# HERE they are not: `drift-check` defaults `--manifest` to the installed
# package's own `docs.manifest.json`, so version and manifest were both being
# read out of ONE immutable tarball. The comparison became a tautology — a gate
# that cannot fail, wearing the words of one that can.
#
# So the declaration comes back, and the derived value is checked AGAINST it.
# EXPECTED_CANON is this repo saying which canon it believes it consumes; it is
# bumped by hand, in the same commit as the pin. The failure it exists to catch
# is the one that cost this slice 21 tests: `package.json` repinned while
# `pnpm-workspace.yaml`'s override — the resolution that actually wins — stayed
# behind. Then the installed version is the OLD one, this check fires, and the
# repo says so instead of printing a number that agrees with itself.
#
# ROUTED THROUGH `capture`, WITH A NEGATIVE FIXTURE, like every other gate here
# (verifier finding, round 2). The first cut was a bare `if`/`echo`: it produced
# no evidence artifact and nothing in CI ever proved it could fail — the exact
# gap this file's own header legislates against ("Every gate has a negative
# fixture and this script SHOWS each one failing once per run").
EXPECTED_CANON="3.43.0"
CANON_VERSION="$(node -p "require('@platform/contracts/package.json').version")"
log "canon declared: $EXPECTED_CANON · canon installed: $CANON_VERSION"

log "gate: canon-pin-declared — the canon this repo DECLARES is the canon that RESOLVED (must pass)"
capture canon-pin-declared-positive pass node scripts/gates/canon-pin-declared.mjs "$EXPECTED_CANON"

log "gate: canon-pin-declared — NEGATIVE FIXTURE (a declaration the install does not match, must fail)"
capture canon-pin-declared-negative fail node scripts/gates/canon-pin-declared.mjs 0.0.0-not-the-pin

log "gate: contracts drift-check — honest /docs copy vs pinned canon manifest (must pass)"
capture drift-check-positive pass pnpm exec drift-check docs --pinned-version "$CANON_VERSION"

log "gate: contracts drift-check — TAMPERED doc (must fail)"
DRIFT_TMP="$(mktemp -d)"
cp -r docs "$DRIFT_TMP/docs"
printf '\nrogue edit — this consumer copy drifted from canon\n' >> "$DRIFT_TMP/docs/Boutik-Plus-Build-Spec.md"
capture drift-check-negative fail pnpm exec drift-check "$DRIFT_TMP/docs" --pinned-version "$CANON_VERSION"
rm -rf "$DRIFT_TMP"

# GUIDES-URGENCE-1 — an emergency guide is followed word for word: a button it
# names must be on a screen, and no case of the Execution Contract §5 may be
# missing from its list. One planted folder per rule, each refused alone (its
# own reason is held by fixture-reasons-proof above).
log "gate: guides — every quoted button is on a screen, every case of §5 is listed (must pass)"
capture guides-positive pass node scripts/gates/guides.mjs
for fx in gates/fixtures/negative/guides/*/; do
  n="$(basename "$fx")"
  log "gate: guides — NEGATIVE FIXTURE ALONE ($n, must fail)"
  capture "guides-negative-$n" fail node scripts/gates/guides.mjs "$fx"
done
log "gate: guides — a folder with no guide to read (must exit 2: the check could not run)"
capture guides-nothing-read 2 node scripts/gates/guides.mjs gates/fixtures/web-size-dist

# LIBRARY WARNINGS (founder's card 2026-12-03, « What runs on the servers ») —
# the libraries the services and the shared packages run carry no published
# security warning. The same file as canon's. It asks the registry live, and
# fails closed when no report comes back. The supplier app's build tools and the test tools are out of this scope;\n# their count is printed on every run.
LW=gates/fixtures/library-warnings
log "gate: library warnings — the services' and shared packages' libraries, asked live (must pass)"
capture library-warnings-positive pass node scripts/gates/library-warnings.mjs --scope . --scope services/ --scope packages/
log "gate: library warnings — NEGATIVE, live: a workspace holding a release with published warnings (must fail)"
capture library-warnings-negative-live fail node scripts/gates/library-warnings.mjs --dir "$LW/atelier" --scope .
log "gate: library warnings — NEGATIVE, live: only a lowest-level warning, with the machine set to ask for serious ones only (must fail)"
capture library-warnings-negative-live-low fail env npm_config_audit_level=critical node scripts/gates/library-warnings.mjs --dir "$LW/atelier-faible" --scope .
log "gate: library warnings — NEGATIVE, saved reports: a warning under a package, under the root (must fail)"
capture library-warnings-negative-package fail node scripts/gates/library-warnings.mjs --report "$LW/dans-le-perimetre.json" --scope . --scope services/ --scope packages/
capture library-warnings-negative-root fail node scripts/gates/library-warnings.mjs --report "$LW/racine.json" --scope . --scope services/ --scope packages/
log "gate: library warnings — NEGATIVE: a warning that names no path is counted, never set aside (must fail)"
capture library-warnings-negative-no-path fail node scripts/gates/library-warnings.mjs --report "$LW/sans-chemin.json" --scope . --scope services/ --scope packages/
log "gate: library warnings — NEGATIVE: no report, or an answer that is not a report, is a red, never « nothing found » (must exit 2: the check could not run)"
capture library-warnings-negative-no-report 2 node scripts/gates/library-warnings.mjs --report "$LW/pas-un-rapport.json" --scope . --scope services/ --scope packages/
capture library-warnings-negative-list-report 2 node scripts/gates/library-warnings.mjs --report "$LW/rapport-liste.json" --scope . --scope services/ --scope packages/
capture library-warnings-negative-missing-report 2 node scripts/gates/library-warnings.mjs --report "$LW/absent.json" --scope . --scope services/ --scope packages/
log "gate: library warnings — CONTROL: a warning only under an app's build tools is out of scope (must pass)"
capture library-warnings-out-of-scope pass node scripts/gates/library-warnings.mjs --report "$LW/hors-perimetre.json" --scope . --scope services/ --scope packages/


if [ $FAILED -ne 0 ]; then
  echo ""
  echo "ONE OR MORE GATES FAILED"
  exit 1
fi
echo ""
echo "ALL GATES GREEN (positives passed; every negative fixture failed as required)"
