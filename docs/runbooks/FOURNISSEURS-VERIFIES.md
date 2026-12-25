# The suppliers you have checked, and one order at a time for the others

You keep a list of the suppliers you have checked yourself. This page says how to write it, how to see that the service read it right, and how to hold every other supplier to one order at a time.

- **Trigger:** you have checked a supplier; you no longer vouch for one; you want to limit the suppliers you have not checked yet.
- **Owner:** the founder. Only he says who is checked, and only he writes the list.
- **Version:** 1 — 2026-12-25 (VERIFIE-VU-1).

**What the list does.** One thing. While « Limite provisoire » is on, a supplier who is not on your list can have only one open order at a time. While it is off, the list changes nothing. It does not decide who may be paid at the door.

**The list first, the limit after.** Turn the limit on first, and the suppliers you have already checked are held to one order too: their next buyer is refused.

The words between « » are the exact words on the console.

---

## 1. Write your list

GitHub never shows a list back to you. So keep yours in your password manager: change it there first, then copy the whole of it to GitHub, every time.

1. On the console, open « Fournisseurs ». Each supplier's number is under their name, for example F-0012.
2. In your password manager, write the numbers of the suppliers you have checked. One number per line, exactly as the console shows it: the capital F, the dash, the zeros. Nothing else on the line: no name, no note.
3. **You, if you sell your own products.** You are held to one order too, unless your own number is on the list. It is `supplier-founder-001`, on its own line.
4. On GitHub, open `boutik-plus`, **Settings → Environments → production**. Under **Environment secrets**, put the whole list in `VERIFIED_SUPPLIERS`. Create it if it is not there.
5. **Actions → offer-deploy → Run workflow**, on `main`. It waits for your approval, like every release of a service.

If GitHub also holds an older `VERIFIED_SUPPLIERS` under **Settings → Secrets and variables → Actions**, the one in **production** is the one that counts. Delete the older one once section 2 is done.

## 2. See that the service read it right

1. **The run.** Open it on GitHub, then its job **deploy**, then the step **Check the founder's supplier list reads the way the service reads it (count only)**. It says "the list holds 3 supplier number(s), each one read as the service reads it". The figure must be the number of lines you wrote.
   - **Another figure.** Something else on a line was read as one more number, a name after a comma for example. Correct your list, and start again from section 1, step 4.
   - **The run is red, and that step says "number 2 of 3 in VERIFIED_SUPPLIERS is not a supplier number".** Your second line holds a space, an accent or a sign. Nothing was released. Correct it, and start again from section 1, step 4.
   - **The run says that `VERIFIED_SUPPLIERS` is not set on GitHub.** It found no list under that name, so the service keeps the last list it was given. Look at the name, letter by letter, and at the place: section 1, step 4.
2. **The console.** Open « Fournisseurs », and press « Actualiser la liste ». « Vérifié par vous » is beside each supplier on your list, in the list and on their page.
   - **One is missing.** The number you wrote is not the one the console shows. Compare them sign by sign: with a small f, it is nobody's number.
   - **One should not be there.** You wrote their number by mistake. Take it out: section 3.
   - **Your own number** shows only if « Fournisseurs » has a line for you. If it has none, the run counts one more than the marks you see.

## 3. You no longer vouch for a supplier

1. Take their line out of your list, copy the whole of what is left to GitHub, and release it: section 1, steps 4 and 5.
2. This only puts them back under the limit. To stop their sales now: [CLES.md](CLES.md), section 1, "A supplier you no longer trust".

**Nobody left on your list.** Deleting it on GitHub does not empty it: the service keeps the last one. Write a list of one line, `personne`, and release it. The run counts 1, and no supplier has the mark any more.

## 4. Hold the others to one order at a time

1. The marks are right (section 2, step 2). If not, stop here.
2. « Paramètres », « Limite provisoire ». Press « Activer », then « Confirmer ce changement ».
3. The page now says « Une commande à la fois pour les fournisseurs pas encore vérifiés : … », and the last word is « activé ».

**What changes.** A supplier without the mark has one open order at a time. It opens when a buyer starts to pay. If the buyer does not finish, it closes by itself after 15 minutes. Once paid, it ends when:

- the parcel is delivered;
- the supplier refuses the order, or you cancel it;
- the rider refuses the parcel at pickup;
- the parcel has come back, and the supplier has typed the rider's code under « Code de retour ». Until then, however long it takes, the next buyer is stopped: [COMMANDE-BLOQUEE.md](COMMANDE-BLOQUEE.md), section 6;
- you have said that the parcel is lost.

Orders already open when you turn the limit on go on. A new one waits until all of them have ended.

**What the next buyer sees.** Shop+ still shows the products. The buyer is stopped when they start to pay, and nothing is charged.

- One product alone: "Cet article n’est pas en vente en ce moment. Il sera peut-être de retour bientôt. Rien n’a été payé."
- In a basket: "Un article manque", then the product's name with "n’est plus disponible.", then "Retirez-le du panier pour payer le reste. Rien n’a été payé." They take it out and pay for the rest.
- Two products of that supplier in one basket are two orders, so that basket is always stopped. The screen names one of the two.

If the order book does not answer at that moment, that one sale goes through.

**To end it.** The same place: « Désactiver », then « Confirmer ce changement ».

**A checked supplier is refused all the same.** In « Fournisseurs », press « Actualiser la liste », then look at their line. Without the mark, their number is not on the list the service holds: section 2. With the mark, the limit is not the cause: look at the product's own page in « Catalogue », then at « Paramètres », « Arrêter les ventes ».
