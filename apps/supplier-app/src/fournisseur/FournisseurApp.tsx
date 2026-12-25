import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { Image, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { LAYOUT, R, RAD, SP, TY, ty, type Tone } from '../ui/r2/tokens';
import { Btn, Chip, Field, Ligne, Meta, Notice, PageHead, Panel, SectionTitle, StatTile } from '../ui/r2/kit';
import { useGardeTape } from '../ui/r2/garde-tape';
import { t } from '../i18n';
import { Icon, PhotoViewer, type IconName } from '../v2/components';
import { formatF } from '../v2/money';
import { CarteSonnerie } from './carte-sonnerie';
import { ouvrirFeuillePhoto } from './feuille-photo';
import { QuestionDeconnexion } from './question-deconnexion';
import {
  clearStoredCode,
  ecouterCodeAilleurs,
  readStoredCode,
  resolveFournisseurService,
  storeCode,
  type CommandeRow,
  type FournisseurServicePort,
} from './service';
import { ecouterSonnerie, useSonnerie, type Sonnerie } from './sonnerie';
import {
  HORS_ROUTE,
  PRET_REPOS,
  aAccepterDuColis,
  acceptesDuColis,
  accueilVue,
  etapeDeCarte,
  revientCarte,
  fournisseurVue,
  colisRevient,
  finDeCarte,
  modeVisible,
  phraseRemise,
  pretChoisir,
  ligneFinie,
  pretEnvoyer,
  pretIssue,
  pretPhotoEnMain,
  pretPhotoRefusee,
  produitsVue,
  type CarteFournisseur,
  type CommandeVue,
  type EtapeCommande,
  type FournisseurRead,
  type PretUi,
  type ProduitsRead,
  type ZoneCommandes,
} from './view';
import { dateCourte, galleryPhotos, photoSlot, type GalleryPhoto } from '../supply/produits-view';
import { FicheVideo } from '../v2/fiche-video';
import { useWebFonts } from '../ui/web-fonts';
import { useCouche } from '../ui/retour-web';
import { PartieAbsente } from '../ui/r2/partie-absente';
import type { ProduitVue } from './view';

/**
 * READINESS-WIRE-1b-ii — THE FOURNISSEUR SURFACE (founder ruling 2026-08-02:
 * « their webapp will be only able to accept commandes, upload photo prove of
 * readiness , and see all the follow up until product is delivered »).
 *
 * THIS ROOT IS THE WHOLE OF THEIR APP. It mounts via its own arm of the
 * entry fold (`EXPO_PUBLIC_ROOT=fournisseur`), so the authoring graph —
 * Studio, offers, the founder's photo client — is not hidden from this bundle,
 * it is ABSENT from it, and the fournisseur-bundle-absence gate proves that
 * on the real exported artifact.
 *
 * THE PHOTO RIDES THE ONE FUNNEL. A readiness proof is a photograph like any
 * other this platform ships: picked (`pickShots`, the same port the studio
 * uses), decoded, bounded, EXIF/XMP/IPTC-stripped, post-condition-checked —
 * there is no laxer path for it, and no branch in which unstripped bytes
 * leave the phone (Ten Laws #5's imaging discipline + the privacy scar).
 *
 * LAW-7 HONEST: nothing renders as done before the book answers. The send is
 * challenge → upload → strict confirmation, one spinner, and every refusal
 * keeps its own sentence (see `view.ts` — expired invites a retry, terms
 * mismatch says call the team).
 */

const REFRESH_EVERY_MS = 60_000;
/** Her phone rings while she looks: the list says the same thing at once, not a minute later. */
const quandCaSonne = (lire: () => void): (() => void) => ecouterSonnerie('nouvelle', lire);
/** What follows the photo choice loads when first needed, never at first load (see pret-flux.ts). */
const fluxPret = (): Promise<typeof import('./pret-flux')> => import('./pret-flux');
/** RECHARGER-1 — the card's refusal when that file did not come: the page's reload card, not a sentence. */
const PARTIE_ABSENTE = 'partie.absente';
/** How many good reads a confirmed code's verdict outlives its card by (F-20). */
const TENU_LECTURES = 2;

type Onglet = 'accueil' | 'commandes' | 'produits' | 'historique' | 'aide';

export function FournisseurApp() {
  // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-28) — the Faso Premium faces on his web
  // page too. Every text style here names them; without the loader every
  // supplier screen painted in a browser fallback face. Never gates a render.
  useWebFonts();
  const [code, setCode] = useState<string | null>(() => readStoredCode());
  const service = useMemo<FournisseurServicePort | null>(() => resolveFournisseurService(), []);
  /** SONNERIE-1 — held above the tabs: turned on on Accueil, off in Aide, and let go when she signs out. */
  const sonnerie = useSonnerie(service, code);
  /**
   * Her order list as last read, kept ABOVE the tabs: each tab remounts its
   * screen, and a tab change with no network must not throw away what she
   * last saw. Tied to the code it was read with, and forgotten when she signs
   * out, so the next person on a shared phone never sees it.
   */
  const derniereListe = useRef<ListeLue | null>(null);
  /**
   * BOUTIK-R2 (founder card 2026-12-13, « Accueil, as in the pack ») — four
   * destinations: Accueil, Commandes, Produits, Historique; Aide sits in the
   * header. This REPLACES the 2026-08-15 ruling (« opening on Mes produits »,
   * row Mes produits · Commandes · En route · Livré): « En route » is now a
   * view inside Commandes, « Livré » is Historique. Pinned in
   * test/rendu-onglets.test.tsx.
   */
  const [onglet, setOnglet] = useState<Onglet>('accueil');
  const [zone, setZone] = useState<'commandes' | 'en_route'>('commandes');
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointTablet;
  /** « Me déconnecter » asks first (pack S-30): the question is open. */
  const [question, setQuestion] = useState(false);
  // The question is the top layer: the phone's Back closes it, nothing more.
  useCouche(question ? 'deconnexion' : null, () => setQuestion(false));
  const oublier = (): void => {
    derniereListe.current = null;
    setCode(null);
    setOnglet('accueil');
    setZone('commandes');
  };
  /** DECONNEXION-PARTOUT — she left in another tab: the door says so. */
  const [partieAilleurs, setPartieAilleurs] = useState(false);
  useEffect(() => {
    if (code === null) return undefined;
    return ecouterCodeAilleurs(() => {
      // Her code is still the one kept: something else changed.
      if (readStoredCode() === code) return;
      // Signed out there, or someone else came in there: this tab drops what
      // it was showing, as her own « Me déconnecter » does, and leaves the
      // other tab's code where it is.
      setQuestion(false);
      oublier();
      setPartieAilleurs(true);
    });
  }, [code]);
  const aller = (o: Onglet, z?: 'commandes' | 'en_route'): void => {
    if (z !== undefined) setZone(z);
    setOnglet(o);
  };
  // She touched the ring's notification: the new order waits under « À traiter ».
  useEffect(() => ecouterSonnerie('ouvrir', () => aller('commandes', 'commandes')), []);
  if (code === null) {
    return (
      <View style={{ flex: 1, backgroundColor: R.canvas }}>
        <SPorteCode
          onCodeSaved={(c) => {
            setPartieAilleurs(false);
            setCode(c);
          }}
          large={large}
          partieAilleurs={partieAilleurs}
        />
      </View>
    );
  }
  const nav: readonly { readonly cle: Onglet; readonly label: string; readonly icon: IconName }[] = [
    { cle: 'accueil', label: t('fournisseur.nav_accueil'), icon: 'tab.home' },
    { cle: 'commandes', label: t('fournisseur.onglet_commandes'), icon: 'tab.box' },
    { cle: 'produits', label: t('fournisseur.nav_produits'), icon: 'tab.tag' },
    { cle: 'historique', label: t('fournisseur.nav_historique'), icon: 'tab.clock' },
  ];
  const deconnexion = (): void => {
    setQuestion(false);
    sonnerie.quitter();
    clearStoredCode();
    oublier();
  };
  const gutter = large ? LAYOUT.gutterDesktop : LAYOUT.gutterPhone;
  const ecran =
    onglet === 'accueil' ? <SAccueil code={code} memoire={derniereListe} sonnerie={sonnerie} onCodeCleared={oublier} large={large} onAller={aller} />
    : onglet === 'produits' ? <SMesProduits code={code} onCodeCleared={oublier} large={large} onAller={aller} />
    : onglet === 'aide' ? <SAide large={large} sonnerie={sonnerie} onRetour={() => aller('commandes', 'commandes')} />
    : (
      // ONE screen, three zones: the same `/fulfillment/mine` answer feeds all
      // of them, so a row can never be in two places at once. `key` remounts
      // it per zone — each view starts on its own read.
      <SMesCommandes
        key={onglet === 'historique' ? 'livrees' : zone}
        zone={onglet === 'historique' ? 'livrees' : zone}
        code={code}
        memoire={derniereListe}
        onCodeCleared={oublier}
        large={large}
        onZone={onglet === 'historique' ? undefined : setZone}
      />
    );
  const liens = (
    <View style={{ flexDirection: 'row', gap: SP.x1, alignItems: 'center' }}>
      <Btn kind="quiet" label={t('fournisseur.nav_aide')} onPress={() => aller('aide')} />
      {/* A shared phone: whoever holds it takes her code off it here, on
          every screen, and the next person starts at the door. */}
      <Btn kind="quiet" label={t('fournisseur.deconnexion')} onPress={() => setQuestion(true)} />
    </View>
  );
  const questionDeconnexion = (
    <QuestionDeconnexion visible={question} sonne={sonnerie.etat === 'allumee' || sonnerie.etat === 'reste'} onOui={deconnexion} onNon={() => setQuestion(false)} />
  );
  const marque = <Text style={ty(TY.section, R.brand)}>{t('fournisseur.marque')}</Text>;
  if (large) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: R.canvas }}>
        <View style={{ width: LAYOUT.supplierSidebar, backgroundColor: R.surface, borderRightWidth: 1, borderRightColor: R.border, padding: SP.x3, gap: SP.x1 }}>
          <View style={{ paddingHorizontal: SP.x2, paddingVertical: SP.x3 }}>{marque}</View>
          {nav.map((n) => <LienNav key={n.cle} label={n.label} icon={n.icon} actif={onglet === n.cle} onPress={() => aller(n.cle, 'commandes')} large />)}
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ height: LAYOUT.headerDesktop, borderBottomWidth: 1, borderBottomColor: R.border, backgroundColor: R.surface, paddingHorizontal: gutter, justifyContent: 'center', alignItems: 'flex-end' }}>
            {liens}
          </View>
          {ecran}
        </View>
        {questionDeconnexion}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: R.canvas }}>
      <View style={{ minHeight: LAYOUT.headerPhone, borderBottomWidth: 1, borderBottomColor: R.border, backgroundColor: R.surface, paddingHorizontal: SP.x3, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        {marque}
        {liens}
      </View>
      <View style={{ flex: 1 }}>{ecran}</View>
      <View style={{ height: LAYOUT.mobileNav, borderTopWidth: 1, borderTopColor: R.border, backgroundColor: R.surface, flexDirection: 'row' }}>
        {nav.map((n) => <LienNav key={n.cle} label={n.label} icon={n.icon} actif={onglet === n.cle} onPress={() => aller(n.cle, 'commandes')} large={false} />)}
      </View>
      {questionDeconnexion}
    </View>
  );
}

/** One destination: an icon always paired with its word; the current one is STATED (selected state), not implied. */
function LienNav({ label, icon, actif, onPress, large }: { label: string; icon: IconName; actif: boolean; onPress: () => void; large: boolean }) {
  const fg = actif ? R.brand : R.muted;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      aria-selected={actif}
      style={large
        ? { minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x3, paddingHorizontal: SP.x3, borderRadius: RAD.control, backgroundColor: actif ? R.brandSoft : R.surface }
        : { flex: 1, alignItems: 'center', justifyContent: 'center', gap: SP.x1 / 2 }}
    >
      <Icon name={icon} size={22} stroke={fg} />
      <Text style={ty(actif ? TY.metaStrong : TY.meta, actif ? R.ink : R.muted)}>{label}</Text>
    </Pressable>
  );
}

/** One of two views of the same list: the current one is STATED (selected), not implied. */
function Segment({ label, actif, onPress }: { label: string; actif: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      aria-selected={actif}
      style={{ minHeight: LAYOUT.minTarget, paddingHorizontal: SP.x4, justifyContent: 'center', borderRadius: RAD.control, borderWidth: 1, borderColor: actif ? R.brand : R.border, backgroundColor: actif ? R.brandSoft : R.surface }}
    >
      <Text style={ty(actif ? TY.denseStrong : TY.dense, actif ? R.brand : R.muted)}>{label}</Text>
    </Pressable>
  );
}

/** The scrolling body every page shares: the pack's gutters, a readable width. */
function Page({ large, children, gap = 0 }: { large: boolean; children: ReactNode; gap?: number }) {
  const gutter = large ? LAYOUT.gutterDesktop : LAYOUT.gutterPhone;
  return (
    <ScrollView contentContainerStyle={{ padding: gutter, paddingBottom: SP.x12, gap, width: '100%', maxWidth: large ? LAYOUT.maxReading + 2 * gutter : undefined }} showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  );
}

/* ───────────────────────────── accueil ──────────────────────────────────── */

/**
 * BOUTIK-R2 S-03/S-04 — « Which parcel do I act on next? ». The four counts
 * and the next parcels come from the SAME `/fulfillment/mine` read the
 * Commandes screen uses (`accueilVue`), kept in the shared memory so a tab
 * change offline keeps what she last saw. Nothing is done here: each parcel
 * opens Commandes, where its one act lives.
 */
function SAccueil({ code, memoire, sonnerie, onCodeCleared, large, onAller }: {
  code: string;
  memoire: { current: ListeLue | null };
  sonnerie: Sonnerie;
  onCodeCleared: () => void;
  large: boolean;
  onAller: (o: Onglet, z?: 'commandes' | 'en_route') => void;
}) {
  const service = useMemo<FournisseurServicePort | null>(() => resolveFournisseurService(), []);
  const [read, setRead] = useState<FournisseurRead>(() =>
    service === null ? { kind: 'not_configured' }
    : memoire.current?.code === code ? { kind: 'ok', rows: memoire.current.rows }
    : { kind: 'loading' },
  );
  const [perimee, setPerimee] = useState<false | 'service' | 'reseau'>(false);
  /** A read of THIS visit has answered: until then the list on screen may be the remembered one. */
  const [fraiche, setFraiche] = useState(false);
  const readSeq = useRef(0);
  // One read at a time, as on Commandes: a « Réessayer » or a refresh while a
  // read is out waits for that read instead of sending a second one.
  const inFlight = useRef(false);
  const charger = async (): Promise<void> => {
    if (service === null || inFlight.current) return;
    inFlight.current = true;
    readSeq.current += 1;
    const seq = readSeq.current;
    try {
      const res = await service.listMine(code);
      if (seq !== readSeq.current) return; // a newer read owns the screen
      setFraiche(res.ok);
      if (res.ok) {
        // The first page only: older finished orders never need her hands.
        // Finished rows Historique already read stay in the shared memory; a
        // remembered row still moving that this page no longer carries is
        // out of date and is dropped.
        const anciennes = memoire.current?.code === code
          ? memoire.current.rows.filter((a) => ligneFinie(a) && !res.orders.some((r) => r.orderId === a.orderId))
          : [];
        const rows = [...res.orders, ...anciennes];
        memoire.current = { code, rows, lueA: new Date().toISOString() };
        setRead({ kind: 'ok', rows });
        setPerimee(false);
      } else if (res.reason === 'bad_code') {
        setRead({ kind: 'bad_code' });
      } else {
        const horsLigne = res.reason === 'hors_ligne';
        setRead((prev) => (prev.kind === 'ok' ? prev : horsLigne ? { kind: 'failed', horsLigne } : { kind: 'failed' }));
        setPerimee(horsLigne ? 'reseau' : 'service');
      }
    } finally {
      inFlight.current = false;
    }
  };
  useEffect(() => {
    void charger();
    const arreter = rafraichirQuandVisible(() => { void charger(); }, REFRESH_EVERY_MS, quandCaSonne);
    // Leaving (a tab change, or « Me déconnecter » on a shared phone): an
    // answer still on its way is dropped, never written into the shared memory.
    return () => { readSeq.current += 1; arreter(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // S-02 — a refused or cut code: the list read with it is forgotten, so no
  // tab change can show it from memory.
  useEffect(() => {
    if (read.kind === 'bad_code') memoire.current = null;
  }, [read.kind, memoire]);

  const vue = fournisseurVue(read, 'commandes');
  const accueil = accueilVue(read);
  return (
    <Page large={large} gap={SP.x4}>
      <PageHead title={t('fournisseur.accueil_titre')} sub={t('fournisseur.accueil_sous_titre')} wide={large} />
      {perimee !== false && accueil !== null && (
        <Notice tone="warning">{avecDate(t(perimee === 'reseau' ? 'fournisseur.hors_ligne_liste' : 'fournisseur.liste_pas_a_jour'), memoire.current?.code === code ? memoire.current.lueA : null)}</Notice>
      )}
      {accueil === null ? (
        <EtatLecture vue={vue} code={code} onReessayer={() => { void charger(); }} onCodeCleared={onCodeCleared} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x3 }}>
            <StatTile label={t('fournisseur.stat_a_accepter')} value={accueil.aAccepter} />
            <StatTile label={t('fournisseur.stat_a_preparer')} value={accueil.aPreparer} />
            <StatTile label={t('fournisseur.stat_a_remettre')} value={accueil.aRemettre} />
            <StatTile label={t('fournisseur.stat_retours')} value={accueil.retours} />
          </View>
          <Panel style={{ gap: SP.x4 }}>
            <SectionTitle>{t('fournisseur.prochaines_actions')}</SectionTitle>
            {accueil.prochaines.length === 0 ? (
              <>
                {/* S-04 — « à jour » is said only of a list that IS fresh: read on this visit, and answered. */}
                {fraiche && perimee === false && <Notice tone="success" check>{t('fournisseur.a_jour')}</Notice>}
                <Btn kind="secondary" label={t('fournisseur.voir_commandes')} onPress={() => onAller('commandes', 'commandes')} />
              </>
            ) : (
              accueil.prochaines.map(({ carte, zone }) => (
                <LigneProchaine key={carte.kind === 'colis' ? carte.packageId : carte.commande.orderId} carte={carte} onOuvrir={() => onAller('commandes', zone)} />
              ))
            )}
          </Panel>
          <CarteSonnerie sonnerie={sonnerie} accueil />
        </>
      )}
    </Page>
  );
}

function LigneProchaine({ carte, onOuvrir }: { carte: CarteFournisseur; onOuvrir: () => void }) {
  const articles = carte.kind === 'colis' ? carte.articles : [carte.commande];
  const noms = articles.map((a) => (a.productName !== '' ? a.productName : a.productVersionId)).join(' · ');
  const etape = etapeDeCarte(carte);
  return (
    <View style={{ gap: SP.x2, paddingBottom: SP.x3, borderBottomWidth: 1, borderBottomColor: R.border }}>
      <Text style={ty(TY.bodyStrong, R.ink)}>{noms}</Text>
      <ChipEtape etape={etape} revient={revientCarte(carte)} />
      {/* The visible word stays short; a screen reader hears which parcel it opens. */}
      <Btn kind="secondary" label={t('fournisseur.ouvrir_colis')} a11y={t('fournisseur.ouvrir_de').replace('{nom}', noms)} onPress={onOuvrir} />
    </View>
  );
}

/** The stage, in words, on its tone — never colour alone. */
function ChipEtape({ etape, revient }: { etape: EtapeCommande; revient: boolean }) {
  const [cle, tone]: [string, Tone] =
    etape === 'a_accepter' ? ['fournisseur.chip_a_accepter', 'warning']
    : etape === 'a_preparer' ? ['fournisseur.chip_a_preparer', 'warning']
    : etape === 'prete' ? ['fournisseur.chip_prete', 'success']
    : etape === 'en_route' ? (revient ? ['fournisseur.chip_en_retour', 'info'] : ['fournisseur.chip_en_route', 'info'])
    : etape === 'livree' ? ['fournisseur.chip_livree', 'success']
    : etape === 'retournee' ? ['fournisseur.chip_retournee', 'neutral']
    : etape === 'refusee' ? ['fournisseur.chip_refusee', 'neutral']
    : etape === 'annulee' ? ['fournisseur.chip_annulee', 'neutral']
    : etape === 'ramassage_refuse' ? ['fournisseur.chip_ramassage_refuse', 'neutral']
    : ['fournisseur.chip_perdue', 'neutral'];
  return <Chip tone={tone} label={t(cle)} />;
}

/**
 * CLE-UNE-SEULE — a refused code is wiped only while it is still the one kept
 * on this device: another tab may have kept a newer one since, and that one
 * was never refused.
 */
function oublierCodeRefuse(code: string): void {
  if (readStoredCode() === code) clearStoredCode();
}

/** The states before a list exists: loading, not wired, a refused code, a read that never landed. */
function EtatLecture({ vue, code, onReessayer, onCodeCleared }: { vue: { kind: string; message?: string }; code: string; onReessayer: () => void; onCodeCleared: () => void }) {
  if (vue.message === undefined) return null;
  if (vue.kind === 'loading') return <Meta>{t(vue.message)}</Meta>;
  if (vue.kind === 'not_configured' || vue.kind === 'empty') return <Notice tone="info">{t(vue.message)}</Notice>;
  if (vue.kind === 'bad_code') {
    return (
      <View style={{ gap: SP.x3 }}>
        <Notice tone="warning">{t(vue.message)}</Notice>
        <Btn label={t('fournisseur.code_ressaisir')} icon="retry" onPress={() => { oublierCodeRefuse(code); onCodeCleared(); }} />
      </View>
    );
  }
  if (vue.kind === 'failed') {
    return (
      <View style={{ gap: SP.x3 }}>
        <Notice tone="warning">{t(vue.message)}</Notice>
        <Btn label={t('fournisseur.reessayer')} icon="retry" onPress={onReessayer} />
      </View>
    );
  }
  return null;
}

/**
 * S-31/S-05 — a warning over a kept list says when that list was received, on
 * this phone's clock (the one `dateCourte` reads), the hour in the console's
 * own « {h} h {mm} ». When it is not known, the warning stands alone.
 */
function avecDate(avertissement: string, lueA: string | null): string {
  if (lueA === null) return avertissement;
  const d = new Date(lueA);
  const heure = t('sos.heure').replace('{h}', String(d.getHours())).replace('{mm}', String(d.getMinutes()).padStart(2, '0'));
  return `${avertissement} ${t('fournisseur.liste_du').replace('{date}', dateCourte(lueA)).replace('{heure}', heure)}`;
}

/* ───────────────────────────── aide ─────────────────────────────────────── */

/** BOUTIK-R2 S-29 — short local instructions; no contact is shown that the platform has not verified. */
function SAide({ large, sonnerie, onRetour }: { large: boolean; sonnerie: Sonnerie; onRetour: () => void }) {
  return (
    <Page large={large} gap={SP.x4}>
      <PageHead title={t('fournisseur.aide_titre')} wide={large} />
      <Panel style={{ gap: SP.x3 }}>
        {(['fournisseur.aide_1', 'fournisseur.aide_2', 'fournisseur.aide_3', 'fournisseur.aide_4', 'fournisseur.aide_5'] as const).map((k, i) => (
          <View key={k} style={{ flexDirection: 'row', gap: SP.x3 }}>
            <Text style={ty(TY.bodyStrong, R.brand)}>{`${i + 1}.`}</Text>
            <Text style={[ty(TY.body, R.ink), { flex: 1 }]}>{t(k)}</Text>
          </View>
        ))}
      </Panel>
      <CarteSonnerie sonnerie={sonnerie} />
      <Btn kind="secondary" label={t('fournisseur.aide_retour')} onPress={onRetour} />
    </Page>
  );
}

/* ───────────────────────────── mes produits ──────────────────────────────── */

/**
 * LISTER-POUR-1c — what the founder listed FOR HIM, read-only. « Real time »
 * here is what it is everywhere on this surface: the same 60-second interval
 * Commandes uses, a manual refresh, and the same monotonic read token so a
 * stale answer can never overwrite a fresh one. No edit exists on this screen
 * — not hidden, ABSENT: the port has no write, and the service refuses his
 * code on every offer write besides.
 */
function SMesProduits({ code, onCodeCleared, large, onAller }: {
  code: string;
  onCodeCleared: () => void;
  large: boolean;
  onAller: (o: Onglet, z?: 'commandes' | 'en_route') => void;
}) {
  const service = useMemo<FournisseurServicePort | null>(() => resolveFournisseurService(), []);
  const [read, setRead] = useState<ProduitsRead>(() =>
    service === null ? { kind: 'not_configured' } : { kind: 'loading' },
  );
  const inFlight = useRef(false);
  const readSeq = useRef(0);
  const mediaBase = process.env.EXPO_PUBLIC_MEDIA_BASE ?? null;
  /** F-19 — the last refresh failed while a good list is on screen: the list
   *  stays, with a line saying it may have changed since. */
  const [perimee, setPerimee] = useState(false);
  /** CATALOGUE-PAGES-1 — the page cap stopped the read: the list is partial, and says so. */
  const [partielle, setPartielle] = useState(false);
  /** S-31 — when the list on screen was received. */
  const [lueA, setLueA] = useState<string | null>(null);

  const charger = async (force = false): Promise<void> => {
    if (service === null || (inFlight.current && !force)) return;
    inFlight.current = true;
    readSeq.current += 1;
    const seq = readSeq.current;
    try {
      const res = await service.listProduits(code);
      if (seq !== readSeq.current) return; // a newer read owns the screen
      if (res.ok) {
        setRead({ kind: 'ok', rows: res.produits });
        setLueA(new Date().toISOString());
        setPerimee(false);
        setPartielle(res.incomplet === true);
      } else if (res.reason === 'bad_code') {
        setRead({ kind: 'bad_code' });
      } else {
        // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-19) — one failed refresh never
        // wipes a good list: the wall is for « never read at all ».
        setRead((prev) => (prev.kind === 'ok' ? prev : { kind: 'failed' }));
        setPerimee(true);
      }
    } finally {
      inFlight.current = false;
    }
  };

  useEffect(() => {
    void charger();
    // CROISSANCE-1 — every minute while he is looking; nothing while the tab is hidden.
    return rafraichirQuandVisible(() => { void charger(); }, REFRESH_EVERY_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const vue = produitsVue(read);

  return (
    <Page large={large}>
      <PageHead title={t('fournisseur.produits_titre')} wide={large} />
      <View style={{ marginTop: SP.x2 }}>
        <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.produits_intro')}</Text>
        {/* Founder choice 5: said where he starts, in his exact words, with no amount. */}
        <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x2 }]}>{t('fournisseur.gratuit')}</Text>
      </View>

      {perimee && (vue.kind === 'liste' || vue.kind === 'empty') && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{avecDate(t('fournisseur.liste_pas_a_jour'), lueA)}</Notice>
        </View>
      )}
      {partielle && vue.kind === 'liste' && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{t('fournisseur.produits_partiels')}</Notice>
        </View>
      )}

      {vue.kind === 'loading' && (
        <View style={{ marginTop: SP.x4 }}>
          <Text style={ty(TY.dense, R.muted)}>{t(vue.message)}</Text>
        </View>
      )}

      {(vue.kind === 'not_configured' || vue.kind === 'empty') && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="info">{t(vue.message)}</Notice>
        </View>
      )}
      {/* Nothing listed yet: a way on to his orders, as the empty Accueil gives. */}
      {vue.kind === 'empty' && (
        <View style={{ marginTop: SP.x4 }}>
          <Btn kind="secondary" label={t('fournisseur.voir_commandes')} onPress={() => onAller('commandes', 'commandes')} />
        </View>
      )}

      {vue.kind === 'bad_code' && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{t(vue.message)}</Notice>
          <View style={{ marginTop: SP.x4 }}>
            <Btn
              label={t('fournisseur.code_ressaisir')}
              icon="retry"
              onPress={() => {
                oublierCodeRefuse(code);
                onCodeCleared();
              }}
            />
          </View>
        </View>
      )}

      {vue.kind === 'failed' && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{t(vue.message)}</Notice>
          <View style={{ marginTop: SP.x4 }}>
            <Btn label={t('fournisseur.reessayer')} icon="retry" onPress={() => { void charger(); }} />
          </View>
        </View>
      )}

      {vue.kind === 'liste' && (
        <>
          <View style={{ marginTop: SP.x2 }}>
            <Text style={ty(TY.denseStrong, R.ink)}>
              {t('fournisseur.produits_en_ligne').replace('{n}', String(vue.enLigne))}
            </Text>
          </View>
          {vue.produits.map((prod) => (
            <CarteProduit key={prod.offerId} produit={prod} mediaBase={mediaBase} />
          ))}
          <View style={{ marginTop: SP.x4 }}>
            <Btn kind="secondary" label={t('fournisseur.produits_actualiser')} onPress={() => { void charger(true); }} />
          </View>
        </>
      )}
    </Page>
  );
}

function CarteProduit({ produit, mediaBase }: { produit: ProduitVue; mediaBase: string | null }) {
  const slot = photoSlot(produit.assetRefs, mediaBase);
  const enLigne = produit.hiddenReason === undefined;
  /**
   * PHOTOS TAPPABLES (founder report 2026-08-03: « on there I can not tap to
   * see other photos »). He was right: this card showed ONE 74px thumbnail and
   * nothing opened, while the wire has carried every capture all along —
   * `produit.assetRefs` is the same list his Produits fiche walks.
   *
   * Reuses `galleryPhotos` + `PhotoViewer`, the two pieces the fiche already
   * uses, rather than inventing a viewer for this screen: one photo-opening
   * behaviour in the app means the two surfaces cannot drift apart, and it adds
   * no new French — the labels come from `galleryPhotos` as they do there.
   */
  const [viewing, setViewing] = useState<GalleryPhoto | null>(null);
  const photos = galleryPhotos(produit.assetRefs, mediaBase);
  return (
    <Panel style={{ marginTop: SP.x3 }}>
      {/* VIDEO-PARTOUT — his own clip, on his own surface. Under the row so the
          photo and name he already reads keep their shape; the poster is the
          same photograph the thumbnail shows, so nothing flashes. */}
      <View style={{ flexDirection: 'row', gap: SP.x3 }}>
        {slot.kind === 'photo' ? (
          // The identity thumbnail is now the tap target onto the first photo.
          <Pressable
            onPress={() => setViewing(photos[0] ?? null)}
            accessibilityRole="button"
            accessibilityLabel={t('produits.voir_photo').replace('{nom}', photos[0]?.label ?? '')}
            disabled={photos.length === 0}
          >
            <Vignette uri={slot.uri} cadre={{ width: 74, height: 74, borderRadius: RAD.control }} />
          </Pressable>
        ) : (
          <View style={{ width: 74, height: 74, borderRadius: RAD.control, backgroundColor: R.border, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={ty(TY.meta, R.muted)}>{t(slot.message)}</Text>
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={ty(TY.bodyStrong, R.ink)}>{produit.name}</Text>
          <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x1 }]}>
            {t('fournisseur.produit_stock').replace('{n}', String(produit.available))}
          </Text>
          <Text style={[ty(TY.metaStrong, enLigne ? R.brand : R.muted), { marginTop: SP.x1 }]}>
            {t(produit.etatKey).replace('{date}', produit.etatDate)}
          </Text>
          {/* STOCK-VRAI-1 (F-12) — the end of its year, said while it sells. */}
          {produit.jusqu !== null && (
            <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x1 / 2 }]}>
              {t('fournisseur.produit_jusqu').replace('{date}', produit.jusqu)}
            </Text>
          )}
        </View>
      </View>
      {/* RECOIT-PAR-VENTE-1 — one subtraction, as on paper: his price, what it
          pays for, what is left to him. A line of zero is left out, and with
          no net to tell his price stands alone. */}
      <View style={{ marginTop: SP.x2 }}>
        <Ligne label={t('fournisseur.produit_prix')} valeur={formatF(produit.basePrice)} />
        {produit.recoit !== null && (
          <>
            {produit.recoit.commission > 0 && <Ligne label={t('fournisseur.produit_commission')} valeur={`−${formatF(produit.recoit.commission)}`} />}
            {produit.recoit.frais > 0 && <Ligne label={t('gains.frais_fournisseur')} valeur={`−${formatF(produit.recoit.frais)}`} />}
            <Ligne label={t('fournisseur.produit_recoit')} valeur={formatF(produit.recoit.net)} fort />
          </>
        )}
      </View>
      {/* …and EVERY OTHER capture, so « other photos » is not a promise the
          identity thumbnail alone cannot keep. Only when there is more than
          one: a strip repeating the single photo above it would be noise. */}
      {photos.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2, marginTop: SP.x3 }}>
          {photos.map((ph) => (
            <Pressable key={ph.uri} onPress={() => setViewing(ph)} accessibilityRole="button" accessibilityLabel={t('produits.voir_photo').replace('{nom}', ph.label)}>
              <Vignette uri={ph.uri} cadre={{ width: 56, height: 56, borderRadius: RAD.control }} />
            </Pressable>
          ))}
        </View>
      )}
      <FicheVideo
        src={produit.videoRef === undefined || produit.videoRef === '' || mediaBase === null ? undefined : `${mediaBase}/${produit.videoRef}`}
        poster={slot.kind === 'photo' ? slot.uri : undefined}
      />
      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
    </Panel>
  );
}

/* ───────────────────────────── the code door ─────────────────────────────── */

function SPorteCode({ onCodeSaved, large, partieAilleurs }: { onCodeSaved: (code: string) => void; large: boolean; partieAilleurs: boolean }) {
  const [draft, setDraft] = useState('');
  /** « Ouvrir » was pressed with no code: said, never a silent tap. */
  const [vide, setVide] = useState(false);
  const trimmed = draft.trim();
  return (
    <Page large={large}>
      {/* FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-25) — the door has its own title: it
          opens on « Accueil », so « Mes commandes » promised a screen he
          would not land on. */}
      <PageHead title={t('fournisseur.porte_titre')} wide={large} />
      {partieAilleurs && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="info">{t('fournisseur.deconnecte_ailleurs')}</Notice>
        </View>
      )}
      <View style={{ marginTop: SP.x4 }}>
        <Notice tone="info">{t('fournisseur.code_explication')}</Notice>
        <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x2 }]}>{t('fournisseur.gratuit')}</Text>
      </View>
      <View style={{ marginTop: SP.x4 }}>
        {/* F-06 — the phone is told this is a code: capitals, no correction. */}
        <Field label={t('fournisseur.code_libelle')} value={draft} onChangeText={(v) => { setDraft(v); setVide(false); }} code />
      </View>
      <View style={{ marginTop: SP.x4 }}>
        <Btn
          label={t('fournisseur.code_ouvrir')}
          icon="check"
          onPress={() => {
            if (trimmed === '') {
              setVide(true);
              return;
            }
            storeCode(trimmed);
            onCodeSaved(trimmed);
          }}
        />
        {vide && <Text role="alert" aria-live="assertive" style={[ty(TY.metaStrong, R.warningText), { marginTop: SP.x2 }]}>{t('fournisseur.code_vide')}</Text>}
      </View>
      <View style={{ marginTop: SP.x3 }}>
        <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.code_reste_ici')}</Text>
      </View>
    </Page>
  );
}

/* ───────────────────────────── mes commandes ─────────────────────────────── */

/** Her last good list, the code it was read with, and when it was received (S-31). */
interface ListeLue { readonly code: string; readonly rows: readonly CommandeRow[]; readonly lueA: string }

/** REPONSE-PERDUE — an act on one of his orders whose answer was lost, and what his list, read again, holds. */
interface Perdue { readonly acte: 'accepter' | 'refuser'; readonly orderId: string; readonly etat: 'relecture' | 'rien' | 'inconnu' }

/** What his card says of it, while his list is read again (`relecture`) or after. « Passé » is said
 *  at the top of his list instead: by then the card has moved on. */
const perdueDite = (p: Perdue | null, acte: Perdue['acte'], relecture: boolean): string | null =>
  p === null || p.acte !== acte || (p.etat === 'relecture') !== relecture ? null
  : p.etat === 'relecture' ? 'fournisseur.reponse_relecture'
  : p.etat === 'rien' ? 'reponse.rien'
  : 'fournisseur.reponse_inconnu';

function SMesCommandes({ code, zone, memoire, onCodeCleared, large, onZone }: {
  code: string;
  zone: ZoneCommandes;
  memoire: { current: ListeLue | null };
  onCodeCleared: () => void;
  large: boolean;
  /** BOUTIK-R2 — Commandes shows its two views (« À traiter », « En route ») as a switch; Historique has none. */
  onZone?: ((z: 'commandes' | 'en_route') => void) | undefined;
}) {
  const service = useMemo<FournisseurServicePort | null>(() => resolveFournisseurService(), []);
  const [read, setRead] = useState<FournisseurRead>(() =>
    service === null ? { kind: 'not_configured' }
    : memoire.current?.code === code ? { kind: 'ok', rows: memoire.current.rows }
    : { kind: 'loading' },
  );
  const mediaBase = process.env.EXPO_PUBLIC_MEDIA_BASE ?? null;
  /**
   * PHOTOS SUR LES COMMANDES (founder, 2026-08-09: « on commandes put the
   * product photos to each commande »). The order carries no photo of its
   * own — the wire's allowlist is deliberately narrow — so the card joins on
   * `productVersionId` against the products he can already see on his own
   * « Mes produits » screen. BEST-EFFORT BY DESIGN: this read failing costs a
   * thumbnail, never the list, and a product he no longer lists degrades to
   * the honest « pas de photo » slot rather than a broken image.
   */
  const [photos, setPhotos] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const inFlight = useRef(false);
  /** MONOTONIC READ TOKEN (verifier M3): load(force) bypasses the in-flight
   *  guard, so a background interval read and a post-act forced read can
   *  RACE — and if the stale response lands last, a just-accepted order
   *  re-renders its accept button for up to a minute on exactly the slow
   *  phones this app targets. Only the NEWEST read may write the screen. */
  const readSeq = useRef(0);
  const [pret, setPret] = useState<PretUi>(PRET_REPOS);
  // F-57: a readiness photo picked and not yet sent is a layer — the phone's
  // Back puts it down (as before he picked it) instead of leaving the page.
  // CARTE-PHOTO-2: so is the photo a refusal kept for another try.
  useCouche(pret.etat !== 'repos' && pretPhotoEnMain(pret) !== null ? `pret:${pret.orderId}` : null, () => setPret(PRET_REPOS));
  /** T12 — one send at a time: two taps in the same frame read the same
   *  `pret`, so only this mark tells the second one that a send has begun. */
  const envoiPris = useRef(false);
  /** CARTE-PHOTO-2 — the newest tap on a photo button. A photo comes in a
   *  moment after its tap; one asked for before another never writes over it. */
  const choix = useRef(0);
  const [accepting, setAccepting] = useState<string | null>(null);
  /** The order whose « Je ne peux pas fournir » is on its way. */
  const [refusant, setRefusant] = useState<string | null>(null);
  const [acceptEchec, setAcceptEchec] = useState<string | null>(null);
  /** REMBOURSEMENT-2 (verifier MAJOR) — orders whose refusal came too late.
   *  Held HERE, not on the refusal control: the re-read turns the card
   *  « prête » and that control leaves the screen, so its own sentence would
   *  leave with it and the card would flip without a word. */
  const [refusTropTard, setRefusTropTard] = useState<ReadonlySet<string>>(new Set());
  /** REPONSE-PERDUE — the last act whose answer was lost, said on its card. */
  const [perdue, setPerdue] = useState<Perdue | null>(null);
  /** F-19 — the last refresh failed while a good list is on screen: the service did not answer, or her phone had no network. */
  const [perimee, setPerimee] = useState<false | 'service' | 'reseau'>(false);
  /**
   * FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-20) — a « code confirmé » he was shown,
   * HELD HERE until he refreshes by hand or changes tab (this screen remounts
   * per tab). The confirmed code writes the book's mark, so the minute refresh
   * moves the card to the next screen — and its verdict used to leave with it
   * while he was still handing the parcel over. Only the verdict is held,
   * never the card's stage.
   *
   * ⚠ AND IT IS BOUNDED (verifier BLOCKER): it lasts TENU_LECTURES good reads
   * — about two minutes, the time of a handover — then goes. Held « until he
   * refreshes by hand » alone, it sat for hours over the next parcel of the
   * same product, telling him to hand over a colis nobody had checked.
   */
  const [tenus, setTenus] = useState<readonly { readonly cle: string; readonly nom: string; readonly phrase: string; readonly lectures: number }[]>([]);
  /**
   * HIS LIST, A PAGE AT A TIME — the older finished orders he asked for, and
   * the cursor for the ones still unread (null: none left). The minute's
   * refresh re-reads the FIRST page only and keeps what he brought in, under
   * it (the first page wins any order both carry: it is the fresher read);
   * the first page's cursor counts only until he has asked for more.
   */
  const anciennes = useRef<readonly CommandeRow[]>([]);
  const [suite, setSuite] = useState<string | null>(null);
  const anciennesLues = useRef(false);
  const [plusEnCours, setPlusEnCours] = useState(false);
  /** The first page's orders as last read, and the run of older pages: when a
   *  refresh no longer carries one of those orders, the first page's edge has
   *  moved and the older pages start again from it — else that order falls in
   *  the gap between the two, with a count that leaves it out. */
  const premiere = useRef<readonly string[]>([]);
  const lot = useRef(0);
  const tenir = (cle: string, nom: string, phrase: string): void =>
    setTenus((prev) => [...prev.filter((x) => x.cle !== cle), { cle, nom, phrase, lectures: 0 }]);

  /** REPONSE-PERDUE — it also hands back his first page as read (null: no answer), for an act whose answer was lost. */
  const load = async (force = false): Promise<readonly CommandeRow[] | null> => {
    if (service === null || (inFlight.current && !force)) return null;
    inFlight.current = true;
    readSeq.current += 1;
    const seq = readSeq.current;
    // The photo join never speaks for the list — and never HOLDS it either
    // (AUDIT-B+2 F-27): his orders land when the book answers, however long
    // his products take. A products failure leaves the previous map alone
    // (his thumbnails do not blink on one bad read).
    void service.listProduits(code).then((prods) => {
      if (seq === readSeq.current && prods.ok) {
        setPhotos(new Map(prods.produits.map((p) => [p.productVersionId, p.assetRefs] as const)));
      }
    });
    try {
      const res = await service.listMine(code);
      if (seq !== readSeq.current) return res.ok ? res.orders : null; // a newer read owns the screen
      if (res.ok) {
        if (premiere.current.some((id) => !res.orders.some((o) => o.orderId === id))) {
          lot.current += 1;
          anciennesLues.current = false;
          anciennes.current = [];
        }
        premiere.current = res.orders.map((o) => o.orderId);
        const rows = [...res.orders, ...anciennes.current.filter((a) => !res.orders.some((r) => r.orderId === a.orderId))];
        memoire.current = { code, rows, lueA: new Date().toISOString() };
        setRead({ kind: 'ok', rows });
        if (!anciennesLues.current) setSuite(res.next ?? null);
        setPerimee(false);
        setTenus((prev) => prev.map((v) => ({ ...v, lectures: v.lectures + 1 })).filter((v) => v.lectures <= TENU_LECTURES));
        // The read « on ne sait pas » told him to wait for has come: his list now says it.
        setPerdue((x) => (x?.etat === 'inconnu' ? null : x));
        return res.orders;
      } else if (res.reason === 'bad_code') {
        setRead({ kind: 'bad_code' });
      } else {
        // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-19) — the SAME list branch stays,
        // with the same card keys, so a half-typed code or a verdict on a card
        // survives a failed refresh. The wall is for « never read at all ».
        const horsLigne = res.reason === 'hors_ligne';
        setRead((prev) => (prev.kind === 'ok' ? prev : horsLigne ? { kind: 'failed', horsLigne } : { kind: 'failed' }));
        setPerimee(horsLigne ? 'reseau' : 'service');
      }
      return null;
    } finally {
      inFlight.current = false;
    }
  };

  /**
   * REPONSE-PERDUE — no answer is not « not done »: his list, read again, says
   * which. Done: « c'est bien passé », held at the top, as the card moves on by
   * itself; unchanged: « rien n'a changé », the act there again; the read failed
   * too: « on ne sait pas », until a read answers. An order he can act on stays
   * on his first page until it is finished: gone from it after a refusal, it was refused.
   */
  const relire = async (acte: Perdue['acte'], orderId: string): Promise<void> => {
    const avant = read.kind === 'ok' ? read.rows.find((o) => o.orderId === orderId) : undefined;
    setPerdue({ acte, orderId, etat: 'relecture' });
    const rows = await load(true);
    const o = rows?.find((r) => r.orderId === orderId);
    const fait = rows !== null && (acte === 'accepter' ? o?.fulfillment?.acceptedAt !== undefined : o === undefined || o.fulfillment?.refusedAt !== undefined);
    if (fait) tenir(`perdue:${orderId}`, avant === undefined ? orderId : avant.productName !== '' ? avant.productName : avant.productVersionId, 'reponse.passe');
    setPerdue(rows === null ? { acte, orderId, etat: 'inconnu' } : fait ? null : { acte, orderId, etat: 'rien' });
  };

  useEffect(() => {
    void load();
    // CROISSANCE-1 — every minute while he is looking; nothing while the tab is hidden.
    const arreter = rafraichirQuandVisible(() => { void load(); }, REFRESH_EVERY_MS, quandCaSonne);
    // S-02 — leaving (a tab change, or « Me déconnecter » on a shared phone):
    // an answer still on its way is dropped, never written into the shared memory.
    return () => { readSeq.current += 1; arreter(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // S-02 — a refused or cut code: the list read with it is forgotten, so no
  // tab change can show it from memory.
  useEffect(() => {
    if (read.kind === 'bad_code') memoire.current = null;
  }, [read.kind, memoire]);

  const plusAnciennes = async (): Promise<void> => {
    if (service === null || suite === null || plusEnCours) return;
    setPlusEnCours(true);
    const deLot = lot.current;
    try {
      const res = await service.listMine(code, suite);
      if (deLot !== lot.current) return; // asked before the edge moved: its place is gone
      if (res.ok) {
        anciennesLues.current = true;
        anciennes.current = [...anciennes.current, ...res.orders.filter((o) => !anciennes.current.some((p) => p.orderId === o.orderId))];
        setRead((prev) => (prev.kind === 'ok' ? { kind: 'ok', rows: [...prev.rows, ...res.orders.filter((o) => !prev.rows.some((r) => r.orderId === o.orderId))] } : prev));
        setSuite(res.next ?? null);
      } else if (res.reason === 'bad_code') {
        setRead({ kind: 'bad_code' });
      }
      // Any other failure keeps the button: another tap asks again.
    } finally {
      setPlusEnCours(false);
    }
  };

  const accepter = async (orderId: string): Promise<void> => {
    if (service === null || accepting !== null) return;
    setAccepting(orderId);
    setAcceptEchec(null);
    setPerdue(null);
    try {
      const res = await service.accept(code, orderId);
      // already cancelled: re-reading his list turns the card into the
      // cancelled one — there is nothing for him to retry
      if (res.ok || res.reason === 'annulee') await load(true);
      else if (res.reason === 'bad_code') setRead({ kind: 'bad_code' });
      else if (res.reason === 'unreachable') await relire('accepter', orderId);
      else setAcceptEchec(orderId);
    } catch {
      setAcceptEchec(orderId);
    } finally {
      setAccepting(null);
    }
  };

  const choisirPhoto = async (orderId: string): Promise<void> => {
    const n = ++choix.current;
    // CARTE-PHOTO-2 — the card is written as it is WHEN the photo comes in,
    // never as it was at this tap: a send may have begun meanwhile, and then
    // the photo waits its turn (one flow at a time). And only the newest tap
    // writes at all.
    const ecrire = (f: (prev: PretUi) => PretUi | null): void => {
      if (n === choix.current) setPret((prev) => f(prev) ?? prev);
    };
    // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-21) — a photo this phone cannot open
    // is said on HIS card, never a silent dead tap; bytes the privacy strip
    // cannot prove clean throw, and are refused the same way — nothing
    // uploads. Backing out of the sheet stays silent.
    const refusee = (): void => ecrire((prev) => pretPhotoRefusee(prev, orderId, 'fournisseur.pret_photo_illisible'));
    // The sheet first, inside his tap (feuille-photo.ts says why).
    let picked: Awaited<ReturnType<typeof ouvrirFeuillePhoto>>;
    try {
      picked = await ouvrirFeuillePhoto();
    } catch {
      refusee();
      return;
    }
    if (picked === null || picked.length === 0) return;
    let flux: Awaited<ReturnType<typeof fluxPret>>;
    try {
      flux = await fluxPret();
    } catch {
      // The flow's own file did not arrive: never the photo. After a release it
      // is gone for good and only a reload helps, so his card offers that first;
      // « Réessayer » stays for a network that only blinked (RECHARGER-1).
      ecrire((prev) => pretPhotoRefusee(prev, orderId, PARTIE_ABSENTE));
      return;
    }
    let batch: Awaited<ReturnType<typeof flux.shotsFromAssets>>;
    try {
      batch = await flux.shotsFromAssets(flux.nativeImageSource, picked, 1);
    } catch {
      refusee();
      return;
    }
    const shot = batch.shots[0];
    if (shot === undefined) {
      if (batch.refusal !== null) refusee();
      return;
    }
    ecrire((prev) => pretChoisir(prev, orderId, shot.derivative.uri));
  };

  /** REMBOURSEMENT-2 — « Je ne peux pas fournir »: the refusal rides the
   *  session code like accept; on success the book is re-read at once, so the
   *  card leaves his « à faire » for the archive. A colis already readied
   *  answers `trop_tard` (the coursier's pickup check is the refusal then).
   *  `relue` — the answer was lost: his card says what his list, read again, holds. */
  const refuser = async (orderId: string): Promise<'fait' | 'trop_tard' | 'echec' | 'relue'> => {
    if (service === null) return 'echec';
    setPerdue(null);
    setRefusant(orderId);
    try {
      const res = await service.refuser(code, orderId);
      if (res.ok) {
        await load(true);
        return 'fait';
      }
      if (res.reason === 'bad_code') setRead({ kind: 'bad_code' });
      if (res.reason === 'already_ready') {
        setRefusTropTard((prev) => new Set(prev).add(orderId));
        await load(true);
        return 'trop_tard';
      }
      if (res.reason === 'unreachable') {
        await relire('refuser', orderId);
        return 'relue';
      }
      return 'echec';
    } catch {
      return 'echec';
    } finally {
      setRefusant(null);
    }
  };

  /** RETOUR-VIVANT-1 — the return check rides the session code exactly as the
   *  ramassage check does; a dead code escalates the whole screen to the door.
   *  NO re-read on « confirmé », deliberately (the ramassage law): the verdict
   *  must stay under his eyes — the coursier still has to validate on his
   *  phone before the colis changes hands — and the row moves to the archive
   *  on his next refresh, when the book is re-asked. */
  const verifierRetour = async (orderId: string, dit: string, cle: string, nom: string): Promise<VerdictRamassage> => {
    if (service === null) return 'echec';
    // As the pickup check: a new check takes back the green an earlier one left held.
    setTenus((prev) => prev.filter((x) => x.cle !== cle));
    try {
      const res = await service.verifierRetour(code, orderId, dit);
      if (res.ok && res.verdict === 'confirme') tenir(cle, nom, 'retour.confirme');
      if (res.ok) return res.verdict;
      if (res.reason === 'bad_code') setRead({ kind: 'bad_code' });
      // The book does not know this parcel as his: its own sentence, never « no answer ».
      if (res.reason === 'not_yours_or_unknown') return 'impossible';
      return 'echec';
    } catch {
      return 'echec';
    }
  };

  /** RAMASSAGE — the act rides the session code like every other; a dead code
   *  escalates the whole screen to the door, exactly as accept does. */
  const verifierRamassage = async (orderId: string, dit: string, cle: string, nom: string): Promise<VerdictRamassage> => {
    if (service === null) return 'echec';
    // T14 — a new check takes back the green an earlier one left held for this
    // card: only a check that confirms again may speak for it after it leaves.
    setTenus((prev) => prev.filter((x) => x.cle !== cle));
    try {
      const res = await service.verifierRamassage(code, orderId, dit);
      if (res.ok && res.verdict === 'confirme') tenir(cle, nom, 'ramassage.confirme');
      if (res.ok) return res.verdict;
      if (res.reason === 'bad_code') setRead({ kind: 'bad_code' });
      // S-32 — the book does not know this parcel as his: its own sentence, never « no answer ».
      if (res.reason === 'not_yours_or_unknown') return 'impossible';
      // Boutik+ cancelled it: re-reading his list turns the card into the cancelled one.
      if (res.reason === 'annulee') await load(true);
      return 'echec';
    } catch {
      return 'echec';
    }
  };

  const envoyer = async (commande: CommandeVue): Promise<void> => {
    if (service === null || envoiPris.current) return;
    const started = pretEnvoyer(pret);
    if (started === null) return;
    // F-22 — the photo in his hand: chosen, or kept through a refusal a retry cures.
    const previewUri = pretPhotoEnMain(pret);
    if (previewUri === null || started.etat !== 'envoi' || started.orderId !== commande.orderId) return;
    envoiPris.current = true;
    setPret(started);
    let issue;
    try {
      // 1. the fresh short-TTL challenge — fetched at SEND, not at choice,
      //    so the whole act sits inside one 10-minute window.
      const ch = await service.challenge(code, commande.orderId);
      if (!ch.ok) {
        issue = pretIssue(commande.orderId, { ok: false, reason: ch.reason === 'unreachable' ? 'unreachable' : ch.reason }, previewUri);
      } else {
        // 2. the stripped bytes, through the UPLOAD-ONLY seam (verifier M1:
        //    resolveMediaService carried revokeImage + /media/revoke into the
        //    artifact — a destructive capability the ruling never granted),
        //    on his code like every act: a refused code takes the code road.
        const flux = await fluxPret();
        const upload = flux.resolveReadinessUpload();
        if (upload === null) {
          issue = pretIssue(commande.orderId, { ok: false, reason: 'photo_echec' }, previewUri);
        } else {
          const bytes = await flux.bytesFromUri(previewUri);
          const up = await upload(code, bytes);
          if (!up.ok) {
            issue = pretIssue(commande.orderId, { ok: false, reason: up.reason }, previewUri);
          } else {
            // 3. the strict canon confirmation — repeating the LOCKED terms.
            //    Sending IS the availability attestation; the sentence above
            //    the button says so in plain words before the tap.
            issue = pretIssue(
              commande.orderId,
              await service.ready(code, {
                orderId: commande.orderId,
                photoRef: up.value,
                readinessChallenge: ch.challenge,
                qty: 1,
                variant: commande.productVersionId,
                availableConfirmed: true,
                at: new Date().toISOString(),
              }),
              previewUri,
            );
          }
        }
      }
    } catch {
      issue = pretIssue(commande.orderId, { ok: false, reason: 'unreachable' }, previewUri);
    }
    setPret(issue.ui);
    envoiPris.current = false;
    if (issue.then === 'refresh') await load(true);
    else if (issue.then === 'bad_code') setRead({ kind: 'bad_code' });
  };

  /**
   * COLIS-FOURNISSEUR-1 — « Accepter le colis »: each article still to accept,
   * one after the other, on the SAME session code, each its own acceptance
   * in the book (the terms each one locks are its own). A failure stops the
   * loop and says so on the card.
   *
   * S-08/T10 — and the book is re-read after a stop as after the whole bag:
   * the articles it accepted show as accepted, and the next tap (built from
   * the card) sends only what is left — never an accepted one again.
   */
  const accepterColis = async (packageId: string, orderIds: readonly string[]): Promise<void> => {
    if (service === null || accepting !== null) return;
    setAccepting(packageId);
    setAcceptEchec(null);
    setPerdue(null);
    try {
      for (const orderId of orderIds) {
        const res = await service.accept(code, orderId);
        // an article already cancelled is no longer his to accept: the rest still is
        if (res.ok || res.reason === 'annulee') continue;
        if (res.reason === 'bad_code') {
          setRead({ kind: 'bad_code' });
          return;
        }
        // REPONSE-PERDUE — this stop's re-read says what the book holds of it.
        if (res.reason === 'unreachable') return await relire('accepter', orderId);
        setAcceptEchec(packageId);
        break;
      }
      await load(true);
    } catch {
      setAcceptEchec(packageId);
      await load(true);
    } finally {
      setAccepting(null);
    }
  };

  /**
   * COLIS-FOURNISSEUR-1 — « Colis prêt » in ONE act (B6.2 as amended by
   * canon 3.26.0: one photo and ONE challenge for the package, one
   * confirmation per order under it). The short-TTL challenge is asked
   * ONCE, then the photo uploaded ONCE; then, for every article still to make
   * ready, the strict canon confirmation repeating THAT article's locked
   * terms, with the same challenge and photo.
   * The first refusal stops the loop with its own sentence; articles already
   * confirmed stay confirmed (the book is first-wins), and the next send
   * readies what is left.
   */
  const envoyerColis = async (carte: Extract<CarteFournisseur, { kind: 'colis' }>): Promise<void> => {
    if (service === null || envoiPris.current) return;
    const started = pretEnvoyer(pret);
    if (started === null) return;
    const previewUri = pretPhotoEnMain(pret);
    if (previewUri === null || started.etat !== 'envoi' || started.orderId !== carte.packageId) return;
    envoiPris.current = true;
    setPret(started);
    let issue = pretIssue(carte.packageId, { ok: false, reason: 'unreachable' }, previewUri);
    try {
      const flux = await fluxPret();
      const upload = flux.resolveReadinessUpload();
      if (upload === null) {
        issue = pretIssue(carte.packageId, { ok: false, reason: 'photo_echec' }, previewUri);
      } else {
        // The photo leaves only once the book has handed the parcel's code.
        issue = await flux.pretColis(service, code, carte.packageId, carte.articles, async () => {
          const up = await upload(code, await flux.bytesFromUri(previewUri));
          return up.ok ? up.value : up.reason === 'bad_code' ? 'bad_code' : null;
        }, previewUri);
      }
    } catch {
      issue = pretIssue(carte.packageId, { ok: false, reason: 'unreachable' }, previewUri);
    }
    setPret(issue.ui);
    envoiPris.current = false;
    if (issue.then === 'refresh') await load(true);
    else if (issue.then === 'bad_code') setRead({ kind: 'bad_code' });
  };

  const vue = fournisseurVue(read, zone);
  // Older finished orders are still unread: « Historique » must reach them, and its
  // count would be a false number until they are in.
  const resteAnciennes = zone === 'livrees' && suite !== null;
  const titreKey = zone === 'livrees' ? 'fournisseur.historique_titre' : 'fournisseur.titre';
  const compteKey =
    zone === 'en_route' ? 'fournisseur.compte_en_route'
    : zone === 'livrees' ? 'fournisseur.compte_livrees'
    : 'fournisseur.a_faire';

  // SECOND-TAP-1 — accepting an order moves it down and brings the next one, with
  // the same button, under his finger. While what the cards show has just changed
  // (an order arrived, moved or went to its next step, an act began or ended, the
  // photos came in), no tap reaches them.
  const enMouvement = useGardeTape(
    vue.kind !== 'liste' ? null
    : [
        ...vue.cartes.map((c) => (c.kind === 'colis' ? `${c.packageId}:${c.articles.map((a) => a.etape).join('+')}` : `${c.commande.orderId}:${c.commande.etape}`)),
        accepting,
        refusant,
        pret.etat === 'envoi',
        photos.size,
      ].join('|'),
  );

  // F-20 — a held verdict speaks from the top only once its card has left
  // this screen; while the card is here, the card says it itself.
  const surEcran = new Set(vue.kind === 'liste' ? vue.cartes.map((c) => (c.kind === 'colis' ? c.packageId : c.commande.orderId)) : []);
  // …and never over the door's refusal or the failed-read wall: only over a list.
  const verdictsTenus = vue.kind === 'liste' || vue.kind === 'empty' ? tenus.filter((v) => !surEcran.has(v.cle)) : [];

  return (
    <Page large={large}>
      <PageHead title={t(titreKey)} wide={large} />
      {onZone !== undefined && (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: SP.x2, marginTop: SP.x4 }}>
          <Segment label={t('fournisseur.segment_a_traiter')} actif={zone === 'commandes'} onPress={() => onZone('commandes')} />
          <Segment label={t('fournisseur.onglet_en_route')} actif={zone === 'en_route'} onPress={() => onZone('en_route')} />
        </View>
      )}

      {perimee !== false && (vue.kind === 'liste' || vue.kind === 'empty') && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{avecDate(t(perimee === 'reseau' ? 'fournisseur.hors_ligne_liste' : 'fournisseur.liste_pas_a_jour'), memoire.current?.code === code ? memoire.current.lueA : null)}</Notice>
        </View>
      )}

      {verdictsTenus.map((v) => (
        <View key={`tenu-${v.cle}`} style={{ marginTop: SP.x4 }}>
          <Notice tone="success" check>{`${v.nom} : ${t(v.phrase)}`}</Notice>
        </View>
      ))}

      {vue.kind === 'loading' && (
        <View style={{ marginTop: SP.x4 }}>
          <Text style={ty(TY.dense, R.muted)}>{t(vue.message)}</Text>
        </View>
      )}

      {(vue.kind === 'not_configured' || vue.kind === 'empty') && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="info">{t(vue.message)}</Notice>
        </View>
      )}

      {vue.kind === 'bad_code' && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{t(vue.message)}</Notice>
          <View style={{ marginTop: SP.x4 }}>
            <Btn
              label={t('fournisseur.code_ressaisir')}
              icon="retry"
              onPress={() => {
                oublierCodeRefuse(code);
                onCodeCleared();
              }}
            />
          </View>
        </View>
      )}

      {vue.kind === 'failed' && (
        <View style={{ marginTop: SP.x4 }}>
          <Notice tone="warning">{t(vue.message)}</Notice>
          <View style={{ marginTop: SP.x4 }}>
            <Btn label={t('fournisseur.reessayer')} icon="retry" onPress={() => { void load(); }} />
          </View>
        </View>
      )}

      {vue.kind === 'liste' && (
        <>
          {!resteAnciennes && (
            <View style={{ marginTop: SP.x2 }}>
              <Text style={ty(TY.denseStrong, R.ink)}>
                {/* F-23 — a parcel counts once, on every screen: cards, not articles. */}
                {t(compteKey).replace('{n}', String(zone === 'commandes' ? vue.aFaire : vue.cartes.length))}
              </Text>
            </View>
          )}
          <View pointerEvents={enMouvement ? 'none' : 'auto'}>
            {vue.cartes.map((carte) => {
              if (carte.kind === 'colis') {
                // The pickup and return checks name the bag through its first
                // article still in play — Séra resolves the ONE course from any.
                const vivant = carte.articles.find((a) => !HORS_ROUTE.includes(a.etape) && a.etape !== 'livree') ?? carte.articles[0]!;
                const noms = carte.articles.map((a) => (a.productName !== '' ? a.productName : a.productVersionId)).join(' · ');
                return (
                  <CarteColis
                    key={carte.packageId}
                    carte={carte}
                    pret={pret}
                    accepting={accepting === carte.packageId}
                    acceptEchec={acceptEchec === carte.packageId}
                    perdue={perdue !== null && carte.articles.some((a) => a.orderId === perdue.orderId) ? perdue : null}
                    photos={photos}
                    mediaBase={mediaBase}
                    onAccepter={() => { void accepterColis(carte.packageId, aAccepterDuColis(carte.articles)); }}
                    onChoisirPhoto={() => { void choisirPhoto(carte.packageId); }}
                    onEnvoyer={() => { void envoyerColis(carte); }}
                    onVerifierRamassage={(dit) => verifierRamassage(vivant.orderId, dit, carte.packageId, noms)}
                    onVerifierRetour={(dit) => verifierRetour(vivant.orderId, dit, carte.packageId, noms)}
                    onRefuser={(orderId) => refuser(orderId)}
                    refusTropTard={refusTropTard}
                  />
                );
              }
              const c = carte.commande;
              const nom = c.productName !== '' ? c.productName : c.productVersionId;
              return (
                <CarteCommande
                  key={c.orderId}
                  commande={c}
                  pret={pret}
                  accepting={accepting === c.orderId}
                  acceptEchec={acceptEchec === c.orderId}
                  perdue={perdue?.orderId === c.orderId ? perdue : null}
                  assetRefs={photos.get(c.productVersionId) ?? []}
                  mediaBase={mediaBase}
                  onAccepter={() => { void accepter(c.orderId); }}
                  onChoisirPhoto={() => { void choisirPhoto(c.orderId); }}
                  onEnvoyer={() => { void envoyer(c); }}
                  onVerifierRamassage={(dit) => verifierRamassage(c.orderId, dit, c.orderId, nom)}
                  onVerifierRetour={(dit) => verifierRetour(c.orderId, dit, c.orderId, nom)}
                  onRefuser={() => refuser(c.orderId)}
                  refusTropTard={refusTropTard.has(c.orderId)}
                />
              );
            })}
          </View>
          {resteAnciennes && (
            <View style={{ marginTop: SP.x4 }}>
              <Btn kind="secondary" label={t('fournisseur.voir_plus_anciennes')} onPress={() => { void plusAnciennes(); }} />
            </View>
          )}
          <View style={{ marginTop: SP.x6 }}>
            {/* A refresh by hand is also « I have seen it »: the held verdicts go. */}
            <Btn kind="secondary" label={t('operations.actualiser')} icon="retry" onPress={() => { setTenus([]); void load(); }} />
          </View>
        </>
      )}
    </Page>
  );
}

/** `impossible` (S-32): the book does not know this parcel as his — not « no answer ». */
type VerdictRamassage = 'confirme' | 'non_confirme' | 'echec' | 'impossible';

/**
 * RAMASSAGE — « le coursier est là, il donne son code ». The founder's ruling
 * (2026-08-09) puts this check HERE, on the supplier's own surface, behind
 * his own session code — never the founder's console, whose Séra key no
 * supplier holds. One field, one button, one verdict naming the ACT
 * (remettez / ne remettez pas) — and a network refusal that is its own
 * honest sentence, never dressed as a verdict.
 */
function VerifierRamassage({ onVerifier }: { onVerifier: (dit: string) => Promise<VerdictRamassage> }) {
  const [dit, setDit] = useState('');
  const [busy, setBusy] = useState(false);
  const [verdict, setVerdict] = useState<VerdictRamassage | null>(null);
  const verifier = async (): Promise<void> => {
    if (busy || dit.trim() === '') return;
    setBusy(true);
    setVerdict(null);
    setVerdict(await onVerifier(dit.trim()));
    setBusy(false);
  };
  return (
    <View style={{ marginTop: SP.x3, gap: SP.x2 }}>
      <Text style={ty(TY.denseStrong, R.ink)}>{t('ramassage.titre')}</Text>
      <Text style={ty(TY.meta, R.muted)}>{t('ramassage.aide')}</Text>
      <Field label={t('ramassage.placeholder')} value={dit} onChangeText={(v) => { setDit(v); setVerdict(null); }} code />
      {/* S-14 — the code check is the card's one primary action. */}
      <Btn label={busy ? t('ramassage.encours') : t('ramassage.verifier')} onPress={() => { void verifier(); }} />
      {verdict === 'confirme' ? (
        <Notice tone="success" check>{t('ramassage.confirme')}</Notice>
      ) : verdict === 'non_confirme' ? (
        <Notice tone="warning">{t('ramassage.non_confirme')}</Notice>
      ) : verdict === 'echec' ? (
        <Notice tone="warning">{t('ramassage.echec_reseau')}</Notice>
      ) : verdict === 'impossible' ? (
        <Notice tone="warning">{t('fournisseur.pret_impossible')}</Notice>
      ) : null}
    </View>
  );
}

/**
 * RETOUR-VIVANT-1 (Séra SE6.2, the supplier's half) — « le coursier rapporte
 * le colis, il donne son code de retour ». The ramassage check's mirror, on
 * the EN ROUTE card: the buyer refused, the coursier is back at the stall
 * with the sealed colis and says the return code his app shows; the supplier
 * types it; Séra judges it and, on « confirmé », releases the supplier's own
 * acceptance key onto the coursier's phone — the two-key handover then runs
 * on the coursier's act, never here. One field, one button, one verdict
 * naming the act (reprenez / ne reprenez pas); a network refusal is its own
 * honest sentence, never dressed as a verdict.
 */
function VerifierRetour({ onVerifier }: { onVerifier: (dit: string) => Promise<VerdictRamassage> }) {
  const [dit, setDit] = useState('');
  const [busy, setBusy] = useState(false);
  const [verdict, setVerdict] = useState<VerdictRamassage | null>(null);
  const verifier = async (): Promise<void> => {
    if (busy || dit.trim() === '') return;
    setBusy(true);
    setVerdict(null);
    setVerdict(await onVerifier(dit.trim()));
    setBusy(false);
  };
  return (
    <View style={{ marginTop: SP.x3, gap: SP.x2 }}>
      <Text style={ty(TY.denseStrong, R.ink)}>{t('retour.titre')}</Text>
      <Text style={ty(TY.meta, R.muted)}>{t('retour.aide')}</Text>
      <Field label={t('retour.placeholder')} value={dit} onChangeText={(v) => { setDit(v); setVerdict(null); }} code />
      <Btn label={busy ? t('retour.encours') : t('retour.verifier')} onPress={() => { void verifier(); }} />
      {verdict === 'confirme' ? (
        <Notice tone="success" check>{t('retour.confirme')}</Notice>
      ) : verdict === 'non_confirme' ? (
        <Notice tone="warning">{t('retour.non_confirme')}</Notice>
      ) : verdict === 'echec' ? (
        <Notice tone="warning">{t('retour.echec_reseau')}</Notice>
      ) : verdict === 'impossible' ? (
        <Notice tone="warning">{t('fournisseur.pret_impossible')}</Notice>
      ) : null}
    </View>
  );
}

/**
 * Choice D (founder) — on a parcel simply on the road, the return-code box
 * waits folded behind one quiet line; it is open from the start when the row
 * already says the parcel is coming back. Once open it stays open.
 */
function RetourReplie({ ouvert, children }: { ouvert: boolean; children: ReactNode }) {
  const [deplie, setDeplie] = useState(ouvert);
  if (deplie || ouvert) return <>{children}</>;
  return (
    <View style={{ marginTop: SP.x3 }}>
      <Btn kind="quiet" label={t('fournisseur.retour_deplier')} onPress={() => setDeplie(true)} />
    </View>
  );
}

/**
 * A photograph in its box. One that does not load, or that does not exist,
 * says so in words where it would have been — never an empty grey square.
 * Keyed on the url that failed, so a new photo in the same box is tried.
 */
function Vignette({ uri, cadre }: {
  uri: string | null;
  cadre: { readonly width: number | '100%'; readonly height: number; readonly borderRadius: number; readonly maxWidth?: number; readonly backgroundColor?: string };
}) {
  const [rate, setRate] = useState<string | null>(null);
  if (uri === null || rate === uri) {
    // Under 64 points the full sentence would spill out of the box at the meta size, so the box shows the short words and still names the whole thing aloud.
    const petite = typeof cadre.width === 'number' && cadre.width < 64;
    return (
      <View
        style={{ ...cadre, backgroundColor: R.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
        accessible
        accessibilityLabel={t('fournisseur.photo_indisponible')}
      >
        <Text style={[ty(TY.meta, R.muted), { textAlign: 'center' }]} numberOfLines={2}>
          {t(petite ? 'produits.sans_photo' : 'fournisseur.photo_indisponible')}
        </Text>
      </View>
    );
  }
  return <Image source={{ uri }} style={cadre} resizeMode="cover" onError={() => setRate(uri)} />;
}

/** S-22 — the one line that says when a finished card ended. */
function LigneFin({ carte }: { carte: CarteFournisseur }) {
  const fin = finDeCarte(carte);
  if (fin === null) return null;
  return <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x2 }]}>{t(fin.cle).replace('{date}', dateCourte(fin.iso))}</Text>;
}

/* ────────────────────────────── one commande ─────────────────────────────── */

/** RETOUR-RAYON-1 — where HIS refused unit stands on its way back to sale, in one sentence; nothing when nothing goes back. */
function LigneRemise({ commande }: { commande: CommandeVue }) {
  const cle = phraseRemise(commande);
  if (cle === null) return null;
  return <Text style={[ty(TY.metaStrong, commande.fulfillment?.remiseEnVente === 'faite' ? R.successText : R.muted), { marginTop: SP.x1 }]}>{t(cle)}</Text>;
}

function CarteCommande({ commande, pret, accepting, acceptEchec, perdue, assetRefs, mediaBase, onAccepter, onChoisirPhoto, onEnvoyer, onVerifierRamassage, onVerifierRetour, onRefuser, refusTropTard }: {
  commande: CommandeVue;
  pret: PretUi;
  accepting: boolean;
  acceptEchec: boolean;
  /** REPONSE-PERDUE — its last act got no answer: his list being read again, then what it holds. */
  perdue: Perdue | null;
  assetRefs: readonly string[];
  mediaBase: string | null;
  onAccepter: () => void;
  onChoisirPhoto: () => void;
  onEnvoyer: () => void;
  onVerifierRamassage: (dit: string) => Promise<VerdictRamassage>;
  onVerifierRetour: (dit: string) => Promise<VerdictRamassage>;
  onRefuser: () => Promise<'fait' | 'trop_tard' | 'echec' | 'relue'>;
  refusTropTard: boolean;
}) {
  const nom = commande.productName !== '' ? commande.productName : commande.productVersionId;
  /** The product's own photographs, through the SAME two helpers « Mes
   *  produits » uses — one photo-opening behaviour in this app, so the two
   *  surfaces cannot drift, and no new French. */
  const slot = photoSlot(assetRefs, mediaBase);
  const galerie = galleryPhotos(assetRefs, mediaBase);
  const [viewing, setViewing] = useState<GalleryPhoto | null>(null);
  const modeLabel = commande.paymentMode === 'DELIVERY_FEE_PREPAID_PRODUCT_AT_DOOR'
    ? t('operations.mode_porte')
    : t('operations.mode_paye');
  const mine = (u: PretUi): u is Exclude<PretUi, { etat: 'repos' }> =>
    u.etat !== 'repos' && u.orderId === commande.orderId;
  const enEnvoi = pret.etat === 'envoi' && pret.orderId === commande.orderId;
  const enMain = mine(pret) ? pretPhotoEnMain(pret) : null;
  const partieAbsente = mine(pret) && pret.etat === 'refus' && pret.messageKey === PARTIE_ABSENTE;
  /** « Oui, refuser » is on its way: the card's other acts wait for its answer. */
  const [refusEnCours, setRefusEnCours] = useState(false);
  const refuser = async (): Promise<'fait' | 'trop_tard' | 'echec' | 'relue'> => {
    setRefusEnCours(true);
    try {
      return await onRefuser();
    } finally {
      setRefusEnCours(false);
    }
  };
  /** The accept's own failure, or what his list, read again after a lost answer, holds. */
  const accepterDit = acceptEchec ? 'fournisseur.accepter_echec' : perdueDite(perdue, 'accepter', false);

  return (
    <Panel style={{ marginTop: SP.x3 }}>
      {/* PHOTOS SUR LES COMMANDES — the product he is being asked about, shown
          beside its name. The thumbnail opens the first photograph; the strip
          below carries the rest, exactly as his produits card does. */}
      <View style={{ flexDirection: 'row', gap: SP.x3 }}>
        {slot.kind === 'photo' ? (
          <Pressable onPress={() => setViewing(galerie[0] ?? null)} accessibilityRole="button" accessibilityLabel={t('produits.voir_photo').replace('{nom}', galerie[0]?.label ?? '')} disabled={galerie.length === 0}>
            <Vignette uri={slot.uri} cadre={{ width: 64, height: 64, borderRadius: RAD.control }} />
          </Pressable>
        ) : (
          <View style={{ width: 64, height: 64, borderRadius: RAD.control, backgroundColor: R.border, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={ty(TY.meta, R.muted)} numberOfLines={2}>{t(slot.message)}</Text>
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={ty(TY.bodyStrong, R.ink)}>{nom}</Text>
          <View style={{ marginTop: SP.x1 }}>
            <ChipEtape etape={commande.etape} revient={commande.fulfillment?.refuseePorteAt !== undefined} />
          </View>
          {/* FOURNISSEUR-PRIX (founder, 2026-09-02): the buyer's zone is NOT
              his to see — her whereabouts ride to the delivery organiser and
              nowhere else, the same law as her number. What he reads is the
              payment fact and the price HE listed (`sellerBasePrice` is his
              base price on the /mine allowlist, never the buyer's total). */}
          {/* FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-09) — his price on its OWN line,
              named: paired with the payment way it read as the amount the
              buyer owes at the door, which it is not. The payment way stands
              alone, and only while the order is moving. */}
          <Text style={[ty(TY.denseStrong, R.ink), { marginTop: SP.x1 / 2 }]}>
            {t('fournisseur.votre_prix').replace('{prix}', formatF(commande.sellerBasePrice))}
          </Text>
          {modeVisible(commande.etape) && (
            <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x1 / 2 }]} numberOfLines={2}>
              {modeLabel}
            </Text>
          )}
        </View>
      </View>
      {galerie.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2, marginTop: SP.x3 }}>
          {galerie.map((ph) => (
            <Pressable key={ph.uri} onPress={() => setViewing(ph)} accessibilityRole="button" accessibilityLabel={t('produits.voir_photo').replace('{nom}', ph.label)}>
              <Vignette uri={ph.uri} cadre={{ width: 48, height: 48, borderRadius: RAD.control }} />
            </Pressable>
          ))}
        </View>
      )}
      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
      <LigneFin carte={{ kind: 'commande', commande }} />

      {/* BOUTIK-SUIVI — the two screens after his hands: nothing to do on
          either card, and each says plainly who holds the colis now. */}
      {commande.etape === 'en_route' && (
        <View style={{ marginTop: SP.x3 }}>
          {/* RETOUR-RAYON-1 — refused at the buyer's door, it is coming BACK:
              « Séra s'occupe de la livraison » would be untrue. */}
          <Notice tone="info">
            {t(commande.fulfillment?.refuseePorteAt !== undefined ? 'fournisseur.etape_refusee_porte' : 'fournisseur.etape_en_route')}
          </Notice>
          <LigneRemise commande={commande} />
          {/* RETOUR-VIVANT-1 — a colis on the road can come BACK refused; the
              return check lives on the card that holds it, behind HIS code. */}
          <RetourReplie ouvert={commande.fulfillment?.refuseePorteAt !== undefined}>
            <VerifierRetour onVerifier={onVerifierRetour} />
          </RetourReplie>
        </View>
      )}

      {commande.etape === 'livree' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="success" check>{t('fournisseur.etape_livree')}</Notice>
          <View style={{ marginTop: SP.x2 }}>
            <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.livree_paiement')}</Text>
          </View>
        </View>
      )}

      {commande.etape === 'retournee' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_retournee')}</Notice>
          <LigneRemise commande={commande} />
        </View>
      )}

      {commande.etape === 'refusee' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_refusee')}</Notice>
        </View>
      )}

      {/* REMBOURSABLE-1 — the two ends he did not choose, each in its own
          words: the founder's cancel, and the rider's refusal at pickup (the
          colis never left, so no return code is asked for). */}
      {commande.etape === 'annulee' && (
        <View style={{ marginTop: SP.x3 }}>
          {/* Founder choice 3 (batch 21): cancelled after he made it ready — he keeps the parcel. */}
          <Notice tone="info">{t(commande.fulfillment?.readyAt !== undefined ? 'fournisseur.etape_annulee_prete' : 'fournisseur.etape_annulee')}</Notice>
        </View>
      )}

      {commande.etape === 'ramassage_refuse' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_ramassage_refuse')}</Notice>
        </View>
      )}

      {/* Founder choice 4 — Séra declared it lost: what happened, that she is
          refunded, and that he has nothing to do. No act is offered. */}
      {commande.etape === 'perdue' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_perdue')}</Notice>
        </View>
      )}

      {refusTropTard && (
        <Text role="alert" aria-live="assertive" style={[ty(TY.metaStrong, R.warningText), { marginTop: SP.x3 }]}>{t('fournisseur.refus_trop_tard')}</Text>
      )}

      {commande.etape === 'prete' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="success" check>{t('fournisseur.etape_prete')}</Notice>
          {/* RAMASSAGE (founder, 2026-08-09) — a ready colis is a colis a
              coursier is coming for; the two-party check lives on HIS card,
              behind HIS code, on HIS console. */}
          <VerifierRamassage onVerifier={onVerifierRamassage} />
        </View>
      )}

      {commande.etape === 'a_accepter' && (
        <View style={{ marginTop: SP.x3 }}>
          {accepting ? (
            <Text style={ty(TY.denseStrong, R.muted)}>{t(perdueDite(perdue, 'accepter', true) ?? 'fournisseur.accepter_encours')}</Text>
          ) : (
            <Btn label={t('fournisseur.etape_accepter')} icon="check" onPress={onAccepter} disabled={refusEnCours} />
          )}
          {accepterDit !== null && (
            <View style={{ marginTop: SP.x2 }}>
              <Text role="alert" aria-live="assertive" style={ty(TY.metaStrong, R.warningText)}>{t(accepterDit)}</Text>
            </View>
          )}
          {!accepting && <RefuserCommande onRefuser={refuser} perdue={perdue} />}
        </View>
      )}

      {commande.etape === 'a_preparer' && (
        <View style={{ marginTop: SP.x3 }}>
          {enEnvoi ? (
            <Text style={ty(TY.denseStrong, R.muted)}>{t('fournisseur.pret_envoi')}</Text>
          ) : enMain !== null ? (
            <>
              {/* FOUNDER REPORT (2026-08-08): « the proof photos are too big in
                  the screen » — on the webapp '100%' is the whole browser width.
                  Same cap as the Terminées photo (commandes/screen.tsx). */}
              <Vignette uri={enMain} cadre={{ width: '100%', maxWidth: 340, height: 180, borderRadius: RAD.card, backgroundColor: R.canvas }} />
              <View style={{ marginTop: SP.x2 }}>
                <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.pret_attestation')}</Text>
              </View>
              <View style={{ marginTop: SP.x2 }}>
                <Btn label={t('fournisseur.pret_envoyer')} icon="check" onPress={onEnvoyer} disabled={refusEnCours} />
              </View>
              {/* Verifier MAJOR 2 — a photo the service refuses for good must
                  never trap him in « Réessayez »: another photo is always one tap. */}
              <Btn kind="quiet" label={t('fournisseur.pret_autre_photo')} onPress={onChoisirPhoto} />
            </>
          ) : partieAbsente ? (
            <PartieAbsente onReessayer={onChoisirPhoto} />
          ) : (
            // S-14 — with no photo in his hand, choosing it is the card's one primary action.
            <Btn label={t('fournisseur.pret_photo')} icon="camera" onPress={onChoisirPhoto} />
          )}
          {mine(pret) && pret.etat === 'refus' && !partieAbsente && (
            <View style={{ marginTop: SP.x2 }}>
              <Text role="alert" aria-live="assertive" style={ty(TY.metaStrong, R.warningText)}>{t(pret.messageKey)}</Text>
            </View>
          )}
          {!enEnvoi && <RefuserCommande onRefuser={refuser} perdue={perdue} />}
        </View>
      )}
    </Panel>
  );
}

/* ────────────────────────────── one colis ─────────────────────────────── */

/**
 * COLIS-FOURNISSEUR-1 — ONE card for the articles one buyer bought from him
 * together (founder ruling 2026-09-23): they leave in ONE colis, with ONE
 * coursier. The card lists each article (its photo, its name, HIS price —
 * never the buyer's whereabouts), and asks for the ONE act the bag still
 * needs: accept it, make it ready with one photo, check the coursier's code,
 * or take back what the buyer refused. An article he cannot supply is
 * refused on its own line — the rest of the colis still leaves.
 */
function CarteColis({ carte, pret, accepting, acceptEchec, perdue, photos, mediaBase, onAccepter, onChoisirPhoto, onEnvoyer, onVerifierRamassage, onVerifierRetour, onRefuser, refusTropTard }: {
  carte: Extract<CarteFournisseur, { kind: 'colis' }>;
  pret: PretUi;
  accepting: boolean;
  acceptEchec: boolean;
  /** REPONSE-PERDUE — an act on one of its articles got no answer: his list being read again, then what it holds. */
  perdue: Perdue | null;
  photos: ReadonlyMap<string, readonly string[]>;
  mediaBase: string | null;
  onAccepter: () => void;
  onChoisirPhoto: () => void;
  onEnvoyer: () => void;
  onVerifierRamassage: (dit: string) => Promise<VerdictRamassage>;
  onVerifierRetour: (dit: string) => Promise<VerdictRamassage>;
  onRefuser: (orderId: string) => Promise<'fait' | 'trop_tard' | 'echec' | 'relue'>;
  refusTropTard: ReadonlySet<string>;
}) {
  const premier = carte.articles[0]!;
  const modeLabel = premier.paymentMode === 'DELIVERY_FEE_PREPAID_PRODUCT_AT_DOOR'
    ? t('operations.mode_porte')
    : t('operations.mode_paye');
  const mine = pret.etat !== 'repos' && pret.orderId === carte.packageId;
  const enEnvoi = pret.etat === 'envoi' && pret.orderId === carte.packageId;
  const partieAbsente = mine && pret.etat === 'refus' && pret.messageKey === PARTIE_ABSENTE;
  const enMain = mine ? pretPhotoEnMain(pret) : null;
  const aFaire = carte.etape === 'a_accepter' || carte.etape === 'a_preparer';
  const partiel = acceptesDuColis(carte.articles);
  /** Refusals of its articles still on their way: the bag's own acts wait for them. */
  const [refusEnCours, setRefusEnCours] = useState(0);
  const refuserArticle = async (orderId: string): Promise<'fait' | 'trop_tard' | 'echec' | 'relue'> => {
    setRefusEnCours((n) => n + 1);
    try {
      return await onRefuser(orderId);
    } finally {
      setRefusEnCours((n) => n - 1);
    }
  };
  /** The accept's own failure, or what his list, read again after a lost answer, holds. */
  const accepterDit = acceptEchec ? 'fournisseur.accepter_echec' : perdueDite(perdue, 'accepter', false);
  return (
    <Panel style={{ marginTop: SP.x3 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: SP.x2 }}>
        <Text style={ty(TY.denseStrong, R.ink)}>{`${t('fournisseur.colis_titre')} · ${carte.articles.length} ${t('fournisseur.colis_articles')}`}</Text>
        <ChipEtape etape={carte.etape} revient={colisRevient(carte.articles)} />
      </View>
      {modeVisible(carte.etape) && (
        <Text style={[ty(TY.meta, R.muted), { marginTop: SP.x1 / 2 }]}>{modeLabel}</Text>
      )}
      <LigneFin carte={carte} />
      {carte.articles.map((a) => {
        const slot = photoSlot(photos.get(a.productVersionId) ?? [], mediaBase);
        const nom = a.productName !== '' ? a.productName : a.productVersionId;
        return (
          <View key={a.orderId} style={{ marginTop: SP.x3 }}>
            <View style={{ flexDirection: 'row', gap: SP.x3 }}>
              <Vignette uri={slot.kind === 'photo' ? slot.uri : null} cadre={{ width: 48, height: 48, borderRadius: RAD.control }} />
              <View style={{ flex: 1 }}>
                <Text style={ty(TY.bodyStrong, R.ink)}>{nom}</Text>
                <Text style={[ty(TY.metaStrong, R.ink), { marginTop: SP.x1 / 2 }]}>
                  {t('fournisseur.votre_prix').replace('{prix}', formatF(a.sellerBasePrice))}
                </Text>
                {a.etape === 'refusee' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.colis_article_refuse')}</Text>
                ) : a.etape === 'annulee' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>
                    {t(a.fulfillment?.readyAt !== undefined ? 'fournisseur.colis_article_annule_pret' : 'fournisseur.colis_article_annule')}
                  </Text>
                ) : a.etape === 'ramassage_refuse' && carte.etape !== 'ramassage_refuse' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.colis_article_ramassage')}</Text>
                ) : a.etape === 'livree' && carte.etape !== 'livree' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.colis_article_livre')}</Text>
                ) : a.etape === 'retournee' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.colis_article_revenu')}</Text>
                ) : a.etape === 'en_route' && a.fulfillment?.refuseePorteAt !== undefined ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.colis_article_refuse_porte')}</Text>
                ) : a.etape === 'perdue' && carte.etape !== 'perdue' ? (
                  <Text style={[ty(TY.metaStrong, R.muted), { marginTop: SP.x1 / 2 }]}>{t('fournisseur.etape_perdue')}</Text>
                ) : null}
                <LigneRemise commande={a} />
              </View>
            </View>
            {refusTropTard.has(a.orderId) && (
              <Text role="alert" aria-live="assertive" style={[ty(TY.metaStrong, R.warningText), { marginTop: SP.x2 }]}>{t('fournisseur.refus_trop_tard')}</Text>
            )}
            {aFaire && (a.etape === 'a_accepter' || a.etape === 'a_preparer') && !enEnvoi && !accepting && (
              <RefuserCommande onRefuser={() => refuserArticle(a.orderId)} perdue={perdue?.orderId === a.orderId ? perdue : null} />
            )}
          </View>
        );
      })}

      {carte.etape === 'a_accepter' && (
        <View style={{ marginTop: SP.x3 }}>
          <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.colis_aide')}</Text>
          {/* S-08 — what the book already accepted, out of the bag: the rest is what the button sends. */}
          {partiel !== null && (
            <Text style={[ty(TY.metaStrong, R.ink), { marginTop: SP.x2 }]}>
              {t(partiel.a === 1 ? 'fournisseur.acceptes_un' : 'fournisseur.acceptes_n').replace('{a}', String(partiel.a)).replace('{m}', String(partiel.m)).replace('{r}', String(partiel.m - partiel.a))}
            </Text>
          )}
          <View style={{ marginTop: SP.x2 }}>
            {accepting ? (
              <Text style={ty(TY.denseStrong, R.muted)}>{t(perdueDite(perdue, 'accepter', true) ?? 'fournisseur.accepter_encours')}</Text>
            ) : (
              <Btn label={t('fournisseur.colis_accepter')} icon="check" onPress={onAccepter} disabled={refusEnCours > 0} />
            )}
          </View>
          {accepterDit !== null && (
            <View style={{ marginTop: SP.x2 }}>
              <Text role="alert" aria-live="assertive" style={ty(TY.metaStrong, R.warningText)}>{t(accepterDit)}</Text>
            </View>
          )}
        </View>
      )}

      {carte.etape === 'a_preparer' && (
        <View style={{ marginTop: SP.x3 }}>
          {enEnvoi ? (
            <Text style={ty(TY.denseStrong, R.muted)}>{t('fournisseur.pret_envoi')}</Text>
          ) : enMain !== null ? (
            <>
              <Vignette uri={enMain} cadre={{ width: '100%', maxWidth: 340, height: 180, borderRadius: RAD.card, backgroundColor: R.canvas }} />
              <View style={{ marginTop: SP.x2 }}>
                <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.colis_attestation')}</Text>
              </View>
              <View style={{ marginTop: SP.x2 }}>
                <Btn label={t('fournisseur.pret_envoyer')} icon="check" onPress={onEnvoyer} disabled={refusEnCours > 0} />
              </View>
              {/* Verifier MAJOR 2 — a photo the service refuses for good must
                  never trap him in « Réessayez »: another photo is always one tap. */}
              <Btn kind="quiet" label={t('fournisseur.pret_autre_photo')} onPress={onChoisirPhoto} />
            </>
          ) : partieAbsente ? (
            <PartieAbsente onReessayer={onChoisirPhoto} />
          ) : (
            // S-14 — with no photo in his hand, choosing it is the card's one primary action.
            <Btn label={t('fournisseur.colis_photo')} icon="camera" onPress={onChoisirPhoto} />
          )}
          {mine && pret.etat === 'refus' && !partieAbsente && (
            <View style={{ marginTop: SP.x2 }}>
              <Text role="alert" aria-live="assertive" style={ty(TY.metaStrong, R.warningText)}>{t(pret.messageKey)}</Text>
            </View>
          )}
        </View>
      )}

      {carte.etape === 'prete' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="success" check>{t('fournisseur.etape_prete')}</Notice>
          <VerifierRamassage onVerifier={onVerifierRamassage} />
        </View>
      )}

      {carte.etape === 'en_route' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t(colisRevient(carte.articles) ? 'fournisseur.etape_refusee_porte' : 'fournisseur.etape_en_route')}</Notice>
          {/* Open from the start once any article on the road was refused at the door. */}
          <RetourReplie ouvert={carte.articles.some((a) => a.etape === 'en_route' && a.fulfillment?.refuseePorteAt !== undefined)}>
            <VerifierRetour onVerifier={onVerifierRetour} />
          </RetourReplie>
        </View>
      )}

      {carte.etape === 'livree' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="success" check>{t('fournisseur.etape_livree')}</Notice>
          <View style={{ marginTop: SP.x2 }}>
            <Text style={ty(TY.meta, R.muted)}>{t('fournisseur.livree_paiement')}</Text>
          </View>
        </View>
      )}

      {carte.etape === 'retournee' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_retournee')}</Notice>
        </View>
      )}

      {carte.etape === 'refusee' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_refusee')}</Notice>
        </View>
      )}

      {carte.etape === 'annulee' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">
            {t(carte.articles.some((a) => a.fulfillment?.readyAt !== undefined) ? 'fournisseur.etape_annulee_prete' : 'fournisseur.etape_annulee')}
          </Notice>
        </View>
      )}

      {carte.etape === 'ramassage_refuse' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_ramassage_refuse')}</Notice>
        </View>
      )}

      {carte.etape === 'perdue' && (
        <View style={{ marginTop: SP.x3 }}>
          <Notice tone="info">{t('fournisseur.etape_perdue')}</Notice>
        </View>
      )}
    </Panel>
  );
}

/**
 * REMBOURSEMENT-2 — « Je ne peux pas fournir » (B6.1 « Accept/reject »). A
 * secondary act that whispers under the card's one primary action, and asks
 * once before it acts: the buyer is refunded and the order cannot come back.
 * A refusal the network lost says so, never dressed as done.
 */
function RefuserCommande({ onRefuser, perdue }: {
  onRefuser: () => Promise<'fait' | 'trop_tard' | 'echec' | 'relue'>;
  /** REPONSE-PERDUE — its last refusal got no answer: his list being read again, then what it holds. */
  perdue: Perdue | null;
}) {
  const [confirmer, setConfirmer] = useState(false);
  const [busy, setBusy] = useState(false);
  // « Trop tard » is said by the card itself (it outlives this control).
  const [issue, setIssue] = useState<'echec' | null>(null);
  const refuser = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setIssue(null);
    const r = await onRefuser();
    setBusy(false);
    setConfirmer(false);
    if (r === 'echec') setIssue('echec');
  };
  // A lost answer is said from what his list, read again, holds — never as this control's failure.
  const refusDit = issue !== null ? 'fournisseur.refus_echec' : perdueDite(perdue, 'refuser', false);
  return (
    <View style={{ marginTop: SP.x3, gap: SP.x2 }}>
      {busy ? (
        <Text style={ty(TY.denseStrong, R.muted)}>{t(perdueDite(perdue, 'refuser', true) ?? 'fournisseur.refus_encours')}</Text>
      ) : confirmer ? (
        <>
          <Notice tone="warning">{t('fournisseur.refus_confirmer')}</Notice>
          <Btn kind="secondary" label={t('fournisseur.refus_oui')} onPress={() => { void refuser(); }} />
          <Btn kind="quiet" label={t('fournisseur.refus_non')} onPress={() => setConfirmer(false)} />
        </>
      ) : (
        <Btn kind="quiet" label={t('fournisseur.refus_action')} onPress={() => { setIssue(null); setConfirmer(true); }} />
      )}
      {refusDit !== null && (
        <Text role="alert" aria-live="assertive" style={ty(TY.metaStrong, R.warningText)}>{t(refusDit)}</Text>
      )}
    </View>
  );
}
