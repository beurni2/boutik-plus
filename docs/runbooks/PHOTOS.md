# When a photo does not arrive, or must go

This page says what to do about photos, step by step, in plain words. Read it before you need it.

- **Trigger:** a supplier cannot send the photo of a ready parcel; a photo does not show; photos show nowhere; a product photo shows a phone number or a face.
- **Owner:** the founder.
- **Version:** 2 — 2026-12-24 (LIEU-BOUTIQUE-1: the shop's place on a course).

**The rule first.** The photo of the ready parcel is a proof. It is sent once, by the supplier, before the rider comes, and nobody replaces it afterwards. A parcel does not become ready without it.

The words between « » are the exact words on the screens.

---

## 1. A supplier cannot send the photo of a ready parcel

The supplier's page says why. On the order, they press « Choisir la photo du colis », pick the photo, then press « Envoyer la preuve ».

| The supplier's page says | Tell them |
| --- | --- |
| « La photo n'a pas pu partir. Réessayez. » or « L'envoi n'a pas marché. Réessayez. » | Move to where the network is better and press « Envoyer la preuve » again: the photo is still there. |
| « Cette photo ne s'ouvre pas sur ce téléphone. Choisissez-en une autre. » | Take a new photo with the phone's own camera, then « Choisir la photo du colis ». |
| « Le délai est passé… » | Each try has ten minutes. Press « Envoyer la preuve » again. |
| « Acceptez d'abord la commande. » | Press « Accepter la commande » first. |
| « Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page. » | Press « Recharger la page ». |
| « La commande ne correspond pas. Appelez l'équipe Boutik+. » | Reload the page and send it again. If it comes back, stop there: check the order with them in « Commandes » before any parcel leaves. |
| « Ça ne marche pas pour cette commande. Appelez l'équipe Boutik+. » | Look in « Commandes »: the order may be another supplier's, or no longer in your book. |

- **The phone cannot do it at all:** the supplier can open their page on any other phone, with the same code (« Fournisseurs », their name, « Voir le code »).
- **Several suppliers at the same time:** it is not their phones. Go to section 3.
- **Meanwhile the order waits** under « En préparation ». Nothing cancels it by itself.

---

## 2. The photo of a ready parcel is missing, broken, or shows the wrong parcel

The photo is on the order page in « Commandes », under « Photo du colis, envoyée par le fournisseur ». The rider uses it to check the parcel at the supplier's.

1. « La photo n'est pas arrivée. »: press « Actualiser la liste » and open the order again. If no photo shows anywhere, go to section 3.
2. The photo is there but it is broken, or it shows another parcel. It cannot be sent a second time. Call the supplier and have them read out what is in the parcel. Then call the rider and tell them what to look for.
3. The parcel itself is wrong: it must not leave like that. Ask the supplier if they have the right article. If they do, they pack it now, and you tell the rider what to look for. Only if they do not: open the order, « Annuler et rembourser », then « Oui, annuler et rembourser ». See [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 3.
4. While you create the course, the console cannot read the photo: press « Relire la photo ». If it still does not come, « Créer sans la photo ». (It says « Créer sans la photo ni le lieu » when the shop's place is not written either: write it first, with « Écrire le lieu ».) Tell the rider that they check the parcel without it.

A photo never pays anybody and never refunds anybody. It helps people decide.

---

## 3. Photos show nowhere, or nobody can send one

You see empty pictures in « Catalogue », in « Commandes » and on Shop+, or several suppliers cannot send at the same time.

1. On GitHub, open the `boutik-plus` repository, **Actions → live-watch → Run workflow → Run workflow**. It changes nothing and needs no approval. When it ends, open the run, then its job **watch**. Each part has its own step there: open the one about the media service and read its last line, which starts with `media`:

| The line says | It means | Do this |
| --- | --- | --- |
| `OK: live runs main` | The photo service answers, and its store too. | Look at the network where the photos are sent from. Then read the line that starts with `offer`: photos are sent through that service first. |
| `/health answered` and a number | The photo service does not answer. | [SERVICE-EN-PANNE.md](SERVICE-EN-PANNE.md), section 3. |
| `the photo-bin sweep outcome cannot be read` | The service answers, but its store (Cloudflare R2) does not. | Look at **https://www.cloudflarestatus.com** for R2, and wait. |
| `a deploy is owed` | The service answers. It is only older than the approved code. | It says nothing about the photos: do as for the first row. |

2. **Nothing is lost.** The photos stay in the store and show again when it answers. Do not list products again and do not erase anything.
3. Orders are still paid while photos are away. Tell the suppliers to keep the parcels and send the photos later.
4. When it is back, ask one supplier to send one photo and look at it on the order page. Then open « En préparation » and call the suppliers whose parcels were waiting.

---

## 4. A product photo must go

**It shows a phone number, a price or a face.**

1. Open « Catalogue », the product, « Supprimer ce produit », then « Oui, supprimer ». The console needs your photo key for this: « Paramètres », « Accès et sécurité », « Clé des photos ».
2. Copies of it can still show for up to one hour. After that it is gone from every screen.
3. It waits 30 days in a hidden bin that no screen can open. One that shows a face or a phone number must not wait there: erase it by hand, [RESTAURATION.md](RESTAURATION.md), section 7, "A photo that must not wait 30 days".
4. List the product again with clean photos.

**The console says « Une commande de ce produit est encore en route. Vous pourrez le supprimer quand elle sera terminée. »** Stop the sale: « Confirmer le stock », 0, « Envoyer ». If paid parcels wait for it, the page then says « Attention : il manque… »: that is normal here, leave it. Shop+ still shows the product and its photo, marked as sold out.

- A price can wait: delete the product once the order is finished.
- A face or a phone number cannot wait. Erase the photo by hand now:
  1. On a computer, open the product on Shop+. Press the right button on the photo and open the image in a new tab. Its address holds the photo's own key: `media/` and what follows, up to the `?` if there is one.
  2. In Cloudflare: **R2** → `beurni-boutik-product-media` → **Objects** → the folder `media/` → that key, and the same key ending in `~t` (the small picture) → **Delete**. Check the key twice: a photo erased this way never comes back.
  3. Copies can still show for up to one hour.
  4. Delete the product once the order is finished.

**Some photos were not erased.** The console says how many could not go. Check the network and the photo key, then press « Réessayer d'effacer les photos ».

---

## 5. A product has no photo, or was deleted by mistake

**A product has no photo.** It is not on sale until it has one. Open it in « Catalogue » and press « Ouvrir Boutik+ Studio », then « Choisir des photos »: at least three, at most four. Press « Continuer avec ces photos ». Look at each one, tick « Aucun prix, aucun numéro, aucune enseigne sur les photos », and press « Envoyer les photos ».

**A product was deleted by mistake.** List it again, with its photos: ask the supplier for them. Do not use the photo run of [RESTAURATION.md](RESTAURATION.md) for one product: it brings back every photo taken down since that day, and it is only for a disaster that touched the whole offer book.
