# Keys and codes: when one is lost, known, or must change

This page says which keys and codes Boutik+ uses, and how to change one, step by step, in plain words. Read it before you need it.

- **Trigger:** someone may know a key or a code; a phone or a computer that held one is lost, stolen or given away; a reseller forgot their password; two services no longer hold the same key; a key must change.
- **Owner:** the founder. Only he makes a key, types it, or deletes it.
- **Version:** 3 — 2026-12-24 (SONNERIE-1).

**Rules first.**

- A key is never written in a message, a file, a picture or a page of GitHub. This page gives the names of the keys, never their values. Nobody who asks you for a key needs it, not even to help you.
- A new key is at least 32 letters and digits, with no space, made by a password manager, and never used before. On Boutik+, a founder's key shorter than 32 characters opens nothing.
- A **code** (a supplier's, a rider's, a reseller's) is short and given by voice. A **key** is long and is yours, or belongs to a service.
- Boutik+ signs one thing: the ring of the suppliers' phones. Its order service makes that key by itself and shows it nowhere, so there is nothing for you to set, to read or to lose.

The words between « » are the exact words on the console.

---

## 1. Someone may know a code, or somebody lost their phone

**A supplier.** Open « Fournisseurs », their name, « Changer son code », then « Oui, un nouveau code ». The old code stops at once, and the phones it opened no longer ring for new orders. Give the new one by voice: they type it on the phone they keep, and press « Me prévenir ici » there. Their orders and products do not change.

**A supplier you no longer trust.** « Couper l'accès », then « Oui, couper l'accès »: their page closes and their products leave the sale. Orders already paid are not cancelled: look at them in « Commandes ». « Redonner un code » opens it again.

**A rider.** Open « Livraisons », « Coursiers », their name, « Donner un nouveau code ». The old code stops at once.

If the console says « Ce coursier a encore une course ou un colis. Son code ne peut pas changer avant la fin. », the rider can still finish without their phone:

1. Press « Voir le code » and give it to them by voice. They open the Séra app on another phone with it: the course and the parcel are there.
2. As soon as the course is finished, press « Donner un nouveau code ». Do not wait: until then the lost phone still opens their work.
3. If they cannot finish it: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 5 if the parcel is still at the supplier's, section 6 if they have it.

**A reseller.** Their password is theirs: you never see it and never ask for it.

1. They sign in to Shop+ on a phone they trust, and change their password in their profile. The new one signs out every other phone.
2. If they cannot do it at once, close the door for them: « Revendeuses », their name, « Couper l'accès ». Their shop closes too, and their links stop selling.
3. When they are ready: « Rouvrir l'accès », then « Oui, rouvrir l'accès ». They change their password straight after.

**A reseller who forgot their password.**

1. « Revendeuses », their name. Under « Mot de passe oublié », press « Créer un code », then « Oui, créer le code ».
2. **You call them**, at the number on that page, and you read the code to them. Never read it to somebody who calls you, and never to another number, whatever the reason they give: with the code and the email, anybody opens that account.
3. In the Shop+ app, on the sign-in screen, they press "Mot de passe oublié ?". They type their email (it is under the code on your screen), the code, and a new password of 8 characters or more.

The code works once, for 24 hours, and a new one replaces it. Their shop, their sales and their access do not change: an access you cut stays cut. Every other phone is signed out when they use it, not before.

**A reseller whose phone was stolen, and who does not remember their password.** Whoever holds that phone answers that number: do not make a code yet.

1. At once: « Revendeuses », their name, « Couper l'accès », then « Oui, couper l'accès ». Their shop closes too, and their links stop selling.
2. They get their own number back on a new SIM card. Only then, the three steps above.
3. « Rouvrir l'accès », then « Oui, rouvrir l'accès ».

If they never get that number back, keep the access cut: they sign up again in the Shop+ app, with another email.

---

## 2. Your own phone or computer is lost

It held the keys of the console. Act as if somebody has read them all.

1. From another device, change your passwords for your e-mail, GitHub, Cloudflare, Expo and the payment company, and sign out every other device in each of them.
2. Change these five keys, from the top. For the three first, the way is section 5, "It may be known". For the two last, section 6, "It may be known".

| The key, and where you type it on the console | The service that checks it | Its name there |
| --- | --- | --- |
| « Votre clé d'opérateur », the first one the console asks for | Boutik+ `offer-service` | `FULFILLMENT_OPS_SECRET` |
| « Clé Shop+ », in « Revendeuses » | Shop+ `storefront-service` | `CHECKOUT_OPS_SECRET` |
| « Clé des photos », in « Paramètres », « Accès et sécurité » | Boutik+ `media-service` | `MEDIA_REVOKE_SECRET` |
| « Votre clé Séra », in « Livraisons » | Séra `logistics-service` | `SERA_OPS_SECRET` |
| « Clé du fonds », in « Finances », « Fonds » | Platform `protection-service` | `PROTECTION_OPS_SECRET` |

3. If GitHub holds a copy of your operator key (`boutik-plus`, **Settings → Environments → production**, `LIVE_CHECK_OPS_KEY`), put the new value there too, or delete it.
4. These keys also showed codes. Change them too:
   - every supplier's and every rider's code (section 1);
   - in « Revendeuses », each one marked « Code déjà donné, pas encore utilisé »: « Donner un nouveau code », then « Oui, un nouveau code »;
   - in « Revendeuses », every reseller: « Créer un code », then « Oui, créer le code », and give it to nobody. With your Shop+ key, a stranger can make a code that opens their account for 24 hours: yours replaces it. Do it after you changed that key.
5. Type the new keys on the device you use now, each one where the table says.

**You only give the device away, or lend it.** Before it leaves your hands, make the console forget the keys: « Paramètres », « Accès et sécurité », « Oublier la clé sur cet appareil ». Start from the bottom of the page and finish with your operator key, because that one closes the console. The keys do not change.

---

## 3. The keys between the services

Each key has one side that **sends** it and one side that **checks** it. When the two sides hold different values, every call is refused and tried again later: nothing is lost, but nothing passes.

| Key | Sent by | Checked by | When the two differ |
| --- | --- | --- | --- |
| `FULFILLMENT_WRITE_SECRET` | Shop+ `storefront-service` | `offer-service` | Paid orders do not come into your book, nor the news that one is delivered, refused or lost. Shop+ cannot set a unit aside for a buyer. |
| `SUPPLY_READ_SECRET` | Shop+ `storefront-service` | `offer-service` | Shops on Shop+ look empty |
| `PROGRESS_WRITE_SECRET` | `offer-service` | Shop+ `storefront-service` | Shop+ does not learn that an order was accepted, is ready, was refused or was cancelled: see « Messages en retard », on the « Incidents » page |
| `SERA_INTAKE_SECRET` | `offer-service` | Séra `logistics-service`, under the name `SERA_INTAKE_BOUTIK_SECRET` | Séra does not learn that a parcel is ready |

The first three are set by hand on both sides. The last one goes through GitHub on both sides.

**Never put back:** `MEDIA_WRITE_SECRET`, `OFFER_WRITE_SECRET` and their `_NEXT`. Nothing reads them any more. `RESTAURATION_CLE` lives for one run only: that run makes it and deletes it.

---

## 4. The keys that release

These keys are on GitHub only. They can put a new version live, so a stranger who holds one can do the same.

| Key | Repositories that hold it | Environment |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | `boutik-plus`, `shop-plus`, `sera`, `platform` | `production` |
| `CLOUDFLARE_PAGES_TOKEN` | `shop-plus` | `publication` |
| `EXPO_TOKEN` | `boutik-plus`, `shop-plus`, `sera` | `publication` |

Two more only read: `CLOUDFLARE_LOGS_TOKEN` (`platform`, `log-check`) and `PLATFORM_CONTRACTS_READ_TOKEN` (the four repositories above).

If one may be known:

1. **Cloudflare:** **My Profile → API Tokens**, the three dots beside the token, **Roll**, **Confirm**. The old value stops at once.
2. **Expo:** delete the token in your account's access tokens, and make a new one.
3. **GitHub:** put the new value in every repository that holds it: **Settings → Environments**, then the environment of the table.
4. Look at what was put live since it was lost. In Cloudflare: **Workers & Pages**, each service and each page, **Deployments**. Compare the times with your own releases in **Actions**. The daily watch is not enough here: it only repeats what the live version says about itself.
5. You find one that is not yours: release `main` again at once, then change every key that this service holds (sections 5 and 6).

---

## 5. Change a key by hand

**Where.** Cloudflare: **Workers & Pages** → the service → **Settings** → **Variables and Secrets**.

- **Add a key:** **Add**, type **Secret**, its name, its value, then **Deploy**.
- **Change a key:** **Edit**, the new value, then **Deploy**.
- **Delete a key:** **Edit**, the **X** beside it, then **Deploy**.

Cloudflare never shows a value again: keep the new one in your password manager before you press **Deploy**. While an older version of a service is live after a rollback, Cloudflare refuses these changes: release `main` first.

**No hurry: with no gap.** The side that checks accepts two values during the change: the key, and the same name ending in `_NEXT`.

1. On the side that **checks**, add the name ending in `_NEXT` with the new value. For example `FULFILLMENT_WRITE_SECRET_NEXT` on `offer-service`.
2. Move the side that **sends** to the new value. For a key between services: change it on the other service. For a key of yours: type the new one on the console, on every device you use.
3. On the side that **checks**, change the key itself to the new value.
4. Delete the name ending in `_NEXT`. Each release of a service says if one was forgotten.

**It may be known: at once.** Do not use `_NEXT`: it would keep the old value open.

1. On the side that **checks**, change the key itself to the new value. The old one stops at once.
2. Straight after, change the side that **sends**. What was refused in between is sent again by itself, at most an hour later.

**The two sides no longer match:** the same two steps, with one new value for both.

---

## 6. Change a key that goes through GitHub

For `SERA_INTAKE_SECRET`, `SERA_OPS_SECRET` and `PROTECTION_OPS_SECRET`, the release writes the key from GitHub. A value changed only on Cloudflare is replaced at the next release.

**Where.** On GitHub, the repository, **Settings → Environments → production**, its secrets. Then **Actions**, the release named below, **Run workflow**, on `main`. It waits for your approval.

| Key | Repository and name on GitHub | Release that writes it |
| --- | --- | --- |
| The key between Boutik+ and Séra, the side that sends | `boutik-plus`, `SERA_INTAKE_SECRET` | **offer-deploy** |
| The same key, the side that checks | `sera`, `SERA_INTAKE_BOUTIK_SECRET` | **logistics-deploy** |
| Your Séra key | `sera`, `SERA_OPS_SECRET` | **logistics-deploy** |
| The fund key | `platform`, `PROTECTION_OPS_SECRET` | **protection-deploy** |

**The key between Boutik+ and Séra, with no gap:**

1. `sera`: add `SERA_INTAKE_BOUTIK_SECRET_NEXT` with the new value, run **logistics-deploy**.
2. `boutik-plus`: put the new value in `SERA_INTAKE_SECRET`, run **offer-deploy**. Its last check says `KEY OK`. In red, `Cle Sera refusee` means that the two sides still differ.
3. `sera`: put the new value in `SERA_INTAKE_BOUTIK_SECRET`, delete `SERA_INTAKE_BOUTIK_SECRET_NEXT`, run **logistics-deploy** again.

**It may be known: do not wait for a release.**

1. Change it by hand on Cloudflare, on the service that checks it (section 5): `logistics-service`, or `protection-service` for the fund key. The old one stops at once.
2. Put the same new value on GitHub, under the name in the table. Without this, the next release puts the old one back.
3. The side that sends: for the key with Séra, put the new value in `SERA_INTAKE_SECRET` of `boutik-plus` and run **offer-deploy**. For a key of yours, type it on the console.

---

## 7. Afterwards, every time

1. « Paramètres », « Accès et sécurité »: press « Vérifier cet accès » for each key you changed. It must say « A répondu à 14 h 05 : clé acceptée. », with the time of now. The photo key cannot be checked there: the next time you delete a product, the console says if its photos could not be erased.
2. For a key between services: on the « Incidents » page, « Messages en retard » goes back to « Aucun message en retard. » within the hour, and the next paid order comes into « Commandes ».
3. No name ending in `_NEXT` is left on any service.
4. Write in `JOURNAL.md` which key changed and when. Never its value, and never how it was known: the repository is public.
