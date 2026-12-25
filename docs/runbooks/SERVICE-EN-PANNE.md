# When a page or a service does not answer

This page says what to do when a part of Boutik+ is down, step by step, in plain words. Read it before you need it.

- **Trigger:** the console or the supplier's page does not open; a screen says it cannot read; a supplier's page stopped; the daily watch is red; Boutik+ and Shop+ or Séra do not hear each other.
- **Owner:** the founder. A rollback, a release and a key wait for his tap.
- **Version:** 3 — 2026-12-25 (ECRAN-ARRETE-1).

**The rule first.** Paid orders are not lost when something is down. Shop+ keeps each paid order and sends it again by itself, and Boutik+ does the same with its own messages. So do not cancel orders, do not list products again, and do not change a key just to see if it helps. Find the part that is down, put it right, and the rest moves again.

**Do this today, before anything breaks:** write the phone number of every rider and every supplier in your own phone. When the console is down, that is the only place where you still have them.

Boutik+ is four parts: two pages, the console (`boutik-plus-web`) and the supplier's page (`boutik-plus-fournisseur`), and two services, `offer-service` (products, orders, suppliers) and `media-service` (photos).

---

## 1. Which part is down?

1. On GitHub, open the `boutik-plus` repository, **Actions → live-watch → Run workflow → Run workflow**. It changes nothing and needs no approval. After a minute it has asked all four parts. Open the run, then its job **watch**: each part has its own step there, and the last line of that step starts with its name: `offer`, `media`, `console-page`, `supplier-page`. Section 4 says what each red line means.
2. Look at **https://www.cloudflarestatus.com**. All four parts run at Cloudflare. If Cloudflare says Workers, Pages, Durable Objects or R2 are down, wait: there is nothing to repair on our side.
3. On the console, « Paramètres », « État des services », press « Actualiser les lectures ». « A répondu à… » means the service answers, even when it refuses the key. « Pas de réponse claire… » means it does not, or not from where you are.

| What you see | Which part | Go to |
| --- | --- | --- |
| The console or the supplier's page stays white, or shows a Cloudflare error | That page | Section 2 |
| « La liste n'est pas arrivée. » in « Commandes » or in « Vue d'ensemble », or « Impossible de joindre le service. Réessayez. » on the supplier's page | `offer-service` | Section 3 |
| Everything works except the photos | `media-service` | [PHOTOS.md](PHOTOS.md), section 3 |
| Only « Livraisons » does not answer: « Le tableau Séra ne répond pas. Réessayez. » or « La liste n'est pas arrivée. » | Séra | The `sera` repository: its watch, **Actions → live-watch**, and its guide `docs/runbooks/ROLLBACK.md` |
| Only « Revendeuses » and « Finances » do not answer | Shop+ | The `shop-plus` repository: its watch, **Actions → service-canon-drift**, and its guide `docs/runbooks/ROLLBACK.md` |
| « On ne sait pas si les commandes sont arrêtées… », on the page « Arrêter les ventes » | Shop+: it does not answer, or it was rolled back below the release that brought this stop | Press « Réessayer ». If it stays, the row above. **Shop+ rolled back that far takes new orders again**, whatever you had pressed |
| « Les commandes sont arrêtées dans les réglages de Shop+… », on the same page | Nothing is down: `CHECKOUT_KILL` is set on Shop+'s service | To let the orders start again: in Cloudflare, **Workers & Pages** → `storefront-service` → **Settings** → **Variables and Secrets** → **Edit** → the **X** beside `CHECKOUT_KILL` → **Deploy**. Then open this page again: if it says « Commandes arrêtées… », press « Reprendre les commandes » |
| Only the fund does not answer, in « Finances »: « Le registre ne répond pas — réessayez dans un moment. » | The fund's service, `protection-service` | The `platform` repository: its watch, **Actions → live-watch**, and its guide `docs/runbooks/ROLLBACK.md` |
| Everything answers, but orders do not pass from one app to the other | The road between them | Section 5 |

---

## 2. The console or the supplier's page does not open

1. Try another network, then another phone or computer. If it opens there, it is the network or the device.
2. « L'écran s'est arrêté »: press « Recharger ». What was already sent is kept.
3. « La page d'un fournisseur s'est arrêtée. », or « Les pages de… » and how many suppliers, above the pages of the console: they saw the screen of step 2.
   - « Voir dans Incidents », then « Pages de fournisseurs arrêtées »: who, when and how many times. Call them: their orders wait, and what they had already sent is kept.
   - Their page works again: press « J'ai vu ». It only clears the line.
   - It stops each time: ask them to open it on another phone, with their code. Copy the line « Pour la personne qui répare Boutik+ : … » for whoever repairs it: it names no person and no order.
   - Several suppliers the same day: it is the page, not their phones. If a release came just before, step 5.
   - A phone with no network at that moment tells nobody. So no line does not prove that every page works: a supplier who does not answer, you call.
4. « Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page. »: press « Recharger la page ». This is normal just after a release.
5. It began right after a release: go back to the release before, [ROLLBACK.md](ROLLBACK.md), section 3.
6. While **the supplier's page** is down, suppliers see nothing. Open « Commandes » on the console and call the ones with an order to accept or to prepare. They can prepare the parcel now and send its photo later.
7. While **the console** is down, you see no alert at all, and a rider's SOS shows only there. Call every rider on the road at once, from your own phone, and tell them to call you directly until it is back.

---

## 3. A service does not answer

While `offer-service` is down, the console and the supplier's page cannot read the orders. Buyers can still pay on Shop+, but those orders are not checked against the count: step 3 of section 6 looks at them. While `media-service` is down, no photo can be sent or seen.

1. **It began right after a release:** go back to the release before, [ROLLBACK.md](ROLLBACK.md), section 2. This is the fastest way out. If the run says that Cloudflare refuses, there is no way back, only forward: the change is undone on `main`, the checks go green, and you release again.
2. **Cloudflare says it is down:** wait. Nothing to do on our side.
3. **Neither of the two:** read the service's own log. In Cloudflare: **Workers & Pages** → the service → **Observability**. It keeps seven days. Each line names a `route`, a `status` and, when it broke, an `error`. A status of 500 or more is the service breaking. Copy a few of those lines: whoever repairs it needs them. They hold no name and no phone number.
4. The repair goes the normal way: a reviewed change, the checks green, a release on your tap.
5. The service answers, but what it says is wrong or missing: do not touch anything, and read [RESTAURATION.md](RESTAURATION.md) before you act.

When it answers again, everything that waited goes out by itself, at most an hour later. Then do section 6.

---

## 4. The daily watch is red

The watch runs three times a day, at 05:30, 11:30 and 17:30 in Ouagadougou. Red does not always mean broken.

| The line says | It means | Do this |
| --- | --- | --- |
| `/health answered` and a number | That service does not answer. `000` means nobody answered at all. | Section 3 |
| `/release.json answered` and a number | That page does not answer. | Section 2 |
| `main has changed what this service is built from since the live release — a deploy is owed` | Nothing is broken. The live part is older than the approved code: a release is waiting, or you rolled back on purpose. | Release it when you are ready |
| `the live service names no release (built outside the pipeline)` | Someone put it live by hand. If it was not you, treat it as a stolen key: [CLES.md](CLES.md), section 4. | Release it again from `main` |
| `its address is not configured, so nobody can say what runs live` | The watch does not know where to look: a setting is missing on GitHub. | Put back `EXPO_PUBLIC_OFFER_BASE` or `EXPO_PUBLIC_MEDIA_BASE` in the repository's secrets |
| `the photo-bin sweep outcome cannot be read` | The photo service answers, but its store does not. | [PHOTOS.md](PHOTOS.md), section 3 |
| `the photo bin was last swept`, `the last photo-bin sweep stopped` or `the last photo-bin sweep failed` | Erased photos wait longer than 30 days in the hidden bin. Not urgent, but they must go. | Read the log of `media-service`, as in section 3 |

The first step of the job says when the checks and the watch last **passed**. If that was more than a day ago, open the last runs in **Actions**. Runs in red: read them, this section says what they mean. No run at all: GitHub did not start them, so run the watch by hand.

---

## 5. Boutik+ does not hear Shop+ or Séra, or they do not hear Boutik+

Every part answers, and still nothing passes from one app to the other. Two causes only: the other side is down, or a key is no longer the same on both sides.

| What you see | Which road |
| --- | --- |
| Orders paid at Shop+ are still not in your book after one hour | Shop+ to `offer-service`, key `FULFILLMENT_WRITE_SECRET` |
| « Messages en retard » says that Shop+ has not received something | `offer-service` to Shop+, key `PROGRESS_WRITE_SECRET` |
| « Messages en retard » says that Séra has not received something | `offer-service` to Séra, key `SERA_INTAKE_SECRET` |
| Shops on Shop+ look empty, while « Catalogue » says « En ligne » | Shop+ to `offer-service`, key `SUPPLY_READ_SECRET` |

« Messages en retard » is on the « Incidents » page of the menu.

1. Is the other side down? Look at its own watch on GitHub: `shop-plus`, **Actions → service-canon-drift**, or `sera`, **Actions → live-watch**.
2. Was one of the two released or rolled back just before? A rollback puts back the keys of that day: [ROLLBACK.md](ROLLBACK.md), "The keys go back too".
3. Was a key changed just before? Then the two sides hold two different values: [CLES.md](CLES.md), section 5, puts the same one on both sides. For the key with Séra, section 6.
4. Not sure? Open the log of `offer-service` (section 3).
   - What it could not deliver is a line `outbox_undelivered`. Its `outbox` says to whom: `storefront` is Shop+, `sera` is Séra. A `status` of 401 or 403 means that the key is refused. `no_answer` means that the other side did not answer. `not_configured` means that a setting is missing on `offer-service`.
   - For the first and the last road, lines with a `status` of 401 on `/fulfillment/order-confirmed` or `/supply-projections` mean that Shop+ knocks with the wrong key.
5. Once it is right, what waited passes by itself, at most an hour later. Nobody types an order again by hand.

---

## 6. Afterwards, every time

1. Run the watch again (section 1): four lines, all `OK`.
2. On the « Incidents » page, « Messages en retard » says « Aucun message en retard. », and nothing new is under « À vérifier ».
3. If `offer-service` was down, or Shop+ knocked with the wrong key: open « Commandes », « À accepter ». For each order paid during that time, ask the supplier if the article is really there. If it is not: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 3.
4. Call the suppliers whose orders waited longest.
5. Write it down in `JOURNAL.md`: what was seen, what it was, what put it right. Never a name, a phone number or a key: the repository is public.
