import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { noterInacheve, oublierInacheve, produitsInacheves, type Inacheve } from './produits-inacheves';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { P } from '../ui/v2/palette';
import { GEO } from '../ui/v2/tokens';
import { TNUM, role } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, BtnSoft, Card, Input, Overline } from '../v2/components';
import { Btn, Chip, Field, Meta, Notice, PageHead, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { ZoneFournisseurs, type PageFournisseurs, type RaisonEffacer } from './fournisseurs';
import { formatF } from '../v2/money';
import {
  clearStoredClePhotos,
  clearStoredOpsKey,
  readStoredClePhotos,
  resolveOperationsService,
  storeClePhotos,
  storeOpsKey,
  type OperationsServicePort,
  type SupplierContact,
} from './service';
import {
  clearStoredCleC,
  readStoredCleC,
  storeCleC,
  resolveComptesService,
  type CompteRow,
  type ComptesServicePort,
  type EtatCompte,
  type SuiviLigne,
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
  compteVoirSettled,
  comptesReadOf,
  comptesVue,
  suiviReadOf,
  suiviVue,
  type ActeCompte,
  type ComptesRead,
  type ComptesSettlement,
  type ComptesUi,
  type SuiviRead,
} from './view';
import { effacerPhotosAppareilDabord, garderPhotosRestantes, photosRestantes as photosRestantesTenues, reessayerPhotosRestantes } from '../supply/media';
import { SAlertesSera } from '../alertes/section';
import { mintCommandId } from '../offline/commandId';

/** Founder choice 17 — three heavy sections load after the console opens, never in its first load. */
const sectionFonds = (): Promise<typeof import('../fonds/zone')> => import('../fonds/zone');
const sectionColisPerdu = (): Promise<typeof import('../colis-perdu/section')> => import('../colis-perdu/section');
const sectionCoursiers = (): Promise<typeof import('../coursiers/zone')> => import('../coursiers/zone');
/** The alerts already seen come only when he asks for them. */
const sectionAlertesVues = (): Promise<typeof import('../alertes/historique')> => import('../alertes/historique');

/**
 * A section whose file comes after the console opens. A file that does not
 * come (a page opened with no network after a release) costs that section
 * only: it says so, and « Réessayer » asks for the file again — the riders
 * desk's own pattern (`coursiers/zone.tsx`). `titre` names the section above
 * the failure line when its title lives in the file that did not come.
 */
function SectionPlusTard<M>({ charger, attente, titre, children }: {
  charger: () => Promise<M>;
  attente: ReactNode;
  titre?: string;
  children: (m: M) => ReactNode;
}) {
  const [section, setSection] = useState<{ readonly m: M } | 'chargement' | 'echec'>('chargement');
  const monte = useRef(true);
  const demander = (): void => {
    setSection('chargement');
    charger().then(
      (m) => { if (monte.current) setSection({ m }); },
      () => { if (monte.current) setSection('echec'); },
    );
  };
  useEffect(() => {
    monte.current = true;
    demander();
    return () => { monte.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (section === 'chargement') return <>{attente}</>;
  if (section === 'echec') {
    return (
      <Card variant="Llg" style={{ marginTop: 16, gap: 8 }}>
        {titre !== undefined ? <Text style={role({ f: 'BG', w: 800, s: 17 }, P.ink)}>{titre}</Text> : null}
        <Text style={role({ f: 'IS', w: 400, s: 13 }, P.sub)}>{t('coursiers.acte_echoue')}</Text>
        <View style={{ alignItems: 'flex-start' }}>
          <BtnGhost label={t('coursiers.reessayer')} onPress={demander} />
        </View>
      </Card>
    );
  }
  return <>{children(section.m)}</>;
}

/**
 * « Voir les alertes déjà vues », under Séra's open alerts; the desk it opens
 * closes with « Fermer ». Not linked to Séra, the line above already says so.
 */
function SAlertesVues() {
  const [ouvert, setOuvert] = useState(false);
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  if (typeof base !== 'string' || base.trim() === '') return null;
  if (!ouvert) {
    return (
      <View style={{ marginTop: 12, alignItems: 'flex-start' }}>
        <BtnGhost label={t('alertes.historique_ouvrir')} onPress={() => setOuvert(true)} />
      </View>
    );
  }
  return (
    <SectionPlusTard
      charger={sectionAlertesVues}
      attente={<Text style={[role({ f: 'IS', w: 400, s: 13 }, P.sub), { marginTop: 16 }]}>{t('alertes.historique_lecture')}</Text>}
      titre={t('alertes.historique_titre')}
    >
      {(m) => <m.SHistoriqueAlertes onFermer={() => setOuvert(false)} />}
    </SectionPlusTard>
  );
}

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
 *  frame maps Fournisseurs, Revendeuses, Livraisons, Finances › Fonds and
 *  Incidents here). « incidents » shows the alerts block alone. */
export type ZoneConsole = 'revendeuses' | 'fournisseurs' | 'fonds' | 'coursiers' | 'incidents';

/** The page's own name is the destination he chose in the menu. */
const TITRE_ZONE: Readonly<Record<ZoneConsole, string>> = {
  revendeuses: 'console.zone_revendeuses',
  fournisseurs: 'console.zone_fournisseurs',
  fonds: 'console.zone_fonds',
  coursiers: 'console.zone_livraisons',
  incidents: 'console.nav_incidents',
};

/** CONSOLE-REV-1 — the Revendeuses zone shows ONE of its three at a time, and
 *  `menu` is the chooser he lands on. */
type VueRevendeuses = 'menu' | 'comptes' | 'suivi' | 'clientes';

/** COMPTE-CLIENTE-2 — « Aider une cliente »: what the section holds while he works. */
interface RecupUi {
  readonly busy: boolean;
  readonly echec: null | 'no_account' | 'bad_phone' | 'unreachable';
  /** The one-time code on screen, and the number it is for — until « C'est fait ». */
  readonly nouveau: null | { readonly code: string; readonly phone: string };
}
const RECUP_IDLE: RecupUi = { busy: false, echec: null, nouveau: null };

/** Every section opens the same way — title, one sens sentence, a hairline
 *  under both. The discipline IS the design: when every section has the same
 *  head, the eye stops re-learning the page at every scroll. */
function TeteSection({ titre, sens, marge = 28 }: { titre: string; sens?: string; marge?: number }) {
  return (
    <View style={{ marginTop: marge, paddingBottom: 9, borderBottomWidth: 1, borderBottomColor: P.borderCtl }}>
      <Text style={role({ f: 'BG', w: 800, s: 17 }, P.ink)}>{titre}</Text>
      {sens !== undefined && (
        <Text style={[role({ f: 'IS', w: 400, s: 12.5 }, P.sub), { marginTop: 3 }]}>{sens}</Text>
      )}
    </View>
  );
}

/** A state said as a pill, in the board's own tone pairs — never a bare grey
 *  sentence for a fact the eye needs to find in a column of rows. */
function PilluleEtat({ label, tone }: { label: string; tone: 'ok' | 'attente' | 'pause' }) {
  const bg = tone === 'ok' ? P.successBg : tone === 'attente' ? P.warnBg : P.neutralPill;
  const fg = tone === 'ok' ? P.successFg : tone === 'attente' ? P.warnFg : P.sub;
  return (
    <View style={{ backgroundColor: bg, borderRadius: GEO.r.pill, paddingVertical: 4, paddingHorizontal: 10, alignSelf: 'flex-start' }}>
      <Text style={role({ f: 'IS', w: 700, s: 11.5 }, fg)}>{label}</Text>
    </View>
  );
}

/**
 * THE HANDOVER CODE, DRESSED AS THE CEREMONY IT IS. Since CODE-REVU most codes
 * can be shown again (the note under each says which), but this card is still
 * the moment he reads it out — so it is the most deliberate surface on the
 * console: the house green, the code in large letterspaced figures, the one
 * sentence that matters, one acknowledgement.
 */
function CarteCodeUnique({ pour, code, note, vuLabel, onVu }: {
  pour: string; code: string; note: string; vuLabel: string; onVu: () => void;
}) {
  return (
    <Card variant="Llist" style={{ marginTop: 12, backgroundColor: P.greenSoft, borderColor: P.green, borderWidth: 1.5 }}>
      <Overline level="card">{pour}</Overline>
      <Text style={[role({ f: 'BG', w: 800, s: 26 }, P.greenDeep), TNUM, { marginTop: 8, letterSpacing: 2 }]} selectable>
        {code}
      </Text>
      <Text style={[role({ f: 'IS', w: 500, s: 12.5 }, P.inkSoft), { marginTop: 8 }]}>{note}</Text>
      <View style={{ marginTop: 12 }}>
        <BtnSoft label={vuLabel} icon="check" onPress={onVu} />
      </View>
    </Card>
  );
}

export function SOperations({ zone, opsKey, onKeySaved, onKeyCleared }: {
  zone: ZoneConsole;
  opsKey: string | null;
  onKeySaved: (key: string) => void;
  onKeyCleared: () => void;
}) {
  const service = useMemo<OperationsServicePort | null>(() => resolveOperationsService(), []);
  if (opsKey === null) return <SCleOperateur titre={t(TITRE_ZONE[zone])} onKeySaved={onKeySaved} />;
  return (
    <SBoard
      zone={zone}
      service={service}
      opsKey={opsKey}
      onBadKeyReset={() => {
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
        <Field label={t('operations.cle_libelle')} value={draft} onChangeText={setDraft} />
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
    <ScrollView contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, paddingBottom: SP.x16 }} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: SP.x3 }}>
        <PageHead title={titre} wide={large} />
        {outil}
      </View>
      {children}
    </ScrollView>
  );
}

/* ─────────────────────────────── the board ───────────────────────────────── */

function SBoard({ zone, service, opsKey, onBadKeyReset }: {
  zone: ZoneConsole;
  service: OperationsServicePort | null;
  opsKey: string;
  onBadKeyReset: () => void;
}) {
  const [read, setRead] = useState<OperationsRead>(() =>
    service === null ? { kind: 'not_configured' } : { kind: 'loading' },
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inFlight = useRef(false);
  // CONSOLE-3 — the code inventory: its own read (codes change on the
  // founder's acts, not by the minute) and its own one-at-a-time write state.
  const [codesRead, setCodesRead] = useState<CodesRead>({ kind: 'loading' });
  const [codesUi, setCodesUi] = useState<CodesUi>(CODES_IDLE);
  const [codeDraft, setCodeDraft] = useState('');
  /** His contact cards: the name he typed at admission labels each number on his list. */
  const [contacts, setContacts] = useState<readonly SupplierContact[]>([]);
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
      const res = await service.listPaidOrders(opsKey);
      setNowMs(Date.now());
      if (res.ok) setRead({ kind: 'ok', rows: res.orders, ...(res.incomplet === true ? { incomplet: true } : {}) });
      else setRead({ kind: res.reason === 'bad_key' ? 'bad_key' : 'failed' });
    } finally {
      inFlight.current = false;
    }
  };

  /** MONOTONIC READ TOKEN (verifier MAJOR-2, the readSeq class's third
   *  application): a mint's refresh and a revoke's refresh can race, and the
   *  stale response landing last would re-render a REVOKED door as active on
   *  the one screen whose question is « who holds a door? ». Only the newest
   *  read may write the section. */
  const codesSeq = useRef(0);
  const loadCodes = async (): Promise<void> => {
    if (service === null) return;
    codesSeq.current += 1;
    const seq = codesSeq.current;
    const [codesRes, cartes] = await Promise.all([
      service.listCodes(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const)),
      service.listSupplierContacts(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const)),
    ]);
    const read = codesReadOf(codesRes);
    if (seq !== codesSeq.current) return; // a newer read owns the section
    // A card read that failed leaves each number alone on its row — true, only colder.
    if (cartes.ok) setContacts(cartes.contacts);
    // ONE door, one sentence: a refused key on the codes read escalates the
    // whole board, exactly as the orders read does.
    if (read.kind === 'bad_key') setRead({ kind: 'bad_key' });
    else setCodesRead(read);
  };

  const settleCodes = async (settlement: ReturnType<typeof mintSettled>): Promise<void> => {
    setCodesUi(settlement.ui);
    if (settlement.then === 'refresh') await loadCodes();
    else if (settlement.then === 'bad_key') setRead({ kind: 'bad_key' });
  };

  /** Founder choice 2 (batch 21) — he admits a supplier by NAME; the book gives the number. */
  /** One admission, one command: kept — whatever name is in the field — until the book answers definitely. */
  const admission = useRef<string | null>(null);
  /** BOUTIK-R2 phase 4a — where the last code act was asked (null: the add page), so its refusal is said there only. */
  const [mintPour, setMintPour] = useState<string | null>(null);
  /** The zone as it is NOW, for an answer that arrives after he moved on. */
  const zoneActuelle = useRef(zone);
  zoneActuelle.current = zone;
  const admettre = async (nom: string): Promise<void> => {
    if (service === null) return;
    const started = mintStart(codesUi);
    if (started === null) return;
    setMintPour(null);
    setCodesUi(started);
    let result;
    try {
      const commandId = (admission.current ??= mintCommandId());
      result = await service.admettreFournisseur(opsKey, nom, commandId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    // Only a lost answer keeps the command, so « Réessayez » is the same admission.
    if (result.ok || result.reason !== 'unreachable') admission.current = null;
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
    // A stored number that cannot travel to Séra is refused HERE, in words, and nothing is sent.
    if (!numeroConvient(supplierId)) {
      await settleCodes(mintSettled({ ok: false, reason: 'numero_refuse' }));
      return;
    }
    setCodesUi(started);
    let result;
    try {
      result = await service.mintCode(opsKey, supplierId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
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
  /** CLE-FONDATEUR-1 — the photo key, typed here; the erase needs it to arm. */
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
    setPageF(page);
  };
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
    const res = await service.effacerFournisseur(opsKey, supplierId, (page) => { garderPhotosRestantes(page); });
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
    setCodesUi(started);
    let result;
    try {
      result = await service.revokeCode(opsKey, supplierId);
    } catch {
      result = { ok: false, reason: 'unreachable' } as const;
    }
    // CATALOGUE-PAGES-1 — every product off sale, or said on his row until « Terminer » finishes it
    if (result.ok) setInacheves(result.produitsIncomplets === true ? noterInacheve(supplierId, 'revoke') : oublierInacheve(supplierId));
    await settleCodes(revokeSettled(supplierId, result));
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
  const enregistrerCarte = async (card: SupplierContact): Promise<'ok' | 'echec' | 'malformee' | 'cle'> => {
    if (service === null) return 'echec';
    const r = await service.saveSupplierContact(opsKey, card).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (r.ok) {
      await loadCodes();
      return 'ok';
    }
    if (r.reason === 'bad_key') {
      setRead({ kind: 'bad_key' });
      return 'cle';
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
    return rafraichirQuandVisible(() => { void load(); }, REFRESH_EVERY_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const view = operationsView(read, nowMs);

  return (
    <PageBureau
      titre={t(TITRE_ZONE[zone])}
      outil={view.kind === 'board' || view.kind === 'empty'
        ? <Btn kind="quiet" icon="retry" label={t('operations.actualiser')} onPress={() => { void load(); }} />
        : undefined}
    >
      {/* One reading column, left under the title: a console reads like a
          bank document, never like text poured across a living-room screen. */}
      <View style={{ width: '100%', maxWidth: LAYOUT.maxReading }}>
        <Meta>{t('console.auto')}</Meta>

        <SAlertesSera />
        <SAlertesVues />

        {/* COLIS-PERDU — founder ruling 2026-11-27: next to the SOS alerts, in every zone,
            whatever the board's own read says (it answers on Séra's key, not this one). */}
        <SectionPlusTard charger={sectionColisPerdu} attente={null} titre={t('perdu.titre')}>
          {(m) => <m.SColisPerdu />}
        </SectionPlusTard>

        {view.kind === 'loading' && (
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

        {view.kind === 'failed' && (
          <View style={{ marginTop: SP.x4, gap: SP.x3, alignItems: 'flex-start' }}>
            <Notice tone="warning">{t(view.message)}</Notice>
            <Btn label={t('operations.reessayer')} icon="retry" onPress={() => { void load(); }} />
          </View>
        )}

        {/* CROISSANCE-1 — the page cap stopped the read: what is shown is
            true, and it is said that it is not everything. */}
        {read.kind === 'ok' && read.incomplet === true && (
          <View style={{ marginTop: SP.x3 }}>
            <Notice tone="warning">{t('operations.carnet_partiel')}</Notice>
          </View>
        )}

        {/* RB-1 — the urgent line used to jump to the commandes ZONE; that
            work lives in the app's Commandes TAB now. The line stays as a
            fact (it still reads from the same board), pointing him there. */}
        {view.kind === 'board' && view.relancer.length > 0 && (
          <View style={{ marginTop: SP.x3 }}>
            <Notice tone="warning">{t('console.urgent_onglet').replace('{n}', String(view.relancer.length))}</Notice>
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
            onDraft={setCodeDraft}
            onCreer={() => { void admettre(codeDraft.trim()); }}
            onRedonner={(supplierId) => { void nouveauCode(supplierId); }}
            mintPour={mintPour}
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
        {/* His switch and his photo key stay under the list until Paramètres
            has its own page (phase 4b). */}
        {zone === 'fournisseurs' && pageF === null && service !== null && (
          <SLimiteProvisoire service={service} opsKey={opsKey} onCleRefusee={() => setRead({ kind: 'bad_key' })} />
        )}
        {zone === 'fournisseurs' && pageF === null && (
          <SClePhotos
            cle={clePhotos}
            onEnregistree={(k) => { storeClePhotos(k); setClePhotos(k); }}
            onOubliee={() => { clearStoredClePhotos(); setClePhotos(null); }}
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
            attente={<Text style={[role({ f: 'IS', w: 400, s: 13 }, P.sub), { marginTop: 16 }]}>{t('coursiers.chargement')}</Text>}
          >
            {(m) => <m.SZoneFonds />}
          </SectionPlusTard>
        )}
        {zone === 'coursiers' && (
          <SectionPlusTard
            charger={sectionCoursiers}
            attente={<Text style={[role({ f: 'IS', w: 400, s: 13 }, P.sub), { marginTop: 16 }]}>{t('coursiers.chargement')}</Text>}
          >
            {(m) => <m.SZoneCoursiers />}
          </SectionPlusTard>
        )}

        <SLivraisons zone={zone} />

        {/* F-70 — HIS OPERATOR KEY, SAID AND REMOVABLE, at the foot of every
            zone: what it is, where it is kept, and the one act that removes it
            from this device (a borrowed or shared browser must not keep it). */}
        <View style={{ marginTop: SP.x8, gap: SP.x2, alignItems: 'flex-start' }}>
          <SectionTitle>{t('operations.cle_libelle')}</SectionTitle>
          <Meta>{t('operations.cle_reste_ici')}</Meta>
          <Btn kind="quiet" label={t('console.oublier_cle')} onPress={onBadKeyReset} />
        </View>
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
function SLivraisons({ zone }: { zone: ZoneConsole }) {
  const [cleC, setCleC] = useState<string | null>(() => readStoredCleC());
  const [draft, setDraft] = useState('');
  /**
   * REMBOURSABLE-1 (AUDIT-B+2 F-69) — KEY C REFUSED, as the three reseller
   * reads below report it. This used to come from a Livraisons read that
   * pulled up to a thousand buyers' phones, quartiers, repères and GPS pins on
   * every mount — to feed nothing but this one flag, which those three reads
   * already answer on the same key. One refused key, one sentence.
   */
  const [cleRefusee, setCleRefusee] = useState(false);

  /* ── CONSOLE-REV-1 (founder order 2026-08-05) — WHICH OF THE THREE.
        « you tap on revendeuses and the 3 options comes … and you select the
        one you want and the screen shows that ».

        The zone used to stack all three at once — the roster, the suivi and
        the codes — and two of them ask the same question in different words
        (« Donner son code » on a roster row vs « Créer le code » on a form),
        with the ranking wedged between them. One at a time, chosen. The
        choice lives HERE, in the component that survives a zone change, so
        walking to Livraisons and back returns him where he was. ── */
  const [vueRev, setVueRev] = useState<VueRevendeuses>('menu');

  /* ── RESELLER-ACCOUNTS-1c — the roster + the suivi, same key C ── */
  const comptes = useMemo<ComptesServicePort | null>(() => resolveComptesService(), []);
  const [comptesRead, setComptesRead] = useState<ComptesRead>({ kind: 'loading' });
  const [comptesUi, setComptesUi] = useState<ComptesUi>(COMPTES_IDLE);
  const comptesSeq = useRef(0);
  const [suiviRead, setSuiviRead] = useState<SuiviRead>({ kind: 'loading' });
  const suiviSeq = useRef(0);
  /* ── COMPTE-CLIENTE-2 — a Shop+ buyer's way back, on the SAME key C ── */
  const [recupDraft, setRecupDraft] = useState('');
  const [recupUi, setRecupUi] = useState<RecupUi>(RECUP_IDLE);

  const creerRecup = async (phone: string, key: string): Promise<void> => {
    if (comptes === null || phone === '' || recupUi.busy || recupUi.nouveau !== null) return;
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

  const loadComptes = async (key: string): Promise<void> => {
    if (comptes === null) { setComptesRead({ kind: 'failed' }); return; }
    comptesSeq.current += 1;
    const mine = comptesSeq.current;
    const res = await comptes.listComptes(key).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (mine !== comptesSeq.current) return;
    const read = comptesReadOf(res);
    if (read.kind === 'bad_key') setCleRefusee(true);
    else setComptesRead(read);
  };

  const loadSuivi = async (key: string): Promise<void> => {
    if (comptes === null) { setSuiviRead({ kind: 'failed' }); return; }
    suiviSeq.current += 1;
    const mine = suiviSeq.current;
    const res = await comptes.listSuivi(key).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (mine !== suiviSeq.current) return;
    const read = suiviReadOf(res);
    if (read.kind === 'bad_key') setCleRefusee(true);
    else setSuiviRead(read);
  };

  const settleCompte = async (settlement: ComptesSettlement, key: string): Promise<void> => {
    setComptesUi(settlement.ui);
    if (settlement.then === 'refresh') { await loadComptes(key); await loadSuivi(key); }
    else if (settlement.then === 'bad_key') setCleRefusee(true);
  };

  const agirCompte = async (acte: ActeCompte, accountId: string, key: string): Promise<void> => {
    if (comptes === null) return;
    const started = acteStart(comptesUi, acte);
    if (started === null) return; // a live one-time code blocks every other act
    setComptesUi(started);
    if (acte.startsWith('code:')) {
      const res = await comptes.codeAcces(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      await settleCompte(codeAccesSettled(accountId, res), key);
    } else if (acte.startsWith('voir:')) {
      // CODE-REVU (founder 2026-08-09): reread the unconsumed admission code.
      const res = await comptes.revoirCodeAcces(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      await settleCompte(compteVoirSettled(accountId, res), key);
    } else {
      const verbe = acte.startsWith('pause:') ? comptes.pause : comptes.resume;
      const res = await verbe(key, accountId).catch(() => ({ ok: false, reason: 'unreachable' } as const));
      await settleCompte(acteSettled(acte, res), key);
    }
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


  // CONSOLE-GT-1 — the zones that are not this component's render NOTHING, but
  // the component itself STAYS MOUNTED (returning null keeps hooks and state):
  // key C, the four reads, and above all a live one-time access code must
  // survive the founder walking to another zone and back.
  if (zone !== 'revendeuses') return null;

  return (
    <View>
      {/* ── The key-C door: one credential covers Livraisons AND Revendeuses,
             so its door and its recovery show in both zones. ── */}
      {cleC === null && (
        <>
          <TeteSection titre={t('livraisons.titre')} sens={t('livraisons.cle_explication')} />
          <Card variant="Llg" style={{ marginTop: 12 }}>
            <Input label={t('livraisons.cle_saisie')} value={draft} onChangeText={setDraft} />
            <View style={{ marginTop: 12 }}>
              <BtnSoft
                label={t('livraisons.cle_ouvrir')}
                icon="check"
                onPress={() => {
                  const v = draft.trim();
                  if (v === '') return;
                  storeCleC(v);
                  setCleRefusee(false);
                  setCleC(v);
                  // every read is asked for HERE, not inferred from a state change
                  void loadComptes(v);
                  void loadSuivi(v);
                }}
              />
            </View>
          </Card>
        </>
      )}

      {cleC !== null && cleRefusee && (
        <View style={{ marginTop: 16 }}>
          <Banner tone="warn">{t('livraisons.cle_refusee')}</Banner>
          <View style={{ marginTop: 10 }}>
            <BtnSoft
              label={t('livraisons.cle_ressaisir')}
              icon="retry"
              onPress={() => {
                clearStoredCleC();
                setDraft('');
                setCleC(null);
              }}
            />
          </View>
        </View>
      )}

      {/* RB-1 (founder order 2026-08-08): the ZONE LIVRAISONS list moved to
          the app's Commandes TAB. REMBOURSABLE-1 (F-69) retired the last read
          it left here: this component keeps key C's door and the revendeuses
          sections, and reads no buyer's contact at all. */}
      {/* ═══ ZONE REVENDEUSES — the roster, the suivi, a buyer's way back. Only
             a REFUSED key — the shared door itself — silences everything
             behind it. ═══ */}
      {zone === 'revendeuses' && cleC !== null && !cleRefusee && (
        <>
          {/* THE CHOOSER — three doors, one sentence each, and he walks through
              exactly one. The sentences are the sections' OWN `sens` lines, so
              the chooser explains itself with the same words the section will
              repeat at its top: nothing new to learn between the tap and the
              screen. */}
          {vueRev === 'menu' && (
            <>
              <TeteSection titre={t('console.rev_titre')} sens={t('console.rev_sens')} marge={24} />
              <ChoixSection titre={t('comptes.titre')} sens={t('comptes.sens')} onPress={() => setVueRev('comptes')} />
              <ChoixSection titre={t('suivi.titre')} sens={t('suivi.sens')} onPress={() => setVueRev('suivi')} />
              <ChoixSection titre={t('clientes.titre')} sens={t('clientes.sens')} onPress={() => setVueRev('clientes')} />
            </>
          )}

          {/* THE WAY BACK IS ALWAYS THERE — including while a one-time code is
              on screen, and that is deliberate.
              I first froze it behind the live code, on the belief that leaving
              a section destroyed its plaintext. That belief was wrong, and a
              verifier proved it: `comptesUi` is THIS component's state, not
              the section's. Unmounting `SComptes` leaves it untouched, and
              coming back re-renders the same code. Nothing
              here can lose it — so a freeze bought no safety and took away his
              only exit while he held the one thing he must not lose.
              The real code-destroyer was never navigation; it is the board's
              refresh, and it is handled where it happens (see the mount site
              and the interval). */}
          {vueRev !== 'menu' && (
            <View style={{ marginTop: 24 }}>
              <BtnGhost label={t('nav.retour')} onPress={() => setVueRev('menu')} />
            </View>
          )}

          {vueRev === 'comptes' && (
          <SComptes
            read={comptesRead}
            ui={comptesUi}
            onActe={(acte, id) => { void agirCompte(acte, id, cleC); }}
            onVu={() => setComptesUi(COMPTES_IDLE)}
            onRetry={() => { setComptesRead({ kind: 'loading' }); void loadComptes(cleC); }}
          />
          )}
          {vueRev === 'suivi' && (
          <SSuivi
            read={suiviRead}
            onRetry={() => { setSuiviRead({ kind: 'loading' }); void loadSuivi(cleC); }}
          />
          )}
          {vueRev === 'clientes' && (
          <SClientes
            ui={recupUi}
            draft={recupDraft}
            onDraft={setRecupDraft}
            onCreer={() => { void creerRecup(recupDraft.trim(), cleC); }}
            onVu={() => setRecupUi(RECUP_IDLE)}
          />
          )}

          {/* F-70 — key C, removable from this device where it was typed. */}
          <TeteSection titre={t('livraisons.cle_libelle')} sens={t('livraisons.cle_gardee')} marge={36} />
          <View style={{ marginTop: 10, alignItems: 'flex-start' }}>
            <BtnGhost
              label={t('console.oublier_cle')}
              onPress={() => {
                clearStoredCleC();
                setDraft('');
                setCleC(null);
              }}
            />
          </View>
        </>
      )}
    </View>
  );
}

/**
 * CONSOLE-REV-1 — ONE DOOR IN THE CHOOSER: what it is called, what it is for,
 * and nothing else. The `sens` line is the section's own, so the words he taps
 * are the words that greet him on the other side.
 */
function ChoixSection({ titre, sens, onPress }: { titre: string; sens: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card variant="Llist" style={{ marginTop: 10 }}>
        <Text style={role({ f: 'BG', w: 700, s: 16 }, P.ink)}>{titre}</Text>
        <Text style={[role({ f: 'IS', w: 400, s: 12.5 }, P.sub), { marginTop: 4 }]}>{sens}</Text>
      </Card>
    </Pressable>
  );
}

/**
 * RESELLER-ACCOUNTS-1c — THE ROSTER: every account, its state, one act per row.
 *
 * The 5-second test for its owner: a row answers « who is she, can she get in,
 * and what can I do about it » — one action per state. « Donner son code » on
 * a pending row (the one-time card discipline applies), « Couper l'accès » on
 * an active one, « Rouvrir l'accès » on a paused one. The server enforces the
 * state machine; a stale row's act comes back `wrong_state` and the list
 * re-reads to the stored truth.
 */
function etatCompteKey(state: EtatCompte): string {
  return state === 'pending_access' ? 'comptes.etat_pending' : state === 'active' ? 'comptes.etat_active' : 'comptes.etat_paused';
}

function SComptes({ read, ui, onActe, onVu, onRetry }: {
  read: ComptesRead;
  ui: ComptesUi;
  onActe: (acte: ActeCompte, accountId: string) => void;
  onVu: () => void;
  onRetry: () => void;
}) {
  const vue = comptesVue(read);
  /** AUDIT-B+2 F-74 — the row whose « Donner un nouveau code » was armed: a
   *  code she already holds dies with the second tap, so it asks first. */
  const [arme, setArme] = useState<string | null>(null);
  // Slice 10 verifier — the roster is read again after every act on this tab:
  // a row whose code is no longer waiting (she typed it, or it was cut) is
  // disarmed, so a left-over « Oui » can never fire that row's other act.
  const armable = vue !== null && vue.kind === 'liste'
    ? vue.comptes.some((c) => c.accountId === arme && c.state === 'pending_access' && c.accessCodePending)
    : true;
  useEffect(() => {
    if (arme !== null && !armable) setArme(null);
  }, [arme, armable]);
  if (vue === null) return null;
  return (
    <View>
      <TeteSection titre={t('comptes.titre')} sens={t('comptes.sens')} marge={24} />
      {/* AUDIT-B+2 F-75 — « Couper l'accès » also closes her boutique. */}
      <Text style={[role({ f: 'IS', w: 400, s: 12.5 }, P.sub), { marginTop: 6 }]}>{t('comptes.couper_sens')}</Text>

      {vue.kind === 'loading' && (
        <View style={{ marginTop: 10 }}><Text style={role({ f: 'IS', w: 400, s: 13 }, P.sub)}>{t(vue.message)}</Text></View>
      )}
      {vue.kind === 'failed' && (
        <View style={{ marginTop: 10 }}>
          <Banner tone="warn">{t(vue.message)}</Banner>
          <View style={{ marginTop: 8 }}><BtnSoft label={t('operations.reessayer')} icon="retry" onPress={onRetry} /></View>
        </View>
      )}
      {vue.kind === 'empty' && (
        <View style={{ marginTop: 10 }}><Banner tone="info">{t(vue.message)}</Banner></View>
      )}

      {vue.kind === 'liste' && vue.comptes.map((c) => {
        const acte: ActeCompte =
          c.state === 'pending_access' ? `code:${c.accountId}` : c.state === 'active' ? `pause:${c.accountId}` : `resume:${c.accountId}`;
        // AUDIT-B+2 F-74 — a code already given: a new one kills it, so the
        // act says « nouveau » and asks before it acts.
        const remplace = c.state === 'pending_access' && c.accessCodePending;
        const armee = arme === c.accountId && remplace;
        const label =
          c.state === 'pending_access'
            ? t(remplace ? 'comptes.nouveau_code' : 'comptes.donner_code')
            : c.state === 'active' ? t('comptes.couper') : t('comptes.rouvrir');
        return (
          <Card key={c.accountId} variant="Llist" style={{ marginTop: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={role({ f: 'BG', w: 700, s: 15 }, P.ink)} numberOfLines={1}>{c.name}</Text>
                  <PilluleEtat
                    label={t(etatCompteKey(c.state))}
                    tone={c.state === 'active' ? 'ok' : c.state === 'pending_access' ? 'attente' : 'pause'}
                  />
                </View>
                <Text style={[role({ f: 'IS', w: 500, s: 12.5 }, P.inkSoft), TNUM, { marginTop: 4 }]} numberOfLines={1}>
                  {c.accountId} · {c.phone}
                </Text>
                <Text style={[role({ f: 'IS', w: 400, s: 12 }, P.sub), { marginTop: 2 }]}>
                  {t('comptes.inscrit_le').replace('{d}', c.createdAt.slice(0, 10))}
                </Text>
                {c.accessCodePending && (
                  <Text style={[role({ f: 'IS', w: 600, s: 12 }, P.warnFg), { marginTop: 3 }]}>{t('comptes.code_en_route')}</Text>
                )}
                {/* CODE-REVU: a pre-ruling pending code SAYS why there is no
                    « Voir le code » — never a silently missing button. */}
                {c.accessCodePending && !c.accessCodeRevelable && (
                  <Text style={[role({ f: 'IS', w: 400, s: 12 }, P.sub), { marginTop: 3 }]}>{t('comptes.code_anterieur')}</Text>
                )}
              </View>
              {ui.busy === acte || ui.busy === `voir:${c.accountId}` ? (
                <Text style={role({ f: 'IS', w: 600, s: 12 }, P.sub)}>{t('comptes.acte_encours')}</Text>
              ) : ui.nouveau !== null ? (
                <Text style={role({ f: 'IS', w: 400, s: 12 }, P.sub)}>{t('comptes.noter_dabord')}</Text>
              ) : (
                <View style={{ gap: 6, alignItems: 'flex-end' }}>
                  {/* CODE-REVU: reread the UNCONSUMED admission code. */}
                  {c.accessCodePending && c.accessCodeRevelable ? (
                    <BtnSoft label={t('comptes.voir_code')} onPress={() => onActe(`voir:${c.accountId}`, c.accountId)} />
                  ) : null}
                  {armee ? null : (
                    <BtnSoft
                      label={label}
                      onPress={() => {
                        if (remplace) return setArme(c.accountId);
                        onActe(acte, c.accountId);
                      }}
                    />
                  )}
                </View>
              )}
            </View>
            {armee && ui.busy === null && ui.nouveau === null ? (
              <View style={{ marginTop: 10, gap: 8 }}>
                <Banner tone="warn">{t('comptes.nouveau_code_question')}</Banner>
                <BtnSoft
                  label={t('comptes.nouveau_code_oui')}
                  onPress={() => {
                    setArme(null);
                    onActe(acte, c.accountId);
                  }}
                />
                <BtnGhost label={t('comptes.annuler')} onPress={() => setArme(null)} />
              </View>
            ) : null}
            {ui.echec === acte && (
              <View style={{ marginTop: 6 }}>
                <Text style={role({ f: 'IS', w: 600, s: 12 }, P.warnFg)}>{t('comptes.acte_echec')}</Text>
              </View>
            )}
            {/* A NETWORK failure names itself and asks for a retry — never
                the cannot-show-again sentence, whose remedy (re-mint) would
                destroy her working code (CODE-REVU verifier BLOCKER-1). */}
            {ui.echec === `voir:${c.accountId}` && (
              <View style={{ marginTop: 6 }}>
                <Text style={role({ f: 'IS', w: 600, s: 12 }, P.warnFg)}>{t('comptes.voir_echec')}</Text>
              </View>
            )}
            {ui.echec === `anterieur:${c.accountId}` && (
              <View style={{ marginTop: 6 }}>
                <Text style={role({ f: 'IS', w: 400, s: 12 }, P.sub)}>{t('comptes.code_anterieur')}</Text>
              </View>
            )}
          </Card>
        );
      })}

      {ui.nouveau !== null && (
        <CarteCodeUnique
          pour={t('comptes.code_pour').replace('{id}', ui.nouveau.accountId)}
          code={ui.nouveau.code}
          note={t(ui.nouveau.revele === true ? 'comptes.code_revu_note' : 'comptes.code_note')}
          vuLabel={t('comptes.vu')}
          onVu={onVu}
        />
      )}
    </View>
  );
}

/**
 * RESELLER-ACCOUNTS-1c — LE SUIVI. Exact counts and copied nets, per
 * revendeuse, sorted by the count it shows — deterministic, explainable in
 * one sentence, and NEVER a score (the reputation law's own precedent).
 * A partial read says « Lecture partielle » on its row instead of quietly
 * showing a smaller number as the whole truth.
 */
function SSuivi({ read, onRetry }: { read: SuiviRead; onRetry: () => void }) {
  const vue = suiviVue(read);
  if (vue === null) return null;
  return (
    <View>
      <TeteSection titre={t('suivi.titre')} sens={t('suivi.sens')} />
      {/* AUDIT-B+2 F-71 — said once, where a held commission appears. */}
      {vue.kind === 'liste' && vue.lignes.some((l) => l.misesDeCote !== undefined) && (
        <Text style={[role({ f: 'IS', w: 400, s: 12.5 }, P.sub), { marginTop: 6 }]}>{t('suivi.mises_de_cote_sens')}</Text>
      )}

      {vue.kind === 'loading' && (
        <View style={{ marginTop: 10 }}><Text style={role({ f: 'IS', w: 400, s: 13 }, P.sub)}>{t(vue.message)}</Text></View>
      )}
      {vue.kind === 'failed' && (
        <View style={{ marginTop: 10 }}>
          <Banner tone="warn">{t(vue.message)}</Banner>
          <View style={{ marginTop: 8 }}><BtnSoft label={t('operations.reessayer')} icon="retry" onPress={onRetry} /></View>
        </View>
      )}
      {vue.kind === 'empty' && (
        <View style={{ marginTop: 10 }}><Banner tone="info">{t(vue.message)}</Banner></View>
      )}

      {/* SUIVI-PAGES-1 (F-72) — the roster holds more accounts than the
          board could read: said, with both numbers, above the list. */}
      {vue.kind === 'liste' && vue.partielle !== undefined && (
        <View style={{ marginTop: 10 }}>
          <Banner tone="info">
            {t('suivi.partiel_n_sur').replace('{n}', String(vue.partielle.lues)).replace('{total}', String(vue.partielle.total))}
          </Banner>
        </View>
      )}

      {/* THE RANK IS THE ROW ORDER MADE VISIBLE — the deterministic sort
          (ventes → net → id) already decided it; the numeral only says it out
          loud. Gold on the first row, ink on the rest: one quiet honour, never
          a score. A PARTIAL row (F-72) is sorted last and wears NO rank and no
          total: « au moins » for what was read, « — » for a sum nobody finished. */}
      {vue.kind === 'liste' && vue.lignes.map((l: SuiviLigne, rang: number) => (
        <Card key={l.accountId} variant="Llist" style={{ marginTop: 10 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 12 }}>
              <Text style={[role({ f: 'BG', w: 800, s: 16 }, rang === 0 && !l.incomplet ? P.gold : P.faint), TNUM, { width: 34 }]}>
                {l.incomplet ? '—' : rang + 1}
              </Text>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[role({ f: 'BG', w: 700, s: 15 }, P.ink), { flexShrink: 1 }]} numberOfLines={1}>{l.name}</Text>
                  {/* AUDIT-B+2 F-75 — a paused reseller sells nothing: said on her row. */}
                  {l.state === 'paused' ? <PilluleEtat label={t('comptes.etat_paused')} tone="pause" /> : null}
                </View>
                <Text style={[role({ f: 'IS', w: 400, s: 12 }, P.sub), TNUM, { marginTop: 2 }]}>
                  {t(l.incomplet ? 'suivi.ventes_au_moins' : 'suivi.ventes_n').replace('{n}', String(l.ventes))}
                  {l.incomplet ? ` · ${t('suivi.incomplet')}` : ''}
                </Text>
                {/* AUDIT-B+2 F-71 — held commissions, apart: her book's Held rung. */}
                {/* A row read only in part (F-72) says « au moins » and no
                    amount: a sum nobody finished is never shown as whole. */}
                {l.misesDeCote !== undefined ? (
                  <Text style={[role({ f: 'IS', w: 400, s: 12 }, P.sub), TNUM, { marginTop: 2 }]}>
                    {l.incomplet
                      ? (l.misesDeCote.n === 1 ? t('suivi.mise_de_cote_au_moins_une') : t('suivi.mises_de_cote_au_moins_n').replace('{n}', String(l.misesDeCote.n)))
                      : (l.misesDeCote.n === 1 ? t('suivi.mise_de_cote_une') : t('suivi.mises_de_cote_n').replace('{n}', String(l.misesDeCote.n)))
                          .replace('{f}', formatF(l.misesDeCote.netFcfa))}
                  </Text>
                ) : null}
              </View>
            </View>
            <Text style={[role({ f: 'BG', w: 800, s: 17 }, l.incomplet ? P.faint : P.ink), TNUM]}>{l.incomplet ? '—' : formatF(l.netFcfa)}</Text>
          </View>
        </Card>
      ))}
    </View>
  );
}

/**
 * COMPTE-CLIENTE-2 — « AIDER UNE CLIENTE ». A Shop+ buyer forgot her password,
 * or someone else signed up with her number: he types the NUMBER, the service
 * mints a one-time code for the account on it, and he gives it to THAT number
 * — the call is the proof no signup could ask for. The answer carries the code
 * and nothing about her. While the code is on screen the form is hidden, the
 * law of every one-time code on this console.
 */
function SClientes({ ui, draft, onDraft, onCreer, onVu }: {
  ui: RecupUi;
  draft: string;
  onDraft: (v: string) => void;
  onCreer: () => void;
  onVu: () => void;
}) {
  return (
    <View>
      <TeteSection titre={t('clientes.titre')} sens={t('clientes.sens')} />
      {ui.nouveau !== null && (
        <CarteCodeUnique
          pour={t('clientes.pour').replace('{tel}', ui.nouveau.phone)}
          code={ui.nouveau.code}
          note={t('clientes.note')}
          vuLabel={t('clientes.vu')}
          onVu={onVu}
        />
      )}
      {ui.nouveau === null && (
        <Card variant="Llg" style={{ marginTop: 14 }}>
          <Input label={t('clientes.champ')} value={draft} onChangeText={onDraft} />
          {ui.echec !== null && (
            <View style={{ marginTop: 8 }}>
              <Text style={role({ f: 'IS', w: 600, s: 12 }, P.warnFg)}>
                {t(ui.echec === 'no_account' ? 'clientes.aucun' : ui.echec === 'bad_phone' ? 'clientes.numero' : 'clientes.echec')}
              </Text>
            </View>
          )}
          <View style={{ marginTop: 12 }}>
            {ui.busy ? (
              <Text style={role({ f: 'IS', w: 600, s: 12 }, P.sub)}>{t('clientes.creation')}</Text>
            ) : (
              <BtnSoft label={t('clientes.creer')} icon="check" onPress={draft.trim() === '' ? () => undefined : onCreer} />
            )}
          </View>
        </Card>
      )}
    </View>
  );
}

/**
 * CLE-FONDATEUR-1 — « Clé des photos »: the media service's revoke credential,
 * typed once on this device — it is no longer built into the page (AUDIT-B+2
 * F-01). Same
 * shape as every other door on this console: what it is for, where it is kept,
 * one act — and, once kept, the way to forget it (F-70).
 */
function SClePhotos({ cle, onEnregistree, onOubliee }: {
  cle: string | null;
  onEnregistree: (cle: string) => void;
  onOubliee: () => void;
}) {
  const [draft, setDraft] = useState('');
  return (
    <Panel style={{ marginTop: SP.x4, gap: SP.x3 }}>
      <SectionTitle>{t('operations.photos_titre')}</SectionTitle>
      <Meta>{t('operations.photos_sens')}</Meta>
      {cle === null ? (
        <>
          <Field label={t('operations.photos_titre')} value={draft} onChangeText={setDraft} />
          <View style={{ alignItems: 'flex-start' }}>
            <Btn
              kind="secondary"
              label={t('operations.photos_enregistrer')}
              icon="check"
              onPress={() => {
                const v = draft.trim();
                if (v === '') return;
                setDraft('');
                onEnregistree(v);
              }}
            />
          </View>
        </>
      ) : (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          <Chip tone="success" label={t('operations.photos_enregistree')} />
          <Btn kind="quiet" label={t('console.oublier_cle')} onPress={onOubliee} />
        </View>
      )}
    </Panel>
  );
}

/**
 * Founder choice 1 (batch 21) — HIS SWITCH: one open order at a time for the
 * suppliers he has not checked yet. The card says what the BOOK says (on or
 * off) with the one act that turns it the other way; a turn is shown only once
 * the book confirms it. A book that could not be read claims neither state and
 * offers no turn — only « Réessayer ».
 */
function SLimiteProvisoire({ service, opsKey, onCleRefusee }: {
  service: OperationsServicePort;
  opsKey: string;
  onCleRefusee: () => void;
}) {
  const [etat, setEtat] = useState<{ kind: 'lecture' } | { kind: 'echec' } | { kind: 'ok'; actif: boolean }>({ kind: 'lecture' });
  const [envoi, setEnvoi] = useState(false);
  const [rate, setRate] = useState(false);
  const lire = async (): Promise<void> => {
    setEtat({ kind: 'lecture' });
    const r = await service.lireLimiteProvisoire(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (!r.ok && r.reason === 'bad_key') return onCleRefusee();
    setEtat(r.ok ? { kind: 'ok', actif: r.actif } : { kind: 'echec' });
  };
  useEffect(() => {
    void lire();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (etat.kind === 'lecture') return null;
  if (etat.kind === 'echec') {
    return (
      <View style={{ marginTop: SP.x4, gap: SP.x2, alignItems: 'flex-start' }}>
        <Notice tone="warning">{t('operations.limite_lecture_echec')}</Notice>
        <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={() => { void lire(); }} />
      </View>
    );
  }
  const tourner = async (): Promise<void> => {
    if (envoi) return;
    setEnvoi(true);
    setRate(false);
    const r = await service.tournerLimiteProvisoire(opsKey, !etat.actif).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    setEnvoi(false);
    if (!r.ok && r.reason === 'bad_key') return onCleRefusee();
    if (r.ok) setEtat({ kind: 'ok', actif: r.actif });
    else setRate(true);
  };
  return (
    <Panel style={{ marginTop: SP.x4, gap: SP.x3 }}>
      <Text style={ty(TY.denseStrong, R.ink)}>
        {t('operations.limite_ligne').replace('{etat}', t(etat.actif ? 'operations.limite_actif' : 'operations.limite_inactif'))}
      </Text>
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" label={t(etat.actif ? 'operations.limite_desactiver' : 'operations.limite_activer')} onPress={() => { void tourner(); }} />
      </View>
      {rate ? <Text style={ty(TY.denseStrong, R.warningText)}>{t('operations.limite_echec')}</Text> : null}
    </Panel>
  );
}

export { CHASE_AFTER_MIN };
