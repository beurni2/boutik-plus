import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { LAYOUT, SP } from '../ui/r2/tokens';
import { Btn, Field, Meta, Notice, PageHead } from '../ui/r2/kit';
import { t } from '../i18n';
import { S03Produits, SOffreFiche, type Relu, type StockConfirme } from './screens1';
import { Choix, ChoixListe } from './formulaire-r2';
import { offerBaseConfigured, resolveSupplyService, type SupplierOfferRow, type SupplyServicePort } from '../supply/service';
import { mintCommandId } from '../offline/commandId';
import { effacerPhotos, garderPhotosRestantes, photosRestantes as photosRestantesTenues, reessayerPhotosRestantes, resolveMediaBase, resolveMediaService } from '../supply/media';
import { produitsView, type ProduitsRead } from '../supply/produits-view';
import { chipsProduits, duChoix, memeEnsemble, montreAttribution, TOUS, type RangeeAttribuee } from './produits-filtre';
import { lireFournisseurs } from './lister-pour-choix';
import { readStoredClePhotos, readStoredOpsKey, resolveOperationsService } from '../operations/service';
import type { A, S } from './machine';
import { cadreDePage, usePage } from '../ui/haut-de-page';
import { SAjoutPhotos } from './ajout-photos';

/** CROISSANCE-2 — the lines his products list draws at first, and adds with each « Voir la suite ». */
const PAS_LISTE = 50;

/**
 * PRODUITS-READ-1 — « Produits », REAL (founder rulings 2026-07-25).
 *
 * WHY A WRAPPER AND NOT A MACHINE CHANGE: the same shape as `SListerReal`. The
 * screen renders what it is handed; this component owns the impure substance —
 * the resolved service, the read, the four honest states, the retry. `machine.ts`
 * §4 was **untouched**: Produits simply stopped reading `st.products` /
 * `st.porder`.
 *
 * THAT IS OPTION (b), AND ITS PROOF WAS A CAPABILITY CHECK, NOT AN ABSENCE PROOF
 * (founder condition): **Produits holds no binding to seed data**, so no mock
 * can reach a tile. The absence proof it left owed is PAID (LISTER-VRAI-1,
 * 2026-09-30): the demo board and its seed are deleted, and
 * `scripts/gates/web-artifact-checks.mjs` scans the real exported page for the
 * seed's strings. See JOURNAL.md.
 *
 * THE CACHE IS IN MEMORY AND SHELL-HELD, NEVER PERSISTED. A list of offers that
 * no longer exist is a fabrication with a timestamp: there is no invalidation
 * signal, so a persisted list would keep showing a taken-down or lapsed offer
 * indefinitely. Queued ≠ done; cached ≠ current. It survives tab switches (the
 * ref lives in AppV2) and dies with the process, so a relaunch always re-reads.
 */

/** Shell-held so it survives this component unmounting on every tab switch.
 *  The WHOLE list as last read, whatever supplier was chosen on screen. */
export interface ProduitsCache {
  rows: readonly RangeeAttribuee[] | null;
  asOf: string | null;
  /** CATALOGUE-PAGES-1 — the page cap stopped that read: said beside the list
   *  for as long as the list is shown. */
  partiel?: boolean;
}

/** Every stored byte a product names — its photographs, and its clip when it has one. */
const octetsDuProduit = (row: SupplierOfferRow): readonly string[] =>
  row.videoRef === undefined ? row.assetRefs : [...row.assetRefs, row.videoRef];

export function SProduitsReal({ st, d, supplierId, cache, onKeySaved }: {
  st: S;
  d: (a: A) => void;
  supplierId: string;
  cache: { current: ProduitsCache };
  /** PHOTO-PORTE-2 — a key he types over his photos reaches the shell too. */
  onKeySaved?: (key: string) => void;
}) {
  // STATE, not a memo: a key he types while adding photos is the key this
  // tab's own reads and acts ride from then on.
  const [service, setService] = useState<SupplyServicePort | null>(() => resolveSupplyService());
  const mediaBase = useMemo(() => resolveMediaBase(), []);
  // CLE-FONDATEUR-1: no client means either « not wired » or « no key typed
  // here » — two different sentences, because only one has a next step.
  const [read, setRead] = useState<ProduitsRead>(() =>
    service !== null ? { kind: 'loading' } : offerBaseConfigured() ? { kind: 'sans_cle' } : { kind: 'not_configured' },
  );
  /**
   * F-68 — photographs of a deleted product that are STILL THERE (a refused
   * photo key, a dropped connection). Said on the list with a retry, never
   * dropped: each one stays readable at its url until it is revoked. The
   * DEVICE remembers them (`supply/media.ts`), so leaving for Opérations to fix
   * the key — what the sentence tells him to do — loses nothing.
   */
  const [photosRestantes, setPhotosRestantes] = useState<readonly string[]>(() => photosRestantesTenues());
  const [photosEnCours, setPhotosEnCours] = useState(false);
  /** The open fiche (founder device ruling 2026-07-26: tap a product, see all
   * its photographs and details). Local to the tab: a tab switch unmounts it,
   * and the machine's demo `view: 'product'` route is never involved — a real
   * offer has no entry in `st.products`, and the id-miss guard is not a fiche. */
  const [openOffer, setOpenOffer] = useState<SupplierOfferRow | null>(null);
  // F-57: a product's fiche is a layer — Back returns to his list.
  const retour = usePage(
    openOffer === null ? null : `fiche:${openOffer.offerId}`,
    () => setOpenOffer(null),
    false,
    read.kind === 'loading' ? null : read.kind === 'ok',
  );
  /** REPONSE-PERDUE — the product read again after an act's answer was lost,
   *  and which act; and a delete only that read could confirm, said on the
   *  list the fiche closes onto. */
  const [relit, setRelit] = useState<{ acte: 'suppression' | 'stock' | 'prolongation'; offerId: string } | null>(null);
  const [supprimeSansReponse, setSupprimeSansReponse] = useState(false);
  /** A product opened: a line about the one before would be read as about this one. */
  const ouvrir = (row: SupplierOfferRow): void => {
    setSupprimeSansReponse(false);
    setOpenOffer(row);
  };
  /** AJOUT-PHOTOS — the product whose photographs he is adding, a layer over its fiche.
   *  Uploading needs the media service as well as the offer service. */
  const [ajout, setAjout] = useState<SupplierOfferRow | null>(null);
  const mediaService = useMemo(() => resolveMediaService(), []);
  const inFlight = useRef(false);
  /** A read asked for while another was running — made after it. */
  const enAttente = useRef(false);
  /** The page was left: what a read of its own still brings is no longer its to keep. */
  const quittee = useRef(false);
  // PRODUITS-PAR-FOURNISSEUR (founder order 2026-08-03) — he lists FOR every
  // supplier and monitors all of them, so his own Produits screen filters by
  // whose product it is. The roster is the SAME code inventory the publish
  // picker reads with his ops key; no key in this browser ⇒ no chips, and the
  // screen is exactly what it was before (his own products), never an empty
  // filter row implying suppliers he cannot see.
  /**
   * ⚠ TWO SOURCES, EACH REPLACEABLE — and the union DERIVED, never accumulated
   * (RETRAIT-ACCÈS, founder 2026-08-11: « their products and their chip on
   * boutik+ gets removed as well when they have been cut access »).
   *
   * These answer different questions and both belong: who holds a DOOR (an
   * active code — so a supplier who has listed nothing still gets his honest
   * « rien encore »), and who OWNS products (so nothing is unreachable). The
   * first version merged them into one accumulating set, which could only ever
   * GROW: a supplier cut off while this tab was open kept his chip until the app
   * was killed — the same silent-staleness family as the bug this screen already
   * cost him once. Replacing each source separately lets the union shrink.
   */
  const [codes, setCodes] = useState<readonly string[]>([]);
  /** Every product of the last read that arrived, whoever it belongs to. */
  const tenue = cache.current.rows;
  /** The two sources, unioned and SORTED so the value is stable across renders.
   *  Whoever OWNS a product is a supplier this screen must be able to name —
   *  that is what makes an orphan reachable. */
  const roster = useMemo(
    () => [...new Set([...codes, ...(tenue ?? []).map((r) => r.supplierId)])].sort((a, b) => a.localeCompare(b, 'fr')),
    [codes, tenue],
  );
  /**
   * HIS DEFAULT IS « TOUS » WHEN HIS OPS KEY IS ON THE DEVICE.
   *
   * The chip row has always listed « Tous » first and called it « the founder's
   * monitoring default », while the selection started on « Vous » — so the
   * default view was his own products only. That is what let ORPHANS hide: a
   * product whose supplier's code was revoked is in nobody's scoped list, and
   * he would have had to tap a chip he had no reason to suspect. He monitors
   * every supplier; the screen now opens on every supplier.
   *
   * Without the key (anyone but him) it stays '' — himself — exactly as before.
   */
  const [choisi, setChoix] = useState<string>(() => (readStoredOpsKey() !== null ? TOUS : ''));
  /** A supplier who left the row took his button with him: what is shown is « Tous » again. */
  const choix = choisi === '' || roster.includes(choisi) ? choisi : TOUS;
  /** LISTE-TENUE-1 — what the chosen button shows of the list he holds. */
  const choisies = useMemo(() => duChoix(tenue ?? [], choix, supplierId), [tenue, choix, supplierId]);
  /** AUDIT A1 (F-06) — the name he wrote on each supplier's card, by id. A
   *  supplier with no card, or a failed read, keeps his id on the button. */
  const [noms, setNoms] = useState<Readonly<Record<string, string>>>({});
  /** AUDIT A1 (F-07) — the search text. Held here, so opening a product and
   *  coming back keeps it. */
  const [recherche, setRecherche] = useState('');
  /** CROISSANCE-2 — the lines drawn. Held here with the search, so opening a
   *  product and coming back keeps his place; a new search or a new supplier
   *  choice starts at the first 50 again. */
  const [montres, setMontres] = useState(PAS_LISTE);
  const voirSuite = (): void => setMontres((n) => n + PAS_LISTE);

  /**
   * THE DOOR-HOLDERS HALF, RE-READ ON EVERY LOAD — not once at mount.
   *
   * ⚠ THE DEFECT THIS CLOSES (verifier MAJOR): it used to run in a mount-only
   * effect, so `codes` was frozen for the component's lifetime while the
   * owners stayed live. This is a WEB app and he keeps tabs open: cut a
   * supplier off in Fournisseurs, come back to Produits, and the chip was still
   * there — served by the frozen half — even though the products had correctly
   * gone. That is the founder's own complaint, reproduced by the fix meant to
   * end it. Both halves refresh together now, so the union can genuinely shrink
   * without a remount.
   */
  const lireCodes = async (): Promise<void> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null) return;
    const [res, cartes] = await Promise.all([lireFournisseurs(ops, opsKey), ops.listSupplierContacts(opsKey)]);
    // REPLACED, not merged — a revoked code must be able to LEAVE.
    if (res.kind === 'liste') setCodes((tenu) => memeEnsemble(tenu, [...new Set(res.ids)]));
    if (cartes.ok) setNoms(Object.fromEntries(cartes.contacts.filter((c) => c.name.trim() !== '').map((c) => [c.supplierId, c.name])));
  };
  const codesRef = useRef<() => Promise<void>>(async () => {});
  codesRef.current = lireCodes;

  const loadRef = useRef<() => Promise<void>>(async () => {});
  const load = async (): Promise<void> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (service === null || ops === null) return;
    // The key left this device since the page opened: no list can be read any
    // more, and the one he sees must not turn into « aucun produit ».
    if (opsKey === null) {
      setRead({ kind: 'sans_cle' });
      return;
    }
    /**
     * A READ ASKED FOR WHILE ANOTHER IS IN FLIGHT IS REMEMBERED, NOT DROPPED:
     * the running one may have been asked before the act that wants the new one,
     * and its answer would keep on screen what that act just changed.
     */
    if (inFlight.current) {
      enAttente.current = true;
      return;
    }
    inFlight.current = true;
    setRead({ kind: 'loading' });
    try {
      /**
       * ═══ INVENTAIRE-COMPLET (founder report 2026-08-11, with a screenshot of
       * three products still on Opportunités) ═══
       *
       * THE INVENTORY IS THE ONE SOURCE OF TRUTH. A list asked supplier by
       * supplier took its names from the ACTIVE-CODE roster, so a product whose
       * supplier's code was revoked — or who never held one — fell out of every
       * read this screen could make: invisible here, undeletable here, and
       * still served to Shop+'s Opportunités. A code is a DOOR. The index is
       * the INVENTORY.
       *
       * LISTE-TENUE-1 — and it is the only read: when it does not arrive whole,
       * the screen says that. A shorter list standing in for it would speak of
       * his products and of his key, when only the read failed.
       *
       * BOTH HALVES OF THE ROSTER, TOGETHER. Concurrent, because they are
       * independent reads and the screen should not pay for them twice over.
       * A failed roster read leaves the held value rather than emptying the
       * chip row.
       */
      const [inv] = await Promise.all([ops.listInventaire(opsKey), codesRef.current()]);
      // Asked before an act that wants a newer read, or by a page he has left:
      // this answer may still hold a product he has deleted since.
      if (quittee.current || enAttente.current) return;
      if (!inv.ok) {
        // A REFUSED KEY IS SAID AS ONE (CLE-FONDATEUR-1), and only a refused key.
        setRead({ kind: inv.reason === 'bad_key' ? 'cle_refusee' : 'failed' });
        return;
      }
      const rows = inv.rows.map(({ supplierId: proprietaire, ...row }) => ({ row: row as SupplierOfferRow, supplierId: proprietaire }));
      cache.current = { rows, asOf: new Date().toISOString(), partiel: inv.incomplet === true };
      setRead({ kind: 'ok', rows: rows.map((r) => r.row) });
    } finally {
      inFlight.current = false;
      const differe = enAttente.current;
      enAttente.current = false;
      // THROUGH THE REF, never this render's closure: a key typed since made a
      // newer read than this one.
      if (differe) void loadRef.current();
    }
  };

  useEffect(() => {
    quittee.current = false;
    void load();
    // one read per mount — a tab switch re-reads, which is what makes a freshly
    // published product appear without a relaunch.
    return () => { quittee.current = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // THE ONE DECISION IS PURE (`supply/produits-view.ts`) — this component only
  // renders it. That is what lets a test put a state IN and read the sentence
  // OUT, instead of asserting the ORDER of branches in this file.
  loadRef.current = load;
  const view = produitsView(
    read.kind === 'ok' ? { kind: 'ok', rows: choisies.map((r) => r.row) } : read,
    tenue === null ? null : choisies.map((r) => r.row),
  );

  // OFFER-DELETE-1 (founder 2026-07-27): remove the open offer from EVERY wire
  // — his list and the supply projections Shop+ reads. On success the fiche
  // closes, THE ROW LEAVES THE LIST HE HOLDS (one still carrying it is a
  // fabrication), and a fresh read paints the honest state. On failure the
  // fiche shows its designed sentence; nothing here guesses.
  //
  // MEDIA-REVOKE-1 (founder 2026-07-27: "continue the cleaning of the bytes
  // after the delete"): once the offer is gone from every wire, the row's
  // photographs are revoked too — origin object destroyed, caches drain within
  // their TTLs (bounded-latency, the standing wording). STRICTLY AFTER the
  // delete: a failed revoke never un-deletes the product, and since F-68 the
  // photos that did not go are counted on the list with a retry, instead of
  // orphaning in silence. The refs come from the ROW, not
  // a server echo, ON PURPOSE — on an idempotent replay (first answer lost in
  // transit) the entry is already gone but the row still names its photos, so
  // the retry still cleans them.
  /**
   * REPONSE-PERDUE — an act whose answer never came back (no answer, a 5xx, a
   * body that names nothing) may have happened all the same, so it is never
   * called a failure. The product is read again from the inventory his list
   * reads — there is no one-product read — and that read decides. `illisible`
   * when it failed, or stopped before it saw every product: then nobody can say.
   */
  const relireProduit = async (
    acte: 'suppression' | 'stock' | 'prolongation',
    offerId: string,
  ): Promise<SupplierOfferRow | 'absent' | 'illisible'> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null) return 'illisible';
    setRelit({ acte, offerId });
    const inv = await ops.listInventaire(opsKey).finally(() => setRelit(null));
    if (!inv.ok) return 'illisible';
    const trouve = inv.rows.find((r) => r.offerId === offerId);
    if (trouve === undefined) return inv.incomplet === true ? 'illisible' : 'absent';
    const { supplierId: _proprietaire, ...row } = trouve;
    return row as SupplierOfferRow;
  };

  const deleteOpen = async (): Promise<boolean | 'reservee' | 'ouverte' | { readonly relu: 'rien' | 'inconnu' }> => {
    if (service === null || openOffer === null) return false;
    setSupprimeSansReponse(false);
    const res = await service.deleteOffer({
      commandId: mintCommandId(),
      offerId: openOffer.offerId,
      productVersionId: openOffer.productVersionId,
    });
    // REMBOURSABLE-1 (AUDIT-B+2 F-33) — a buyer holds a unit while she pays:
    // the service refuses by name, and the fiche says so instead of blaming
    // the network. The hold lapses on its own within a quarter of an hour.
    if (!res.ok && res.cause === 'http' && /^HTTP 409\b/.test(res.reason) && res.reason.includes('"unite_reservee"')) {
      return 'reservee';
    }
    // An order of this product is still on the road: refused by name too, and
    // the fiche says so — a retry cannot succeed until that order ends.
    if (!res.ok && res.cause === 'http' && /^HTTP 409\b/.test(res.reason) && res.reason.includes('"commande_ouverte"')) {
      return 'ouverte';
    }
    if (!res.ok) {
      // A refusal by name keeps its sentence; a lost answer is read again.
      if (!(res.cause === 'network' || res.cause === 'unreadable' || /^HTTP 5\d\d\b/.test(res.reason))) return false;
      const relu = await relireProduit('suppression', openOffer.offerId);
      if (relu !== 'absent') return { relu: relu === 'illisible' ? 'inconnu' : 'rien' };
      // Gone from the inventory: the same end as an answered delete, photos included.
      setSupprimeSansReponse(true);
    }
    // F-68 — the photos that did not go are KEPT and SAID (see `photosRestantes`),
    // never silently orphaned. A failed revoke still never un-deletes the product.
    // MEDIA-PORTE-1 (F-42) — the clip with them: after the delete no record
    // names it, so this is its one chance to go.
    const restantes = await effacerPhotos(octetsDuProduit(openOffer));
    if (restantes.length > 0) setPhotosRestantes(garderPhotosRestantes(restantes));
    setOpenOffer(null);
    const offerId = openOffer.offerId;
    cache.current = { ...cache.current, rows: cache.current.rows?.filter((r) => r.row.offerId !== offerId) ?? null };
    void load();
    return true;
  };

  /**
   * STOCK-JOURNAL-1 — « Confirmer le stock », HIS act (the ops key on this
   * device is what makes it his; a supplier's screen has no key and no
   * button). One command id PER PRESS: a retry after a lost answer may journal
   * the same count twice, and two honest rows beat a stale id replaying an
   * older count. On success a fresh read paints the new date and count into
   * this very fiche (the sync effect below); the list he holds stays until it
   * arrives, and is named as older if it does not.
   */
  const confirmOpen = async (available: number): Promise<StockConfirme | false | Relu> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null || openOffer === null) return false;
    const res = await ops.confirmStock(opsKey, { commandId: mintCommandId(), offerId: openOffer.offerId, available });
    if (!res.ok) {
      // `unreachable` is every answer that did not come back whole (REPONSE-PERDUE).
      if (res.reason !== 'unreachable') return false;
      const relu = await relireProduit('stock', openOffer.offerId);
      if (typeof relu === 'string') return { relu: 'inconnu' };
      // Every count restarts the date on the server: an unchanged date is no count.
      if (relu.stockConfirmedAt === openOffer.stockConfirmedAt) return { relu: 'rien' };
      void load();
      return { relu: 'passe' };
    }
    void load();
    return { available: res.available, compte: res.compte, enAttente: res.enAttente };
  };

  /** STOCK-VRAI-1 (F-03) — the count sheet's « N colis vendus attendent le
   *  coursier »; null when the read failed (the server still subtracts them). */
  const attenteOpen = async (): Promise<number | null> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null || openOffer === null) return null;
    const res = await ops.stockEnAttente(opsKey, openOffer.offerId);
    return res.ok ? res.enAttente : null;
  };

  /** STOCK-VRAI-1 (F-12) — « Prolonger d'un an », HIS act. Unlike a count, a
   *  replayed renewal would ADD a year, so the command id outlives a failure: a
   *  retry after a lost answer is the same act, and the server extends once.
   *  It is spent only on success. The server's own end date is handed back so
   *  the fiche can say it before (or without) the re-read. */
  const prolongeEnCours = useRef<{ offerId: string; commandId: string } | null>(null);
  const prolongerOpen = async (): Promise<string | false | Relu> => {
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null || openOffer === null) return false;
    const offerId = openOffer.offerId;
    const enCours = prolongeEnCours.current?.offerId === offerId ? prolongeEnCours.current : { offerId, commandId: mintCommandId() };
    prolongeEnCours.current = enCours;
    const res = await ops.prolongerOffre(opsKey, { commandId: enCours.commandId, offerId });
    if (!res.ok) {
      if (res.reason !== 'unreachable') return false;
      // REPONSE-PERDUE — unless the read shows the year moved, the command id
      // is kept: a retry is the same act, and the server adds one year at most.
      const relu = await relireProduit('prolongation', offerId);
      if (typeof relu === 'string') return { relu: 'inconnu' };
      if (relu.expiry === openOffer.expiry) return { relu: 'rien' };
      prolongeEnCours.current = null;
      void load();
      return { relu: 'passe' };
    }
    prolongeEnCours.current = null;
    void load();
    return res.expiry;
  };
  const opsIci = readStoredOpsKey() !== null && resolveOperationsService() !== null;

  // THE OPEN FICHE FOLLOWS THE LATEST READ. `openOffer` is the row he tapped —
  // a snapshot. After a confirm (or any re-read) the same offer's fresh row
  // replaces it, so the date, the count and a lifted freeze show without him
  // closing and reopening. A row that vanished from the read is left alone:
  // the delete path closes the fiche itself.
  useEffect(() => {
    if (read.kind !== 'ok' || openOffer === null) return;
    const frais = read.rows.find((r) => r.offerId === openOffer.offerId);
    if (frais !== undefined && frais !== openOffer) setOpenOffer(frais);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read]);

  if (openOffer !== null) {
    if (ajout !== null && service !== null && mediaService !== null) {
      return (
        <SAjoutPhotos
          row={ajout}
          offerService={service}
          mediaService={mediaService}
          onJointes={() => {
            // Through the ref: a key typed on that page made a newer read than this render's.
            void loadRef.current();
          }}
          onRetour={() => setAjout(null)}
          onKeySaved={(cle) => {
            setService(resolveSupplyService());
            onKeySaved?.(cle);
          }}
        />
      );
    }
    // CLE-FONDATEUR-1 — a product WITH photographs is deleted only when the
    // photo key is on this device: deleting it without the key would leave
    // every photo readable at its url with no way left to reach it. Its clip
    // counts the same (MEDIA-PORTE-1, F-42).
    const aDesPhotos = octetsDuProduit(openOffer).some((r) => r.startsWith('media/'));
    const clePhotosManquante = aDesPhotos && readStoredClePhotos() === null;
    return (
      <SOffreFiche
        row={openOffer}
        mediaBase={mediaBase}
        onBack={retour}
        {...(service === null || clePhotosManquante ? {} : { onDelete: deleteOpen })}
        {...(service !== null && clePhotosManquante ? { suppressionSansClePhotos: true } : {})}
        {...(opsIci ? { onConfirmStock: confirmOpen, onAttente: attenteOpen, onProlonger: prolongerOpen } : {})}
        {...(service !== null && mediaService !== null ? { onAjouterPhotos: () => setAjout(openOffer) } : {})}
        relit={relit !== null && relit.offerId === openOffer.offerId ? relit.acte : null}
      />
    );
  }

  /** Retry on the key as it is NOW — he may have just fixed it in Opérations. */
  const reessayerPhotos = async (): Promise<void> => {
    if (photosEnCours || photosRestantes.length === 0) return;
    setPhotosEnCours(true);
    setPhotosRestantes(await reessayerPhotosRestantes());
    setPhotosEnCours(false);
  };
  const photosBanniere =
    photosRestantes.length === 0 ? null : (
      <View style={{ gap: SP.x3 }}>
        <Notice tone="warning">
          {photosRestantes.length === 1
            ? t('photos.restantes_une')
            : t('photos.restantes_n').replace('{n}', String(photosRestantes.length))}
        </Notice>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            label={t(photosEnCours ? 'photos.effacement_encours' : 'photos.reessayer')}
            icon="retry"
            kind="secondary"
            onPress={() => { void reessayerPhotos(); }}
          />
        </View>
      </View>
    );

  // PRODUITS-PAR-FOURNISSEUR — the chip row, ABOVE the list. `chipsProduits`
  // answers [] when he is the only supplier, and then nothing renders: a filter
  // that cannot filter is chrome. LISTE-TENUE-1 — tapping chooses in the list
  // on screen, which already holds every supplier's products: a new walk of the
  // whole catalogue would only bring back the same rows, a long wait later.
  const chips = chipsProduits(roster, supplierId);
  const filtre = (
    <>
      {supprimeSansReponse ? <Notice tone="success" check>{t('reponse.passe')}</Notice> : null}
      {photosBanniere}
      {cache.current.partiel === true ? <Notice tone="warning">{t('produits.inventaire_partiel')}</Notice> : null}
      {chips.length === 0 ? null : (
      <ChoixListe>
        {chips.map((c) => (
          <Choix
            key={c.id}
            label={c.labelKey !== null ? t(c.labelKey) : (noms[c.id] ?? c.id)}
            actif={choix === c.id}
            onPress={() => {
              setChoix(c.id);
              setMontres(PAS_LISTE);
            }}
          />
        ))}
      </ChoixListe>
      )}
    </>
  );

  const filtreEtRecherche = (
    <>
      {filtre}
      <Field
        label={t('produits.recherche')}
        value={recherche}
        onChangeText={(v) => {
          setRecherche(v);
          setMontres(PAS_LISTE);
        }}
      />
      {recherche !== '' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            label={t('produits.recherche_effacer')}
            kind="quiet"
            onPress={() => {
              setRecherche('');
              setMontres(PAS_LISTE);
            }}
          />
        </View>
      )}
    </>
  );
  const attribution = montreAttribution(choisies.map((a) => a.supplierId)) ? { attribution: choisies.map((a) => a.supplierId) } : {};
  // One supplier with nothing listed is not an empty catalogue.
  const fournisseurChoisi = chips.length > 0 && choix !== TOUS;

  if (view.kind === 'list') {
    return (
      <S03Produits
        rows={view.rows}
        mediaBase={mediaBase}
        d={d}
        header
        onOpen={ouvrir}
        filtre={filtreEtRecherche}
        recherche={recherche}
        montres={montres}
        onVoirSuite={voirSuite}
        {...attribution}
      />
    );
  }

  if (view.kind === 'failed') {
    return (
      <Shell d={d} principal={false}>
        <Notice tone="warning">{t(view.message)}</Notice>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={t('produits.reessayer')} icon="retry" onPress={() => { void load(); }} />
        </View>
        {view.staleRows !== null && view.staleMessage !== null && (
          // A stale list is shown ONLY with its label — never silently, and
          // never as if it were current. It is searched and filtered as the
          // list is: neither needs a read.
          <>
            <Notice tone="info">{t(view.staleMessage)}</Notice>
            {filtreEtRecherche}
            {view.staleRows.length === 0 && fournisseurChoisi ? <Meta>{t('produits.vide_fournisseur')}</Meta> : null}
            <S03Produits rows={view.staleRows} mediaBase={mediaBase} d={d} onOpen={ouvrir} recherche={recherche} montres={montres} onVoirSuite={voirSuite} {...attribution} />
          </>
        )}
      </Shell>
    );
  }

  if (view.kind === 'loading') {
    return (
      <Shell d={d}>
        <Meta>{t(view.message)}</Meta>
      </Shell>
    );
  }

  if (view.kind === 'sans_cle' || view.kind === 'cle_refusee') {
    // CLE-FONDATEUR-1 — one step from working, and the step is one tap away.
    return (
      <Shell d={d} principal={false}>
        <Notice tone={view.kind === 'sans_cle' ? 'info' : 'warning'}>{t(view.message)}</Notice>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={t('console.ouvrir_operations')} onPress={() => d({ t: 'TAB', tab: 'operations' })} />
        </View>
      </Shell>
    );
  }

  // `empty` and `not_configured` — both honest states, neither an error, and
  // NEITHER reachable from a failed read (that is `produitsView`'s job).
  // AUDIT A1 (F-07) — one supplier with nothing listed is not an empty
  // catalogue: said as his, with one tap back to every product.
  const fournisseurVide = view.kind === 'empty' && fournisseurChoisi;
  return (
    <Shell d={d}>
      <Notice tone="info">{t(fournisseurVide ? 'produits.vide_fournisseur' : view.message)}</Notice>
      {fournisseurVide && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            label={t('produits.voir_tous')}
            kind="quiet"
            onPress={() => {
              setChoix(TOUS);
              setMontres(PAS_LISTE);
            }}
          />
        </View>
      )}
      {/* The supplier choice stays (pack F-07): a supplier with nothing
          listed must never strand him away from the others. It carries the
          photos notice with it. */}
      {filtre}
    </Shell>
  );
}

/**
 * The page chrome the non-list states share — one title, one primary action.
 * Where the state already offers its own way out (« Réessayer », the key),
 * that is the primary and « Lister un produit » steps back to secondary.
 */
function Shell({ d, children, principal = true }: { d: (a: A) => void; children: React.ReactNode; principal?: boolean }) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <ScrollView ref={cadreDePage} style={{ flex: 1 }} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, gap: SP.x4 }} showsVerticalScrollIndicator={false}>
      <PageHead title={t('nav.tab_produits')} wide={large} />
      {children}
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label={t('produits.lister')} icon="plus" kind={principal ? 'primary' : 'secondary'} onPress={() => d({ t: 'OPEN_WIZ' })} />
      </View>
    </ScrollView>
  );
}
