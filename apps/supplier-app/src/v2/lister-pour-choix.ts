/**
 * LISTER-POUR-2 — the supplier PICKER (founder order 2026-08-02: « show the
 * list of the available active fournisseur and I select the one I want »).
 *
 * WHERE THE LIST COMES FROM, and why this is lawful where a bundled secret
 * would not be: the roster is CONSOLE-3's code inventory — an ACTIVE CODE is
 * what makes a supplier active, so the inventory IS the list he asked for —
 * read with the ops key HE typed into the Opérations tab, held in his own
 * browser (`boutik.operateur.cle`), never in any bundle. No key stored in
 * this browser ⇒ no list — an honestly NAMED state with the typed field as
 * the fallback, never an empty picker pretending there are no suppliers.
 */

import { supplierPourPublication } from './lister-pour';
// TYPE-ONLY (erased at build): naming the console's result shape here must
// never drag the operations client into a bundle that does not already have it.
import type { CodesResult, ContactsResult } from '../operations/service';

export type FournisseursRead =
  /** No ops key in this browser — the console tab has not been opened here. */
  | { readonly kind: 'sans_cle' }
  | { readonly kind: 'chargement' }
  | { readonly kind: 'echec' }
  /** `ids` hold an active code; `coupes` had one, and he cut it. Neither: the book never held them.
   *  `perimee`: the console's last quiet read of it failed. */
  | { readonly kind: 'liste'; readonly ids: readonly string[]; readonly coupes: readonly string[]; readonly perimee?: true };

export interface ChoixFournisseur {
  /** '' means HIMSELF — the same sentinel the session already uses. */
  readonly id: string;
  /** Catalog key for « Vous »; null for a supplier, who is called by `nom`. */
  readonly labelKey: 'publier.pour_chips_vous' | null;
  /** The name on the supplier's card. The number alone only when there is no name to show. */
  readonly nom: string;
}

/**
 * The chips, pure: « Vous » first, then every OTHER active supplier, sorted.
 * His own id is folded INTO « Vous » rather than shown twice — selecting
 * himself by id and selecting « Vous » are the same publication, and two chips
 * that mean the same thing is how a picker fails the 5-second test.
 *
 * LISTER-POUR-VOUS — a supplier is called by the NAME on their card (founder,
 * 2026-12-22: « put supplier name instead of F-0001 »). Two chips that read
 * the same would let him publish for the wrong one, so namesakes, and only
 * they, keep their number after the name.
 */
export function chipsFournisseurs(ids: readonly string[], sienId: string, noms: NomsFournisseurs = {}): readonly ChoixFournisseur[] {
  const autres = [...new Set(ids)].filter((id) => id !== sienId && id !== '').sort((a, b) => a.localeCompare(b, 'fr'));
  const lu = (id: string): string => (noms[id] ?? '').trim().normalize('NFC').toLocaleLowerCase('fr');
  const appele = (id: string): string => {
    if (lu(id) === '') return id;
    const nom = noms[id]!.trim();
    return autres.some((x) => x !== id && lu(x) === lu(id)) ? `${nom} · ${id}` : nom;
  };
  return [{ id: '', labelKey: 'publier.pour_chips_vous', nom: '' }, ...autres.map((id) => ({ id, labelKey: null, nom: appele(id) }))];
}

/** The name on each supplier's card, by number. */
export type NomsFournisseurs = Readonly<Record<string, string>>;

/** The picker's list, and the names read with it. */
export interface ListeFournisseurs {
  readonly read: FournisseursRead;
  readonly noms: NomsFournisseurs;
}

/**
 * THE READ ITSELF, BOUNDED — extracted from the effect so it can be tested
 * (verifier finding: `chargement` had no ceiling, and the missing bound was
 * the one fix in this round that no mutation could catch while it lived
 * inside a React effect).
 *
 * Three ways to fail, ONE honest destination: a refused key, an unreachable
 * service, and a body that never finishes streaming — routine on patchy data,
 * the environment Law 7 names first — all become `echec`, which the screen
 * states plainly and offers to retry. What must never happen is « Un instant… »
 * standing for ever, which is a loading sentence lying about a dead read.
 */
export async function lireFournisseurs(
  ops: { listCodes(opsKey: string): Promise<CodesResult> },
  opsKey: string,
  delaiMs = 12_000,
): Promise<FournisseursRead> {
  const echec: FournisseursRead = { kind: 'echec' };
  const lecture = ops
    .listCodes(opsKey)
    // ⚠ ACTIVE DOORS ONLY (RETRAIT-ACCÈS, founder 2026-08-11). Since a revoke
    // leaves a TOMBSTONE rather than erasing the row — so the console can offer
    // a way back — every reader of this roster must drop the marked ones. Both
    // callers here are about who may be CHOSEN: the publish picker (« lister
    // pour ») and the Produits chip row. A cut-off supplier may be neither.
    .then((res): FournisseursRead =>
      res.ok
        ? {
            kind: 'liste',
            ids: res.codes.filter((c) => c.revokedAt === undefined).map((c) => c.supplierId),
            coupes: res.codes.filter((c) => c.revokedAt !== undefined).map((c) => c.supplierId),
          }
        : echec,
    )
    .catch((): FournisseursRead => echec);
  return auPlusTard(lecture, echec, delaiMs);
}

/** Whichever comes first: the read, or what stands in for it once `delaiMs` is spent. */
async function auPlusTard<T>(lecture: Promise<T>, sinon: T, delaiMs: number): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const borne = new Promise<T>((resolve) => {
    minuteur = setTimeout(() => resolve(sinon), delaiMs);
  });
  try {
    return await Promise.race([lecture, borne]);
  } finally {
    clearTimeout(minuteur);
  }
}

/**
 * LISTER-POUR-VOUS — the names beside the roster, under the same bound. `null`
 * when the cards could not be read: what the form shows stands, name or
 * number, and he can publish.
 */
export function lireNoms(
  ops: { listSupplierContacts(opsKey: string): Promise<ContactsResult> },
  opsKey: string,
  delaiMs = 12_000,
): Promise<NomsFournisseurs | null> {
  const lecture = ops
    .listSupplierContacts(opsKey)
    .then((res): NomsFournisseurs | null => (res.ok ? Object.fromEntries(res.contacts.map((c) => [c.supplierId, c.name])) : null))
    .catch(() => null);
  return auPlusTard(lecture, null, delaiMs);
}

/**
 * WHICH CHIP IS MARKED — derived from the SAME rule that decides whom the
 * publication is FOR, never from a second copy of the selection.
 *
 * THE DEFECT THIS CLOSES (verifier BLOCKER, 2026-08-02): the marking used to
 * live in a `useState` seeded once at mount, while the value that publishes
 * lived in the shell session. An id typed into the fallback field while the
 * roster was still loading updated the session only; when the list arrived the
 * screen swapped to chips and drew « Vous » active while the publish went to
 * the typed supplier. Two writers, one of them updating a single copy — so the
 * marking is now COMPUTED from the session value on every render instead.
 *
 * `supplierPourPublication` is the single rule (empty/blank ⇒ himself, else
 * the trimmed id verbatim); this maps its answer back onto a chip id, so
 * « Vous » also lights up when he typed his OWN id by hand.
 */
export function chipChoisi(valeur: string, sienId: string): string {
  const cible = supplierPourPublication(valeur, sienId);
  return cible === sienId ? '' : cible;
}

/**
 * The hint under the picker/field, one per read state — every state named.
 *
 * `autres` = how many chips other than « Vous » there are. A SUCCESSFUL read
 * with no other supplier is its own state (verifier MAJOR): telling him to
 * « touchez un fournisseur » when there is none to touch is an undesigned
 * empty state wearing the populated state's sentence.
 *
 * WITH « VOUS » MARKED, HIS OWN ACCESS OUTRANKS BOTH (founder report
 * 2026-08-03: he published with « Vous » selected and the service refused).
 * The roster is the registry the publish gate reads, so a SUCCESSFUL read says
 * which of two things is coming (LISTER-POUR-VOUS): his access is cut, and the
 * publish will be refused — said before he spends the upload; or the book has
 * never held his number, and this very publish opens it, with his code.
 * With another supplier marked, his own access changes nothing: not said.
 *
 * ONLY ON A SUCCESSFUL READ. `sans_cle` and `echec` know nothing about who
 * holds a code, and a screen that discouraged publishing on ignorance would
 * block a legitimate publish every time the console key is absent from this
 * browser — the exact instrument law the auto-hide watcher follows.
 */
export function pourFournisseurHintKey(read: FournisseursRead, autres: number, valeur: string, sienId: string): string {
  switch (read.kind) {
    case 'sans_cle':
      return 'publier.pour_sans_cle_hint';
    case 'chargement':
      return 'publier.pour_chargement_hint';
    case 'echec':
      return 'publier.pour_echec_hint';
    case 'liste':
      if (chipChoisi(valeur, sienId) === '') {
        if (read.coupes.includes(sienId)) return 'publier.mon_acces_coupe';
        if (!read.ids.includes(sienId)) return 'publier.pour_mon_code_absent_hint';
      }
      return autres > 0 ? 'publier.pour_fournisseur_hint' : 'publier.pour_liste_vide_hint';
  }
}
