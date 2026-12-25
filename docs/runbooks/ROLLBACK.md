# Rolling back Boutik+

This page says how to put a live part of Boutik+ back to how it was before a release, in plain words. Read it before you need it.

**The one rule first.** A rollback puts back the *code*, and with it the service's *keys* as they were in that version. It never puts back *data*: orders, custody records, accounts and photos stay as they are now. If a release wrote bad data, a rollback does not undo it.

---

## 1. The floor: how far back is allowed

Every live part has a **floor**: the oldest release that reads everything the service may have stored without misreading it. A record that release does not know is left untouched until the service moves forward again. The floors are written in `docs/runbooks/rollback-floors.json`, beside this page.

**Never below the floor. Only the founder raises it**, by changing that file in a reviewed change. The rollback run refuses any release below it.

| Live part | Floor | Why |
| --- | --- | --- |
| `offer-service` | offer-deploy, the release that can stop a category: the first release built from `e3f3c3b` or later | The first offer release that reads both the list of the categories you stopped and the place of a supplier's shop. |
| `media-service` | media-deploy, the release that closes the public address: the first release built from `e19640f` or later | The first media release that takes no upload at its public address: photographs, clips and small tiles enter only through the private doors. |
| `boutik-plus-web` (the founder console) | web-deploy 106 (`5f987ed`) | The console released with the services now live. |
| `boutik-plus-fournisseur` (the supplier page) | fournisseur-web-deploy 34 (`5f987ed`) | The supplier page released with the services now live. |

### What pauses at the offer floor

A rollback to the floor never breaks anything: if something broke, the floor would be wrong. Since the founder's card of 25 December 2026 (« Go, and raise the way-back limit »), the offer floor is the release that added « Arrêter les ventes » to « Paramètres » (ARRET-CATEGORIE-1, with LIEU-GARDE-1). It reads every record the service stores today: the « unsure » mark a lost code check leaves on an order, the list of the categories you stopped, and the place of each supplier's shop. Below it, every stopped category would be on sale again on Shop+, and saving a supplier's name or number would erase that shop's place. Three things pause at this floor:

- **Where a shop is.** The release at the floor has no door to write it: « Enregistrer le lieu » then says that nothing changed. The places already written stay, and each new course still carries them.
- **The phones that ring.** From the release that carries SONNERIE-1, the order service keeps, for each supplier who asked, the address at which their phone can be rung, and rings it when a new order waits for them. An older release knows none of this: **no phone rings**, even where the supplier's page still says « C'est en marche… », and « Me prévenir ici » answers that it did not work. Nothing else changes: the orders wait on the page, and « À relancer maintenant » shows you the ones to call about. The phones ring again once the service has moved forward, except where the code was changed or cut meanwhile. An older release does not erase an address either: do not press « Supprimer définitivement » on a supplier until the service has moved forward.
- **The suppliers' pages that stopped.** From the release that carries ECRAN-ARRETE-1, a supplier's page that stops tells the order service, and your console shows it until you press « J'ai vu ». An older release knows none of this: a page that stops there tells nobody, and the console says nothing of it. What was told before shows again once the service has moved forward. Here too, wait for that before you press « Supprimer définitivement »: an older release leaves the supplier's stopped page behind, and it would come back with only their number.

### What pauses at the media floor

- **Voice notes from an older Shop+.** From batch 23 the media service takes voice notes only through the private door Shop+ uses since its batch 22 release. A Shop+ rolled back below its batch 22 release would send them to the old public door, which no longer answers: the sale still goes through, but the rider gets no spoken directions. So Shop+ is never rolled back below its batch 22 release while this media release is live.
- **Riders' photographs from an older Séra.** From the media release that closes the public address, a rider's proof photograph reaches the media service only through Séra's delivery service, as Séra does since its release of 21 December 2026. A rider app older than that release, or a Séra delivery service rolled back below it, cannot store a proof photograph. So, once that media release is live, Séra's rider app and delivery service are never rolled back below their 21 December releases.
- **Since the founder's card of 21 December 2026** (« Go, and raise the photo floor »), the media floor is the release that closes the public address (PORTE-PUBLIQUE-FERMEE), so that the rollback run can never open that address again. It reads everything the media service stores today, so nothing else pauses at this floor. **Until a later media release is out, the media service has no older release to go back to:** the rollback run refuses every one. If this release misbehaves before then, the way back is forward: correct it on `main` with a reviewed change that keeps the address closed, let the checks go green, and release again.

### The console and the supplier page

Their floors stay where the founder set them in batch 22 (web-deploy 106 and fournisseur-web-deploy 34). A page rolled back to its floor, or an old tab left open across a release, behaves as below until it moves forward again. Reload the pages after each release.

- **Retiring an order that went through « prêt ».** From a console page older than batch 22 (an old tab still open, or the console rolled back to its floor), « Retirer cette commande » retires the order without erasing the photo taken at « prêt »: the photo then stays stored with nothing pointing to it. Reload the console after each release before you retire one, and do not retire orders that went through « prêt » from a console rolled back to its floor.
- **A lost parcel on an older supplier page.** A supplier page older than batch 23 hides an order Séra declared lost. It shows again once the page moves forward. Nothing is taken from him.
- **A lost parcel on an older console.** A console page older than batch 23 (an old tab still open, or a console rolled back below it) shows an order Séra declared lost under « En route », as if it were still on the road. Its « Retirer cette commande » then really retires it, from your screen and the supplier's. Lost marks start only once Shop+ is on batch 23, so this can only happen with an old console tab still open or a console rolled back below batch 23. Reload the console before you retire an « En route » order.
- **Photos from a page older than 21 December 2026.** Such a page still carries the old photo key and sends photos straight to the media service's public address. From that day's media release, that address takes no clip and no small tile; from the media release that closes that address, no photograph either. So such a page cannot add any photo: an old tab must be reloaded, and a console or supplier page rolled back below its 21 December release cannot add one until it moves forward again.
- **Where a shop is, with an older Séra.** A Séra delivery service older than the release that reads a shop's place (canon 3.44.0) takes the course and drops the place without a word: this console shows the place that left, and the rider's app tells the rider to ask Séra. So that Séra release goes out before this console, and Séra's delivery service is never rolled back below it while this console is live.
- **Where a shop is, from an older console.** A console older than LIEU-BOUTIQUE-1 (an old tab still open, or the console rolled back) creates the course without the shop's place: the rider's app then tells him to ask Séra. The place stays on your card. Reload the console before you create a course.
- **A cancel refused as unsure.** A console older than 21 December 2026 does not know the offer service's « unsure » answer: when the service refuses a cancel after « prêt » for that reason, such a console says « L'annulation n'a pas abouti. Réessayez. ». The order is untouched; check the course on Séra's console before you try again.
- **All new orders stopped.** The stop you press with « Arrêter les commandes » is kept by Shop+, not by the console. A console older than the release that adds this button says nothing of the stop and cannot end it: Shop+ takes no new order until the console moves forward again and you press « Reprendre les commandes ». So look at « Arrêter les ventes » before you roll the console back.
- **A phone that rings, with an older supplier page.** The order service goes on ringing the phones that asked, and a supplier page older than SONNERIE-1 does not know what to show: at a new order the phone stays silent or shows a line in the browser's own words, an iPhone can take its permission back, and « Me déconnecter » no longer stops the ring. On a phone two suppliers share, the orders of the one who left then go on ringing: give that one a new code ([CLES.md](CLES.md), section 1), and that phone falls silent for them at once. The rest comes right when the supplier next opens the page once it has moved forward. If their phone stays silent after that, they open « Aide » and press the button of « Savoir dès qu'une commande arrive ».
- **A page that stopped, from an older page.** A supplier page older than ECRAN-ARRETE-1 that stops tells nobody. A console older than it does not show the ones that were told: the order service keeps them until the console moves forward again.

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
- `media-service`: run **media-deploy** on `main`. It writes no key. Put each key again the way it was first set, only **after** media-deploy has run, except `MEDIA_WRITE_SECRET` and `MEDIA_WRITE_SECRET_NEXT`.
- `MEDIA_WRITE_SECRET` and `MEDIA_WRITE_SECRET_NEXT` are **never** put back: the photo service on `main` no longer reads them. If one came back with a version, delete it by hand once media-deploy has run on `main` (Cloudflare dashboard → Workers & Pages → `media-service` → Settings → Variables and Secrets → that key → delete).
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
