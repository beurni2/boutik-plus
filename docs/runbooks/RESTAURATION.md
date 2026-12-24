# Bringing a Boutik+ book back to an earlier moment

This page says how to bring ONE object of the offer book of `offer-service` back to how it was at an earlier moment, in plain words. Read it before you need it.

- **Trigger:** a disaster damaged the offer book — a bad release wrote wrong data into it, or the book no longer holds together — and the damage cannot be fixed forward.
- **Owner:** the founder. Every run waits for his tap.
- **Version:** 2 — 2026-12-03 (RESTAURATION-TRACE-3).

**The one rule first.** A rewind is for a disaster that damaged a whole book. It is never a way to change one record, or to undo one thing that happened. « Ops never edits the ledger » still stands, for every single record. Each run is the founder's tap, and each run leaves its record twice: in the run on GitHub, and in the service's own log. The log writes one line for every call to the rewind door, with its answer. For a call that passed the key and every check, the line also says which book, which act, and the object's fingerprint (section 3, « Was this object rewound? »). Never the object's name, never the key.

---

## 1. What a rewind does — read this before every run

Cloudflare keeps 30 days of every stored book of a live service. A rewind brings ONE object of the offer book back to a moment in those 30 days.

**It forgets everything that one object wrote after the moment.** Every count, every mark, every date. That includes sales: a unit a buyer paid for after the moment, confirmed by the payment provider, is counted as still on the shelf. The paid order itself is not forgotten: it lives in the paid-order book, which is never rewound (below).

**One object at a time.** The other objects are not rewound with it. They still remember what happened after the moment, so the object you rewound and the others can disagree about the same offer. Check each one you rely on (step 5).

**One object per run, and that is the limit today.** A damage that touched many offers needs one run for each object, each approved by you. Once you approve it, a run takes one to three minutes: up to 90 seconds for its key to reach the service, up to 30 seconds for each call, up to 30 seconds to read the object after its restart. It is stopped at 10 minutes for the act and 20 minutes for the whole run. So count the objects to bring back before you start, not in the middle of the night.

### The offer book, and what a rewind brings back

**OFFER — the offers.** Each offer is three objects: the offer itself (named by its offer id), its product version (`pv:` and the product version id, which points to the offer), and one index for the whole service (`index`, which lists every offer). One more object holds the product categories you stopped (`arrets`).

A rewind of **one offer** brings back:

- its count of units as it was, with the marks of units sold and units put back on the shelf. A unit sold after the moment is counted as still there.
- stock holds that had been let go: they hold again, until their 15 minutes run out.
- it forgets a stock hold taken after the moment, while a buyer was paying. Her unit then shows as free and can be sold a second time.
- its older prices: a new buyer is shown the price of the moment. An order already paid keeps the price it was paid at.
- an older stock confirmation date, so the product can freeze again for want of a confirmation.
- it forgets an extension you granted after the moment, and every stock journal line written after it.
- **a product taken off sale because its supplier was cut off goes back on sale on Shop+**, while that supplier's own door stays shut.
- a product you deleted after the moment comes back as an entry, with its supplier. It is not shown again unless its `pv:` object is rewound too.

A rewind of **a product version** (`pv:` and its id) changes only where it points. Shop+'s read of the product, its stock holds, and the count of its sales and of units put back on the shelf all go through this link:

- a link deleted after the moment (the product was deleted, or its supplier erased) points again to its old offer. If that offer is gone, every road through the link still answers « not found ». If that offer was rewound too, its product is on sale on Shop+ again, but in no list unless `index` is rewound too.
- a link that moved to a new offer after the moment (the same product listed again after its old offer was deleted) points back to the old offer, which is gone. The new offer can then no longer be sold through the link: every road answers « not found », while the offer still shows in your lists.

A rewind of **`index`** forgets the offers created after the moment and brings back the rows of offers deleted after it (they are skipped, as their offer is gone). **An offer created after the moment leaves every list — Produits and the catalogue Shop+ reads — but stays on sale**, through its product version's link. And cutting its supplier off would no longer take it off sale, because the cut walks the index. So, before you rewind `index`:

1. in Produits, delete every offer created after the moment (« Supprimer ce produit »). A delete is refused while a buyer is paying for a unit: wait a quarter of an hour for the hold to run out, then try again;
2. rewind `index`;
3. create those offers again, if you still want them.

**Never rewind `index` while an offer created after the moment still exists.**

A rewind of **`arrets`** brings back the list of stopped categories as it was. A category you stopped after the moment is on sale again, and one you put back on sale after it is stopped again. You should never need it: one button on the console stops a category or puts it back on sale. No other rewind touches this list.

**The paid-order book is never rewound on this road.** It holds the paid orders, the supplier codes and the count behind the supplier numbers Boutik+ gives. Rewinding it would forget every paid order registered after the moment: Boutik+ would no longer know those orders, Shop+ would not send them again, and nobody could prepare them or refund them from Boutik+. It would also bring back as live an order a supplier refused, whose buyer Shop+ has already refunded; open again every code you cut, and every old code you replaced, since the moment; bring back every supplier you erased; forget every first code you gave since then; and give again a supplier number it already gave since then. The service refuses it: that is your choice (batch 9). You can open it later.

### So, after a rewind, before anyone works again

After a rewind of **one offer**, do again, on that offer, every change you made after the moment: its confirmation and its extension. Then confirm its stock again (« Confirmer le stock »). **When you type the count, take away by hand every parcel sold after the moment that still waits for the rider.** The rewound offer no longer holds the marks of those sales, so « Confirmer le stock » does not take them away for you, and the count sheet does not show them among the parcels waiting. Typed as they are, those units could be sold twice.

Then look at that count sheet again. If it says « Attention : il manque … pour un colis déjà payé », a parcel already paid for has no unit left: in **Commandes**, open that order and use « Annuler et rembourser ». And in **Produits**, check the offer's price: put back any price you changed after the moment.

If you cut a supplier off after the moment, their product is on sale again: take it off sale before anyone buys it. The console has no button that runs the cut again for a supplier who has no code: « Couper l'accès » shows only while a code is live, and « Terminer » only after a cut that could not finish. So delete the product in Produits (« Supprimer ce produit »). Never give that supplier a code and cut it again: for that moment, every product the earlier cut took off sale is on sale again.

---

## 2. Before you start

- You need the object's **exact name**:
  - one offer: its offer id, as the console shows it;
  - its product version: `pv:` then the product version id;
  - the offer index: `index`;
  - the categories you stopped: `arrets`.
- **Paste the name exactly as it is. Nothing trims it for you.** A space too many, or one wrong letter, names a different object — an empty one that never existed — and the run answers for that empty object instead. The name is hidden in the run's log.
- A moment is written in UTC, like `2026-11-20T10:00:00Z`, and must be within the last 30 days. Older than that, there is nothing to go back to.
- **When a bad release did the damage and you need both a rollback and a rewind,** go in this order: roll back the bad release first (ROLLBACK.md), so it stops writing into the book; then release the fix from main; only then rewind. While a rolled-back version is live, Cloudflare refuses every key change on `offer-service`, so a run can neither put its key on nor take it off (it stops with « The key could not be put »). Never release the bad version again just to get the key on.

---

## 3. Step by step

All three acts are the same workflow: on GitHub, **Actions → restauration → Run workflow**, on the branch **main**. Pick the **classe** (`OFFER`, the only book on this road), paste the **nom**, then pick the **action**. You approve the run (it waits for you, like every release).

The run starts only from main's newest commit, once ci passed on it. It does not wait for a red daily board to turn green again: a rewind is needed most then. The photo run (section 7) follows the same rule.

One run per service at a time. A waiting run replaced by a newer one shows « cancelled »: start it again.

**Never press « Re-run » on a restauration run: start a new one.** « Re-run » replays the same choices, so a `restaurer` run would rewind again to the same old bookmark. The run refuses a Re-run of `restaurer`.

### Step 1 — Look first (`regarder`). This changes no data.

Always the first run on the live service. Leave **marque** empty. Put the moment you want in **instant**.

`regarder` changes no data. Like every run, though, it puts its key on the service and takes it off, and each makes a new version of the service, which can restart the object: while a rewind is waiting (section 4, « Rewind still waiting »), a `regarder` run can make it happen.

The run prints two bookmarks — a bookmark is a long code like `0000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b` that names one moment of the object:

- `maintenant` — the object now. Write it down: it is how you come back to today.
- `aInstant` — the object at the moment you asked.

### Step 2 — Bring it back (`restaurer`)

Run again with **action** `restaurer` and paste the `aInstant` bookmark in **marque**. Leave **instant** empty.

The run first reads and prints the object's `maintenant` again (the way back if anything goes wrong), asks Cloudflare to bring the object back, prints `retour`, restarts the object, and prints its new `maintenant`.

**The service's answer to the restart is what confirms it.** The new `maintenant` is a second look, not proof: on a book being written to at that moment, the bookmark moves without the rewind having happened. If it still shows the bookmark from just before the rewind, the run goes red with « Rewind still waiting » (section 4).

`retour` is the object just before this rewind. The run also prints it as a notice: « to undo, run this again with action restaurer and marque … ». **Keep it.**

Anything the object wrote between this run's request and its restart is forgotten too — it is after the bookmark.

### Step 3 — Undo, if it was wrong

Run `restaurer` again with the `retour` bookmark from step 2 in **marque**. The object comes back to how it was just before the rewind. That too is a rewind: it forgets what the object wrote since that bookmark.

### Step 4 — Restart only (`redemarrer`)

Restarts the object without changing anything. Use it only if step 2 says the restart did not happen: a rewind that is set waits for the object's next start. Putting the key on and taking it off each make a new version of the service, and like a release a new version can restart the object — so a rewind that is set but waiting can happen at the run's own last step, when its key is taken off.

### Step 5 — Afterwards, every time

1. Redo what section 1 lists for the object you rewound.
2. Check the objects of that offer you did not rewind, in the two places that read them: **Produits**, which reads `index` (is the offer listed?), and **the product's page on Shop+**, which reads through its `pv:` link (does it open, at the right price?). Section 1 says how they can disagree.

### Was this object rewound?

Every run prints the object's **fingerprint** — `empreinte (this object's fingerprint)`, a code of 64 letters and digits made from the book and the name. The same name always gives the same fingerprint, and the name cannot be read back from it. Each run also writes, in its **Summary** on GitHub, its act, the fingerprint and the bookmarks it printed.

1. Run `regarder` on the name. It changes no data. Copy the fingerprint it prints.
2. On GitHub, **Actions → restauration**, open the Summary of each past `restaurer` run and look for that same fingerprint.
3. A run with that fingerprint set a rewind only if its Summary also has a `retour` line (`retour (the bookmark that undoes this restore)`). The fingerprint alone is not enough: a run refused before it acted and a run whose answer was lost leave the same Summary. Without a `retour` line, open that run's log:
   - it ended « Nothing was set »: nothing happened;
   - it ended « The rewind may be set » or « The rewind is set but no undo bookmark came back », or it was cut off before either: count the rewind as set, unless a later `restaurer` run went back to the `maintenant` this run printed first, and look with `regarder`.

A run's Summary is kept only as long as GitHub keeps the run (the repository's retention setting). So « found in no Summary » only covers that time.

---

## 4. What the run's red lines mean

- **« The name was refused »** or **« This is a Re-run of restaurer »:** the run stopped before any key existed. Nothing was touched.
- **« The Worker's address is not set »:** the repository secret `EXPO_PUBLIC_OFFER_BASE` is empty. Nothing was changed.
- **« The key could not be put »:** nothing was changed. If a rollback is live, release the fix from main first (section 2), then start a new run.
- **« The door still answers 401 » after 90 seconds:** the door never opened to this run's key. Either the key never reached the service, or the live service is a release from before the door — it answers 401 to every `/ops` path it does not know: then release it from main first. Nothing was changed.
- **« The Worker did not answer »:** nothing answered at the service's address for 90 seconds. Nothing was changed.
- **« The look was refused »** (a 400: `champ_invalide`, `champ_inconnu` or `corps_invalide`, then the field): the service refused the request, for example a moment older than 30 days or more than a minute ahead, or a bookmark given with `regarder`. Nothing was changed. When it says « to the look that ends the wait », the first look of the run had any answer but 200 (for example a 503 while the object is busy): the run stopped there, before naming the object or asking anything. Start a new run.
- **« Nothing was set »:** the rewind was not asked, or was refused before it was set — the look just before gave no bookmark, the door refused the request (any 4xx), Cloudflare refused it (501 `restauration_indisponible`, for example a bookmark this object does not know), or the service has no such book (503 `classe_indisponible`). Nothing was rewound.
- **« The rewind may be set »:** any other answer, or no answer at all. The answer may have been lost after the rewind was set. The run printed the object's `maintenant` of just before: to cancel, run `restaurer` with that bookmark. That cancel is itself a rewind: it forgets what the object wrote since that bookmark.
- **« The rewind is set but no undo bookmark came back »:** the object was not restarted. The rewind happens at the object's next start, and taking this run's key off at its end can be that start. To cancel, run `restaurer` with the `maintenant` the run printed first — that too is a rewind.
- **« The rewind is set but the book did not restart »:** it happens at the object's next start, and taking this run's key off at its end can be that start. To make it happen now, run `redemarrer`. To cancel it, run `restaurer` with the `retour` the run printed — that too is a rewind.
- **« The book restarted but could not be read »:** run `regarder` to read it. To undo the rewind, run `restaurer` with the `retour` the run printed.
- **« Rewind still waiting »:** the service said it restarted the object, but the look after it still shows the bookmark from just before the rewind. The rewind happens at the object's next start, and taking this run's key off at its end can be that start. To make it happen now, run `redemarrer`. To cancel it, run `restaurer` with the `retour` the run printed — that too is a rewind.
- **« redemarrer answered 503 »** (in « The rewind is set but the book did not restart », which prints only the code) or **« redemarrer answered 503 redemarrage_non_confirme »** (in « The restart was refused »): the service could not confirm that the object restarted. A rewind that is set happens at the object's next start, whatever causes it; run `regarder` to see whether its bookmark has moved.
- **« No fingerprint »** (a warning, not red): the live service is a release from before fingerprints. The act goes on, but this run cannot be found by its fingerprint later.
- **On a test machine, 501 is the ONLY answer to `restaurer` and to a moment:** Cloudflare's rewind does not exist off its own servers, so a local run can look but never rewind.

---

## 5. The key, and the service's versions

Each run makes its own key, puts it on `offer-service`, uses it, and **always takes it off at the end**. Nobody ever sees it, and no key is kept between runs. If the last step cannot prove the key is gone, the run goes red and tells you to remove `RESTAURATION_CLE` by hand: Cloudflare dashboard → Workers & Pages → `offer-service` → Settings → Variables and Secrets → `RESTAURATION_CLE` → delete.

If a run is ever cut off between putting the key and taking it off, you may run `regarder` once to take it off — but only if that run gets past the guard and the name check and its last step says « RESTAURATION_CLE: taken off the Worker », and **never while a rolled-back version is live**. Otherwise remove it by hand as above.

While a rolled-back version is live, Cloudflare refuses every key change on `offer-service`: a run can neither put its key on nor take it off. **A key left on a rolled-back version is removed by hand** in the dashboard, as above.

**Every release and every rollback checks for a left-behind key.** The releases of `offer-service` and `media-service`, and every « rollback » run (the list-only ones too), end with a step that reads the key names of the versions that are live — names only, never a value. If `RESTAURATION_CLE` is among them, the run goes red with « Rewind key still on this service ». That step never removes it, because a rewind run may be going at that moment: if none is, remove it by hand as above. If Cloudflare does not give the list, the run says « Rewind key not checked »: look by hand.

Putting the key on and taking it off each make a new version of the service, so **every run adds two versions** to the list the « rollback » workflow shows. For any rollback after a run (ROLLBACK.md), **paste a version id from that list** instead of leaving **version** empty: « the version before the current one » is the version that still holds the run's key — the same code, with the key back. If you ever land on it by mistake, remove `RESTAURATION_CLE` by hand as above.

---

## 6. The practice run

« A backup never restored in a drill does not count. » The practice run on a copy is done once, in the platform repository: its page `docs/runbooks/RESTAURATION.md` and its workflow `restauration-exercice`. It covers Boutik+ too, and it is never done on the live `offer-service`. On the live service, the safe first step is always `regarder`.

---

*Why this page exists:* the Execution Contract asks for a way back for every stored book (§7.4 « point-in-time recovery · … · Durable Object recovery »). The rollback page puts back code; this page puts back data — one object, one moment, by the founder's own hand.

---

## 7. Photos — the hidden bin of `media-service`

This section says how to look into the hidden photo bin, and how to bring product photos back from it, in plain words.

- **Trigger:** a disaster made you rewind the offer book, and the photos of that moment must come back with it.
- **Owner:** the founder. Every run waits for his tap.
- **Version:** 1 — 2026-11-28 (CORBEILLE-PHOTO-1).

### What goes in the bin, and for how long

- A product photo that is taken down or replaced is not erased at once. It goes to a hidden bin in the same private storage, with its small tile picture. Today two actions take photos down: « Supprimer ce produit » in Produits, and « Oui, tout effacer » when you erase a supplier. **Erasing a supplier sends every photo of that supplier to the bin too**, where it waits 30 days like any other.
- **No screen, no link and no address can open the bin.** A photo taken down stops showing exactly as before. Only the workflow below can look into the bin.
- A photo waits there **30 days**. Then the service's sweep (every hour, at 17 minutes past) erases it for good.
- Each sweep reads at most 10,000 bin entries. Past that, older copies are erased by the next sweeps, and that sweep's « corbeille » line in the service's log says `"complet":false`.
- **Voice notes and product videos are never kept.** A product video that is taken down is erased for good at once, as before.
- A photo that comes back can never be given a new small tile picture. It keeps the one it had, if it had one.

### A photo that must not wait 30 days

Some photos must not be kept: one that shows a face or a phone number, or the photos of a supplier who asked to be forgotten. Erase them from the bin by hand: Cloudflare dashboard → R2 → `beurni-boutik-product-media` → Objects → the folder `corbeille/` → each photo's own key after `corbeille/` (it looks like `corbeille/media/00000000-0000-4000-8000-000000000000`), and its small picture (the same key ending in `~t`) → Delete. A photo erased by hand can never come back.

### Before you start

- **`regarder` first is always safe.** It only counts. It changes no data.
- **To undo a disaster that touched the offer book, rewind the offer book first** (sections 1 to 5). Then bring the photos back with `ramener` and **the same moment** as `depuis`.
- **Before `ramener`, erase by hand from the bin every photo that must never come back:** one that shows a face or a phone number, or the photos of a supplier who asked to be forgotten. The way is in « A photo that must not wait 30 days » above.
- A moment is written in UTC, like `2026-11-20T10:00:00Z`, and must be within the last 30 days. The bin keeps nothing older.

### Step by step

On GitHub, **Actions → restauration-photo → Run workflow**, on the branch **main**. Pick the **action**. You approve the run (it waits for you, like every release). **Never press « Re-run »: start a new run.** The run refuses a Re-run of `ramener`.

**Step 1 — Look first (`regarder`).** Leave **depuis** empty. The run prints how many photos and small pictures wait in the bin, and when the oldest and the newest were put there. If it says « The count is not complete », the bin holds more than one look reads (10,000 entries): the numbers are the least it holds.

**Step 2 — Bring back (`ramener`).** Put the moment in **depuis**. The run brings back, page by page, every photo put in the bin at or after that moment, with its small picture. It prints how many came back, and how many were left in the bin.

- **It brings back every photo taken down since that moment, not only the ones the offer book's rewind brought back: the photos of every product deleted and of every supplier erased since then.** A photo whose product is not back in the offer book cannot be taken down again from any screen. So use `ramener` only when the offer book's rewind brought back every product deleted since that moment.
- **It never overwrites a live photo.** If something is already at a photo's place, that photo stays in the bin and is counted as « left in the bin ».
- A small picture whose place is already taken stays in the bin, until the sweep erases it.
- A small picture is only ever brought back with its photo. If its photo is no longer in the bin, `regarder` still counts it, but `ramener` never brings it back alone.
- **A replaced photo comes back as its file only.** The offer book decides which photo a product shows. After the offer book's rewind, the product points to its old photo again, and that photo is back.
- Each call brings back at most 4 photos, so one run of 250 calls brings back up to 1,000 photos with their small pictures. If more wait, the run goes red with « More photos wait in the bin ». A new run with the same `depuis` starts again from the beginning. The photos already brought back have left the bin and older ones are passed over, so it reaches further and never brings a photo back twice.

### What the run's red lines mean

- **« This is a Re-run of ramener »:** the run stopped before any key existed. Nothing was touched.
- **« The Worker's address is not set »:** the repository secret `EXPO_PUBLIC_MEDIA_BASE` is empty. Nothing was changed.
- **« The key could not be put »:** nothing was changed. If a rollback of `media-service` is live, release the fix from main first, then start a new run.
- **« The door still answers 401 » after 90 seconds:** either the key never reached the service, or the live service is a release from before the bin, which answers 401 to every POST it does not know: release it from main first. Nothing was changed.
- **« The Worker did not answer »:** nothing answered at the service's address for 90 seconds. Nothing was changed.
- **« The look was refused »** or **« ramener stopped »** (a 400: `champ_invalide`, `champ_inconnu` or `corps_invalide`, then the field): the service refused the request, for example a `depuis` older than 30 days, more than a minute ahead, or given with `regarder`. « ramener stopped » also says how many photos came back before it. A new run with the same `depuis` starts again from the beginning. The photos already brought back have left the bin and older ones are passed over, so it reaches further and never brings a photo back twice.
- **« The answer could not be read »:** the service answered something the run does not understand. Start a new run with the same `depuis`.

### The key, and the service's versions

The fingerprint of section 3 does not apply here: a photo run names no object, it only counts and brings back.

The same rules as section 5, on `media-service`. Each run makes its own key, puts it on `media-service`, uses it, and **always takes it off at the end**. If the last step cannot prove the key is gone, remove `RESTAURATION_CLE` by hand: Cloudflare dashboard → Workers & Pages → `media-service` → Settings → Variables and Secrets → `RESTAURATION_CLE` → delete.

While a rolled-back version of `media-service` is live, Cloudflare refuses every key change: a run can neither put its key on nor take it off, and a key left on a rolled-back version is removed by hand, as above.

Every run adds two versions to the list the « rollback » workflow shows. For a rollback of `media-service` after a run, **paste a version id from that list**: « the version before the current one » is the version that still holds the run's key. If you ever land on it, remove `RESTAURATION_CLE` by hand as above. **Never put `RESTAURATION_CLE` back by hand**, even when the rollback says to put a key of `media-service` again by hand: this key only ever lives for one run.

A rollback to a release from before the bin erases nothing from the bin until a newer release is back. While such a release is live, a photo taken down is erased for good, as before the bin.

---

## 8. When Séra's books were brought back

If Séra brought one of its books back to an earlier moment, Séra may no longer hold what Shop+ sent it for an order. On that order's card in **Commandes**, tap « Renvoyer à Séra » (it needs your key C). Shop+ decides what goes again, and never sends an order twice. If it says « Pas de réponse », tap « Réessayer »: it is the same request, so it still cannot go twice.
