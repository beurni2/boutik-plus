import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { t } from '../i18n';
import { Btn, Chip, Field, Meta, Notice, PageHead, Panel } from '../ui/r2/kit';
import { Onglets, PageRetour } from '../v2/formulaire-r2';
import { cadreDePage, usePage } from '../ui/haut-de-page';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import {
  clearStoredOpsKey,
  readStoredOpsKey,
  resolveOperationsService,
  storeOpsKey,
  type OperationsServicePort,
  type OrderEvidence,
  type PaidOrderRow,
  type SupplierContact,
} from '../operations/service';
import {
  clearStoredCleC,
  readStoredCleC,
  resolveDispatchService,
  resolveGainsService,
  storeCleC,
  type AVerifier,
  type LivraisonRow,
  type RemboursementOperateur,
} from '../operations/dispatch-service';
import { clearStoredCleFonds, readStoredCleFonds, resolveFondsService } from '../fonds/service';
import { readStoredCleCoursiers } from '../coursiers/service';
import { resolveSeraDispatch, type BoardSera } from './sera-service';
import { nomCoursierPour } from '../gains/view';
import { effacerPhotosAppareilDabord, resolveMediaBase } from '../supply/media';
import { photoUri } from '../supply/produits-view';
import { quandOuaga } from '../sos/view';
import { SectionPlusTard } from '../ui/r2/partie-absente';
import { SignalerRefus } from './signaler';
import { RenvoyerSera } from './renvoyer-sera';
import { numeroAAppeler, telEnPaires } from './telephone';
import { Appeler, appelerQui } from './appeler';
import { NomCommande } from './reference';
import {
  aVerifierCommandes,
  attendFournisseur,
  attenteDepuis,
  chercherCommandes,
  colisRevientAuFournisseur,
  courseCommande,
  datesEtapes,
  lignesRetard,
  nomFournisseur,
  ongletsCommandes,
  phraseAlerte,
  phraseCoupees,
  phraseCourse,
  pilluleAVerifier,
  pilluleCommande,
  pilluleRemboursement,
  produitEtZone,
  raisonBlocage,
  raisonHorsCarnet,
  reference,
  routeFinie,
  segmenter,
  stadesParCommande,
  tonAttente,
  type CourseCommande,
  type OngletCommandes,
  type SegmentCommandes,
} from './view';

// PURGE-ESSAI — the two-tap decision is PURE and lives with the other ops
// decisions; these components hold substance only.
import {
  RETRAIT_IDLE,
  retraitAnnule,
  retraitDemande,
  retraitSettled,
  retraitStart,
  sweepAnnule,
  sweepAvance,
  sweepDemande,
  sweepFini,
  sweepStart,
  type RetraitUi,
} from '../operations/view';

/** CONFIER-PLUS-TARD — handing an order to a rider comes in the riders desk's
 *  own file, after the console opens (that file's foot says why). */
const sectionConfier = (): Promise<typeof import('../coursiers/zone')> => import('../coursiers/zone');

/**
 * ═══ RB-1 — THE COMMANDES TAB, REAL (founder direction 2026-08-08) ═══
 *
 * « If a buyer buys a product it comes on commandes » — this screen IS the
 * paid-order book now, the same reads the ops console's board and Livraisons
 * zones made, moved to the tab where the work actually happens. The console
 * zones retire in this same slice (his order).
 *
 * THREE DOORS, ALL ALREADY HIS, NONE RETYPED NEEDLESSLY:
 *   · the ops key (FULFILLMENT_OPS_SECRET) opens the book — SAME localStorage
 *     slot the console used, so a key he typed there opens here.
 *   · key C (CHECKOUT_OPS_SECRET) opens the buyer's contact on the Terminées
 *     detail — same slot as the old Livraisons zone.
 *   · the fund key, IF he has opened the Fonds zone once, joins the claims
 *     book so Incidents fills; absent, Incidents says honestly how to connect
 *     it rather than showing an empty list that reads as « no incidents ».
 *
 * THE 5-SECOND TEST for this screen: whose order is waiting, on whom, since
 * when. The SUPPLIER'S NAME is the loudest line of every row (his words:
 * « very noticeably visible »).
 */

// BOUTIK-R2 phase 3a — the pack's type roles: the supplier's name stays the
// loudest line of a row (his words), sentences read in the dense role.
const NOM_FORT = ty(TY.section, R.ink);
const TITRE = ty(TY.bodyStrong, R.ink);
const CORPS = ty(TY.dense, R.ink);
const PETIT = ty(TY.meta, R.muted);
const DUREE = ty(TY.stat, R.ink);

type Read =
  | { kind: 'chargement' }
  | { kind: 'echec' }
  /** CROISSANCE-1 — `incomplet`: the page cap stopped the book's read (said on screen).
   *  LIGNES-ILLISIBLES — `illisibles`: the records of the book it could not read (said on screen).
   *  `ancien` — the last read of the book did not answer: this is the one before. */
  | { kind: 'ok'; orders: readonly PaidOrderRow[]; contacts: readonly SupplierContact[]; nomsLus: boolean; incomplet?: boolean; illisibles: number; ancien?: boolean };

/**
 * Founder choices 14 and 16 — ONE DOORSTEP, ONE FAULT. The bag's card for
 * « Signaler » (and for taking a fault back) is its first article Séra
 * recorded as refused by her, as Shop+ says it, among the orders on his
 * screen: an article he retired is not a card he can open. An order Shop+
 * does not say that of gets none.
 */
export function carteDuSac(
  livraisons: ReadonlyMap<string, LivraisonRow>,
  surSonEcran: readonly { readonly orderId: string }[],
  orderId: string,
): boolean {
  const l = livraisons.get(orderId);
  if (l?.refusParAcheteuse !== true) return false;
  return (l.colis?.orderIds ?? [orderId]).find(
    (id) => livraisons.get(id)?.refusParAcheteuse === true && surSonEcran.some((o) => o.orderId === id),
  ) === orderId;
}

/** The same minute as « Opérations » and the supplier page: the tab reads the book again while it is open. */
const REFRESH_EVERY_MS = 60_000;
/** CROISSANCE-2 — the lines drawn at first, and added by each « Voir la suite »:
 *  a long book drawn whole made the tab slow to open on a small phone. */
const PAS_LISTE = 50;

export function SCommandesReel({ ouvrir = null, opsKey, onOpsKey }: {
  /** BOUTIK-R2 phase 5a — an order Finances asked to see: its page opens first. */
  ouvrir?: string | null;
  /** CLE-UNE-SEULE — in the console, the operator key lives in its frame, one
   *  home for every room: the tab receives it and says which key it saved or
   *  kept. Mounted alone, the tab holds its own. */
  opsKey?: string | null;
  onOpsKey?: (cle: string | null) => void;
} = {}) {
  const [cleSeule, setCleSeule] = useState<string | null>(() => readStoredOpsKey());
  const cle = opsKey !== undefined ? opsKey : cleSeule;
  const poser = onOpsKey ?? setCleSeule;
  /** The key this tab held was refused: its door says so. A key leaves this tab
   *  no other way, so the door never has an older refusal to take back. */
  const [cleRefusee, setCleRefusee] = useState(false);
  const service = useMemo(() => resolveOperationsService(), []);

  // UNSET ⇒ nothing, never demo — the standing law of this app's outbound
  // ports. A Commandes tab showing invented orders would have him phoning
  // suppliers about sales that never happened.
  if (service === null) {
    return (
      <PageCommandes>
        <Notice tone="info">{t('commandes.pas_relie')}</Notice>
      </PageCommandes>
    );
  }
  if (cle === null) {
    return (
      <PorteCommandes
        refusee={cleRefusee}
        onOuverte={(k) => {
          storeOpsKey(k);
          poser(k);
        }}
      />
    );
  }
  return (
    <LivreCommandes
      // CLE-UNE-SEULE — another key starts the tab again: nothing begun with
      // the refused one is left waiting on its answer.
      key={cle}
      service={service}
      cle={cle}
      ouvrir={ouvrir}
      onCleRefusee={() => {
        // CLE-UNE-SEULE — only the refused key is forgotten. A key typed in
        // another room meanwhile stays, and the tab reads again with it.
        if (readStoredOpsKey() === cle) clearStoredOpsKey();
        const k = readStoredOpsKey();
        setCleRefusee(k === null);
        poser(k);
      }}
    />
  );
}

/**
 * BOUTIK-R2 phase 3a — the page every state of the tab stands on (pack F-20):
 * one title, then the work. `outil` sits beside the title (« Actualiser »).
 */
function PageCommandes({ outil, children }: { outil?: ReactNode; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <ScrollView ref={cadreDePage} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, paddingBottom: SP.x16, gap: SP.x4 }} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: SP.x3 }}>
        <PageHead title={t('commandes.titre')} wide={large} />
        {outil}
      </View>
      {children}
    </ScrollView>
  );
}

/** The same door as the console's: his operator key, typed once, his device. */
function PorteCommandes({ refusee, onOuverte }: { refusee: boolean; onOuverte: (cle: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <PageCommandes>
      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        <Text style={TITRE}>{t('commandes.cle_titre')}</Text>
        {refusee && <Notice tone="warning">{t('operations.cle_refusee')}</Notice>}
        <Text style={CORPS}>{t('commandes.cle_aide')}</Text>
        <Field label={t('commandes.cle_placeholder')} value={draft} onChangeText={setDraft} secret />
        <Btn
          label={t('commandes.cle_entrer')}
          icon="check"
          onPress={() => {
            if (draft.trim() !== '') onOuverte(draft.trim());
          }}
        />
      </Panel>
    </PageCommandes>
  );
}

function LivreCommandes({
  service,
  cle,
  ouvrir,
  onCleRefusee,
}: {
  service: OperationsServicePort;
  cle: string;
  ouvrir: string | null;
  onCleRefusee: () => void;
}) {
  const [read, setRead] = useState<Read>({ kind: 'chargement' });
  // BOUTIK-R2 phase 3a — « Tous » first (pack F-20); an order opens on its own page.
  const [onglet, setOnglet] = useState<OngletCommandes>('tous');
  const [ouvert, setOuvert] = useState<string | null>(ouvrir);
  /** CROISSANCE-2 — how many lines of the tab are drawn; a new tab starts again at the first step. */
  const [montrees, setMontrees] = useState(PAS_LISTE);
  /** COMMANDE-RETROUVEE-1 — what he looks for: it stands while he opens an order and comes back. */
  const [cherche, setCherche] = useState('');
  /** The order he opened last: back on the list it is still drawn, wherever the book now puts it. */
  const [vu, setVu] = useState<string | null>(ouvrir);
  /** The open page closed by itself because its order left the book — or the
   *  order another screen asked for is not in it: said once on the list. */
  const [partie, setPartie] = useState<string | null>(null);
  /** REPONSE-PERDUE — the order whose act got no answer and went through all
   *  the same, as the book read again showed: said on its page, and on the
   *  list when the page closed because the order left it. */
  const [passee, setPassee] = useState<string | null>(null);
  /** Whether the open order's page was ever drawn (an order asked by Finances may never be). */
  const pageVue = useRef(false);
  /** The test-order sweep is running: a row does not open under it (its result would be lost). */
  const [balayage, setBalayage] = useState(false);
  /** Claim-carrying orderIds; null = the fund key is not connected; `illisible` = the key is there and the claims could not be read;
   *  `pas_lu` = the key is there and its first read has not answered yet. */
  const [claims, setClaims] = useState<ReadonlySet<string> | null | 'illisible' | 'pas_lu'>(() =>
    readStoredCleFonds() !== null ? 'pas_lu' : null,
  );
  /** Only the newest read may write the screen: a slow minute's read never puts an older book back. */
  const lecture = useRef(0);
  /**
   * BOUTIK-FLOW (founder 2026-08-09) — the two facts that split the road into
   * his three stages, each from ITS OWN authority and never inferred:
   *   · the Séra board — whose live assignments say EN ROUTE (and name the
   *     carrier on the row);
   *   · the gains read — whose `livree` says DELIVERED (the settlement's own
   *     word, SE-LIVE-5).
   * Both best-effort: a missing key or a down Worker degrades rows toward
   * « Prêt à livrer » — true-but-colder, and the confier door re-refuses a
   * double relay by itself.
   */
  const [boardSera, setBoardSera] = useState<BoardSera | null>(null);
  const [livrees, setLivrees] = useState<ReadonlySet<string>>(new Set());
  /**
   * REMBOURSEMENT-2 + REMBOURSABLE-1 (AUDIT-B+2 F-69) — the key-C rows, read
   * ONCE for the whole tab: the refunds Shop+ is running AND, for the card he
   * opens, the buyer's number the courier brief needs. Each card used to read
   * every page of every buyer again; it now takes its row from here.
   * `cle_c_absente` when no key C is on this device (or Shop+ refused it).
   */
  const [livraisons, setLivraisons] = useState<ReadonlyMap<string, LivraisonRow> | 'chargement' | 'cle_c_absente' | 'echec'>(
    () => (readStoredCleC() === null ? 'cle_c_absente' : 'chargement'),
  );
  /** REMBOURSABLE-1 (F-61) — one of the best-effort reads (Séra, gains, Shop+)
   *  did not answer. Said once at the top: the book's own marks still class
   *  every order, but what only those reads know is missing. */
  const [lectureEchouee, setLectureEchouee] = useState(false);
  /** Shop+ refused the key C this device held — the door says so. */
  const [cleCRefusee, setCleCRefusee] = useState(false);
  /** The key-C sweep stopped at its page cap: its « À vérifier » count is not
   *  claimed (the partial-read banner already says something is missing). */
  const [livraisonsIncompletes, setLivraisonsIncompletes] = useState(false);
  /** Payment messages Shop+ refused and holds for him to read: a number, or
   *  `illisible` when the count could not be read — never shown as zero. */
  const [dlq, setDlq] = useState<number | 'illisible' | null>(null);
  // An order Finances asked for that the book does not hold opens here, if Shop+ flags it.
  const [ouvertHorsCarnet, setOuvertHorsCarnet] = useState<string | null>(ouvrir);
  const mediaBase = useMemo(() => resolveMediaBase(), []);

  const charger = useCallback(async (): Promise<void> => {
    // QUIET refresh (verifier finding, RELAIS-REPRISE): a recharge that
    // already holds the book keeps it on screen while refetching — the
    // post-confier reload must read as the row MOVING to « En route », never
    // as the whole screen flashing back to a loader.
    lecture.current += 1;
    const n = lecture.current;
    const perimee = (): boolean => n !== lecture.current;
    setRead((prev) => (prev.kind === 'ok' ? prev : { kind: 'chargement' }));
    const [orders, contacts] = await Promise.all([
      service.listPaidOrders(cle),
      service.listSupplierContacts(cle),
    ]);
    if (perimee()) return;
    if (!orders.ok) {
      if (orders.reason === 'bad_key') onCleRefusee();
      else {
        // A minute that gets no answer never blanks a book already on screen:
        // it stays, and the top line says a read did not answer. The wall is
        // only for a book never read.
        setRead((prev) => (prev.kind === 'ok' ? { ...prev, ancien: true } : { kind: 'echec' }));
        setLectureEchouee(true);
      }
      return;
    }
    // A contacts failure never blanks the BOOK — names degrade to supplier
    // ids (true, just colder); the board itself is the load-bearing read. Nor
    // does it take back the cards already here: a shop's place would leave them.
    setRead((prev) => ({
      kind: 'ok', orders: orders.orders,
      contacts: contacts.ok ? contacts.contacts : prev.kind === 'ok' ? prev.contacts : [], nomsLus: contacts.ok,
      ...(orders.incomplet === true ? { incomplet: true } : {}),
      illisibles: orders.illisibles,
    }));

    let echec = false;
    const cleSera = readStoredCleCoursiers();
    const dispatchSera = cleSera === null ? null : resolveSeraDispatch();
    if (cleSera !== null && dispatchSera !== null) {
      const b = await dispatchSera.board(cleSera);
      if (perimee()) return;
      if (b.kind === 'ok') setBoardSera(b.value);
      else echec = true;
    }
    const cleC = readStoredCleC();
    const gains = resolveGainsService();
    if (cleC !== null && gains !== null) {
      const g = await gains.listGains(cleC);
      if (perimee()) return;
      if (g.ok) {
        setLivrees(new Set(g.rows.filter((r) => r.livree).map((r) => r.orderId)));
        // A sale it could not read may be a delivered order: said as a partial read.
        if (g.illisibles > 0) echec = true;
      }
      else echec = true;
    }
    const dispatch = resolveDispatchService();
    // The count is shown only when THIS pass read it.
    if (cleC === null || dispatch === null) {
      setLivraisons('cle_c_absente');
      setDlq(null);
    }
    else {
      const l = await dispatch.listLivraisons(cleC);
      if (perimee()) return;
      if (l.ok) {
        setLivraisons(new Map(l.rows.map((r) => [r.orderId, r] as const)));
        // A row it could not read may be one Shop+ flags: no « À vérifier » count either.
        setLivraisonsIncompletes(l.incomplet || l.illisibles > 0);
        // A sweep the page cap cut short is a partial read, said as one.
        if (l.incomplet || l.illisibles > 0) echec = true;
        const d = await dispatch.compterDlq(cleC);
        if (perimee()) return;
        setDlq(d.ok ? d.n : d.reason === 'bad_key' ? null : 'illisible');
      }
      else if (l.reason === 'bad_key') {
        // CLE-UNE-SEULE — a key C typed in another room meanwhile was not the
        // one refused: it stays, and the tab reads again with it.
        if (readStoredCleC() !== cleC) {
          void charger();
          return;
        }
        // A refused key C clears back to its door — the rotation moment, same
        // law as every stored key in this app.
        clearStoredCleC();
        setCleCRefusee(true);
        setLivraisons('cle_c_absente');
        setDlq(null);
      } else {
        echec = true;
        setLivraisons('echec');
        setDlq(null);
      }
    }
    setLectureEchouee(echec);

    // Incidents: joined from the claims book ONLY when the fund key is
    // already on this device (typed once in the Fonds zone). Best-effort —
    // a failure leaves null, and null renders the honest « pas relié » state,
    // never an empty list pretending nothing is signaled. Two bounded reads:
    // the open claims and the 100 most recently closed.
    // A read that fails is never « no incident »: the key stays, and the tab
    // says the incidents cannot be read until a later read can. A refused key
    // is cleared, back to the line that asks for it.
    const cleFonds = readStoredCleFonds();
    const fonds = cleFonds === null ? null : resolveFondsService();
    if (cleFonds !== null && fonds !== null) {
      const signalees = await fonds.lireSignalees(cleFonds);
      if (perimee()) return;
      if (signalees.ok) setClaims(signalees.orderIds);
      else if (signalees.reason === 'bad_key') {
        // CLE-UNE-SEULE — the same for a fund key typed meanwhile.
        if (readStoredCleFonds() !== cleFonds) {
          void charger();
          return;
        }
        clearStoredCleFonds();
        setClaims(null);
      } else setClaims('illisible');
    } else setClaims(null);
  }, [service, cle, onCleRefusee]);

  useEffect(() => {
    void charger();
    return rafraichirQuandVisible(() => charger(), REFRESH_EVERY_MS);
  }, [charger]);
  // The order's page is a layer: the browser's Back closes it first.
  const retour = usePage(ouvert === null ? null : `commande:${ouvert}`, () => {
    setPassee(null);
    setOuvert(null);
  });
  // An order the book no longer holds (he retired it, or the read was cut
  // short) has no page to stay on: back to the list, which says so.
  useEffect(() => {
    if (ouvert === null || read.kind !== 'ok') return;
    if (read.orders.some((o) => o.orderId === ouvert)) {
      pageVue.current = true;
      return;
    }
    setOuvert(null);
    setPartie(pageVue.current ? 'commandes.page_partie' : 'commandes.page_introuvable');
  }, [ouvert, read]);

  if (read.kind === 'chargement') {
    return (
      <PageCommandes>
        <Meta>{t('commandes.chargement')}</Meta>
      </PageCommandes>
    );
  }
  if (read.kind === 'echec') {
    return (
      <PageCommandes>
        <Notice tone="warning">{t('commandes.echec')}</Notice>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={() => void charger()} />
        </View>
      </PageCommandes>
    );
  }

  const enRoute = new Set(boardSera?.affectations.map((a) => a.orderId) ?? []);
  /**
   * COLIS-FOURNISSEUR-1 — for an order in a package, the names of every
   * article in it (the rider's door reads them: refuse one, keep the rest).
   * A product name, bounded to the one line Séra accepts; an article whose
   * name is unknown is simply not named (the rider then reads « Article n »).
   * An article its supplier refused does not travel (Séra holds it
   * `cancelled`), so it is never named: Séra refuses a name outside the bag.
   */
  const articlesColis = (row: PaidOrderRow): { orderId: string; libelle: string }[] =>
    (row.colis?.orderIds ?? []).flatMap((id) => {
      const membre = read.orders.find((o) => o.orderId === id);
      if (membre?.fulfillment?.refusedAt !== undefined) return [];
      const nom = membre?.productName.trim() ?? '';
      if (nom === '') return [];
      return [{ orderId: id, libelle: nom.length > 80 ? `${nom.slice(0, 79)}…` : nom }];
    });
  /** An article of a parcel: does another article of it still travel? One
   *  cancelled, refused or back home does not; one this read does not hold is
   *  not known to have stopped, so it still counts. */
  const resteDuColisPart = (row: PaidOrderRow): boolean =>
    (row.colis?.orderIds ?? []).some((id) => {
      if (id === row.orderId) return false;
      const f = read.orders.find((o) => o.orderId === id)?.fulfillment;
      return f?.refusedAt === undefined && f?.pickupRefusedAt === undefined && f?.returnedAt === undefined;
    });
  const remboursements = new Map<string, RemboursementOperateur>(
    typeof livraisons === 'object'
      ? [...livraisons.values()].flatMap((r) => (r.remboursement !== undefined ? [[r.orderId, r.remboursement] as const] : []))
      : [],
  );
  const incidentsIllisibles = claims === 'illisible';
  const incidentsPasLus = claims === 'pas_lu';
  const lus = segmenter(read.orders, claims === null || typeof claims === 'string' ? new Set() : claims, enRoute, livrees, new Set(remboursements.keys()));
  // While the incidents cannot be read, or are not read yet, a delivered order
  // may be contested: « Terminées » holds them back rather than file them as finished.
  const segments = incidentsIllisibles || incidentsPasLus ? { ...lus, terminees: [] } : lus;
  const vus = ongletsCommandes(segments);
  // COMMANDE-RETROUVEE-1 — a search looks in the whole book, whatever tab he was
  // on; a delivered order held back above is found too, beside the line that
  // says its incidents are not read.
  const trouvees = chercherCommandes(cherche, ongletsCommandes(lus).tous, read.contacts, typeof livraisons === 'object' ? livraisons : null);
  const rows = trouvees?.commandes ?? vus[onglet];
  const dessinees = rows.slice(0, Math.max(montrees, rows.findIndex((o) => o.orderId === vu) + 1));
  const suite = dessinees.length < rows.length || (trouvees !== null && montrees < trouvees.horsCarnet.length);
  const nTrouvees = trouvees === null ? 0 : trouvees.commandes.length + trouvees.horsCarnet.length;
  // A read that did not answer may answer next time; a line nobody can read, or a page cap, will not.
  const aRelire = livraisons === 'echec' || !read.nomsLus || read.ancien === true;
  // Nothing found is his typing's fault only when all a search looks in was read.
  const rienTrouve = livraisons === 'chargement'
    ? 'commandes.chargement'
    : aRelire || livraisonsIncompletes || read.incomplet === true || read.illisibles > 0
      ? 'commandes.recherche_partielle'
      : livraisons === 'cle_c_absente'
        ? 'commandes.recherche_sans_cle'
        : 'commandes.recherche_vide';
  // Each order's own stage, whichever tab shows it: the row's word and the page's acts.
  const stades = stadesParCommande(lus);
  const now = Date.now();
  // The banner points at « Incidents »: only orders in his book are ever there (an
  // off-book blocked refund says so on its own card above the segments).
  const bloques = [...remboursements].filter(([id, r]) => r.etat === 'bloque' && read.orders.some((o) => o.orderId === id)).length;
  const livraisonDe = (orderId: string): LivraisonRow | 'chargement' | 'cle_c_absente' | 'echec' =>
    typeof livraisons === 'object' ? (livraisons.get(orderId) ?? 'echec') : livraisons;
  const aVerifier = typeof livraisons === 'object'
    ? aVerifierCommandes(livraisons, new Set(read.orders.map((o) => o.orderId)))
    : null;
  const porteDuSac = (orderId: string): boolean =>
    typeof livraisons === 'object' && carteDuSac(livraisons, read.orders, orderId);
  // The tabs that would show a delivered order: while the incidents are not
  // read, they say so rather than read as complete.
  const montreTerminees = trouvees !== null || onglet === 'tous' || onglet === 'terminees' || onglet === 'incidents';

  /** LIEU-BOUTIQUE-1 — a card he just saved stands at once, for every order of
   *  that supplier; the read that follows is the truth, when it answers. */
  const poserCarte = (carte: SupplierContact): void => {
    setRead((prev) => (prev.kind === 'ok' ? { ...prev, contacts: prev.contacts.map((c) => (c.supplierId === carte.supplierId ? carte : c)) } : prev));
    void charger();
  };
  const poserCleC = (k: string): void => {
    storeCleC(k);
    setCleCRefusee(false);
    setLivraisons('chargement');
    void charger();
  };
  const chercher = (saisie: string): void => {
    setCherche(saisie);
    setPartie(null);
    setPassee(null);
    setMontrees(PAS_LISTE);
    setVu(null);
  };

  // BOUTIK-R2 phase 3a (pack F-27) — an order opens on its own page; « Retour »
  // and the browser's Back come back to the same tab. The minute's re-read
  // keeps the page on the order, whatever stage it moves to.
  const ouverte = ouvert === null ? undefined : read.orders.find((o) => o.orderId === ouvert);
  if (ouverte !== undefined) {
    const o = ouverte;
    return (
      <PageCommande
        row={o}
        segment={stades.get(o.orderId) ?? 'a_traiter'}
        contacts={read.contacts}
        cartesLues={read.nomsLus}
        onCarte={poserCarte}
        nowMs={now}
        onRetour={retour}
        service={service}
        cle={cle}
        mediaBase={mediaBase}
        course={courseCommande(o, boardSera)}
        coursier={nomCoursierPour(o.orderId, boardSera)}
        sansCoursier={boardSera !== null && !enRoute.has(o.orderId)}
        articlesColis={articlesColis(o)}
        resteDuColisPart={resteDuColisPart(o)}
        remboursement={remboursements.get(o.orderId)}
        aVerifier={typeof livraisons === 'object' ? livraisons.get(o.orderId)?.aVerifier : undefined}
        livraison={livraisonDe(o.orderId)}
        porteDuSac={porteDuSac(o.orderId)}
        cleCRefusee={cleCRefusee}
        onCleC={poserCleC}
        onCleCRefusee={(refusee) => {
          // CLE-UNE-SEULE — an act refused on a key C that is no longer the
          // stored one: the newer key stays, and the page reads again with it,
          // as when he types one here.
          if (readStoredCleC() !== refusee) {
            setLivraisons('chargement');
            void charger();
            return;
          }
          clearStoredCleC();
          setCleCRefusee(true);
          setLivraisons('cle_c_absente');
          setDlq(null);
        }}
        onChanged={() => void charger()}
        passe={passee === o.orderId}
        onPasse={() => {
          setPassee(o.orderId);
          void charger();
        }}
        onCleRefusee={onCleRefusee}
        lectureEchouee={lectureEchouee}
        incomplet={read.incomplet === true}
        // INCIDENTS-NON-LUS — no fund key on this device is not « read, none ».
        incidentsInconnus={incidentsIllisibles ? 'illisibles' : incidentsPasLus ? 'pas_lus' : claims === null ? 'sans_cle' : null}
      />
    );
  }

  return (
    <PageCommandes outil={<Btn kind="quiet" icon="retry" label={t('operations.actualiser')} onPress={() => { void charger(); }} />}>
      {/* REMBOURSEMENT-2 — a buyer's refund that cannot finish by itself is
          the one thing on this tab nobody else will notice: said at the top,
          whatever tab is open. */}
      {bloques > 0 && (
        <Notice tone="danger">
          {bloques === 1
            ? t('commandes.remb_bloque_un')
            : t('commandes.remb_bloques_n').replace('{n}', String(bloques))}
        </Notice>
      )}
      {lectureEchouee && <Notice tone="info">{t('commandes.lecture_partielle')}</Notice>}
      {read.incomplet === true && <Notice tone="warning">{t('operations.carnet_partiel')}</Notice>}
      {/* LIGNES-ILLISIBLES — records of his book it could not read are in no tab: said once, above them all. */}
      {read.illisibles > 0 && (
        <Notice tone="warning">
          {read.illisibles === 1 ? t('listes.illisibles_une') : t('listes.illisibles_n').replace('{n}', String(read.illisibles))}
        </Notice>
      )}
      {passee !== null && <Notice tone="success">{t('reponse.passe')}</Notice>}
      {partie !== null && <Notice tone="info">{t(partie)}</Notice>}
      {/* « À vérifier » — what Shop+'s own records flag on his orders, counted
          once per order. A sweep cut short claims no count. */}
      {aVerifier !== null && aVerifier.total > 0 && !livraisonsIncompletes && (
        <Notice tone="warning">
          {aVerifier.total === 1
            ? t('commandes.a_verifier_un')
            : t('commandes.a_verifier_n').replace('{n}', String(aVerifier.total))}
        </Notice>
      )}
      {typeof dlq === 'number' && dlq > 0 ? (
        <Notice tone="warning">
          {dlq === 1 ? t('commandes.dlq_un') : t('commandes.dlq_n').replace('{n}', String(dlq))}
        </Notice>
      ) : dlq === 'illisible' ? (
        <Notice tone="info">{t('commandes.dlq_illisible')}</Notice>
      ) : null}
      {/* COMMANDE-RETROUVEE-1 — a buyer calls: he looks for her order by what
          she can say, or by what he knows. It filters, and never opens one by
          itself: two orders can share a reference. Closed while the sweep runs:
          a search would take its progress, and its result, off the screen. */}
      <Field
        label={t('commandes.recherche')}
        hint={t(balayage ? 'commandes.recherche_attendre' : 'commandes.recherche_aide')}
        value={cherche}
        onChangeText={chercher}
        code
        disabled={balayage}
      />
      {cherche !== '' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="quiet" label={t('produits.recherche_effacer')} disabled={balayage} onPress={() => chercher('')} />
        </View>
      )}
      {trouvees !== null && (
        <View role="status" aria-live="polite" style={{ gap: SP.x1 }}>
          <Text style={TITRE}>
            {nTrouvees > 0
              ? nTrouvees === 1 ? t('commandes.trouvee_une') : t('commandes.trouvees_n').replace('{n}', String(nTrouvees))
              : t(rienTrouve)}
          </Text>
          {nTrouvees === 0 && rienTrouve === 'commandes.recherche_partielle' && aRelire && <Meta>{t('commandes.recherche_relire')}</Meta>}
          {trouvees.parNumero && typeof livraisons === 'object' && <Meta>{t('commandes.recherche_numero')}</Meta>}
          {trouvees.parNumero && nTrouvees > 0 && livraisons === 'cle_c_absente' && <Meta>{t('commandes.recherche_numero_sans_cle')}</Meta>}
        </View>
      )}
      {/* Her phone, and an order nobody paid, are in Shop+'s own list: without its key, the key's door. */}
      {trouvees !== null && nTrouvees === 0 && livraisons === 'cle_c_absente' && <PorteCleC refusee={cleCRefusee} onCleC={poserCleC} />}
      {/* Orders Shop+ flags that the supplier's book does not hold yet — or, in
          a search, the ones found that it does not hold: only what identifies
          the order — never the buyer's contact. */}
      {(trouvees !== null ? trouvees.horsCarnet.slice(0, montrees) : (aVerifier?.horsCarnet ?? [])).map((r) => (
        <CarteHorsCarnet
          key={r.orderId}
          row={r}
          nowMs={now}
          ouvert={ouvertHorsCarnet === r.orderId}
          onToggle={() => setOuvertHorsCarnet(ouvertHorsCarnet === r.orderId ? null : r.orderId)}
        />
      ))}
      {trouvees === null && (
        <Onglets
          items={ONGLETS.map((o) => ({
            cle: o.cle,
            label: t(o.label),
            // While the incidents are not read, a count that may still move is not given.
            n: (incidentsIllisibles || incidentsPasLus) && (o.cle === 'tous' || o.cle === 'terminees' || o.cle === 'incidents')
              ? undefined
              : vus[o.cle].length,
            actif: onglet === o.cle,
            onPress: () => {
              setPartie(null);
              setPassee(null);
              setOnglet(o.cle);
              setMontrees(PAS_LISTE);
              setVu(null);
            },
          }))}
        />
      )}

      {trouvees === null && onglet === 'incidents' && claims === null && <Notice tone="info">{t('commandes.incidents_pas_relie')}</Notice>}
      {incidentsIllisibles && montreTerminees && <Notice tone="warning">{t('commandes.incidents_illisibles')}</Notice>}
      {incidentsPasLus && montreTerminees && <Meta>{t('commandes.incidents_chargement')}</Meta>}

      {rows.length === 0 && !suite && (trouvees !== null || read.illisibles > 0 || ((incidentsIllisibles || incidentsPasLus) && montreTerminees)) ? null : rows.length === 0 && !suite ? (
        <Meta>{t(ONGLETS.find((o) => o.cle === onglet)?.vide ?? 'commandes.vide_tous')}</Meta>
      ) : (
        <View style={{ gap: SP.x3 }}>
          {dessinees.map((o) => (
            <RangeeCommande
              key={o.orderId}
              row={o}
              segment={stades.get(o.orderId) ?? 'a_traiter'}
              contacts={read.contacts}
              nowMs={now}
              mediaBase={mediaBase}
              course={courseCommande(o, boardSera)}
              remboursement={remboursements.get(o.orderId)}
              shopLu={typeof livraisonDe(o.orderId) === 'object'}
              aVerifier={typeof livraisons === 'object' ? livraisons.get(o.orderId)?.aVerifier : undefined}
              enPause={balayage}
              onOuvrir={() => {
                setPartie(null);
                setPassee(null);
                setVu(o.orderId);
                setOuvert(o.orderId);
              }}
            />
          ))}
          {suite && (
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn kind="secondary" label={t('listes.voir_suite')} onPress={() => setMontrees(Math.max(montrees, dessinees.length) + PAS_LISTE)} />
            </View>
          )}
        </View>
      )}

      {/* PURGE-ESSAI — the sweep, UNDER the list and never above it: a
          destructive control does not greet him. It loops the rows he can
          SEE, one named call each; the Worker has no « retirer tout ».
          CROISSANCE-2: the rows he can see are the drawn ones.
          COMMANDE-RETROUVEE-1: never on what a search found. */}
      {rows.length > 0 && trouvees === null ? (
        // KEYED BY TAB (verifier MAJOR, round 1): switching tabs must
        // START THE QUESTION OVER, never carry a standing confirmation onto
        // a different set of rows. Belt and braces — the confirmed ids now
        // travel inside the question too, so the loop can only ever remove
        // what he was actually shown.
        <BalayageEssai
          key={onglet}
          rows={dessinees}
          service={service}
          cle={cle}
          onChanged={() => void charger()}
          onCleRefusee={onCleRefusee}
          onEnCours={setBalayage}
        />
      ) : null}
    </PageCommandes>
  );
}

/** The pack's tabs (F-20 to F-26), each with what it says when it holds nothing. */
const ONGLETS: readonly { readonly cle: OngletCommandes; readonly label: string; readonly vide: string }[] = [
  { cle: 'tous', label: 'commandes.seg_tous', vide: 'commandes.vide_tous' },
  { cle: 'a_accepter', label: 'commandes.seg_a_accepter', vide: 'commandes.vide_a_accepter' },
  { cle: 'preparation', label: 'commandes.seg_preparation', vide: 'commandes.vide_preparation' },
  { cle: 'pret', label: 'commandes.seg_pret', vide: 'commandes.vide_pret' },
  { cle: 'en_route', label: 'commandes.seg_en_route', vide: 'commandes.vide_en_route' },
  { cle: 'terminees', label: 'commandes.seg_terminees', vide: 'commandes.vide_terminees' },
  { cle: 'incidents', label: 'commandes.seg_incidents', vide: 'commandes.vide_incidents' },
];

/**
 * PURGE-ESSAI — « Retirer les commandes finies » for the segment on screen.
 *
 * RETRAIT-PAYE-1 — it offers only the rows whose road the book says has ended
 * (`routeFinie`); a paid order still on its way is never asked about, and is
 * counted in « Gardées » with any the book itself keeps (`route_en_cours`).
 *
 * ONE CONFIRMATION FOR THE SET, naming the count he is about to lose and
 * saying plainly that his products stay. Then one call per row, sequential
 * (the board is small and a serial loop keeps the progress line true), each
 * failure counted rather than swallowed: the closing sentence says how many
 * left and how many did not, and the rows that survived are still on screen
 * to try again. Nothing here reports a removal the book did not confirm.
 */
function BalayageEssai({ rows, service, cle, onChanged, onCleRefusee, onEnCours }: {
  rows: readonly PaidOrderRow[];
  service: OperationsServicePort;
  cle: string;
  onChanged: () => void;
  onCleRefusee: () => void;
  /** Running or not: the list keeps its rows shut while it runs. */
  onEnCours: (enCours: boolean) => void;
}) {
  const [ui, setUi] = useState<RetraitUi>(RETRAIT_IDLE);
  /** REMBOURSABLE-1 (F-37) — rows the book kept because a refund notice has
   *  not reached Shop+ yet: counted apart, and said, never « pas pu ». */
  const [enAttente, setEnAttente] = useState(0);
  const [gardees, setGardees] = useState(0);
  const finies = rows.filter(routeFinie);
  const sweep = ui.sweep;
  if (sweep.kind === 'idle' && finies.length === 0) return null;
  return (
    <View style={{ marginTop: SP.x4, paddingTop: SP.x4, borderTopWidth: 1, borderTopColor: R.border, gap: SP.x2, alignItems: 'flex-start' }}>
      {sweep.kind === 'encours' ? (
        <Text style={PETIT}>
          {t('operations.balayage_encours').replace('{n}', String(sweep.faits)).replace('{t}', String(sweep.total))}
        </Text>
      ) : sweep.kind === 'demande' ? (
        <>
          <Text style={CORPS}>
            {sweep.orderIds.length === 1
              ? t('operations.balayage_question_une')
              : t('operations.balayage_question').replace('{n}', String(sweep.orderIds.length))}
          </Text>
          <Btn
            kind="danger"
            label={t('operations.balayage_oui')}
            onPress={() => {
              const started = sweepStart(ui);
              if (started === null) return void 0;
              setUi(started.ui);
              onEnCours(true);
              // Sequential on purpose: the progress line must be true, and a
              // console mid-purge must not fire a burst at the book.
              void (async () => {
                let vivant = started.ui;
                let faits = 0;
                let echecs = 0;
                let attente = 0;
                let route = 0;
                const laissees = rows.length - finies.length;
                let cleRefusee = false;
                // THE CONFIRMED SET, never the current rows (verifier MAJOR).
                for (const orderId of started.orderIds) {
                  const r = await service.retirerCommande(cle, orderId);
                  if (r.ok) {
                    faits += 1;
                    // The « prêt » photograph the book let go with this order:
                    // the same device-first erase as the card's « Retirer ».
                    await effacerPhotosAppareilDabord(r.refs);
                  }
                  else if (r.reason === 'refus_en_attente') attente += 1;
                  else if (r.reason === 'route_en_cours') route += 1;
                  else {
                    echecs += 1;
                    // A refused key is not N stubborn orders — say the true
                    // thing once and stop blaming the rows.
                    if (r.reason === 'bad_key') cleRefusee = true;
                  }
                  vivant = sweepAvance(vivant);
                  setUi(vivant);
                  if (cleRefusee) break;
                }
                setEnAttente(attente);
                setGardees(laissees + route);
                setUi(sweepFini(vivant, faits, echecs));
                onEnCours(false);
                if (cleRefusee) onCleRefusee();
                else onChanged();
              })();
            }}
          />
          <Btn kind="secondary" label={t('operations.retrait_annuler')} onPress={() => setUi(sweepAnnule(ui))} />
        </>
      ) : sweep.kind === 'fini' ? (
        <>
          <Text style={PETIT}>
            {sweep.echecs === 0
              ? sweep.faits === 1
                ? t('operations.balayage_fini_une')
                : t('operations.balayage_fini').replace('{n}', String(sweep.faits))
              : t('operations.balayage_reste')
                  .replace('{n}', String(sweep.faits))
                  .replace('{e}', String(sweep.echecs))}
          </Text>
          {gardees > 0 ? (
            <Text style={PETIT}>
              {gardees === 1
                ? t('operations.balayage_route_en_cours_une')
                : t('operations.balayage_route_en_cours').replace('{n}', String(gardees))}
            </Text>
          ) : null}
          {enAttente > 0 ? (
            <Text style={PETIT}>{t('operations.balayage_refus_en_attente').replace('{n}', String(enAttente))}</Text>
          ) : null}
        </>
      ) : (
        <Btn
          kind="quiet"
          label={t('operations.balayage_action')}
          onPress={() => {
            const asked = sweepDemande(ui, finies.map((o) => o.orderId));
            if (asked === null) return void 0;
            setUi(asked);
          }}
        />
      )}
    </View>
  );
}

/** The R2 status tones for the pill's three moods (pack C06). */
const TON_PILULE = { ok: 'success', alerte: 'danger', attente: 'warning' } as const;

/**
 * An order's photograph in its row: the WHOLE product on the canvas (pack doc
 * 03, the founder's 2026-07-27 « the frame is not making the product show
 * entirely »). No photograph, or one that failed, takes no room: the
 * supplier's name stays the loudest line either way.
 */
function VignetteCommande({ uri }: { uri: string | null }) {
  const [cassee, setCassee] = useState<string | null>(null);
  // No photo keeps the photo's place, so every row's words start at the same line.
  if (uri === null || uri === '' || cassee === uri) {
    return <View style={{ width: SP.x16, height: SP.x16, borderRadius: RAD.control, borderWidth: 1, borderColor: R.border, backgroundColor: R.canvas }} />;
  }
  return (
    <Image
      source={{ uri }}
      style={{ width: SP.x16, height: SP.x16, borderRadius: RAD.control, backgroundColor: R.canvas }}
      resizeMode="contain"
      onError={() => setCassee(uri)}
    />
  );
}

/** COMMANDE-RETROUVEE-1 — the order's short name, in the words the buyer reads on her phone. */
function Reference({ orderId }: { orderId: string }) {
  return <Meta strong>{reference(orderId)}</Meta>;
}

/**
 * What stopped this order, in one line, when something did. SUIVI-VRAI-1:
 * where it ended before her, her refund is said as Shop+ states it today
 * (« sera » until it is confirmed, « est » once it is, nothing when nothing
 * was paid, and nothing when Shop+ was not read); a parcel she did not receive
 * is on its way back, then back; and on an order he cancelled after a rider
 * sealed it, where that parcel is.
 */
function ligneArret(row: PaidOrderRow, segment: SegmentCommandes, remboursement: RemboursementOperateur | undefined, shopLu: boolean, course: CourseCommande | null): string | null {
  const raison = raisonBlocage(remboursement);
  if (raison !== null) return t(raison);
  const f = row.fulfillment;
  const fin = (ligne: string, suite: string | null = null): string => {
    const remb = !shopLu || remboursement?.etat === 'rien' ? null : remboursement?.etat === 'fait' ? 'commandes.remb_fait_ligne' : 'commandes.remb_a_venir_ligne';
    return [ligne, remb, suite].flatMap((cle) => (cle === null ? [] : [t(cle)])).join(' ');
  };
  if (f?.refusedAt !== undefined) {
    if (f.refusPar !== 'fondateur') return t('commandes.refusee_ligne');
    return fin(
      'commandes.annulee_ligne',
      f.returnedAt !== undefined ? 'commandes.revenue_ligne'
      : course?.etape === 'retour' ? 'commandes.annulee_revient_ligne'
      : course?.enMain === true ? 'commandes.annulee_coursier_ligne'
      : null,
    );
  }
  if (f?.pickupRefusedAt !== undefined) return fin('commandes.ramassage_refuse_ligne');
  if (f?.lostAt !== undefined) return fin('commandes.perdue_ligne');
  if (f?.returnedAt !== undefined) return t(f.refuseePorteAt !== undefined ? 'commandes.revenue_porte_ligne' : 'commandes.revenue_ligne');
  // Never on an order delivered after all: the book can hold both marks, and Shop+ can say it first.
  if (colisRevientAuFournisseur(row, course) && f?.deliveredAt === undefined && segment !== 'terminees') return t('commandes.revient_ligne');
  return null;
}

/**
 * BOUTIK-R2 phase 3a (pack F-20 to F-26) — one order in the list: whose it is
 * (the loudest line, his words), where it stands, what and where, its number,
 * and on an order still waiting on its supplier, since when. The whole row
 * opens the order's page.
 */
function RangeeCommande({ row, segment, contacts, nowMs, mediaBase, course, remboursement, shopLu, aVerifier, enPause, onOuvrir }: {
  row: PaidOrderRow;
  segment: SegmentCommandes;
  contacts: readonly SupplierContact[];
  nowMs: number;
  mediaBase: string | null;
  course: CourseCommande | null;
  remboursement: RemboursementOperateur | undefined;
  /** Shop+ gave its word on this order: without it, nothing is said of her refund. */
  shopLu: boolean;
  aVerifier: AVerifier | undefined;
  enPause: boolean;
  onOuvrir: () => void;
}) {
  const qui = nomFournisseur(row.supplierId, contacts);
  const pill = pilluleCommande(row, segment, remboursement, course);
  const pillAVerifier = pilluleAVerifier(aVerifier);
  const arret = ligneArret(row, segment, remboursement, shopLu, course);
  const retards = lignesRetard(row, new Date(nowMs));
  const brut = segment === 'a_traiter' ? attenteDepuis(row.paidAt, nowMs) : '';
  const depuis = brut === '' ? null : brut === 'commandes.instant' ? t(brut) : `${t('commandes.attente_depuis')} ${brut}`;
  const dates = datesEtapes(row);
  return (
    <Pressable onPress={onOuvrir} disabled={enPause} accessibilityRole="button">
      {({ pressed }) => (
        <Panel style={[{ flexDirection: 'row', gap: SP.x3, alignItems: 'flex-start' }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <VignetteCommande uri={photoUri(row.productPhotoRef, mediaBase)} />
          <View style={{ flex: 1, gap: SP.x1 }}>
            <Text style={NOM_FORT} numberOfLines={1}>{qui.nom}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
              <Chip tone={TON_PILULE[pill.ton]} label={t(pill.label)} />
              {pillAVerifier !== null && <Chip tone="danger" label={t(pillAVerifier.label)} />}
            </View>
            <Text style={CORPS} numberOfLines={1}>{produitEtZone(row.productName, row.zoneTo)}</Text>
            {/* What the buyer reads out comes first, whole: the long number is cut on a phone, and cut there. */}
            <View style={{ flexDirection: 'row', gap: SP.x2 }}>
              <Reference orderId={row.orderId} />
              <Text style={[PETIT, { flex: 1 }]} numberOfLines={1}>{row.orderId}</Text>
            </View>
            {dates.length > 0 && <Meta>{dates.join(' · ')}</Meta>}
            {depuis !== null && <Meta strong>{depuis}</Meta>}
            {arret !== null && <Text style={CORPS}>{arret}</Text>}
            {retards.map((ligne, i) => (
              <Text key={i} style={CORPS}>{ligne}</Text>
            ))}
          </View>
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * BOUTIK-R2 phase 3a (pack F-27) — ONE ORDER ON ITS OWN PAGE: whose it is in
 * the title, where it stands and what stopped it at the top, then the same
 * acts the opened card carried, in the same order and under the same rules.
 * « Retour » comes back to the tab he came from.
 */
function PageCommande({
  row,
  segment,
  contacts,
  cartesLues,
  onCarte,
  nowMs,
  onRetour,
  service,
  cle,
  mediaBase,
  course,
  coursier,
  sansCoursier,
  articlesColis,
  resteDuColisPart,
  remboursement,
  aVerifier,
  livraison,
  porteDuSac,
  cleCRefusee,
  onCleC,
  onCleCRefusee,
  onChanged,
  passe,
  onPasse,
  onCleRefusee,
  lectureEchouee,
  incomplet,
  incidentsInconnus,
}: {
  row: PaidOrderRow;
  segment: SegmentCommandes;
  contacts: readonly SupplierContact[];
  /** The suppliers' cards were read: an absent card is then a fact. */
  cartesLues: boolean;
  /** A card saved on this page. */
  onCarte: (carte: SupplierContact) => void;
  nowMs: number;
  onRetour: () => void;
  service: OperationsServicePort;
  cle: string;
  mediaBase: string | null;
  /** SUIVI-VRAI-1 — where Séra's course on this order stands. */
  course: CourseCommande | null;
  /** The carrier's name off the Séra board join — En route rows only. */
  coursier: string | null;
  /** Séra's board was read and no rider has this order. */
  sansCoursier: boolean;
  /** COLIS-FOURNISSEUR-1 — the named articles of this order's package. */
  articlesColis: readonly { orderId: string; libelle: string }[];
  /** Another article of this order's parcel still travels. */
  resteDuColisPart: boolean;
  /** REMBOURSEMENT-2 — the buyer's refund on this order, when there is one. */
  remboursement: RemboursementOperateur | undefined;
  /** What Shop+'s records flag on this order, when anything. */
  aVerifier: AVerifier | undefined;
  /** REMBOURSABLE-1 (F-69) — this order's key-C row, from the tab's ONE read. */
  livraison: LivraisonRow | 'chargement' | 'cle_c_absente' | 'echec';
  /** Choices 14 and 16 — this card is its bag's one place for « Signaler ». */
  porteDuSac: boolean;
  /** Shop+ refused the key C this device held (it was cleared). */
  cleCRefusee: boolean;
  /** Key C typed at a card's door: kept, and the tab reads again. */
  onCleC: (cle: string) => void;
  /** An act on key C was refused, for the key it was sent with. */
  onCleCRefusee: (refusee: string) => void;
  onChanged: () => void;
  /** REPONSE-PERDUE — an act here got no answer, and the book read again shows it done. */
  passe: boolean;
  onPasse: () => void;
  /** Threaded down for the retire control: a refused key escalates to the
   *  console's own surface instead of dying silently on this card. */
  onCleRefusee: () => void;
  /** The minute's last read of the book got no answer: what this page shows
   *  may be older than the book, and it says so as the list does. */
  lectureEchouee: boolean;
  /** The book's read was cut short: this page may not be the whole story. */
  incomplet: boolean;
  /** The incidents are not read yet, could not be, or cannot be on this
   *  device (no fund key): a delivered order is not told as complete before
   *  they are (BOUTIK-FLOW, incidents first). */
  incidentsInconnus: 'illisibles' | 'pas_lus' | 'sans_cle' | null;
}) {
  const qui = nomFournisseur(row.supplierId, contacts);
  const carte = contacts.find((c) => c.supplierId === row.supplierId) ?? null;
  const pill = pilluleCommande(row, segment, remboursement, course);
  const pillAVerifier = pilluleAVerifier(aVerifier);
  const arret = ligneArret(row, segment, remboursement, typeof livraison === 'object', course);
  const attente = attenteDepuis(row.paidAt, nowMs);
  const retards = lignesRetard(row, new Date(nowMs));
  // Shared by « Annuler et rembourser » below and the retire's own sentence,
  // so the sentence never points at a button the card does not show.
  const annulerOuvert = row.fulfillment?.readyAt === undefined && row.fulfillment?.refusedAt === undefined && remboursement === undefined;
  // Founder choice 3 (batch 21): after « prêt » too, until the supplier hands the parcel to a rider.
  const annulerApresPret = (segment === 'pret' || segment === 'en_route') && row.fulfillment?.handedOverAt === undefined && remboursement === undefined;
  // RAMASSAGE-INCERTAIN-1 — « remis »: the order is read again at once, not at the minute's
  // read; it travels now, so its cancel leaves the page, and the sentence stays in its place.
  const [remis, setRemis] = useState(false);
  const onRemis = (): void => {
    setRemis(true);
    onChanged();
  };
  return (
    <PageRetour titre={qui.nom} sous={produitEtZone(row.productName, row.zoneTo)} onRetour={onRetour}>
      {passe && <Notice tone="success">{t('reponse.passe')}</Notice>}
      {lectureEchouee && <Notice tone="info">{t('commandes.lecture_partielle')}</Notice>}
      {incomplet && <Notice tone="warning">{t('operations.carnet_partiel')}</Notice>}
      {segment === 'terminees' && incidentsInconnus === 'illisibles' && <Notice tone="warning">{t('commandes.incidents_illisibles')}</Notice>}
      {segment === 'terminees' && incidentsInconnus === 'pas_lus' && <Meta>{t('commandes.incidents_chargement')}</Meta>}
      <Panel style={{ flexDirection: 'row', gap: SP.x3, alignItems: 'flex-start' }}>
        <VignetteCommande uri={photoUri(row.productPhotoRef, mediaBase)} />
        <View style={{ flex: 1, gap: SP.x2 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
            <Chip tone={TON_PILULE[pill.ton]} label={t(pill.label)} />
            {pillAVerifier !== null && <Chip tone="danger" label={t(pillAVerifier.label)} />}
          </View>
          <Reference orderId={row.orderId} />
          <Text style={PETIT}>{row.orderId}</Text>
          {datesEtapes(row).map((ligne) => (
            <Meta key={ligne}>{ligne}</Meta>
          ))}
          {arret !== null && <Text style={CORPS}>{arret}</Text>}
          {retards.map((ligne, i) => (
            <Text key={i} style={CORPS}>{ligne}</Text>
          ))}
        </View>
      </Panel>
      {aVerifier !== undefined ? <ElementsAVerifier av={aVerifier} nowMs={nowMs} /> : null}
      {segment === 'pret' || segment === 'en_route' || segment === 'terminees' ? (
          <>
            <DetailTerminee row={row} service={service} cle={cle} mediaBase={mediaBase} etape={segment} complet={incidentsInconnus === null} course={course} coursier={coursier} sansCoursier={sansCoursier} articlesColis={articlesColis} carte={carte} cartesLues={cartesLues} onCarte={onCarte} buyer={livraison} cleCRefusee={cleCRefusee} onCleC={onCleC} onChanged={onChanged} onCleRefusee={onCleRefusee} />
            {annulerApresPret ? (
              <AnnulerRembourser row={row} resteDuColisPart={resteDuColisPart} service={service} cle={cle} onChanged={onChanged} onPasse={onPasse} onRemis={onRemis} onCleRefusee={onCleRefusee} />
            ) : remis ? (
              <Notice tone="info">{t('commandes.annuler_remis')}</Notice>
            ) : null}
          </>
        ) : (
          <>
            <DetailATraiter
              row={row}
              qui={qui}
              attente={attente}
              nowMs={nowMs}
              service={service}
              cle={cle}
              // REMBOURSEMENT-2, REMBOURSABLE-1 — an order that ended, or is being
              // refunded, waits for no one: « En attente depuis… Appelez le
              // fournisseur » would be false there, and a nudge would send him
              // after a dead order.
              attend={attendFournisseur(row, remboursement)}
              onChanged={onChanged}
              onPasse={onPasse}
              onCleRefusee={onCleRefusee}
            />
            {segment === 'a_traiter' ? (
              <CarteCliente service={service} cle={cle} buyer={livraison} cleCRefusee={cleCRefusee} onCleC={onCleC} onCleRefusee={onCleRefusee} />
            ) : null}
            {/* SUIVI-VRAI-1 — an order that ended while Séra's board still names its
                rider (its refund started, or he cancelled it): the parcel is theirs
                to bring back, so that rider is the one to call. */}
            {coursier !== null && <Appeler label={appelerQui(coursier)} telephone={course?.telephone ?? ''} />}
            {/* REMBOURSABLE-1 (F-02) — HIS « Annuler et rembourser », while the
                order can still be cancelled and before any refund has begun.
                After « prêt » it is offered on the ready card (above). */}
            {annulerOuvert ? (
              <AnnulerRembourser row={row} resteDuColisPart={resteDuColisPart} service={service} cle={cle} onChanged={onChanged} onPasse={onPasse} onRemis={onRemis} onCleRefusee={onCleRefusee} />
            ) : null}
            {/* REMBOURSABLE-1 (F-10) — « Signaler », back where a course that
                failed at her door lands. Never on an order the SUPPLIER refused
                or the RIDER refused at pickup: nothing she did caused those, and
                the ladder would count it against her. Choices 14 and 16: only on
                the one card of a bag Séra recorded as refused by her. Choice 4:
                never on a parcel Séra lost. */}
            {segment === 'incidents' && row.fulfillment?.refusedAt === undefined && row.fulfillment?.pickupRefusedAt === undefined &&
              row.fulfillment?.lostAt === undefined ? (
              livraison === 'cle_c_absente' ? (
                // Verifier MINOR — never a fold that silently vanishes: without
                // a key C (never typed, or just refused) the way back is HERE.
                <PorteCleC refusee={cleCRefusee} onCleC={onCleC} />
              ) : porteDuSac && typeof livraison === 'object' ? (
                <SignalerRefus
                  orderId={row.orderId}
                  cleC={readStoredCleC()}
                  aUnNumero={livraison.contact !== null || livraison.contactMasque === true}
                  signalement={livraison.signalement ?? null}
                  onCleCRefusee={onCleCRefusee}
                />
              ) : null
            ) : null}
          </>
        )}
      {/* RESTAURATION-TRACE-3 — « Renvoyer à Séra », on every opened card Shop+
          listed with key C: Shop+ decides what goes again. On an Incidents card
          the supplier or the rider refused, no other act offers key C's door, so
          a refused key shows it here. */}
      {typeof livraison === 'object' ? (
        <RenvoyerSera orderId={row.orderId} cleC={readStoredCleC()} onCleCRefusee={onCleCRefusee} />
      ) : segment === 'incidents' && (row.fulfillment?.refusedAt !== undefined || row.fulfillment?.pickupRefusedAt !== undefined) &&
        livraison === 'cle_c_absente' && cleCRefusee ? (
        <PorteCleC refusee={cleCRefusee} onCleC={onCleC} />
      ) : null}
      {/* PURGE-ESSAI — the retire lives HERE, at the foot of the order's page:
          one place for every stage, reachable only on an order the founder
          deliberately opened. It whispers (§5: one primary action per screen
          — this is never it) and it asks before it acts. */}
      <RetraitCommande
        row={row}
        annulable={annulerOuvert && segment !== 'pret' && segment !== 'en_route' && segment !== 'terminees'}
        service={service}
        cle={cle}
        onChanged={onChanged}
        onPasse={onPasse}
        onCleRefusee={onCleRefusee}
      />
    </PageRetour>
  );
}

/** The alerts on one order, each in his words with how long ago it came. */
function ElementsAVerifier({ av, nowMs }: { av: AVerifier; nowMs: number }) {
  const coupees = phraseCoupees(av.coupees);
  return (
    <Panel style={{ gap: SP.x2 }}>
      {av.elements.map((e, i) => {
        const { phrase, quand } = phraseAlerte(e, nowMs);
        return (
          <Text key={i} style={CORPS}>
            {phrase}
            {quand !== null ? ` · ${quand}` : ''}
          </Text>
        );
      })}
      {coupees !== null ? <Text style={PETIT}>{coupees}</Text> : null}
    </Panel>
  );
}

/**
 * An order Shop+ flags that is not in the supplier's book yet: its number, its
 * quartier and the pill. Nothing else of the row — the buyer's contact stays
 * where it is. COMMANDE-RETROUVEE-1: a search also shows
 * here one nobody flagged (not paid, or gone from the book), with why; it has
 * nothing more to open.
 */
function CarteHorsCarnet({ row, nowMs, ouvert, onToggle }: {
  row: LivraisonRow;
  nowMs: number;
  ouvert: boolean;
  onToggle: () => void;
}) {
  const pill = pilluleAVerifier(row.aVerifier);
  // The canon's own refund word and reason, as on the book's card: the founder
  // watches this refund here until the provider confirms it (SP6).
  const remb = pilluleRemboursement(row.remboursement);
  const raison = raisonBlocage(row.remboursement);
  const quand = quandOuaga(row.createdAt, new Date(nowMs));
  const carte = (pressed: boolean): ReactNode => (
    <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
      {/* The order number is the ONLY name this card has, and the reason line
          asks him to read it out on the phone: its short name first, the long
          one whole under it, the pills on the row below. */}
      <NomCommande orderId={row.orderId} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
        {remb !== null && <Chip tone={TON_PILULE[remb.ton]} label={t(remb.label)} />}
        {pill !== null && <Chip tone="danger" label={t(pill.label)} />}
      </View>
      {row.zoneTo !== '' && <Text style={CORPS} numberOfLines={1}>{row.zoneTo}</Text>}
      {quand !== '' && <Text style={PETIT}>{t('commandes.commandee').replace('{quand}', quand)}</Text>}
      {raison !== null && <Text style={CORPS}>{t(raison)}</Text>}
      <Text style={PETIT}>{t(raisonHorsCarnet(row))}</Text>
    </Panel>
  );
  if (row.aVerifier === undefined) return carte(false);
  return (
    <View style={{ gap: SP.x2 }}>
      <Pressable onPress={onToggle} accessibilityRole="button" aria-expanded={ouvert}>
        {({ pressed }) => carte(pressed)}
      </Pressable>
      {ouvert ? <ElementsAVerifier av={row.aVerifier} nowMs={nowMs} /> : null}
    </View>
  );
}

/**
 * PURGE-ESSAI (founder ruling 2026-08-10) — retire ONE test order.
 *
 * TWO TAPS, and the decision belongs to `operations/view.ts`: this component
 * holds substance only. The question names what leaves and what STAYS — his
 * products are not touched, and a founder mid-cleanup should not have to
 * remember that. A failure says so and keeps the row; nothing here reports a
 * removal the book did not confirm.
 */
function RetraitCommande({ row, annulable, service, cle, onChanged, onPasse, onCleRefusee }: {
  row: PaidOrderRow;
  /** RETRAIT-PAYE-1 — « Annuler et rembourser » is on this card. */
  annulable: boolean;
  service: OperationsServicePort;
  cle: string;
  onChanged: () => void;
  /** REPONSE-PERDUE — the answer was lost and the book read again no longer holds the order. */
  onPasse: () => void;
  /** ⚠ VERIFIER MAJOR (round 1) — A REFUSED KEY MUST NOT BE A SILENT NO-OP.
   *  The first cut handled only `refresh`, so a mid-session key refusal reset
   *  the card to its button with no sentence at all: he taps, nothing
   *  happens, nothing explains. Every other act on this console escalates;
   *  so does this one now. */
  onCleRefusee: () => void;
}) {
  const [ui, setUi] = useState<RetraitUi>(RETRAIT_IDLE);
  /** REPONSE-PERDUE — after a lost answer: the book being read again, then what it holds. */
  const [perdue, setPerdue] = useState<'relecture' | 'passe' | 'rien' | 'inconnu' | null>(null);
  return (
    <View style={{ paddingTop: SP.x4, borderTopWidth: 1, borderTopColor: R.border, gap: SP.x2, alignItems: 'flex-start' }}>
      {ui.busy === row.orderId ? (
        <Text style={PETIT}>{t('operations.retrait_encours')}</Text>
      ) : perdue === 'relecture' ? (
        <Text style={PETIT}>{t('reponse.relecture')}</Text>
      ) : perdue === 'passe' ? null : ui.demande === row.orderId ? (
        <>
          <Text style={CORPS}>{t('operations.retrait_question')}</Text>
          <Btn
            kind="danger"
            label={t('operations.retrait_oui')}
            onPress={() => {
              const started = retraitStart(ui, row.orderId);
              if (started === null) return void 0;
              setUi(started);
              void service.retirerCommande(cle, row.orderId).then(async (r) => {
                // The « prêt » photograph left the book with the order and only
                // this console can destroy it. It is on the device's list before
                // the first revoke, so a page closed now still finishes it from
                // « Réessayer d'effacer les photos » in Opérations.
                if (r.ok) void effacerPhotosAppareilDabord(r.refs);
                // REPONSE-PERDUE — no answer is not « not retired »: the book, read again, says which.
                if (!r.ok && r.reason === 'unreachable') {
                  setUi(RETRAIT_IDLE);
                  setPerdue('relecture');
                  const lu = await relireCommande(service, cle, row.orderId);
                  setPerdue(lu === 'absente' ? 'passe' : lu === 'echec' ? 'inconnu' : 'rien');
                  if (lu === 'absente') onPasse();
                  return;
                }
                const settled = retraitSettled(row.orderId, r);
                setUi(settled.ui);
                if (settled.then === 'refresh') onChanged();
                else if (settled.then === 'bad_key') onCleRefusee();
              });
            }}
          />
          <Btn kind="secondary" label={t('operations.retrait_annuler')} onPress={() => setUi(retraitAnnule(ui))} />
        </>
      ) : (
        <Btn
          kind="quiet"
          label={t('operations.retrait_action')}
          onPress={() => {
            const asked = retraitDemande(ui, row.orderId);
            if (asked === null) return void 0;
            setPerdue(null);
            setUi(asked);
          }}
        />
      )}
      {perdue === 'rien' || perdue === 'inconnu' ? <Text style={PETIT}>{t(perdue === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Text> : null}
      {/* REMBOURSABLE-1 (F-37) — the book refused because the buyer's refund
          notice has not reached Shop+ yet: a wait, said as one. */}
      {ui.enAttente === row.orderId ? (
        <Text style={PETIT}>{t('operations.retrait_refus_en_attente')}</Text>
      ) : null}
      {/* RETRAIT-PAYE-1 — a paid order still on its road: the book kept it,
          and the sentence says what he can do instead. */}
      {ui.routeEnCours === row.orderId ? (
        <Text style={PETIT}>
          {t(annulable ? 'operations.retrait_route_annuler' : 'operations.retrait_route_en_cours')}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * REPONSE-PERDUE — after an act whose answer was lost, the order as the book
 * holds it now: its row; `absente` when the book no longer holds it; `echec`
 * when the read did not answer, or was cut short (a list cut short proves no
 * absence).
 */
async function relireCommande(service: OperationsServicePort, cle: string, orderId: string): Promise<PaidOrderRow | 'absente' | 'echec'> {
  const r = await service.listPaidOrders(cle);
  if (!r.ok) return 'echec';
  const row = r.orders.find((o) => o.orderId === orderId);
  if (row !== undefined) return row;
  return r.incomplet === true || r.illisibles > 0 ? 'echec' : 'absente';
}

/**
 * REMBOURSABLE-1 (AUDIT-B+2 F-02) — « ANNULER ET REMBOURSER », his act on a
 * paid order no supplier will serve (unanswered, his access cut, or a product
 * nobody could attribute). The buyer's money must never wait on a supplier's
 * tap (B+I-13), and until now it did.
 *
 * TWO TAPS, like every act here that cannot be taken back: the question says
 * what happens — she is refunded in full, the supplier sees HIS cancel — and
 * the way out comes first. It claims nothing the book did not confirm: « Vous
 * avez annulé » appears only once the re-read carries the mark, and the refund
 * itself is Shop+'s to state. The automatic timer is NOT here (his ruling).
 */
function AnnulerRembourser({ row, resteDuColisPart, service, cle, onChanged, onPasse, onRemis, onCleRefusee }: {
  row: PaidOrderRow;
  resteDuColisPart: boolean;
  service: OperationsServicePort;
  cle: string;
  onChanged: () => void;
  /** REPONSE-PERDUE — the answer was lost and the book read again shows the order cancelled. */
  onPasse: () => void;
  /** RAMASSAGE-INCERTAIN-1 — the book answered « remis »: it has just written the handover. */
  onRemis: () => void;
  onCleRefusee: () => void;
}) {
  const [etat, setEtat] = useState<
    'repos' | 'question' | 'envoi' | 'relecture' | 'passe' | 'rien' | 'inconnu' | 'verification' | 'incertain' | 'deja_prete' | 'remis' | 'inconnue'
  >('repos');
  /** REPONSE-PERDUE — no answer is not « not cancelled »: the book, read again, says which. */
  const relire = async (): Promise<void> => {
    setEtat('relecture');
    const lu = await relireCommande(service, cle, row.orderId);
    if (lu === 'echec') setEtat('inconnu');
    else if (lu === 'absente') setEtat('inconnue');
    else if (lu.fulfillment?.refusedAt === undefined) setEtat('rien');
    else {
      setEtat('passe');
      onPasse();
    }
  };
  if (etat === 'deja_prete' || etat === 'remis' || etat === 'inconnue') {
    return (
      <Notice tone="info">
        {t(etat === 'deja_prete' ? 'commandes.annuler_deja_prete' : etat === 'remis' ? 'commandes.annuler_remis' : 'commandes.annuler_inconnue')}
      </Notice>
    );
  }
  return (
    <View style={{ paddingTop: SP.x4, borderTopWidth: 1, borderTopColor: R.border, gap: SP.x2, alignItems: 'flex-start' }}>
      {etat === 'envoi' ? (
        <Text style={PETIT}>{t('commandes.annuler_encours')}</Text>
      ) : etat === 'relecture' ? (
        <Text style={PETIT}>{t('reponse.relecture')}</Text>
      ) : etat === 'passe' ? null : etat === 'question' ? (
        <>
          {/* Once the parcel is ready, the question says it stays with the supplier (founder's words, batch 21);
              for one article of a bag, that the rest of the bag still leaves (batch 22). */}
          <Text style={CORPS}>
            {t(
              row.fulfillment?.readyAt === undefined ? 'commandes.annuler_question'
              : resteDuColisPart ? 'commandes.annuler_question_colis'
              : 'commandes.annuler_question_pret',
            )}
          </Text>
          <Btn kind="secondary" label={t('commandes.annuler_garder')} onPress={() => setEtat('repos')} />
          <Btn
            kind="danger"
            label={t('commandes.annuler_oui')}
            onPress={() => {
              setEtat('envoi');
              void service.annulerCommande(cle, row.orderId).then((r) => {
                if (r.ok) {
                  onChanged();
                  return;
                }
                if (r.reason === 'bad_key') onCleRefusee();
                else if (r.reason === 'deja_prete') setEtat('deja_prete');
                else if (r.reason === 'remis_au_coursier') {
                  setEtat('remis');
                  onRemis();
                }
                // A rider's code is being checked right now: said, and the button stays.
                else if (r.reason === 'verification_en_cours') setEtat('verification');
                // RAMASSAGE-INCERTAIN-1 — Séra could not say whether the rider took
                // the parcel: the book cancelled nothing, the order stays, the act too.
                else if (r.reason === 'ramassage_incertain') setEtat('incertain');
                else if (r.reason === 'inconnue') setEtat('inconnue');
                else void relire();
              });
            }}
          />
        </>
      ) : (
        <>
          <Btn kind="secondary" label={t('commandes.annuler_action')} onPress={() => setEtat('question')} />
          {etat === 'rien' || etat === 'inconnu' ? <Text style={PETIT}>{t(etat === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Text> : null}
          {etat === 'verification' ? <Text style={PETIT}>{t('commandes.annuler_verification')}</Text> : null}
          {etat === 'incertain' ? <Text style={PETIT}>{t('commandes.annuler_incertain')}</Text> : null}
        </>
      )}
    </View>
  );
}

/** À traiter (and Incidents share it): how long, who, call, notify — and the
 *  card form right where its absence is felt. */
function DetailATraiter({
  row,
  qui,
  attente,
  nowMs,
  service,
  cle,
  attend,
  onChanged,
  onPasse,
  onCleRefusee,
}: {
  row: PaidOrderRow;
  qui: { nom: string; telephone: string; carteAbsente: boolean };
  attente: string;
  nowMs: number;
  service: OperationsServicePort;
  cle: string;
  /** The order still waits on its supplier: its time counts, and a call to him can be noted. */
  attend: boolean;
  onChanged: () => void;
  /** REPONSE-PERDUE — an act here got no answer, and the book read again shows it done. */
  onPasse: () => void;
  /** AUDIT-B+2 F-67 — a refused key reaches the key door, never swallowed. */
  onCleRefusee: () => void;
}) {
  const ton = tonAttente(row.paidAt, nowMs);
  const numero = numeroAAppeler(qui.telephone);
  const [busy, setBusy] = useState<'relance' | 'carte' | null>(null);
  const [fait, setFait] = useState(false);
  /** AUDIT-B+2 F-67 — what went wrong with the last tap, said under it. */
  const [echec, setEchec] = useState<{ acte: 'relance' | 'carte'; cle: string } | null>(null);
  const [nom, setNom] = useState(qui.carteAbsente ? '' : qui.nom);
  const [tel, setTel] = useState(qui.telephone);
  const attenteLabel = attente === 'commandes.instant' ? t('commandes.instant') : attente;

  return (
    <View style={{ gap: SP.x4 }}>
      {attend ? (
        <Panel style={{ gap: SP.x2 }}>
          <Text style={PETIT}>{t('commandes.attente_depuis')}</Text>
          <Text style={DUREE}>{attenteLabel}</Text>
          {ton !== 'calme' ? (
            <Notice tone={ton === 'fort' ? 'danger' : 'warning'}>
              {t(ton === 'fort' ? 'commandes.attente_forte' : 'commandes.attente_appuyee')}
            </Notice>
          ) : null}
          {row.relance !== undefined ? (
            <Text style={PETIT}>{t('commandes.deja_relance')}</Text>
          ) : null}
        </Panel>
      ) : null}

      <View style={{ gap: SP.x2 }}>
        {numero !== '' ? (
          <Btn
            label={appelerQui(qui.nom)}
            icon="check"
            onPress={() => {
              // The founder's own device dials; the number never leaves it.
              void Linking.openURL(`tel:${numero}`);
            }}
          />
        ) : (
          <Notice tone="info">{t(qui.telephone.trim() === '' ? 'commandes.pas_de_numero' : 'commandes.numero_illisible')}</Notice>
        )}
        {attend ? (
          <Btn
            kind="secondary"
            label={fait ? t('commandes.relance_faite') : t('commandes.notifier')}
            onPress={() => {
              if (busy !== null || fait) return void 0;
              setBusy('relance');
              setEchec(null);
              void service.recordRelance(cle, row.orderId).then(async (r) => {
                if (!r.ok && r.reason === 'unreachable') {
                  // REPONSE-PERDUE — no answer is not « not noted »: the order, read again, says which
                  // (one more call counted). The act waits for it: a second tap would count twice.
                  setEchec({ acte: 'relance', cle: 'reponse.relecture' });
                  const lu = await relireCommande(service, cle, row.orderId);
                  setBusy(null);
                  if (lu === 'echec') setEchec({ acte: 'relance', cle: 'reponse.inconnu' });
                  else if (lu === 'absente') {
                    setEchec({ acte: 'relance', cle: 'commandes.relance_inconnue' });
                    onChanged();
                  } else if ((lu.relance?.count ?? 0) > (row.relance?.count ?? 0)) {
                    setEchec(null);
                    setFait(true);
                    onPasse();
                  } else setEchec({ acte: 'relance', cle: 'reponse.rien' });
                  return;
                }
                setBusy(null);
                if (r.ok) {
                  setFait(true);
                  onChanged();
                  return;
                }
                if (r.reason === 'bad_key') return onCleRefusee();
                if (r.reason === 'unknown_order') {
                  // The row is stale: said, and the list read again.
                  setEchec({ acte: 'relance', cle: 'commandes.relance_inconnue' });
                  onChanged();
                }
              });
            }}
          />
        ) : null}
        {echec?.acte === 'relance' ? <Text style={PETIT}>{t(echec.cle)}</Text> : null}
      </View>

      {qui.carteAbsente || numero === '' ? (
        <Panel style={{ gap: SP.x3 }}>
          <Text style={TITRE}>{t('commandes.carte_titre')}</Text>
          <Field label={t('commandes.carte_nom')} value={nom} onChangeText={setNom} />
          <Field label={t('commandes.carte_tel')} value={tel} onChangeText={setTel} />
          <Btn
            kind="secondary"
            label={t('commandes.carte_enregistrer')}
            onPress={() => {
              if (busy !== null || nom.trim() === '') return void 0;
              setBusy('carte');
              setEchec(null);
              const carte = { supplierId: row.supplierId, name: nom.trim(), phone: tel.trim() };
              void service.saveSupplierContact(cle, carte).then(async (r) => {
                if (!r.ok && r.reason === 'unreachable') {
                  // REPONSE-PERDUE — no answer is not « not saved »: the cards, read again, hold exactly this one or not.
                  setEchec({ acte: 'carte', cle: 'reponse.relecture' });
                  const lu = await service.listSupplierContacts(cle).catch(() => ({ ok: false, reason: 'unreachable' } as const));
                  setBusy(null);
                  if (!lu.ok) setEchec({ acte: 'carte', cle: 'reponse.inconnu' });
                  else if (lu.contacts.some((k) => k.supplierId === carte.supplierId && k.name === carte.name && k.phone === carte.phone)) {
                    setEchec(null);
                    onPasse();
                  } else setEchec({ acte: 'carte', cle: 'reponse.rien' });
                  return;
                }
                setBusy(null);
                if (r.ok) return onChanged();
                if (r.reason === 'bad_key') return onCleRefusee();
                setEchec({ acte: 'carte', cle: r.reason === 'malformed' ? 'commandes.carte_malformee' : 'commandes.carte_echec' });
              });
            }}
          />
          {echec?.acte === 'carte' ? <Text style={PETIT}>{t(echec.cle)}</Text> : null}
        </Panel>
      ) : null}
    </View>
  );
}

/** The delivery-road detail, one card per stage (BOUTIK-FLOW, founder
 *  2026-08-09): « Prêt à livrer » carries the proof, the buyer, and the
 *  confier act; « En route » names the carrier instead of re-offering the
 *  act; « Terminées » states the delivery — settled work, no button. */
function DetailTerminee({
  row,
  service,
  cle,
  mediaBase,
  etape,
  complet,
  course,
  coursier,
  sansCoursier,
  articlesColis,
  carte,
  cartesLues,
  onCarte,
  buyer,
  cleCRefusee,
  onCleC,
  onChanged,
  onCleRefusee,
}: {
  row: PaidOrderRow;
  service: OperationsServicePort;
  cle: string;
  mediaBase: string | null;
  etape: 'pret' | 'en_route' | 'terminees';
  /** The incidents are read: a delivered order may be said complete. */
  complet: boolean;
  course: CourseCommande | null;
  coursier: string | null;
  sansCoursier: boolean;
  articlesColis: readonly { orderId: string; libelle: string }[];
  /** LIEU-BOUTIQUE-1 — his card for this supplier, and whether the cards could be read. */
  carte: SupplierContact | null;
  cartesLues: boolean;
  onCarte: (carte: SupplierContact) => void;
  /** REMBOURSABLE-1 (F-69) — the buyer's row from the tab's ONE key-C read.
   *  This card used to re-read every page of every buyer each time it opened. */
  buyer: LivraisonRow | 'chargement' | 'cle_c_absente' | 'echec';
  cleCRefusee: boolean;
  onCleC: (cle: string) => void;
  onChanged: () => void;
  onCleRefusee: () => void;
}) {
  /** `echec`: no ready photo was ever sent (or the book does not know the
   *  order) — the course goes without one, as it always has. `illisible`: a
   *  photo the console could not read — PHOTO-AVANT-COURSE, the course waits. */
  const [preuve, setPreuve] = useState<OrderEvidence | 'chargement' | 'echec' | 'illisible'>('chargement');
  /** « Relire la photo » asks the book again. */
  const [relecturePreuve, setRelecturePreuve] = useState(0);
  /** COURSE-REPRISE-1 — what taking the course back said, until it leaves with a rider again. */
  const [repris, setRepris] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void service.orderEvidence(cle, row.orderId).then((r) => {
      if (!alive) return;
      setPreuve(r.ok ? r.evidence : r.reason === 'not_ready' || r.reason === 'unknown_order' ? 'echec' : 'illisible');
    });
    return () => {
      alive = false;
    };
  }, [service, cle, row.orderId, relecturePreuve]);

  return (
    <View style={{ gap: SP.x4 }}>
      {repris !== null && <Notice tone="info">{repris}</Notice>}
      <Panel style={{ gap: SP.x2 }}>
        <Text style={TITRE}>{t('commandes.preuve_titre')}</Text>
        {preuve === 'chargement' ? (
          <Text style={CORPS}>{t('commandes.chargement')}</Text>
        ) : preuve === 'echec' || preuve === 'illisible' ? (
          <Text style={CORPS}>{t('commandes.preuve_echec')}</Text>
        ) : mediaBase === null ? (
          <Text style={CORPS}>{t('commandes.preuve_sans_media')}</Text>
        ) : (
          <Image
            source={{ uri: `${mediaBase}/${preuve.photoRef.ref}` }}
            // Founder report 2026-08-08: « the photo is too large » — the same
            // desktop-width lesson as the fiche gallery: the PHOTO is capped,
            // never the screen.
            style={{ width: '100%', maxWidth: 340, height: 220, borderRadius: RAD.card, backgroundColor: R.canvas }}
            resizeMode="cover"
          />
        )}
        {/* SUIVI-VRAI-1 — the parcel is at his supplier's, or left it not long
            ago: the number to call stands beside its photo. */}
        {etape !== 'terminees' && carte !== null && <Appeler label={appelerQui(carte.name)} telephone={carte.phone} />}
      </Panel>
      <CarteCliente service={service} cle={cle} buyer={buyer} cleCRefusee={cleCRefusee} onCleC={onCleC} onCleRefusee={onCleRefusee} />
      {etape === 'en_route' ? (
        /* The carrier, named off the Séra board — the same join the Gains
           tab reads. A board gap degrades to the honest pill, never a guess.
           RAMASSAGE deliberately does NOT live here (founder, 2026-08-09:
           « that screen should be on the supplier's console not mine ») —
           the pickup check is the SUPPLIER's act, on the fournisseur surface. */
        <>
          {/* A parcel on its way back says so at the top of the page. */}
          {!colisRevientAuFournisseur(row, course) && <Notice tone="info">{phraseCourse(course, coursier)}</Notice>}
          {coursier !== null && <Appeler label={appelerQui(coursier)} telephone={course?.telephone ?? ''} />}
          {/* COURSE-REPRISE-1 — « En route » with no rider: only the book still holds the
              parcel as handed over, and without this act nobody could be given it again. */}
          {sansCoursier && row.fulfillment?.refuseePorteAt === undefined && (
            <SectionPlusTard charger={sectionConfier} attente={<Meta>{t('coursiers.chargement')}</Meta>}>
              {(m) => (
                <m.SansCoursier
                  orderId={row.colis?.orderIds[0] ?? row.orderId}
                  onFait={(dit) => { setRepris(dit); onChanged(); }}
                  onRien={onChanged}
                />
              )}
            </SectionPlusTard>
          )}
        </>
      ) : etape === 'terminees' ? (
        complet ? (
          <Notice tone="success" check>
            {t('commandes.livree_banner')}
          </Notice>
        ) : (
          // INCIDENTS-NON-LUS — delivered, but nothing on this device has read
          // whether a claim stands on it: said, with where the claims open.
          <>
            <Notice tone="info">{t('commandes.livree_non_verifiee')}</Notice>
            <Meta>{t('commandes.incidents_pas_relie')}</Meta>
          </>
        )
      ) : (
        /* RB-2 — the dispatch act itself, the fold this detail was built for.
           COURSE-BRIEF (founder order 2026-08-09): the readiness proof photo
           this very screen is showing travels WITH the relay, so the rider
           checks the package against the same picture the founder just saw. */
        <>
          {/* COLIS-FOURNISSEUR-1 — said before he relays: this one course
              carries every article of the bag. */}
          {row.colis !== undefined ? (
            <Notice tone="info">{t('commandes.colis_note').replace('{n}', String(row.colis.orderIds.length))}</Notice>
          ) : null}
          <SectionPlusTard charger={sectionConfier} attente={<Meta>{t('coursiers.chargement')}</Meta>}>
            {(m) => (
              <m.ConfierCoursier
                row={row}
                buyer={typeof buyer === 'object' ? buyer : null}
                preuvePhotoRef={typeof preuve === 'object' ? preuve.photoRef.ref : null}
                // PHOTO-AVANT-COURSE — the course never leaves before the ready photo
                // it should carry: it waits, or goes without it on his explicit choice.
                photoPret={
                  preuve === 'chargement'
                    ? { etat: 'attente' }
                    : preuve === 'illisible'
                      ? { etat: 'illisible', relire: () => { setPreuve('chargement'); setRelecturePreuve((n) => n + 1); } }
                      : null
                }
                articles={articlesColis}
                boutique={{ ops: service, cle, carte, lues: cartesLues, onRelire: onChanged, onEnregistre: onCarte, onCleRefusee }}
                onConfiee={() => { setRepris(null); onChanged(); }}
              />
            )}
          </SectionPlusTard>
        </>
      )}
    </View>
  );
}

/**
 * « La cliente » — her number and her voice note, on an order the supplier has
 * not finished (CLIENTE-JOIGNABLE-1: he may call her before he cancels it) as
 * on one that is ready, from the tab's ONE key-C read.
 */
function CarteCliente({ service, cle, buyer, cleCRefusee, onCleC, onCleRefusee }: {
  service: OperationsServicePort;
  cle: string;
  buyer: LivraisonRow | 'chargement' | 'cle_c_absente' | 'echec';
  cleCRefusee: boolean;
  onCleC: (cle: string) => void;
  onCleRefusee: () => void;
}) {
  return (
    <Panel style={{ gap: SP.x2 }}>
      <Text style={TITRE}>{t('commandes.cliente_titre')}</Text>
      {buyer === 'chargement' ? (
        <Text style={CORPS}>{t('commandes.chargement')}</Text>
      ) : buyer === 'cle_c_absente' ? (
        // The key C DOOR lives here now — the Livraisons zone that used to
        // hold it retires in this slice. Typed once, kept on his device,
        // cleared if the Shop+ Worker refuses it.
        <PorteCleC refusee={cleCRefusee} onCleC={onCleC} />
      ) : buyer === 'echec' ? (
        <Text style={CORPS}>{t('commandes.cliente_echec')}</Text>
      ) : (
        <View style={{ gap: SP.x2 }}>
          {buyer.contact !== null ? (
            <>
              {/* TEL-PAIRES (founder 2026-08-09): « 70 12 34 56 » — pairs,
                  exactly as he reads a number to a rider over the phone.
                  PRET-SECTIONS-2 (founder 2026-08-09): the phone and her
                  voice note stay; quartier/repère/zone left this block —
                  they live in their own labelled sections in the compose
                  fold now, and one fact on one card lives in one place. */}
              <Text style={NOM_FORT}>{telEnPaires(buyer.contact.phone)}</Text>
              <Appeler label={t('commandes.appeler_cliente')} telephone={buyer.contact.phone} />
              {buyer.contact.audioRef !== undefined ? (
                <EcouterRepere service={service} cle={cle} audioRef={buyer.contact.audioRef} onCleRefusee={onCleRefusee} />
              ) : null}
            </>
          ) : (
            // CONTACT-MASQUE — Shop+ holds a finished order's contact back and says so;
            // « she left none » would then be untrue.
            <Text style={CORPS}>{t(buyer.contactMasque === true ? 'commandes.contact_masque' : 'commandes.cliente_sans_contact')}</Text>
          )}
        </View>
      )}
    </Panel>
  );
}

/**
 * The key C door (« Clé Shop+ »), wherever a card needs Shop+: the buyer's
 * number on an order under way, « Signaler » on Incidents. Typed once, kept on
 * his device; a refused key comes back here, said as refused.
 */
function PorteCleC({ refusee, onCleC }: { refusee: boolean; onCleC: (cle: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <View style={{ gap: SP.x2 }}>
      <Notice tone={refusee ? 'warning' : 'info'}>{t(refusee ? 'livraisons.cle_refusee' : 'commandes.cle_c_requise')}</Notice>
      <Field label={t('commandes.cle_c_placeholder')} value={draft} onChangeText={setDraft} secret />
      <Btn
        kind="secondary"
        label={t('commandes.cle_entrer')}
        onPress={() => {
          if (draft.trim() === '') return void 0;
          onCleC(draft.trim());
        }}
      />
    </View>
  );
}

/** The browser's audio element, structurally — this app's tsconfig carries
 *  no DOM lib (it is a React Native workspace), and the web build is where
 *  this control lives. */
interface LecteurAudio {
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(ev: string, fn: () => void): void;
}

/** « m:ss » — the SAME shape the buyer's own player and the rider's row use,
 *  so one note reads identically wherever it is heard. */
function dureeVoix(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * REPERE-AUDIO-REEL — the buyer's voice note, played where the founder
 * relays it. Web-only by nature (`Audio` is the browser's; the console IS
 * the web app) — on a build without it the control simply does not exist,
 * never a dead button. The label toggles with the truth: écouter ↔ pause.
 *
 * VOIX-ÉTAT-2 (founder 2026-08-09) — « the seconds are not counting ». True
 * here too: the label knew whether it was playing, and nothing knew WHERE. A
 * repère is a sentence; without a clock there is no way to tell a note that is
 * running from one that stalled on a slow load. The pause STATE was already
 * shown (the label says « Pause »), so only the clock was missing — and only
 * the clock is added: this button has never carried an icon, and giving it one
 * would be a redesign nobody asked for.
 */
function EcouterRepere({ service, cle, audioRef, onCleRefusee }: {
  service: OperationsServicePort;
  cle: string;
  audioRef: string;
  onCleRefusee: () => void;
}) {
  const [lecture, setLecture] = useState(false);
  const [seconde, setSeconde] = useState(0);
  // AUDIO-READ — her note comes through HIS door (his key in a header), then
  // plays from a `blob:` address this card owns and releases.
  const [etat, setEtat] = useState<'pret' | 'chargement' | 'absente' | 'injoignable'>('pret');
  const lecteur = useRef<LecteurAudio | null>(null);
  const adresse = useRef<string | null>(null);
  // An answer that lands after the card closed must do nothing: no blob, no
  // player, no sound with no control on screen.
  const monte = useRef(true);
  useEffect(() => {
    monte.current = true;
    return () => {
      monte.current = false;
      lecteur.current?.pause();
      if (adresse.current !== null) URL.revokeObjectURL(adresse.current);
    };
  }, []);
  const AudioCtor = (globalThis as { Audio?: new (src: string) => LecteurAudio }).Audio;
  if (AudioCtor === undefined) return null;
  if (etat === 'absente') {
    return <Text style={CORPS}>{t('commandes.repere_voix_absente')}</Text>;
  }
  const jouer = (audio: LecteurAudio): void => {
    void audio.play().then(
      () => setLecture(true),
      () => { setLecture(false); setSeconde(0); }, // a refused play never leaves a lying label
    );
  };
  return (
    <View style={{ alignSelf: 'flex-start', gap: SP.x2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x2 }}>
        <Btn
          kind="secondary"
          label={t(etat === 'chargement' ? 'commandes.repere_voix_chargement' : lecture ? 'commandes.repere_voix_pause' : 'commandes.repere_voix_ecouter')}
          onPress={() => {
            if (etat === 'chargement') return; // one fetch at a time
            const audio = lecteur.current;
            if (audio !== null) {
              if (lecture) {
                audio.pause();
                setLecture(false); // the position STAYS: he can see where he stopped
                return;
              }
              jouer(audio);
              return;
            }
            setEtat('chargement');
            void service.repereAudio(cle, audioRef).then((r) => {
              if (!monte.current) return;
              if (!r.ok) {
                if (r.reason === 'bad_key') {
                  onCleRefusee();
                  return;
                }
                setEtat(r.reason === 'absente' ? 'absente' : 'injoignable');
                return;
              }
              setEtat('pret');
              adresse.current = URL.createObjectURL(r.note);
              const audio = new AudioCtor(adresse.current);
              const repos = (): void => { setLecture(false); setSeconde(0); };
              audio.addEventListener('ended', repos);
              audio.addEventListener('error', repos);
              // EVERY way playback can stop puts the control back — including a
              // pause this code did not ask for (audio focus lost, another tab
              // taking the media session). It stops the CLAIM and keeps the
              // POSITION — the same thing the button's own pause does.
              audio.addEventListener('pause', () => setLecture(false));
              // The position, straight off the element — never a timer of our own.
              audio.addEventListener('timeupdate', () => setSeconde(lecteur.current?.currentTime ?? 0));
              lecteur.current = audio;
              jouer(audio);
            });
          }}
        />
        {/* Blank before the first tap — a clock over a note nobody started would
            be claiming a position that does not exist. */}
        {lecture || seconde > 0 ? (
          <Text style={[CORPS, { fontVariant: ['tabular-nums'] }]}>{dureeVoix(seconde)}</Text>
        ) : null}
      </View>
      {etat === 'injoignable' ? <Text style={CORPS}>{t('commandes.repere_voix_injoignable')}</Text> : null}
    </View>
  );
}
