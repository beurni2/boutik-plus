/**
 * LISTER-POUR-1b — « pour quel fournisseur » : the founder's pen, aimed.
 *
 * FOUNDER ORDER (2026-08-02): he lists FOR other suppliers; each supplier then
 * watches his own products through his own webapp. The studio therefore gains
 * one field on the recap step, and these two decisions are PURE so the rules
 * hold without a renderer:
 *
 *   · An empty or blank field means HIMSELF — the default publish is exactly
 *     yesterday's publish, and no flow he already knows changes under him.
 *   · The service refuses an id the book does not know (LISTER-POUR-1a',
 *     `unknown_supplier` — a typo must not strand a product on a ghost
 *     supplier no screen will ever show). That refusal reaches him in HIS
 *     words, not as a bare JSON tail.
 *
 * WHY A TYPED FIELD AND NOT A PICKER: the known-supplier list rides the
 * founder's ops credential (`GET /fulfillment/supplier-codes`), and that
 * secret is his ALONE — never bundled. A picker here would mean shipping it.
 * The server-side gate is what makes free text safe: the wrong id refuses
 * loudly instead of landing quietly.
 */

/** The id a publication is FOR: his own unless he names someone else. */
export function supplierPourPublication(saisi: string, sien: string): string {
  const net = saisi.trim();
  return net === '' ? sien : net;
}

/**
 * The catalog key for an HTTP publish failure. `unknown_supplier` is the one
 * refusal this slice TAUGHT the service, so it is the one this maps to its
 * own sentence; everything else keeps the generic frame it always had.
 *
 * WHOSE ACCESS IT IS CHANGES THE SENTENCE (founder report 2026-08-03: he
 * published for himself and read « Ce fournisseur n'est pas encore connu
 * ici » — true, and wrong in his mouth: he is not « ce fournisseur »). The
 * refusal body names the id verbatim, so the two cases are distinguishable
 * without guessing. His OWN id ⇒ « votre accès est coupé », the one reason
 * left (LISTER-POUR-VOUS: a book that has never held his number opens it on
 * this publish); anyone else ⇒ the sentence about that supplier.
 *
 * AN UNREADABLE BODY FALLS BACK TO THE OTHER-SUPPLIER SENTENCE, never his:
 * telling him HIS access is cut when it is not would send him to give himself
 * a new code — and that invalidates the one he is using.
 */
export function cleEchecHttp(
  reason: string,
  sien: string,
): 'publier.cle_refusee' | 'publier.mon_acces_coupe' | 'publier.err_fournisseur_inconnu' | 'publier.echec' {
  // CLE-FONDATEUR-1 — the publish rides the key HE typed, so a 401 now means
  // one thing: that key was refused. It gets its own sentence and its own way
  // out, never « the service did not accept the send » plus a raw status line.
  if (/^HTTP 401\b/.test(reason)) return 'publier.cle_refusee';
  if (!reason.includes('unknown_supplier')) return 'publier.echec';
  const nomme = /"supplierId":"([^"]*)"/.exec(reason);
  return nomme !== null && nomme[1] === sien ? 'publier.mon_acces_coupe' : 'publier.err_fournisseur_inconnu';
}

/**
 * CLE-FONDATEUR-1 (AUDIT-B+2 F-34, F-35) — the service's two NEW refusals,
 * in his words. `refused` travels as « status: reason »; a reason this app
 * does not know keeps the generic frame and the service's own words.
 */
export function cleRefus(reason: string): 'publier.err_version_prise' | 'publier.err_commission_net' | null {
  if (reason.endsWith(': product_version_taken')) return 'publier.err_version_prise';
  if (reason.endsWith(': commission_leaves_no_net')) return 'publier.err_commission_net';
  return null;
}
