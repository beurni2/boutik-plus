#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { runScanGate } from './scan.mjs';

/* Run the gate only when EXECUTED, not when imported. `fr-pattern-coverage`
   imports PATTERNS to prove every one of them is exercised by a fixture and
   matches the checked-in roster; without this guard that import would run the
   gate and exit the coverage process. */
const isMainModule = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;

/**
 * CI gate: no-consumer-storefront architectural check (spec §1: "Boutik+
 * MUST NOT expose a consumer storefront, buyer checkout, direct customer
 * acquisition, or supplier-created buyer orders"; B+I-15).
 * Scans the deployable surfaces (services/, apps/) only — commerce-core's
 * fixture quotes legitimately carry canonical §5.6 field names like
 * amountPaidAtCheckout (camelCase does not trip the word boundary).
 */
export const PATTERNS = [
  { name: 'storefront', regex: /\bstorefront\b/i },
  { name: 'checkout-route', regex: /\bcheckout\b/i },
  { name: 'cart', regex: /\bcart\b/i },
  { name: 'buyer-order-create', regex: /create[_-]?buyer[_-]?order/i },
];

if (isMainModule) runScanGate({
  gateName: 'no-consumer-storefront',
  invariant: 'spec §1 / B+I-15 — no consumer storefront or checkout in Boutik+',
  /* The one law gate with narrower roots, and the roster guard pins them:
     `fr-pattern-coverage` accepts exactly these two and nothing else here. */
  defaultRoots: ['services', 'apps'],
  patterns: PATTERNS,
  /**
   * BC-1c (founder-approved proposal, 2026-08-02: « I approve the proposal »
   * — the dispatch view lives in HIS console and reads Shop+'s
   * CHECKOUT_OPS_SECRET-gated `/checkout/dispatch`). That is a FOUNDER-ONLY
   * OPS READ of another Worker's door, not a consumer checkout in Boutik+ —
   * no buyer ever touches this surface, no order is created here, no money
   * moves here. The carve-out names exactly the client file and its test;
   * the word `checkout` anywhere else in Boutik+ still fails B+I-15.
   */
  allow: [
    { file: 'apps/supplier-app/src/operations/dispatch-service.ts', pattern: 'checkout-route', ruling: 'BC-1c founder-approved dispatch read of Shop+' },
    { file: 'apps/supplier-app/src/operations/dispatch-service.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the READ TARGET' },
    { file: 'apps/supplier-app/test/operations-console.test.ts', pattern: 'checkout-route', ruling: 'the dispatch client’s own wire pins' },
    /**
     * RB-3 (founder direction 2026-08-08: the Gains tab shows « the money
     * share well explained »). SAME class as BC-1c directly above: the gains
     * read is a FOUNDER-ONLY key-C read of Shop+'s `/checkout/gains` door —
     * no buyer surface, no order created, no money moves in Boutik+. The
     * client file is already carved out; these are its test's wire pins and
     * the pointer naming the Shop+ Worker e2e that contract-certifies them.
     */
    { file: 'apps/supplier-app/test/gains-view.test.ts', pattern: 'checkout-route', ruling: 'the gains client’s own wire pins (RB-3)' },
    { file: 'apps/supplier-app/test/gains-view.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker e2e as the certification source' },
    /**
     * DISPATCH-PAGES-1 (AUDIT-SHOP-1 slice b): the two founder-only key-C
     * reads above are now PAGED, and these are the page-following tests of
     * the SAME two carved-out clients — the port loop's wire pins and the
     * gains screen's driven walk over the paged fake. No buyer surface, no
     * order created, no money moves in Boutik+.
     */
    { file: 'apps/supplier-app/test/dispatch-pages-port.test.ts', pattern: 'checkout-route', ruling: 'the paged dispatch/gains clients’ own wire pins (DISPATCH-PAGES-1)' },
    { file: 'apps/supplier-app/test/rendu-gains-pages.test.tsx', pattern: 'checkout-route', ruling: 'the gains screen’s paged walk over its own wire (DISPATCH-PAGES-1)' },
    /**
     * REMBOURSEMENT-2 (founder order 2026-09-23: « There is no alert for you
     * when a refund gets stuck… »). The Commandes tab now reads the SAME
     * carved-out key-C dispatch read for the refund state of each order; this
     * is that screen's driven walk over the same two wires, and the pointer
     * naming the Shop+ Worker e2e that certifies the row's key set.
     */
    { file: 'apps/supplier-app/test/rendu-commandes-remboursement.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains wires (REMBOURSEMENT-2)' },
    { file: 'apps/supplier-app/test/rendu-commandes-remboursement.test.tsx', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker e2e as the certification source (REMBOURSEMENT-2)' },
    { file: 'apps/supplier-app/test/rendu-commandes-rembourser.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/refusal wires (REMBOURSABLE-1)' },
    { file: 'apps/supplier-app/test/rendu-operations-rembourser.test.tsx', pattern: 'checkout-route', ruling: 'asserts the console reads NO dispatch page (REMBOURSABLE-1, F-69)' },
    { file: 'services/offer-service/test/annuler-rembourser.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the refusal fact rides (REMBOURSABLE-1)' },
    { file: 'apps/supplier-app/test/rendu-commandes-colis.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains wires, a colis whose supplier refused one article (COLIS-FOURNISSEUR-1, verifier M1)' },
    { file: 'apps/supplier-app/test/rendu-repere-audio.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires: her voice note through his own door (REPERE-AUDIO)' },
    { file: 'apps/supplier-app/test/rendu-contact-masque.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires: a finished order’s held-back contact (CONTACT-MASQUE)' },
    { file: 'apps/supplier-app/test/rendu-console.test.tsx', pattern: 'checkout-route', ruling: 'the home’s read-only walk over the dispatch/gains wires, its counts matching the Commandes tab (STOCK-VRAI-1, F-53)' },
    { file: 'apps/supplier-app/test/rendu-fonds-pages.test.tsx', pattern: 'checkout-route', ruling: 'the fund desk’s walk over the dispatch wire: the buyer’s refund shown beside a seller-fault claim, read only (FONDS-PAGES-1)' },
    /**
     * A-VERIFIER-1: same class as BC-1c. Founder-only key-C reads of
     * /checkout/dispatch and /checkout/dlq?compte=1. No buyer surface, no
     * order created, no money moves in Boutik+.
     */
    { file: 'apps/supplier-app/test/a-verifier-lecture.test.ts', pattern: 'checkout-route', ruling: 'the dispatch client’s « À vérifier » and count wire pins (A-VERIFIER-1)' },
    { file: 'apps/supplier-app/test/rendu-commandes-a-verifier.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s « À vérifier » walk over the dispatch/gains/count wires (A-VERIFIER-1)' },
    /**
     * READINESS-RETURN-1b (founder order 2026-08-02: « Yes build the return
     * signal from Boutik+ »). Boutik+ DELIVERS `fulfillment.accepted.v1` /
     * `fulfillment.ready.v1` to the Shop+ Worker, whose deployed name is
     * `storefront-service` — so the binding must say that word to address it.
     * This is the SAME class as the BC-1c carve-out above, in the other
     * direction: naming another Worker is not exposing a storefront here. No
     * buyer surface, no checkout, no cart, no order created in Boutik+ — and
     * `checkout` and `cart` remain banned in these files, so only the word
     * that names the target is excused.
     */
    { file: 'services/offer-service/worker/fulfillment-do.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET' },
    { file: 'services/offer-service/test/readiness-return.e2e.test.ts', pattern: 'storefront', ruling: 'the return leg’s own delivery pins' },
    /**
     * SE-LIVE-2b — the SAME class again, and the word is not ours to choose.
     * `STOREFRONT` is the wrangler SERVICE BINDING name in
     * services/offer-service/wrangler.toml (binding = "STOREFRONT", service =
     * "storefront-service"), so a miniflare `serviceBindings` key in a test
     * that exercises the outbox MUST spell it exactly to stand in for that
     * Worker. Renaming it would break the binding, not improve the boundary.
     * This test drives Boutik+'s readiness delivery to Séra and asserts the
     * storefront leg stays independent — no buyer surface, no checkout, no
     * cart, no order created in Boutik+, and `checkout`/`cart` remain banned
     * in this file.
     */
    { file: 'services/offer-service/test/sera-readiness.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding' },
    { file: 'services/offer-service/test/reveil-pendant-tournee.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding (REVEIL-2)' },
    /**
     * CROISSANCE-1 (AUDIT-B+2 F-89) — the same class: the outbox growth test
     * constructs the real `FulfillmentDO` with its env, and the Shop+ delivery
     * binding's name is `STOREFRONT`; the stand-in answers 200 so a DELIVERED
     * fact can be seen leaving the waiting list. No buyer surface, no
     * checkout, no cart, no order created in Boutik+; `checkout`/`cart` stay
     * banned in this file.
     */
    { file: 'services/offer-service/test/croissance-carnet.test.ts', pattern: 'storefront', ruling: 'the Shop+ delivery binding the outbox test constructs (CROISSANCE-1)' },
    { file: 'apps/supplier-app/test/rendu-harness.test.ts', pattern: 'checkout-route', ruling: 'the walk harness certifying its check on Shop+ stand-ins (REPONSES-ENREGISTREES-1)' },
    { file: 'apps/supplier-app/test/fixtures/substitut-irreel/substitut-irreel.fixture.tsx', pattern: 'checkout-route', ruling: 'the unreal Shop+ stand-in the harness must fail on (REPONSES-ENREGISTREES-1)' },
    /**
     * RAMASSAGE-VERIFY — the same class, fourth instance: the miniflare
     * `serviceBindings` key must spell the wrangler binding name exactly for
     * the worker to boot; the test itself answers it with a stub so the
     * readiness outbox stays quiet while the VERIFY relay is driven. No buyer
     * surface, no checkout, no cart, no order created in Boutik+, and
     * `checkout`/`cart` remain banned in this file.
     */
    { file: 'services/offer-service/test/ramassage-verify.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding' },
    { file: 'services/offer-service/test/retour-verify.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding (the ramassage seam’s twin)' },
    { file: 'services/offer-service/test/colis.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding (COLIS-FOURNISSEUR-1 seam)' },
    { file: 'services/offer-service/test/fils-messages.e2e.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the DELIVERY TARGET binding (FILS-BOUTIK-1)' },
    /**
     * JOURNAL-SERVICES-1 — the same class, approved by the founder on
     * 2026-11-28: the log tests drive the real `FulfillmentDO` with its
     * `STOREFRONT` delivery binding and assert the fault line names that
     * outbox by its fixed name, the one the allowed `fulfillment-do.ts`
     * writes. No buyer surface, no checkout, no cart, no order created in
     * Boutik+; `checkout`/`cart` stay banned in these files.
     */
    { file: 'services/offer-service/test/journal-fautes.test.ts', pattern: 'storefront', ruling: 'the Shop+ delivery outbox’s fixed name the fault line carries (JOURNAL-SERVICES-1)' },
    { file: 'services/offer-service/test/journal-requetes.e2e.test.ts', pattern: 'storefront', ruling: 'the Shop+ delivery binding the log walk constructs, and the outbox name its line carries (JOURNAL-SERVICES-1)' },
    { file: 'services/offer-service/test/retrait-paye.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the refusal fact rides, asked what it received (RETRAIT-PAYE-1)' },
    { file: 'services/offer-service/test/annuler-colis-pret.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the cancel after « prêt » rides to Shop+, asked what it received' },
    { file: 'services/offer-service/test/ramassage-incertain.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the refusal after a cancel rides to Shop+, asked what it received (RAMASSAGE-INCERTAIN-1)' },
    { file: 'apps/supplier-app/test/annuler-apres-pret.e2e.test.ts', pattern: 'storefront', ruling: 'Shop+’s progress door as a service binding, its answer as Shop+ gives it, in the cancel seam beside the real Séra' },
    { file: 'apps/supplier-app/test/rendu-signaler-colis.test.tsx', pattern: 'checkout-route', ruling: 'the founder’s « Signaler » and « Annuler ce signalement » through Shop+’s key-C dispatch and refusal doors (his choices 14 and 16), walked over certified stand-ins' },
    { file: 'apps/supplier-app/test/rendu-retrait-paye.e2e.test.tsx', pattern: 'storefront', ruling: 'the STOREFRONT service binding the refusal fact rides, in the Commandes screen walk on the real offer Worker (RETRAIT-PAYE-1)' },
    { file: 'apps/supplier-app/test/rendu-retrait-paye.e2e.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires, certified stand-ins (RETRAIT-PAYE-1)' },
    { file: 'apps/supplier-app/test/rendu-effacer-pages.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s progress door as a service binding of the real offer Worker, in the erase walk over several pages' },
    { file: 'apps/supplier-app/test/rendu-retirer-photo-pret.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s progress door as a service binding of the real offer Worker, in the walk that retires an order after « prêt »' },
    { file: 'apps/supplier-app/test/rendu-a-verifier-paiements.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires: the « À vérifier » lines for Shop+’s payment checks (BUREAU-SUIT-1)' },
    { file: 'apps/supplier-app/test/rendu-a-verifier-sera.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires: the « À vérifier » lines for the two messages Séra has not received (FILS-BOUTIK-1)' },
    { file: 'apps/supplier-app/test/renvoyer-sera-port.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker’s door as the certification source (RESTAURATION-TRACE-3)' },
    { file: 'apps/supplier-app/test/renvoyer-sera-port.test.ts', pattern: 'checkout-route', ruling: 'the resend client’s own wire pins: the founder’s « Renvoyer à Séra » to Shop+’s dispatch door (RESTAURATION-TRACE-3)' },
    { file: 'apps/supplier-app/test/rendu-renvoyer-sera.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires and the resend door, certified stand-ins (RESTAURATION-TRACE-3)' },
    { file: 'apps/supplier-app/test/rendu-renvoyer-sera-reponses.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over each recorded answer of the resend door, certified stand-ins (RESTAURATION-TRACE-3)' },
    { file: 'services/media-service/worker/index.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the one service bound to the voice-erase entrypoint (EFFACEMENT-VOIX-1)' },
    { file: 'services/offer-service/test/envoi-pendant-retrait.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the outbox sends to while « Retirer » lands, asked what it received' },
    { file: 'services/offer-service/test/rearme-pendant-envoi.e2e.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the outbox sends to while « prêt » is pressed again' },
    { file: 'services/offer-service/test/sonnerie.test.ts', pattern: 'storefront', ruling: 'the STOREFRONT service binding the outbox sends to while a supplier’s phone is rung, asked what it received (SONNERIE-1)' },
    { file: 'services/offer-service/test/rayon-lecture.test.ts', pattern: 'storefront', ruling: 'names where Shop+ sets its wait on the catalogue read (its storefront service), the bound the batched read stays under' },
    /**
     * BOUTIK-R2 phase 4b: the Revendeuses desk is walked on Shop+'s REAL
     * Worker (his key-C reseller-account doors: give a code, cut, reopen).
     * The neighbour finder names that Shop+ service and its bundle command;
     * the walk wires the Worker's own Durable Object binding names as its
     * config declares them. Founder-only reads and acts on Shop+, no buyer
     * surface, no order created, no money moves in Boutik+.
     */
    { file: 'apps/supplier-app/test/bundle-voisin.ts', pattern: 'storefront', ruling: 'names the Shop+ service (and its bundle command) the Revendeuses desk walk runs on (BOUTIK-R2 phase 4b)' },
    { file: 'apps/supplier-app/test/rendu-revendeuses-r2.e2e.test.tsx', pattern: 'storefront', ruling: 'the Shop+ Worker’s own Durable Object binding name, wired as its config declares, in the Revendeuses desk walk (BOUTIK-R2 phase 4b)' },
    { file: 'apps/supplier-app/test/rendu-revendeuses-r2.e2e.test.tsx', pattern: 'checkout-route', ruling: 'the Shop+ Worker’s own Durable Object binding name, wired as its config declares, in the Revendeuses desk walk (BOUTIK-R2 phase 4b)' },
    { file: 'apps/supplier-app/test/rendu-parametres-r2.e2e.test.tsx', pattern: 'storefront', ruling: 'the Shop+ Worker’s own Durable Object binding name, wired as its config declares, in the Paramètres desk walk (BOUTIK-R2 phase 4c)' },
    { file: 'apps/supplier-app/test/rendu-parametres-r2.e2e.test.tsx', pattern: 'checkout-route', ruling: 'the Shop+ Worker’s own Durable Object binding name, wired as its config declares, in the Paramètres desk walk (BOUTIK-R2 phase 4c)' },
    /**
     * BOUTIK-R2 phase 5a (pack F-62…F-64) — Finances reads the SAME two
     * carved-out founder key-C doors (paid sales, Shop+'s order rows for the
     * refunds). The walk drives the screen over those two wires; the e2e seeds
     * Shop+'s OWN Worker the way Shop+'s suite does (a buyer order paid in its
     * sandbox) so the screen can be held to that ledger. No buyer surface and
     * no order path exist in Boutik+; the order is made inside Shop+'s Worker.
     */
    { file: 'apps/supplier-app/test/rendu-finances-r2.test.tsx', pattern: 'checkout-route', ruling: 'the Finances screen’s walk over the gains/dispatch wires (BOUTIK-R2 phase 5a)' },
    { file: 'apps/supplier-app/test/rendu-finances-r2.e2e.test.tsx', pattern: 'checkout-route', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the Finances walk (BOUTIK-R2 phase 5a)' },
    { file: 'apps/supplier-app/test/rendu-finances-r2.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the Finances walk (BOUTIK-R2 phase 5a)' },
    { file: 'apps/supplier-app/test/rendu-incidents-r2.test.tsx', pattern: 'checkout-route', ruling: 'the Incidents room’s « À vérifier » walk over the dispatch/count wires (BOUTIK-R2 phase 5b)' },
    { file: 'apps/supplier-app/test/rendu-incidents-r2.e2e.test.tsx', pattern: 'checkout-route', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the Incidents walk (BOUTIK-R2 phase 5b)' },
    { file: 'apps/supplier-app/test/rendu-incidents-r2.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the Incidents walk (BOUTIK-R2 phase 5b)' },
    { file: 'apps/supplier-app/test/rendu-audit-a1.test.tsx', pattern: 'checkout-route', ruling: 'the overview’s walk over the dispatch/gains wires, held and released to show each read’s state (R2 audit fixes)' },
    { file: 'apps/supplier-app/test/rendu-commandes-recherche.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s search walk over the dispatch/gains/dlq wires, certified stand-ins (COMMANDE-RETROUVEE-1)' },
    { file: 'apps/supplier-app/test/rendu-commandes-recherche.e2e.test.tsx', pattern: 'checkout-route', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the Commandes search on both real Workers (COMMANDE-RETROUVEE-1)' },
    { file: 'apps/supplier-app/test/rendu-commandes-recherche.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s own Worker routes and binding names, wired as its config declares them, in the Commandes search on both real Workers (COMMANDE-RETROUVEE-1)' },
    { file: 'apps/supplier-app/test/rendu-cliente-joignable.test.tsx', pattern: 'checkout-route', ruling: 'the Commandes screen’s walk over the dispatch/gains/dlq wires, certified stand-ins: the buyer’s number on an order that is not ready (CLIENTE-JOIGNABLE-1)' },
    /**
     * ARRET-COMMANDES-CONSOLE-1 (Execution Contract §7.2, the kill switches):
     * the founder stops every new order of Shop+, and starts them again, from
     * his console. One founder-only door of Shop+, on the key C the reads above
     * use. No buyer surface, no order created, no money moves in Boutik+; the
     * buyers of the walk are Shop+'s own, asked at Shop+'s Worker.
     */
    { file: 'apps/supplier-app/test/arret-commandes-port.test.ts', pattern: 'checkout-route', ruling: 'the stop client’s own wire pins: Shop+’s founder-only door (ARRET-COMMANDES-CONSOLE-1)' },
    { file: 'apps/supplier-app/test/arret-commandes-port.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the certification source (ARRET-COMMANDES-CONSOLE-1)' },
    { file: 'apps/supplier-app/test/rendu-arret-commandes.e2e.test.tsx', pattern: 'checkout-route', ruling: 'Shop+’s own Worker routes and binding names, seeded as Shop+’s suite seeds them, in the walk of the stop on both real Workers (ARRET-COMMANDES-CONSOLE-1)' },
    { file: 'apps/supplier-app/test/rendu-arret-commandes.e2e.test.tsx', pattern: 'storefront', ruling: 'Shop+’s own Worker routes and binding names, wired as its config declares them, in the walk of the stop on both real Workers (ARRET-COMMANDES-CONSOLE-1)' },
    { file: 'apps/supplier-app/test/rendu.tsx', pattern: 'checkout-route', ruling: 'the harness’s default outage on Shop+’s stop door, which the overview asks at every visit (ARRET-COMMANDES-CONSOLE-1)' },
    { file: 'apps/supplier-app/test/code-oubli-port.test.ts', pattern: 'storefront', ruling: 'names the Shop+ storefront Worker as the certification source (MOT-DE-PASSE-REVENDEUSE-1)' },
    { file: 'apps/supplier-app/test/rendu-lieu-boutique.e2e.test.tsx', pattern: 'checkout-route', ruling: 'Shop+’s answers to the founder’s dispatch/gains/dlq reads, from a stand-in checked against its recorded ones, in the walk of the shop’s place on the real order service and Séra’s (LIEU-BOUTIQUE-1)' },
    { file: 'apps/supplier-app/test/bureau-ouvert.tsx', pattern: 'checkout-route', ruling: 'the founder’s desk left open: his « À vérifier » read again each minute over the dispatch/dlq wires, a stand-in checked against Shop+’s recorded answers (ACTUALISER-VRAI-1)' },
  ],
});
