import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { ordreLectures } from '../ui/ordre-lectures';
import { cadreDePage, useSalle } from '../ui/haut-de-page';
import { noterInacheve, oublierInacheve, produitsInacheves, type Inacheve } from './produits-inacheves';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { Btn, Field, Meta, Notice, PageHead, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, SP } from '../ui/r2/tokens';
import { ZoneFournisseurs, type PageFournisseurs, type Perdue, type RaisonEffacer } from './fournisseurs';
import type { PageRevendeuses, RecupUi } from './revendeuses';
import type { Lectures, OngletParametres, ServiceLu, Verdict } from './parametres';
import {
  clearStoredClePhotos,
  clearStoredOpsKey,
  readStoredClePhotos,
  readStoredOpsKey,
  resolveOperationsService,
  storeClePhotos,
  storeOpsKey,
  type CodeRow,
  type OperationsServicePort,
  type SupplierContact,
} from './service';
import {
  clearStoredCleC,
  readStoredCleC,
  storeCleC,
  resolveComptesService,
  type ComptesServicePort,
  type CompteRow,
} from './dispatch-service';
import {
  CHASE_AFTER_MIN,
  CODES_IDLE,
  codesReadOf,
  mintSettled,
  mintStart,
  numeroConvient,
  operationsView,
  revealSettled,
  revealStart,
  revokeSettled,
  revokeStart,
  finirSettled,
  finirStart,
  type CodesRead,
  type CodesUi,
  type OperationsRead,
  COMPTES_IDLE,
  acteSettled,
  acteStart,
  codeAccesSettled,
  codeOubliSettled,
  codeDonne,
  compteVoirSettled,
  comptesReadOf,
  issueRelue,
  suiviReadOf,
  type ActeCompte,
  type ComptesRead,
  type ComptesSettlement,
  type ComptesUi,
  type SuiviRead,
} from './view';
import { effacerPhotosAppareilDabord, garderPhotosRestantes, photosRestantes as photosRestantesTenues, reessayerPhotosRestantes } from '../supply/media';
import { mintCommandId } from '../offline/commandId';
import { SectionPlusTard } from '../ui/r2/partie-absente';

/** Founder choice 17 — heavy sections load after the console opens, never in its first load. */
const sectionFonds = (): Promise<typeof import('../fonds/zone')> => import('../fonds/zone');
/** BOUTIK-R2 phase 5b — Incidents (Séra's alerts and those already seen, a lost
 *  parcel, what Shop+ flags) is ONE file, drawn only once he opens the room. */
const sectionIncidents = (): Promise<typeof import('../incidents/zone')> => import('../incidents/zone');
const sectionCoursiers = (): Promise<typeof import('../coursiers/zone')> => import('../coursiers/zone');
/** BOUTIK-R2 phases 4b and 4c — Revendeuses and Paramètres are drawn only once
 *  he opens one of them, both from ONE file (`bureau-shop.ts` says why). */
const sectionBureauShop = (): Promise<typeof import('./bureau-shop')> => import('./bureau-shop');

/**
 * CONSOLE-1 — « Opérations », the founder's board (founder directive
 * 2026-08-01: the operator console lives on HIS Boutik+ webapp, only he sees
 * it, « well disciplined, well understandable and very professional »).
 *
 * THE 5-SECOND TEST, applied to its owner: one screen, one question answered —
 * « which paid orders need me, right now? » The chase list is FIRST and
 * loudest; everything else whispers. One primary action: refresh.
 *
 * THE SAME SHAPE AS `SProduitsReal`, deliberately: the decision is pure
 * (`operations/view.ts`), this component owns the impure substance (the
 * resolved service, the read, the honest states, the retry), and the machine
 * is untouched. The key never enters the machine's state either — it lives in
 * this component and, if the founder chooses, his browser's localStorage.
 *
 * EVERY STATE IS DESIGNED AND TRUE: loading, not-configured, key-refused (its
 * own sentence — « re-check what you typed », not « network trouble »),
 * unreachable, empty (encouraging, honest), and the board. No fake counts, no
 * placeholder rows, no apology walls.
 */

const REFRESH_EVERY_MS = 60_000;

/* ═══ CONSOLE-GT-1 — THE DISCIPLINE LAYER (founder order, 2026-08-05) ═══
 *
 * « make it look like a multibillion dollar company console » — the order is
 * about STRUCTURE, and structure is what changed: the one endless scroll became
 * FOUR ZONES behind one nav (Commandes · Livraisons · Revendeuses ·
 * Fournisseurs), inside ONE measured column, under ONE masthead. (BOUTIK-R2
 * phase 2: that nav is the console's own menu now — the zone arrives as a
 * prop, and the page takes the name of the room he chose.) Every state
 * machine, every handler, every honest state is byte-for-byte the code that was
 * already proven — this layer only decides where things stand and how they
 * dress. Kit components and palette tokens only; zero new colours, zero new
 * radii (§5: no snowflake styling in app code).
 */

/** BOUTIK-R2 phase 2 — the zone is chosen by the console's menu now (the
 *  frame maps Fournisseurs, Revendeuses, Livraisons, Finances › Fonds,
 *  Incidents and Paramètres here). « incidents » is its own room since phase 5b. */
export type ZoneConsole = 'revendeuses' | 'fournisseurs' | 'fonds' | 'coursiers' | 'incidents' | 'parametres';

/** The page's own name is the destination he chose in the menu. */
const TITRE_ZONE: Readonly<Record<ZoneConsole, string>> = {
  revendeuses: 'console.zone_revendeuses',
  fournisseurs: 'console.zone_fournisseurs',
  // Pack F-65: the room is named for what it holds.
  fonds: 'fonds.carte_titre',
  coursiers: 'console.zone_livraisons',
  incidents: 'console.nav_incidents',
  parametres: 'console.nav_parametres',
};

/** COMPTE-CLIENTE-2 — « Aider une cliente », nothing on its way. */
const RECUP_IDLE: RecupUi = { busy: false, echec: null, nouveau: null };

/** BOUTIK-R2 phase 4b — he lands on the accounts, the pack's root page. */
const PAGE_REV_DEPART: PageRevendeuses = { onglet: 'comptes', compte: null };

/** BOUTIK-R2 phase 4c — no service read yet, on any key. */
const LECTURES_VIDES: Lectures = {};

export function SOperations({ zone, versArret = false, opsKey, onKeySaved, onKeyCleared, onVoirCommande }: {
  zone: ZoneConsole;
  /** « Voir l'arrêt » on his overview: Paramètres opens on the page of the stop. */
  versArret?: boolean;
  opsKey: string | null;
  onKeySaved: (key: string) => void;
  onKeyCleared: () => void;
  /** « Voir la commande » on an order Shop+ flags: its page in Commandes. */
  onVoirCommande: (orderId: string) => void;
}) {
  const service = useMemo<OperationsServicePort | null>(() => resolveOperationsService(), []);
  if (opsKey === null) return <SCleOperateur titre={t(TITRE_ZONE[zone])} onKeySaved={onKeySaved} />;
  return (
    <SBoard
      zone={zone}
      versArret={versArret}
      service={service}
      opsKey={opsKey}
      onVoirCommande={onVoirCommande}
      onBadKeyReset={() => {
        // CLE-UNE-SEULE — « Saisir la clé à nouveau » forgets the refused key
        // only: a key typed in another room meanwhile opens the board again.
        if (readStoredOpsKey() === opsKey) clearStoredOpsKey();
        const k = readStoredOpsKey();
        if (k === null) onKeyCleared();
        else onKeySaved(k);
      }}
      // « Oublier » is his own act: the key on this device goes, whichever it is.
      onOublier={() => {
        clearStoredOpsKey();
        onKeyCleared();
      }}
    />
  );
}

/* ───────────────────────────── the key screen ────────────────────────────── */

/**
 * Money-register calm: what this key is, where it goes (kept on his device,
 * sent only to Boutik+ with each act — CLE-FONDATEUR-1 corrected « ne part
 * nulle part », which was never true), and one action. The input is a plain
 * field, not a password field — its owner is alone with his screen, and
 * seeing what he pastes beats masking it (« Oublier la clé sur cet appareil »
 * at the foot of the board removes it).
 */
function SCleOperateur({ titre, onKeySaved }: { titre: string; onKeySaved: (key: string) => void }) {
  const [draft, setDraft] = useState('');
  const trimmed = draft.trim();
  return (
    <PageBureau titre={titre}>
      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        <SectionTitle>{t('operations.cle_libelle')}</SectionTitle>
        <Meta>{t('operations.cle_explication')}</Meta>
        <Field label={t('operations.cle_libelle')} value={draft} onChangeText={setDraft} secret />
        <View style={{ alignItems: 'flex-start' }}>
          <Btn
            label={t('operations.cle_ouvrir')}
            icon="check"
            onPress={() => {
              if (trimmed === '') return;
              storeOpsKey(trimmed);
              onKeySaved(trimmed);
            }}
          />
        </View>
        <Meta>{t('operations.cle_reste_ici')}</Meta>
      </Panel>
    </PageBureau>
  );
}

/**
 * BOUTIK-R2 phase 4a — the desk's page, on the pack's tokens (the Commandes
 * page's own frame, phase 3a): the name of the room he chose, with « Actualiser »
 * beside it when there is something to refresh, then the work.
 */
function PageBureau({ titre, outil, children }: { titre: string; outil?: ReactNode; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <ScrollView ref={cadreDePage} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, paddingBottom: SP.x16 }} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: SP.x3 }}>
        <PageHead title={titre} wide={large} />
        {outil}
      </View>
      {children}
    </ScrollView>
  );
}

/* ─────────────────────────────── the board ───────────────────────────────── */

function SBoard({ zone, versArret, service, opsKey, onBadKeyReset, onOublier, onVoirCommande }: {
  zone: ZoneConsole;
  versArret: boolean;
  service: OperationsServicePort | null;
  opsKey: string;
  onBadKeyReset: () => void;
  onOublier: () => void;
  onVoirCommande: (orderId: string) => void;
}) {
  const [read, setRead] = useState<OperationsRead>(() =>
    service === null ? { kind: 'not_configured' } : { kind: 'loading' },
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inFlight = useRef(false);
  /** CLE-UNE-SEULE — the key the board reads with. The minute's read was set
   *  up at mount, so it takes the key from here, never from that first render;
   *  and an answer to a key the board has left writes nothing. */
  const cleLue = useRef(opsKey);
  // CONSOLE-3 — the code inventory: its own read (codes change on the
  // founder's acts, not by the minute) and its own one-at-a-time write state.
  const [codesRead, setCodesRead] = useState<CodesRead>({ kind: 'loading' });
  const [codesUi, setCodesUi] = useState<CodesUi>(CODES_IDLE);
  const [codeDraft, setCodeDraft] = useState('');
  /** His contact cards: the name he typed at admission labels each number on his list. */
  const [contacts, setContacts] = useState<readonly SupplierContact[]>([]);
  /** LIEU-BOUTIQUE-1 — the last read of the cards answered: a missing one is then a fact. */
  const [cartesLues, setCartesLues] = useState(false);
  // CONSOLE-GT-1 — which zone the founder is looking at, chosen in the
  // console's menu (BOUTIK-R2 phase 2). Pure navigation: no read waits for it
  // (everything loads at mount exactly as before), and no section's STATE
  // lives behind it — a zone switch hides pixels, never facts.

  // `force` exists because of a real defect the verifier caught: the 60-second
  // background re-read holds `inFlight`, so the re-read AFTER a successful
  // write was silently skipped and the card stayed in « À relancer » with no
  // « Appelé » line and no error — a recorded call rendered as if nothing had
  // happened, whose only human answer is to tap again and inflate his own
  // count. A write's own re-read is never skippable.
  const load = async (force = false): Promise<void> => {
    if (service === null || (inFlight.current && !force)) return;
    inFlight.current = true;
    try {
      const avec = cleLue.current;
      const res = await service.listPaidOrders(avec);
      if (avec !== cleLue.current) return;
      setNowMs(Date.now());
      if (res.ok) setRead({ kind: 'ok', rows: res.orders, ...(res.incomplet === true ? { incomplet: true } : {}) });
      else setRead({ kind: res.reason === 'bad_key' ? 'bad_key' : 'failed' });
    } finally {
      inFlight.current = false;
    }
  };

  /** Which read may write the section (verifier MAJOR-2, then
   *  ACTUALISER-VRAI-1): a mint's refresh and a revoke's refresh can race, and
   *  the stale response landing last would re-render a REVOKED door as active
   *  on the one screen whose question is « who holds a door? ». */
  const [ordreCodes] = useState(ordreLectures);
  /** Both lists as the section shows them, or null when the cards did not come with the codes. */
  const codesLus = useRef<{ codes: readonly CodeRow[]; contacts: readonly SupplierContact[] } | null>(null);
  /** REPONSE-PERDUE — it also hands back both lists whole, as they are on
   *  screen since his act, or null: an act whose answer was lost decides from
   *  them. `actualise`: « Actualiser la liste » asked: a failed read takes
   *  neither his list nor his page away. */
  const loadCodes = async (actualise = false): Promise<{ codes: readonly CodeRow[]; contacts: readonly SupplierContact[] } | null> => {
    if (service === null) return null;
    if (!actualise) ordreCodes.acte();
    const n = ordreCodes.demander();
    const [codesRes, cartes] = await Promise.all([
      service.listCodes(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const)),
      service.listSupplierContacts(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const)),
    ]);
    const read = codesReadOf(codesRes);
    const relu = codesRes.ok && cartes.ok ? { codes: codesRes.codes, contacts: cartes.contacts } : null;
    const sort = ordreCodes.arrive(n, read.kind === 'ok');
    if (sort === 'ecrire') codesLus.current = relu;
    const dit = (ordreCodes.tient() ? codesLus.current : null) ?? relu;
    if (sort === 'ignorer') return dit;
    // The read « on ne sait pas » told him to wait for has come: the list now says it.
    if (relu !== null) setPerdue((x) => (x?.etat === 'inconnu' ? null : x));
    // A card read that failed leaves each number alone on its row — true, only colder.
    if (cartes.ok) setContacts(cartes.contacts);
    setCartesLues(cartes.ok);
    // ONE door, one sentence: a refused key on the codes read escalates the
    // whole board, exactly as the orders read does.
    if (read.kind === 'bad_key') setRead({ kind: 'bad_key' });
    else setCodesRead((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : read));
    return dit;
  };

  const settleCodes = async (settlement: ReturnType<typeof mintSettled>): Promise<void> => {
    setCodesUi(settlement.ui);
    if (settlement.then === 'refresh') await loadCodes();
    else if (settlement.then === 'bad_key') setRead({ kind: 'bad_key' });
  };

  /** Founder choice 2 (batch 21) — he admits a supplier by NAME; the book gives the number. */
  /** One admission, one command, kept until the book answers definitely — for the SAME name only
   *  (ACTE-NOUVEAU): the book answers a repeated command with its first admission, so a changed
   *  name sent under it would be kept as the first while the page said the second. */
  const admission = useRef<{ readonly id: string; readonly nom: string } | null>(null);
  /** BOUTIK-R2 phase 4a — where the last code act was asked (null: the add page), so its refusal is said there only. */
  const [mintPour, setMintPour] = useState<string | null>(null);
  /** REPONSE-PERDUE — a supplier act whose answer was lost, and what the list read again holds. */
  const [perdue, setPerdue] = useState<Perdue | null>(null);
  /** The zone as it is NOW, for an answer that arrives after he moved on. */
  const zoneActuelle = useRef(zone);
  zoneActuelle.current = zone;
  /** « Actualiser la liste » on « Revendeuses » and on « Livraisons », whose reads are their own desk's. */
  const relireRevendeuses = useRef<() => void>(() => {});
  const relireLivraisons = useRef<() => void>(() => {});
  const admettre = async (nom: string): Promise<void> => {
    if (service === null) return;
    const started = mintStart(codesUi);
    if (started === null) return;
    setMintPour(null);
    setPerdue(null);
    setCodesUi(started);
    const commande = admission.current?.nom === nom ? admission.current : { id: mintCommandId(), nom };
    admission.current = commande;
    // Who was on his list before: what the book admitted is a NEW number under this name.
    const avant = codesRead.kind === 'ok' ? codesRead.codes.map((c) => c.supplierId) : null;
    let result;
    try {
      result = await service.admettreFournisseur(opsKey, nom, commande.id);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    // Only a lost answer keeps the command, so « Réessayez » is the same admission.
    if (result.ok || result.reason !== 'unreachable') admission.current = null;
    if (!result.ok && result.reason === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not created »: his list, read again, says which.
      setPerdue({ acte: 'admettre', pour: null, etat: 'relecture' });
      const lu = await loadCodes();
      const nommes = lu === null ? [] : lu.codes.filter((c) => lu.contacts.some((k) => k.supplierId === c.supplierId && k.name === nom));
      const admis = avant === null ? undefined : nommes.find((c) => !avant.includes(c.supplierId));
      setCodesUi(CODES_IDLE);
      if (admis !== undefined) {
        admission.current = null;
        setCodeDraft('');
        if (zoneActuelle.current === 'fournisseurs') ouvrirPageF({ id: admis.supplierId });
        setPerdue({ acte: 'admettre', pour: admis.supplierId, etat: 'passe' });
      } else {
        // Unread, or his name already there with no list from before to tell a new number by: unknown.
        setPerdue({ acte: 'admettre', pour: null, etat: lu === null || (avant === null && nommes.length > 0) ? 'inconnu' : 'rien' });
      }
      return;
    }
    if (result.ok) setCodeDraft('');
    await settleCodes(mintSettled(result));
    // F-89 — admitted: his own page, under the code to hand over — if he is
    // still in Fournisseurs (the code card waits there for him either way).
    if (result.ok && zoneActuelle.current === 'fournisseurs') ouvrirPageF({ id: result.supplierId });
  };

  /** « Changer son code » and « Redonner un code »: a new code for a number already on his list. */
  const nouveauCode = async (supplierId: string): Promise<void> => {
    if (service === null) return;
    const started = mintStart(codesUi);
    if (started === null) return;
    setMintPour(supplierId);
    setPerdue(null);
    // A stored number that cannot travel to Séra is refused HERE, in words, and nothing is sent.
    if (!numeroConvient(supplierId)) {
      await settleCodes(mintSettled({ ok: false, reason: 'numero_refuse' }));
      return;
    }
    setCodesUi(started);
    const avant = codesRead.kind === 'ok' ? codesRead.codes.find((c) => c.supplierId === supplierId)?.mintedAt : undefined;
    let result;
    try {
      result = await service.mintCode(opsKey, supplierId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    if (!result.ok && result.reason === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not given »: his row, read again, says which (a new code has a new date).
      setPerdue({ acte: 'code', pour: supplierId, etat: 'relecture' });
      const lu = await loadCodes();
      const apres = lu?.codes.find((c) => c.supplierId === supplierId);
      const donne = apres !== undefined && apres.mintedAt !== avant;
      if (donne) {
        // The products a cut had retired come back after the code: the walk the lost answer never started.
        const fin = await service.finirProduits(opsKey, supplierId, 'mint').catch(() => ({ ok: false, reason: 'unreachable' } as const));
        setInacheves(finirSettled(fin).oublier ? oublierInacheve(supplierId) : noterInacheve(supplierId, 'mint'));
      }
      setCodesUi(CODES_IDLE);
      setPerdue({ acte: 'code', pour: supplierId, etat: lu === null ? 'inconnu' : donne ? 'passe' : 'rien' });
      return;
    }
    // CATALOGUE-PAGES-1 — the products this cut had retired: all back, or said on his row
    if (result.ok) setInacheves(result.produitsIncomplets === true ? noterInacheve(result.supplierId, 'mint') : oublierInacheve(result.supplierId));
    await settleCodes(mintSettled(result));
  };

  /**
   * PURGE-FOURNISSEUR (founder 2026-08-11) — WHICH supplier is one tap from
   * being erased. `null` means nobody: the destructive button never fires on
   * its first press, it ARMS, and the row then shows what will happen and two
   * ways out. The same two-tap discipline the product delete uses, because this
   * one is worse — it takes a whole catalogue and cannot be undone.
   */
  const [aEffacer, setAEffacer] = useState<string | null>(null);
  /** CATALOGUE-PAGES-1 (verifier MAJOR 2) — the unfinished product walks, kept by the device. */
  const [inacheves, setInacheves] = useState<readonly Inacheve[]>(() => produitsInacheves());
  /** CLE-FONDATEUR-1 — the photo key (typed in Paramètres); the erase needs it to arm. */
  const [clePhotos, setClePhotos] = useState<string | null>(() => readStoredClePhotos());
  /** F-68 — photographs an erase could not destroy: counted, kept by the
   *  device (`supply/media.ts`), retried — shared with Produits' deletes. */
  const [photosRestantes, setPhotosRestantes] = useState<readonly string[]>(() => photosRestantesTenues());
  const [photosEnCours, setPhotosEnCours] = useState(false);
  /** The refusal to SAY, per supplier — « il a des commandes » is an answer he
   *  must read, not a silent no-op. */
  const [effacerEchec, setEffacerEchec] = useState<{ id: string; raison: RaisonEffacer } | null>(null);
  /** The supplier (or card) whose erase is on its way: one act at a time, said on his page. */
  const [effacerEnCours, setEffacerEnCours] = useState<string | null>(null);

  const [carteEffacee, setCarteEffacee] = useState<string | null>(null);
  /** BOUTIK-R2 phase 4a — which page of Fournisseurs is open: the list, « Ajouter », or one supplier. */
  const [pageF, setPageF] = useState<PageFournisseurs>(null);
  /** Changing page disarms the one-way door and drops a refusal said for another page. */
  const ouvrirPageF = (page: PageFournisseurs): void => {
    setAEffacer(null);
    setEffacerEchec(null);
    setPerdue(null);
    setPageF(page);
  };
  useSalle(zone);
  // The menu's « Fournisseurs » lands on the list: leaving the zone closes the
  // page he was on (a live code stays — it is the board's, above every page).
  useEffect(() => {
    if (zone !== 'fournisseurs') ouvrirPageF(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone]);
  /** True when the book erased the supplier whole. */
  const effacerFournisseur = async (supplierId: string): Promise<boolean> => {
    if (service === null || effacerEnCours !== null) return false;
    setEffacerEnCours(supplierId);
    try {
      return await effacerUnFournisseur(service, supplierId);
    } finally {
      setEffacerEnCours(null);
    }
  };
  const effacerUnFournisseur = async (service: OperationsServicePort, supplierId: string): Promise<boolean> => {
    setAEffacer(null);
    setEffacerEchec(null);
    setCarteEffacee(null);
    setPerdue(null);
    const res = await service.effacerFournisseur(opsKey, supplierId, (page) => { garderPhotosRestantes(page); });
    if (!res.ok && res.reason === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not erased »: the list, read again, says whether he is still on it.
      setPerdue({ acte: 'effacer', pour: supplierId, etat: 'relecture' });
      const lu = await loadCodes();
      const reste = lu === null ? null : lu.codes.some((c) => c.supplierId === supplierId) || lu.contacts.some((c) => c.supplierId === supplierId);
      if (reste === false) {
        setInacheves(oublierInacheve(supplierId));
        setPageF((p) => (p !== null && p !== 'nouveau' && p.id === supplierId ? null : p));
      }
      setPerdue({ acte: 'effacer', pour: supplierId, etat: reste === null ? 'inconnu' : reste ? 'rien' : 'passe' });
      return reste === false;
    }
    /**
     * ⚠ THE BYTES ARE DESTROYED ON THE PARTIAL TOO (verifier BLOCKER). When the
     * catalogue went but the registry row did not, the products are ALREADY
     * gone and the refs came back with the failure — and a retry cannot
     * recompute them, because it re-walks an index those offers have left. So
     * this is the only moment those photographs can ever be revoked, and
     * treating the partial as a plain failure leaked every one of them, forever.
     */
    // CATALOGUE-PAGES-1 — an erase that stopped between pages carries the
    // refs of every page it DID erase: the same one-chance rule.
    const refs = res.ok || res.reason === 'registre_echoue' || res.reason === 'purge_inachevee' ? res.refs : [];
    if (!res.ok) {
      setEffacerEchec({
        id: supplierId,
        raison:
          res.reason === 'a_des_commandes'
            ? 'commandes'
            : res.reason === 'registre_echoue'
              ? 'partiel'
              : res.reason === 'purge_inachevee'
                ? 'inacheve'
                : res.reason === 'paiement_en_cours'
                  ? 'paiement'
                  : 'autre',
      });
      if (res.reason !== 'registre_echoue' && res.reason !== 'purge_inachevee') return false;
    }
    /**
     * THE BYTES, DESTROYED HERE — the offer service cannot: the media revoke
     * credential is the founder's alone, typed on this device (CLE-FONDATEUR-1;
     * it no longer rides any bundle). Each call is BOUNDED by the port's own
     * timeout, and — F-68 — the photographs that did NOT go are kept and said,
     * with a retry, instead of orphaning in silence.
     *
     * ⚠ BOUNDED-LATENCY, NEVER INSTANT: a copy already in an edge or browser
     * cache keeps answering for up to its TTL. « Effacé » is true of the
     * origin, not of every cache on earth, and the sentence he reads says
     * « seront effacés » rather than claiming the past tense.
     *
     * DEVICE FIRST: the whole set is on the device before the first revoke,
     * so a page closed half-way loses none of them.
     */
    if (refs.length > 0) setPhotosRestantes(await effacerPhotosAppareilDabord(refs));
    // Erased whole: no walk of his is left to finish.
    if (res.ok) setInacheves(oublierInacheve(supplierId));
    // The list is re-read so the row he just erased actually leaves the screen —
    // a destructive act that appears to do nothing is how a founder taps twice.
    await loadCodes();
    // Erased whole: his page has nothing left to show; the list says the rest
    // (only if his page is still the one open).
    if (res.ok) setPageF((p) => (p !== null && p !== 'nouveau' && p.id === supplierId ? null : p));
    return res.ok;
  };

  /** Retry on the photo key as it is NOW — he may have just re-typed it. */
  const reessayerPhotos = async (): Promise<void> => {
    if (photosEnCours || photosRestantes.length === 0) return;
    setPhotosEnCours(true);
    setPhotosRestantes(await reessayerPhotosRestantes());
    setPhotosEnCours(false);
  };

  const couperCode = async (supplierId: string): Promise<void> => {
    if (service === null) return;
    const started = revokeStart(codesUi, supplierId);
    if (started === null) return;
    setPerdue(null);
    setCodesUi(started);
    let result;
    try {
      result = await service.revokeCode(opsKey, supplierId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    if (!result.ok && result.reason === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not cut »: his row, read again, says which.
      setPerdue({ acte: 'code', pour: supplierId, etat: 'relecture' });
      const lu = await loadCodes();
      const coupe = lu?.codes.find((c) => c.supplierId === supplierId)?.revokedAt !== undefined;
      if (coupe) {
        // His products leave sale as after an answer: the walk the lost answer never followed.
        const fin = await service.finirProduits(opsKey, supplierId, 'revoke').catch(() => ({ ok: false, reason: 'unreachable' } as const));
        setInacheves(finirSettled(fin).oublier ? oublierInacheve(supplierId) : noterInacheve(supplierId, 'revoke'));
      }
      setCodesUi(CODES_IDLE);
      setPerdue({ acte: 'code', pour: supplierId, etat: lu === null ? 'inconnu' : coupe ? 'passe' : 'rien' });
      return;
    }
    // CATALOGUE-PAGES-1 — every product off sale, or said on his row until « Terminer » finishes it
    if (result.ok) setInacheves(result.produitsIncomplets === true ? noterInacheve(supplierId, 'revoke') : oublierInacheve(supplierId));
    await settleCodes(revokeSettled(result));
  };

  /** CATALOGUE-PAGES-1 — « Terminer »: walk the rest of his products, never the door act again. */
  const finirProduits = async (supplierId: string): Promise<void> => {
    if (service === null) return;
    const entree = inacheves.find((e) => e.supplierId === supplierId);
    if (entree === undefined) return;
    const started = finirStart(codesUi, supplierId);
    if (started === null) return;
    setCodesUi(started);
    let result;
    try {
      result = await service.finirProduits(opsKey, supplierId, entree.acte);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    const fin = finirSettled(result);
    if (fin.oublier) setInacheves(oublierInacheve(supplierId));
    await settleCodes(fin);
  };

  /** CODE-REVU (founder ruling 2026-08-09) — reread a code already given. */
  const revoirCode = async (supplierId: string): Promise<void> => {
    if (service === null) return;
    const started = revealStart(codesUi, supplierId);
    if (started === null) return;
    setCodesUi(started);
    let result;
    try {
      result = await service.revealCode(opsKey, supplierId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    await settleCodes(revealSettled(supplierId, result));
  };

  /** F-38 — his card for a supplier, on the port Commandes already uses; the list re-reads to the stored card. */
  const enregistrerCarte = async (card: SupplierContact): Promise<'ok' | 'echec' | 'malformee' | 'cle' | 'relue'> => {
    if (service === null) return 'echec';
    setPerdue(null);
    const r = await service.saveSupplierContact(opsKey, card).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (r.ok) {
      await loadCodes();
      return 'ok';
    }
    if (r.reason === 'bad_key') {
      setRead({ kind: 'bad_key' });
      return 'cle';
    }
    if (r.reason === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not saved »: the card kept is exactly what he sent, or it is not.
      setPerdue({ acte: 'carte', pour: card.supplierId, etat: 'relecture' });
      const lu = await loadCodes();
      const gardee = lu !== null && lu.contacts.some((k) => k.supplierId === card.supplierId && k.name === card.name && k.phone === card.phone);
      setPerdue({ acte: 'carte', pour: card.supplierId, etat: lu === null ? 'inconnu' : gardee ? 'passe' : 'rien' });
      return 'relue';
    }
    return r.reason === 'malformed' ? 'malformee' : 'echec';
  };

  useEffect(() => {
    void load();
    void loadCodes();
    // The board keeps itself honest without being asked: a quiet re-read every
    // minute, so an order paid while the tab sat open appears on its own and
    // the age figures stay true. One interval, cleared on unmount. (The code
    // inventory re-reads on the founder's own acts instead — codes change by
    // his hand, not by the clock.)
    // CROISSANCE-1 (F-04 d) — and only while he is looking: a console tab
    // left open behind others re-read the whole book every minute for nobody.
    return rafraichirQuandVisible(() => load(), REFRESH_EVERY_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // CLE-UNE-SEULE — a newer key from the frame (typed in another room): the
  // board stays mounted (a live code below must survive) and reads with it.
  useEffect(() => {
    if (cleLue.current === opsKey) return;
    cleLue.current = opsKey;
    setRead({ kind: 'loading' });
    void load(true);
    void loadCodes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opsKey]);

  const view = operationsView(read, nowMs);
  /** ACTUALISER-VRAI-1 — « Actualiser la liste » reads again what the room shows, not the orders' board alone. */
  const actualiser = (): void => {
    void load();
    if (zone === 'fournisseurs') void loadCodes(true);
    else if (zone === 'coursiers') relireLivraisons.current();
    else if (zone === 'revendeuses') relireRevendeuses.current();
  };

  return (
    <PageBureau
      titre={t(TITRE_ZONE[zone])}
      // Paramètres has no list to refresh; its tab « État des services » has its own act.
      // The fund reads its own book, with its own « Actualiser la liste »;
      // Incidents' reads re-read by themselves and each has its own « Réessayer ».
      outil={zone !== 'parametres' && zone !== 'fonds' && zone !== 'incidents' && (view.kind === 'board' || view.kind === 'empty')
        ? <Btn kind="quiet" icon="retry" label={t('operations.actualiser')} onPress={actualiser} />
        : undefined}
    >
      {/* One reading column, left under the title: a console reads like a
          bank document, never like text poured across a living-room screen. */}
      <View style={{ width: '100%', maxWidth: LAYOUT.maxReading }}>
        {/* BOUTIK-R2 phase 5b — Séra's open alerts and « Colis perdu en route »
            live in « Incidents ». The line that counts them is the console
            frame's since the last phase (above every page, src/v2/AppV2.tsx). */}
        {zone === 'incidents' && (
          <SectionPlusTard
            charger={sectionIncidents}
            attente={<View style={{ marginTop: SP.x4 }}><Meta>{t('coursiers.chargement')}</Meta></View>}
            titre={t('console.nav_incidents')}
          >
            {(m) => <m.SZoneIncidents onVoirCommande={onVoirCommande} />}
          </SectionPlusTard>
        )}

        {/* The board's own lines are about the orders' board: Incidents draws
            none of it, so they stay out of its pages (the door's refusal and
            an unconfigured door still show: they are the desk's access). */}
        {view.kind === 'loading' && zone !== 'incidents' && (
          <View style={{ marginTop: SP.x4 }}>
            <Meta>{t(view.message)}</Meta>
          </View>
        )}

        {view.kind === 'not_configured' && (
          <View style={{ marginTop: SP.x4 }}>
            <Notice tone="info">{t(view.message)}</Notice>
          </View>
        )}

        {view.kind === 'bad_key' && (
          <View style={{ marginTop: SP.x4, gap: SP.x3, alignItems: 'flex-start' }}>
            <Notice tone="warning">{t(view.message)}</Notice>
            <Btn label={t('operations.cle_ressaisir')} icon="retry" onPress={onBadKeyReset} />
          </View>
        )}

        {view.kind === 'failed' && zone !== 'incidents' && (
          <View style={{ marginTop: SP.x4, gap: SP.x3, alignItems: 'flex-start' }}>
            <Notice tone="warning">{t(view.message)}</Notice>
            <Btn label={t('operations.reessayer')} icon="retry" onPress={actualiser} />
          </View>
        )}

        {/* CROISSANCE-1 — the page cap stopped the read: what is shown is
            true, and it is said that it is not everything. */}
        {read.kind === 'ok' && read.incomplet === true && zone !== 'incidents' && (
          <View style={{ marginTop: SP.x3 }}>
            <Notice tone="warning">{t('operations.carnet_partiel')}</Notice>
          </View>
        )}

        {/* RB-1 — the urgent line used to jump to the commandes ZONE; that
            work lives in the app's Commandes TAB now. The line stays as a
            fact (it still reads from the same board), pointing him there. */}
        {view.kind === 'board' && view.relancer.length > 0 && zone !== 'incidents' && (
          <View style={{ marginTop: SP.x3 }}>
            <Notice tone="warning">
              {view.relancer.length === 1 ? t('console.urgent_onglet_un') : t('console.urgent_onglet_n').replace('{n}', String(view.relancer.length))}
            </Notice>
          </View>
        )}

        {/* BOUTIK-R2 phase 4a — Fournisseurs: the list, « Ajouter un
            fournisseur », each supplier's own page. Every state and act
            stays HERE (a zone switch hides pixels, never facts); the file
            below only draws them. */}
        {zone === 'fournisseurs' && (
          <ZoneFournisseurs
            page={pageF}
            onPage={ouvrirPageF}
            read={codesRead}
            ui={codesUi}
            draft={codeDraft}
            contacts={contacts}
            cartesLues={cartesLues}
            lieu={(carte) => service !== null && (
              <SectionPlusTard charger={sectionCoursiers} attente={<Meta>{t('coursiers.chargement')}</Meta>}>
                {(m) => (
                  <m.LieuBoutique
                    ops={service}
                    cle={opsKey}
                    carte={carte}
                    onEnregistre={(c) => {
                      // It stands at once: the read that follows may get no answer.
                      setContacts((l) => l.map((k) => (k.supplierId === c.supplierId ? c : k)));
                      void loadCodes();
                    }}
                    onCleRefusee={() => setRead({ kind: 'bad_key' })}
                  />
                )}
              </SectionPlusTard>
            )}
            onDraft={setCodeDraft}
            onCreer={() => { void admettre(codeDraft.trim()); }}
            onRedonner={(supplierId) => { void nouveauCode(supplierId); }}
            mintPour={mintPour}
            perdue={perdue}
            effacerEnCours={effacerEnCours}
            arme={aEffacer}
            clePhotosPresente={clePhotos !== null}
            onArmer={setAEffacer}
            onEffacer={(supplierId) => { void effacerFournisseur(supplierId); }}
            echecEffacer={effacerEchec}
            onCouper={(supplierId) => { void couperCode(supplierId); }}
            onFinir={(supplierId) => { void finirProduits(supplierId); }}
            inacheves={inacheves}
            onVoir={(supplierId) => { void revoirCode(supplierId); }}
            onVu={() => setCodesUi(CODES_IDLE)}
            onRetry={() => { setCodesRead({ kind: 'loading' }); void loadCodes(); }}
            carteEffacee={carteEffacee}
            onEffacerCarte={(supplierId) => {
              void effacerFournisseur(supplierId).then((fait) => { if (fait) setCarteEffacee(supplierId); });
            }}
            onEnregistrerCarte={enregistrerCarte}
            photosRestantes={photosRestantes.length}
            photosEnCours={photosEnCours}
            onReessayerPhotos={() => { void reessayerPhotos(); }}
          />
        )}

        {/* ── BC-1c — Livraisons: buyer contact from the Shop+ side, behind its
               OWN key (value C — one console, two doors, two Workers).
               MOUNTED ACROSS EVERY ZONE — it owns key C and four reads, and a
               zone switch must hide its pixels, never destroy its state (a
               live one-time access code dies with the component that holds
               it). It returns null itself for the zones that are not its. ── */}
        {/* CONSOLE-REV-1 (verifier BLOCKER) — MOUNTED FOR EVERY `view.kind`,
            not only the two healthy ones. The law two lines above was written
            for zone switches and never reached the board's own read: `view`
            comes from a 60-second refresh that turns ANY network fault into
            `failed`, and `failed` used to unmount this component — taking a
            live one-time access code with it, mid-sentence, while he read it
            down the phone. One dropped request was enough.
            This component owns its own door, its own four reads and its own
            key C; it has never needed the board's read to be healthy. It
            returns null for the zones that are not its, and now it survives
            the board being unreachable too. */}
        {/* ── FONDS-CONSOLE-B+ — the Protection Fund, behind its OWN key
               (the founder's third door: ops key, key C, fund key — one
               console, three Workers). The zone owns its door, its read and
               its recording acts; it needs nothing from the board's read. ── */}
        {zone === 'fonds' && (
          <SectionPlusTard
            charger={sectionFonds}
            attente={<View style={{ marginTop: SP.x4 }}><Meta>{t('coursiers.chargement')}</Meta></View>}
          >
            {(m) => <m.SZoneFonds />}
          </SectionPlusTard>
        )}
        {zone === 'coursiers' && (
          <SectionPlusTard
            charger={sectionCoursiers}
            attente={<View style={{ marginTop: SP.x4 }}><Meta>{t('coursiers.chargement')}</Meta></View>}
          >
            {(m) => <m.SZoneCoursiers onVoirCommande={onVoirCommande} relire={relireLivraisons} />}
          </SectionPlusTard>
        )}

        {/* BOUTIK-R2 phase 4c — Paramètres is drawn there too: it shares key C
            and the live codes with Revendeuses, and borrows from the board
            its service, the operator key and the photo key. */}
        <SLivraisons
          zone={zone}
          relire={relireRevendeuses}
          versArret={versArret}
          service={service}
          opsKey={opsKey}
          clePhotos={clePhotos}
          onClePhotos={(k) => {
            if (k === null) clearStoredClePhotos();
            else storeClePhotos(k);
            setClePhotos(k);
          }}
          onOpsRefusee={() => setRead({ kind: 'bad_key' })}
          onOublierOps={onOublier}
        />

        {/* F-70 — HIS OPERATOR KEY, SAID AND REMOVABLE, at the foot of every
            zone: what it is, where it is kept, and the one act that removes it
            from this device (a borrowed or shared browser must not keep it).
            Paramètres says it on its own row, with the four others. */}
        {zone !== 'parametres' && (
          <View style={{ marginTop: SP.x8, gap: SP.x2, alignItems: 'flex-start' }}>
            <SectionTitle>{t('operations.cle_libelle')}</SectionTitle>
            <Meta>{t('operations.cle_reste_ici')}</Meta>
            <Btn kind="quiet" label={t('console.oublier_cle')} onPress={onOublier} />
          </View>
        )}
      </View>
    </PageBureau>
  );
}


/* ─────────── BC-1c — the dispatch section (Shop+ read, key C) ─────────── */

/**
 * The second door of the one console. Its own key, its own honest states, the
 * same laws: nothing renders as true before the Shop+ Worker says so, only
 * the newest read writes the section, and a refused key gets its own sentence
 * and its own re-entry — never an escalation of the BOARD's door, because the
 * two keys are different credentials on different Workers.
 */
function SLivraisons({ zone, relire, versArret, service, opsKey, clePhotos, onClePhotos, onOpsRefusee, onOublierOps }: {
  zone: ZoneConsole;
  /** What « Actualiser la liste » asks of « Revendeuses »: this component keeps it current. */
  relire: MutableRefObject<() => void>;
  versArret: boolean;
  service: OperationsServicePort | null;
  opsKey: string;
  clePhotos: string | null;
  onClePhotos: (cle: string | null) => void;
  onOpsRefusee: () => void;
  onOublierOps: () => void;
}) {
  const [cleC, setCleC] = useState<string | null>(() => readStoredCleC());
  /** Key C as it is NOW, for a refusal that lands after he moved on. */
  const cleCActuelle = useRef(cleC);
  cleCActuelle.current = cleC;
  // What he has typed at key C's door: kept here, so a room change hides
  // the field, never what is in it.
  const [cleDraft, setCleDraft] = useState('');
  /**
   * REMBOURSABLE-1 (AUDIT-B+2 F-69) — KEY C REFUSED, as the three reseller
   * reads below report it. This used to come from a Livraisons read that
   * pulled up to a thousand buyers' phones, quartiers, repères and GPS pins on
   * every mount — to feed nothing but this one flag, which those three reads
   * already answer on the same key. One refused key, one sentence.
   */
  const [cleRefusee, setCleRefusee] = useState(false);

  /* ── CONSOLE-REV-1 (founder order 2026-08-05) — « you tap on revendeuses
        and the 3 options comes … and you select the one you want and the
        screen shows that ». BOUTIK-R2 phase 4b: the three are tabs now, and
        an account opens her own page. Which tab and whose page live HERE, in
        the component that survives a room change, so walking to Livraisons
        and back returns him where he was. ── */
  const [pageRev, setPageRev] = useState<PageRevendeuses>(PAGE_REV_DEPART);
  /** BOUTIK-R2 phase 4c — Paramètres' open tab, and each service's last
   *  read on this device: kept here, so a room change keeps them too. */
  const [ongletParam, setOngletParam] = useState<OngletParametres>(versArret ? 'arret' : 'acces');
  const [lectures, setLectures] = useState<Lectures>(LECTURES_VIDES);
  /** Only the newest read of a service writes its line. */
  const lectureSeq = useRef<Record<ServiceLu, number>>({ boutik: 0, shop: 0, sera: 0, fonds: 0 });
  const lire = (s: ServiceLu, cle: string, lecteur: () => Promise<Verdict>): void => {
    lectureSeq.current[s] += 1;
    const mine = lectureSeq.current[s];
    setLectures((l) => ({ ...l, [s]: { kind: 'encours', cle } }));
    void lecteur()
      .catch((): Verdict => 'rien')
      .then((v) => {
        if (mine === lectureSeq.current[s]) setLectures((l) => ({ ...l, [s]: { kind: v, cle, at: Date.now() } }));
      });
  };

  /* ── RESELLER-ACCOUNTS-1c — the roster + the suivi, same key C ── */
  const comptes = useMemo<ComptesServicePort | null>(() => resolveComptesService(), []);
  const [comptesRead, setComptesRead] = useState<ComptesRead>({ kind: 'loading' });
  const [comptesUi, setComptesUi] = useState<ComptesUi>(COMPTES_IDLE);
  const [ordreComptes] = useState(ordreLectures);
  /** The accounts as they were last read: a read that lands after a newer one hands these back. */
  const comptesLus = useRef<ComptesRead | null>(null);
  const [suiviRead, setSuiviRead] = useState<SuiviRead>({ kind: 'loading' });
  const [ordreSuivi] = useState(ordreLectures);
  /* ── COMPTE-CLIENTE-2 — a Shop+ buyer's way back, on the SAME key C ── */
  const [recupDraft, setRecupDraft] = useState('');
  const [recupUi, setRecupUi] = useState<RecupUi>(RECUP_IDLE);

  const creerRecup = async (phone: string, key: string): Promise<void> => {
    // One code at a time: her admission code, on screen or on its way, holds this one.
    if (comptes === null || phone === '' || recupUi.busy || recupUi.nouveau !== null || comptesUi.busy !== null || comptesUi.nouveau !== null) return;
    setRecupUi({ busy: true, echec: null, nouveau: null });
    const res = await comptes.codeRecuperationCliente(key, phone).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (res.ok) {
      setRecupDraft('');
      setRecupUi({ busy: false, echec: null, nouveau: { code: res.code, phone } });
      return;
    }
    if (res.reason === 'bad_key') {
      setRecupUi(RECUP_IDLE);
      setCleRefusee(true);
      return;
    }
    setRecupUi({ busy: false, echec: res.reason, nouveau: null });
  };

  /** The roster as read, or the newer one on screen when it landed first.
   *  `actualise`: he only asked to see it again: a failed read takes neither
   *  the list nor her page away. */
  const loadComptes = async (key: string, actualise = false): Promise<ComptesRead | null> => {
    if (comptes === null) { setComptesRead({ kind: 'failed' }); return null; }
    if (!actualise) ordreComptes.acte();
    const n = ordreComptes.demander();
    const read = comptesReadOf(await comptes.listComptes(key).catch(() => ({ ok: false, reason: 'unreachable' } as const)));
    const sort = ordreComptes.arrive(n, read.kind === 'ok');
    if (sort === 'ignorer') return read.kind === 'ok' ? comptesLus.current : null;
    if (read.kind === 'bad_key') setCleRefusee(true);
    else setComptesRead((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : read));
    if (read.kind === 'ok') {
      comptesLus.current = read;
      // The read « on ne sait pas » told him to wait for has come.
      setComptesUi((u) => (u.perdue?.etat === 'inconnu' ? { ...u, perdue: null } : u));
    }
    return read;
  };

  const loadSuivi = async (key: string, actualise = false): Promise<void> => {
    if (comptes === null) { setSuiviRead({ kind: 'failed' }); return; }
    if (!actualise) ordreSuivi.acte();
    const n = ordreSuivi.demander();
    const read = suiviReadOf(await comptes.listSuivi(key).catch(() => ({ ok: false, reason: 'unreachable' } as const)));
    const sort = ordreSuivi.arrive(n, read.kind === 'ok');
    if (sort === 'ignorer') return;
    if (read.kind === 'bad_key') setCleRefusee(true);
    else setSuiviRead((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : read));
  };

  const settleCompte = async (settlement: ComptesSettlement, key: string): Promise<void> => {
    setComptesUi(settlement.ui);
    if (settlement.then === 'refresh') { await loadComptes(key); await loadSuivi(key); }
    else if (settlement.then === 'bad_key') setCleRefusee(true);
  };

  /** REPONSE-PERDUE — no answer is not a no: her row is read again before
   *  anything is said, and the sentence says what the book holds. */
  const relireCompte = async (acte: ActeCompte, avant: CompteRow | undefined, key: string): Promise<void> => {
    setComptesUi({ busy: acte, nouveau: null, echec: null, perdue: { acte, etat: 'relecture' } });
    const etat = issueRelue(acte, avant, await loadComptes(key));
    setComptesUi({ busy: null, nouveau: null, echec: null, perdue: { acte, etat } });
    if (etat === 'passe') await loadSuivi(key);
  };

  const agirCompte = async (acte: ActeCompte, accountId: string, key: string): Promise<void> => {
    if (comptes === null || recupUi.busy || recupUi.nouveau !== null) return; // a buyer's code holds it too
    const started = acteStart(comptesUi, acte);
    if (started === null) return; // a live one-time code blocks every other act
    const avant = comptesRead.kind === 'ok' ? comptesRead.comptes.find((c) => c.accountId === accountId) : undefined;
    setComptesUi(started);
    if (acte.startsWith('code:')) {
      const res = await comptes.codeAcces(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      if (!res.ok && res.reason === 'unreachable') return relireCompte(acte, avant, key);
      // Her row says a code waits at once; the roster read the settle starts drops any older read.
      if (res.ok) setComptesRead((r) => codeDonne(r, accountId));
      await settleCompte(codeAccesSettled(accountId, res), key);
    } else if (acte.startsWith('voir:')) {
      // CODE-REVU (founder 2026-08-09): reread the unconsumed admission code.
      const res = await comptes.revoirCodeAcces(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      await settleCompte(compteVoirSettled(accountId, res), key);
    } else {
      const verbe = acte.startsWith('pause:') ? comptes.pause : comptes.resume;
      const res = await verbe(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      if (!res.ok && res.reason === 'unreachable') return relireCompte(acte, avant, key);
      await settleCompte(acteSettled(acte, res), key);
    }
  };

  /** MOT-DE-PASSE-REVENDEUSE-1 — a seller forgot her password: one code for
   *  HER row, under the one-code-at-a-time law of every act above. */
  const creerCodeOubli = async (c: CompteRow, key: string): Promise<void> => {
    if (comptes === null || recupUi.busy || recupUi.nouveau !== null) return;
    const started = acteStart(comptesUi, `oubli:${c.accountId}`);
    if (started === null) return;
    setComptesUi(started);
    const res = await comptes.codeOubli(key, c.accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    await settleCompte(codeOubliSettled(c, res), key);
  };

  /**
   * MOUNT ONLY — and every later read is an EXPLICIT call, never a state
   * change this effect has to notice. The `[cleC]` dependency it replaces was
   * the second way to strand the section: re-entering the SAME key value made
   * React bail out of the update, the effect never fired, and the `loading`
   * the button had just set stayed on screen with nothing behind it.
   */
  useEffect(() => {
    const stored = readStoredCleC();
    if (stored !== null) {
      // Every section behind this key loads the moment the key is known —
      // never left on « Lecture… » with nothing behind it.
      void loadComptes(stored);
      void loadSuivi(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // « Actualiser la liste » above « Revendeuses »: its two reads, quietly, and
  // at his word only (the sales cost Shop+ too much to be read by the minute).
  // Not under an act on its way, which waits for its own read of the accounts.
  relire.current = () => {
    if (cleC === null || comptesUi.busy !== null) return;
    void loadComptes(cleC, true);
    void loadSuivi(cleC, true);
  };

  // CONSOLE-GT-1 — the zones that are not this component's render NOTHING, but
  // the component itself STAYS MOUNTED (returning null keeps hooks and state):
  // key C, the four reads, and above all a live one-time access code must
  // survive the founder walking to another zone and back.
  if (zone !== 'revendeuses' && zone !== 'parametres') return null;

  const oublierCleC = (): void => {
    clearStoredCleC();
    setCleDraft('');
    // Nothing read with the forgotten key shows under the next one, not even
    // a read still on its way.
    ordreComptes.acte();
    ordreSuivi.acte();
    setComptesRead({ kind: 'loading' });
    setSuiviRead({ kind: 'loading' });
    setPageRev(PAGE_REV_DEPART);
    setCleC(null);
  };

  /** CLE-UNE-SEULE — « Ressaisir la clé » after a refusal forgets key C only
   *  while it is still the refused one: a key typed in another room meanwhile
   *  is taken, and read with at once. « Oublier » stays his own act. */
  const ressaisirCleC = (): void => {
    const stockee = readStoredCleC();
    if (stockee === null || stockee === cleC) return oublierCleC();
    setCleRefusee(false);
    setCleC(stockee);
    void loadComptes(stockee);
    void loadSuivi(stockee);
  };

  const porteC = {
    cleC,
    cleRefusee,
    cleDraft,
    onCleDraft: setCleDraft,
    onCle: (v: string) => {
      storeCleC(v);
      setCleRefusee(false);
      setCleC(v);
      // every read is asked for HERE, not inferred from a state change
      void loadComptes(v);
      void loadSuivi(v);
    },
    onOublierCle: oublierCleC,
    onRessaisirCle: ressaisirCleC,
  };

  // BOUTIK-R2 phase 4c — Paramètres. Its drawing comes with the room (the same
  // file as Revendeuses'); key C, the codes, her number, the tab and the last
  // reads stay here.
  if (zone === 'parametres') {
    return (
      <SectionPlusTard
        charger={sectionBureauShop}
        attente={<View style={{ marginTop: SP.x4 }}><Meta>{t('coursiers.chargement')}</Meta></View>}
        titre={t('console.nav_parametres')}
      >
        {(m) => (
          <m.ZoneParametres
            {...porteC}
            onglet={ongletParam}
            onOnglet={setOngletParam}
            service={service}
            opsKey={opsKey}
            onOpsRefusee={onOpsRefusee}
            onOublierOps={onOublierOps}
            clePhotos={clePhotos}
            onClePhotos={onClePhotos}
            comptes={comptes}
            // CLE-UNE-SEULE — a newer key typed in another window is taken, not blamed.
            onCleRefusee={(k) => {
              if (readStoredCleC() === k) setCleRefusee(true);
              else if (cleCActuelle.current === k) ressaisirCleC();
            }}
            comptesRead={comptesRead}
            comptesUi={comptesUi}
            onVu={() => setComptesUi(COMPTES_IDLE)}
            recupUi={recupUi}
            recupDraft={recupDraft}
            onRecupDraft={setRecupDraft}
            onCreerRecup={() => { if (cleC !== null) void creerRecup(recupDraft.trim(), cleC); }}
            onRecupVu={() => setRecupUi(RECUP_IDLE)}
            lectures={lectures}
            onLire={lire}
          />
        )}
      </SectionPlusTard>
    );
  }

  // BOUTIK-R2 phase 4b — the desk's drawing comes with the room; everything
  // it shows and every act it sends stays above, in this component.
  return (
    <SectionPlusTard
      charger={sectionBureauShop}
      attente={<View style={{ marginTop: SP.x4 }}><Meta>{t('coursiers.chargement')}</Meta></View>}
      titre={t('console.zone_revendeuses')}
    >
      {(m) => (
        <m.ZoneRevendeuses
          {...porteC}
          page={pageRev}
          onPage={(pg) => {
            setPageRev(pg);
            // A failure belongs to the page that asked: leaving it lets it go.
            setComptesUi((u) => ((u.echec !== null || (u.perdue ?? null) !== null) && u.busy === null && u.nouveau === null ? { ...u, echec: null, perdue: null } : u));
          }}
          comptesRead={comptesRead}
          comptesUi={comptesUi}
          onActe={(acte, id) => { if (cleC !== null) void agirCompte(acte, id, cleC); }}
          onOubli={(c) => { if (cleC !== null) void creerCodeOubli(c, cleC); }}
          onVu={() => setComptesUi(COMPTES_IDLE)}
          onRetryComptes={() => {
            if (cleC === null) return;
            setComptesRead({ kind: 'loading' });
            void loadComptes(cleC);
          }}
          onRelireComptes={async () => cleC !== null && (await loadComptes(cleC, true))?.kind === 'ok'}
          suiviRead={suiviRead}
          onRetrySuivi={() => {
            if (cleC === null) return;
            setSuiviRead({ kind: 'loading' });
            void loadSuivi(cleC);
          }}
          recupUi={recupUi}
          onRecupVu={() => setRecupUi(RECUP_IDLE)}
        />
      )}
    </SectionPlusTard>
  );
}

export { CHASE_AFTER_MIN };
