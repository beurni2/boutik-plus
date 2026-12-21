# Rolling back Boutik+

This page says how to put a live part of Boutik+ back to how it was before a release, in plain words. Read it before you need it.

**The one rule first.** A rollback puts back the *code*, and with it the service's *keys* as they were in that version. It never puts back *data*: orders, custody records, accounts and photos stay as they are now. If a release wrote bad data, a rollback does not undo it.

---

## 1. The floor: how far back is allowed

Every live part has a **floor**: the oldest release that reads everything the service may have stored without misreading it. A record that release does not know is left untouched until the service moves forward again. The floors are written in `docs/runbooks/rollback-floors.json`, beside this page.

**Never below the floor. Only the founder raises it**, by changing that file in a reviewed change. The rollback run refuses any release below it.

| Live part | Floor | Why |
| --- | --- | --- |
| `offer-service` | offer-deploy 62 (`e3d95cd`) | The oldest offer release that reads every product, order and supplier record the service may have stored. |
| `media-service` | media-deploy, batch 22: the first release built from `4db55aa`, which adds the private voice-note door | Below it, the door Shop+ uses to send voice notes is gone. |
| `boutik-plus-web` (the founder console) | web-deploy 106 (`5f987ed`) | The console released with the services now live. |
| `boutik-plus-fournisseur` (the supplier page) | fournisseur-web-deploy 34 (`5f987ed`) | The supplier page released with the services now live. |

### What pauses at the offer floor

A rollback to the floor never breaks anything: if something broke, the floor would be wrong. Some newer things **pause** until the service moves forward again:

- **Setting a unit aside.** A unit is set aside for an order only from a product on sale; at the floor, the older rule applies again.
- **Supplier numbers.** The console and the supplier page take a supplier's number from the order book; at the floor, they do not get it from there.
- **No photo, not on sale.** A product with no photo is kept off sale; at the floor, it is not held back.
- **Cancel after « prêt ».** « Annuler et rembourser » after « prêt », until the handover; at the floor, a cancel after « prêt » is refused again.
- **The supplier's pages.** Long lists come a page at a time; at the floor, they come in one piece.
- **Retiring an order that went through « prêt ».** Below batch 22, or from a console page older than batch 22 (an old tab still open), « Retirer cette commande » retires the order without erasing the photo taken at « prêt »: the photo then stays stored with nothing pointing to it. So after a rollback below batch 22, do not retire orders that went through « prêt » until the service moves forward again, and reload the console after each release before you retire one.
- **A parcel Séra declared lost.** Below batch 23, the offer service does not accept Shop+'s message that a parcel is lost, so Shop+ keeps it and sends it again once the service moves forward. Until then the supplier's order stays open, and the one-order limit counts it as open.
- **A lost parcel on an older supplier page.** A supplier page older than batch 23 hides an order Séra declared lost. It shows again once the page moves forward. Nothing is taken from him.
- **A lost parcel on an older console.** A console page older than batch 23 (an old tab still open, or a console rolled back below it) shows an order Séra declared lost under « En route », as if it were still on the road. Its « Retirer cette commande » then really retires it, from your screen and the supplier's. Lost marks start only once Shop+ is on batch 23, so this can only happen with an old console tab still open or a console rolled back below batch 23. Reload the console before you retire an « En route » order.
- **Admitting a supplier by name.** Below batch 23, the offer service refuses the console's « Créer le code » (the name with its one-time command number), and the console says the creation did not pass. Admit new suppliers again once the service moves forward.
- **The one-order limit.** Batch 23 stores a supplier's one place under a new name, and a release below it does not read that name. This only matters while the limit is switched on: it shipped switched off in batch 21 and has never been on.
- **A cancel after « prêt » when a rider's code got no answer.** From the release of 21 December 2026 (BOUTIK-REVUE-1), an order whose code check at the stall got no answer from Séra is marked « unsure », and « Annuler et rembourser » first asks Séra whether the rider took it. Below that release the mark is not read: the cancel goes through without asking, as before. The marks wait untouched and count again once the service moves forward. Until then, before you cancel an order after « prêt », check on Séra's console that no rider has it.
- **Photos go through the offer service.** From that release the console and the supplier page send every photo, clip and small tile through the offer service, which hands them to the media service's private door. Below it that road is gone: those pages cannot send a photo until the service moves forward. Orders, money and custody are not touched.
- **Messages an older release set aside.** That release puts back in the waiting line the messages to Shop+ an older release had set aside, and the « Incidents » room lists the messages still waiting after an hour. Below it, a refusal from Shop+ sets a message aside again, as before (the next release forward puts it back), and « Incidents » says the late messages could not be read.

### What pauses at the media floor

- **Voice notes from an older Shop+.** From batch 23 the media service takes voice notes only through the private door Shop+ uses since its batch 22 release. A Shop+ rolled back below its batch 22 release would send them to the old public door, which no longer answers: the sale still goes through, but the rider gets no spoken directions. So Shop+ is never rolled back below its batch 22 release while this media release is live.
- **How the last bin sweep ended.** Below batch 24, the media service no longer writes or shows how the last daily bin sweep ended. The outcome already stored waits untouched, and the live watch says « no sweep outcome yet » until the service moves forward again.
- **The two private photo doors.** From the release of 21 December 2026 (BOUTIK-REVUE-1), the media service takes the offer service's photos at one private door, and the photographs of Séra's riders, sent by Séra's delivery service, at another. Below that release neither door exists: no photo from the console or the supplier page can be stored, and Séra's riders cannot send their photographs. So while that release of the offer service, or Séra's release that sends riders' photographs this way, is live, the media service is not rolled back below it.
- **Uploads nothing has claimed.** From that release, an upload through the private door is marked until the record that names it claims it, and the hourly sweep sends one still unclaimed after 30 days to the hidden bin. Below it the marks are not read and nothing is swept: they wait untouched, and the sweep takes them up again once the service moves forward.
- **Clips and small tiles at the public address.** Below that release, the media service takes clips and small tiles at its public address again, as before.

### The two pages below the release of 21 December 2026

- A console or supplier page older than that release still carries the old photo key and sends photos straight to the media service's public address. From that release of the media service, that address takes no clip and no small tile, so such a page cannot add them until it moves forward again. Reload the pages after each release.

### A change to stored records ships in two releases, the reader first

When a release changes how the service stores something, it goes out in two releases. The first one only learns to **read** the new form. The second one starts to **write** it. That way the release before the change can still read everything, and the floor does not have to move.

## 2. A live service (Cloudflare Worker): `offer-service`, `media-service`

Cloudflare keeps the service's versions. A rollback points the service back at one of them. Nothing is rebuilt and nothing is uploaded.

### The run: Actions → rollback

1. On GitHub, open **Actions → rollback → Run workflow**, on the branch **main**.
2. Pick the **service**. Leave **rollback** unticked the first time. The run lists the releases, newest first. Each line shows its label (for example « offer-deploy 65 »), the **last version** of that release, which one is live, and which ones are below the floor. It also reads what runs live now, says « Live now: » with that release, and checks that the key reaches its one Cloudflare account: it prints « account found: yes », never the account itself, or it refuses and says why. Nothing changes. Run this look after every release, so a key that cannot roll back is found before it is needed.
3. Run it again with **rollback** ticked and **version** set to the last version of the release you want (copy it from the list). An empty version is refused.
4. You approve the run, like every release: it waits for you. The run checks your choice **before** it changes anything. It refuses, and changes nothing, when the version:
   - is not in the list Cloudflare gave;
   - is not a release (a hand upload or a restore run);
   - was built from code that is not on `main`;
   - is below the floor;
   - is the release already live;
   - is not the last version of its release (the run names the last one).

   It also refuses while a split release is live (two versions sharing the traffic), and when its key reaches more than one Cloudflare account.
5. After the switch it reads the service's health page for one minute and prints the live release before and after.

**The run reaches only the newest ten versions Cloudflare lists, about three releases; an older one is refused.**

One run per service at a time. A waiting run replaced by a newer one shows « cancelled »: start it again.

### The keys go back too

Each version of a service carries its own keys (its secrets). Going back to an older version would put back the key values that version had.

- If no key changed since that version, the switch just happens.
- If a key changed since, Cloudflare refuses the switch. **Nothing has changed**, and the run says so and stops.
- Only if you also tick **keys_go_back** (« Tick only if you accept that the keys go back to what that version had ») does the run switch anyway. Then every key goes back to the value it had in that version. The run names each key (the name only, never the value) in a yellow warning.

**Today's values come back only by moving forward again, never by putting a key on the rolled-back code.**

- `offer-service`: run **offer-deploy** on `main`. It writes `SERA_INTAKE_SECRET` and `VERIFIED_SUPPLIERS`. Any other key was set by hand: put it again the way it was first set, only **after** offer-deploy has run.
- `media-service`: run **media-deploy** on `main`. It writes no key. Put each key again the way it was first set, only **after** media-deploy has run.
- `RESTAURATION_CLE` is **never** put back. It lives for one rewind run only. If it is still on the service, the red step « Rewind key still on this service » says how to remove it.

Until that is done, whatever relies on a key that went back (another service, the console, a phone) can be refused.

### When Cloudflare refuses

Cloudflare will not roll back across a change to the service's stored objects (a Durable Object class added, renamed or deleted, or a migration), or to a version whose links to other parts (bindings) were since removed. Then there is no way back, only forward: undo the change on `main` (a revert, reviewed like any change), let the checks go green, and release again. Any other refusal is printed as its code only.

### Afterwards

The daily **live-watch** goes red while a service runs an older version than `main`. That is correct: it means a release is owed. It turns green again once the fix is released from `main`.

## 3. The founder console and the supplier page (Cloudflare Pages)

The same run, with the **service** set to `boutik-plus-web` (the console) or `boutik-plus-fournisseur` (the supplier page). The list is the page's production releases. The live one is the one Cloudflare serves now; if Cloudflare cannot say which one that is, the run refuses and changes nothing. The same checks as above apply: on `main`, at or above the floor, not the one already live.

A page holds no server keys, so there is no keys step. What its build baked in comes back with it: the addresses of the services it talks to and the canon version it was built with. After the switch, the run reads the page's `release.json` for one minute.

## 4. The supplier app (Expo « preview » channel)

Phones fetch the newest update published on the channel. To put an earlier one back: expo.dev → the project → **Updates** → branch **preview** → the earlier update → **Republish**. From a terminal the same is `eas update:republish --group <update group id>`. Phones take it the next time the app opens. An update that changed the app's native part cannot be republished over a newer native build.

---

*Why this page exists:* a release now goes out only from a commit whose checks passed, and only after the founder approves it. This page is the other half: how to go back when a release that passed still turns out wrong. The rollback run is approved by the founder like every release.
