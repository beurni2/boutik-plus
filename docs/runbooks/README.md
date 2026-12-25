# When something goes wrong on Boutik+

Find what you see in the first table, then open that guide. Each guide says what sets it off, who acts, and what to do, step by step. Read them once before you need them.

- **Owner of every guide:** the founder. Whatever changes a live service waits for his tap.
- **Version:** 7 — 2026-12-25 (VERIFIE-VU-1).

**How to read them.** Words between « » are the exact words on the founder's console or on the supplier's page. The checks refuse a guide that quotes words the app does not have. Words in **bold** on a path are what you press on GitHub or Cloudflare.

**« Incidents » is in two places on the console.** In the menu it is a page: alerts, suppliers' pages that stopped, late messages, lost parcels. In « Commandes » it is a tab: the orders that will not be delivered. The guides say the page or the tab.

## What you see, and which guide

| What you see or hear | Guide |
| --- | --- |
| A rider's SOS, on top of every page | Call them first: their name and number are on the card, and the card leaves once you press « J'ai vu, j'appelle ». If it says « SOS d'un coursier inconnu », call every rider on the road. |
| A product is dangerous, or a whole kind of product must stop selling now | [Stop a product, or a whole category](#stop-a-product-or-a-whole-category), just below this table |
| Everything must stop selling now: nobody can deliver, prices are wrong everywhere, something is odd with the payments | « Paramètres », « Arrêter les ventes », « Arrêter les commandes », then « Oui, tout arrêter ». No buyer gets a new price on Shop+; one who already has hers can still order for 15 minutes. Orders already paid go on: cancel the ones that must not leave, [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 3, step 2. While it holds, « Vue d'ensemble » says so each time you open it. « Reprendre les commandes », on the same page, ends it. If that page cannot say whether the orders are stopped, or shows no button: [SERVICE-EN-PANNE.md](SERVICE-EN-PANNE.md), section 1 |
| A new card under « Alertes Séra » | The card says what to do. « J'ai vu » only says that you saw it: nothing is settled by it. [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 6 |
| A supplier does not answer, or cannot supply a paid order | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), sections 2 and 3 |
| A supplier's phone does not ring at a new order | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 2 |
| A parcel is ready and no rider takes it, or the rider does not come back | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), sections 4 and 5 |
| A code is blocked, the buyer was absent, a parcel is lost | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 6 |
| A refund does not arrive | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 7 |
| Many orders stop at the same step | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 8 |
| A supplier cannot send the photo of a ready parcel; a photo does not show, or shows the wrong thing | [PHOTOS.md](PHOTOS.md) |
| A product was deleted by mistake | [PHOTOS.md](PHOTOS.md), section 5 |
| « La page d'un fournisseur s'est arrêtée. », or of several, above the pages of the console | [SERVICE-EN-PANNE.md](SERVICE-EN-PANNE.md), section 2, step 3 |
| The console or the supplier's page does not open, or a service does not answer; the daily watch is red | [SERVICE-EN-PANNE.md](SERVICE-EN-PANNE.md) |
| Someone may know a key or a code; a phone or a computer that held one is lost | [CLES.md](CLES.md) |
| You have checked a supplier, or you want the others held to one order at a time | [FOURNISSEURS-VERIFIES.md](FOURNISSEURS-VERIFIES.md) |
| A reseller forgot their password | [CLES.md](CLES.md), section 1. For a buyer: « Paramètres », « Aider une cliente » |
| It went wrong right after a release | [ROLLBACK.md](ROLLBACK.md) |
| The offer book itself is damaged: many products, suppliers or counts are wrong at once | [RESTAURATION.md](RESTAURATION.md), which also brings back the photos of that moment |

## Stop a product, or a whole category

**A whole category.**

1. « Paramètres », « Arrêter les ventes ». Press « Arrêter une catégorie », pick it, then press « Arrêter la vente ».
2. Its products leave Shop+ at once. A buyer who is already paying can finish.
3. « Remettre en vente », on the same page, brings them back.

**One product.**

1. « Catalogue », its page, « Confirmer le stock », type 0, « Envoyer ». Shop+ still shows it, as sold out, and nobody can buy it.
2. **Is a parcel of it on the road?** If the buyer refuses it at the door, it goes back on sale by itself once it is home. So stop its whole category as well, until no parcel of this product is on the road. Then type 0 again, and only after that press « Remettre en vente ».
3. To sell it again, type the real count in the same place. If it must never be sold again: « Supprimer ce produit », on its page, once none of its orders is on the way.

Either way, orders already paid go on. Cancel the ones that must not leave: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 3, step 2.

## The rule book's list, case by case

The Execution Contract (section 5) lists the cases that need a guide. Boutik+ writes the guides for what is put right from Boutik+. A case marked Shop+ or Séra belongs to that app, and the line says what the founder's console shows of it.

| Case | Where it is put right |
| --- | --- |
| **Payments** | |
| provider returned unknown result | Shop+. The console shows the order on the « Incidents » page, under « À vérifier ». |
| duplicate provider webhook | Shop+. |
| provider outage after authorization | Shop+. The console shows the order on the « Incidents » page, under « À vérifier ». |
| payment completed but reservation commit failed | Shop+. A paid order that is not in your book: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 1. |
| reservation held but no payment exists | Nothing to do: a unit held for a buyer who does not pay goes back on sale by itself after fifteen minutes. |
| **Fulfillment, custody, delivery** | |
| supplier accepted but cannot fulfill | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 3. |
| package seal mismatch | Séra. |
| courier phone lost during custody | Séra. What you do on the console: [CLES.md](CLES.md), section 1. |
| courier app offline for hours holding a package | Séra. The console shows a rider's number: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 6. |
| customer drop code unavailable | Séra and Shop+. A code blocked after five wrong tries: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 6. |
| conflicting custody events | Séra. The console shows it on the « Incidents » page, under « Alertes Séra ». |
| evidence upload corrupted | [PHOTOS.md](PHOTOS.md), sections 1 and 2. |
| **Settlement** | |
| settlement eligibility emitted twice | Shop+. Boutik+ holds no money and pays nobody. |
| payout failed | Shop+. |
| supplier/reseller payout number changed mid-settlement | Shop+. |
| provider payout submitted but not reconciled | Shop+. |
| **Infrastructure, messages, security** | |
| R2 evidence unavailable | [PHOTOS.md](PHOTOS.md), section 3. |
| WhatsApp/SMS provider unavailable | Boutik+ sends no WhatsApp and no SMS. What is urgent shows on the console. |
| signing-key compromise | [CLES.md](CLES.md) holds every key and code. The only thing Boutik+ signs is the ring of the suppliers' phones, with a key its order service makes and keeps by itself. |
| large number of orders stuck in one state | [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 8. |
