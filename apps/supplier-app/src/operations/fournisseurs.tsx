import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { Icon } from '../v2/components';
import { Btn, Chip, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { useGardeTape } from '../ui/r2/garde-tape';
import { usePage } from '../ui/haut-de-page';
import type { CodeRow, SupplierContact } from './service';
import { codesView, type CodesRead, type CodesUi } from './view';
import type { Inacheve } from './produits-inacheves';
import { dateDite } from '../ui/dates';
import { SUPPLIER_ID } from '../supply/service';

/**
 * BOUTIK-R2 phase 4a — « Fournisseurs » (pack F-35 to F-42, F-89), on the
 * pack's tokens. What used to be one long list of cards, every button on
 * every row, is now three places:
 *   · the list: who, whether his access is open, and what is waiting on him;
 *     one primary act, « Ajouter un fournisseur »;
 *   · « Ajouter un fournisseur », its own page: the name, what the code lets
 *     him do, one admission;
 *   · each supplier's own page: his access, his card, the acts — the two that
 *     cannot be taken back (a new code kills the old one; « Couper l'accès »
 *     takes his products off sale) each ask once before they act.
 *
 * PURE PRESENTATION. Every read, every act, the one-act-at-a-time law and the
 * live code all stay where they were proven (`SBoard`, `operations/view.ts`):
 * leaving this zone and coming back hides pixels, never facts. The only state
 * kept here is what he is typing and which question is open.
 */

export type PageFournisseurs = null | 'nouveau' | { readonly id: string };

export type RaisonEffacer = 'commandes' | 'partiel' | 'inacheve' | 'paiement' | 'autre';

/** REPONSE-PERDUE — a supplier act whose answer was lost: which act, on whom
 *  (`null`: the admission, still on « Ajouter »), and what the list read again holds.
 *  `carte` is said on his card, the others in the access panel or the erase's. */
export interface Perdue {
  readonly acte: 'admettre' | 'code' | 'effacer' | 'carte';
  readonly pour: string | null;
  readonly etat: 'relecture' | 'passe' | 'rien' | 'inconnu';
}

export interface ZoneFournisseursProps {
  page: PageFournisseurs;
  onPage: (p: PageFournisseurs) => void;
  read: CodesRead;
  ui: CodesUi;
  draft: string;
  /** His contact cards — the name beside each number, for him alone. */
  contacts: readonly SupplierContact[];
  /** The last read of them answered: only then is a card that is missing a fact. */
  cartesLues: boolean;
  /** LIEU-BOUTIQUE-1 — the form for the shop's place on a card, from its later file. */
  lieu: (carte: SupplierContact) => ReactNode;
  onDraft: (v: string) => void;
  /** Admits the supplier whose NAME is typed in the field; the book gives the number. */
  onCreer: () => void;
  /** A new code for a number already on the list (« Redonner un code », « Changer son code »). */
  onRedonner: (supplierId: string) => void;
  /** Where the last code act was asked: `null` the add page, else that supplier's page.
   *  Its refusal (« La création n'est pas passée », « Ce numéro ne convient pas ») is said there only. */
  mintPour: string | null;
  /** REPONSE-PERDUE — said where its act was asked, never as « n'est pas passée ». */
  perdue: Perdue | null;
  /** The supplier whose erase is on its way (pages of products, then photographs), or null. */
  effacerEnCours: string | null;
  /** PURGE-FOURNISSEUR — which supplier is one tap from being erased (null = none). */
  arme: string | null;
  /** CLE-FONDATEUR-1 — the erase destroys photographs: it arms only with the photo key on this device (typed in Paramètres). */
  clePhotosPresente: boolean;
  onArmer: (supplierId: string | null) => void;
  onEffacer: (supplierId: string) => void;
  echecEffacer: { id: string; raison: RaisonEffacer } | null;
  onCouper: (supplierId: string) => void;
  onFinir: (supplierId: string) => void;
  inacheves: readonly Inacheve[];
  onVoir: (supplierId: string) => void;
  onVu: () => void;
  onRetry: () => void;
  carteEffacee: string | null;
  onEffacerCarte: (supplierId: string) => void;
  /** F-38 — his card for this supplier, through the port Commandes already uses. */
  onEnregistrerCarte: (card: SupplierContact) => Promise<'ok' | 'echec' | 'malformee' | 'cle' | 'relue'>;
  photosRestantes: number;
  photosEnCours: boolean;
  onReessayerPhotos: () => void;
}

const NOM = ty(TY.section, R.ink);
const CORPS = ty(TY.dense, R.ink);
const ALERTE = ty(TY.denseStrong, R.warningText);
const ACTES = { flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 } as const;

/** « F-0013 · Awa Ouédraogo » — the number the book gave, and the name on his own card when there is one. */
function libelleFournisseur(supplierId: string, contacts: readonly SupplierContact[]): string {
  const nom = contacts.find((c) => c.supplierId === supplierId)?.name ?? '';
  return nom === '' ? supplierId : `${supplierId} · ${nom}`;
}

/** LISTER-POUR-VOUS — his own row, without a card, is « Vous »: the word he lists under. */
const nomDe = (supplierId: string, contacts: readonly SupplierContact[]): string =>
  contacts.find((c) => c.supplierId === supplierId)?.name || (supplierId === SUPPLIER_ID ? t('publier.pour_chips_vous') : supplierId);
/** The number under the name — said once: a supplier with no card is titled by his number already. */
const sousNom = (supplierId: string, contacts: readonly SupplierContact[]): string | undefined =>
  nomDe(supplierId, contacts) === supplierId ? undefined : supplierId;

/** The open-orders sentence (REMBOURSABLE-1, F-02): informs, never blocks. */
function ouvertes(c: CodeRow): string | null {
  if (c.commandesOuvertes === undefined || c.commandesOuvertes <= 0) return null;
  return c.commandesOuvertes === 1
    ? t('operations.code_ouvertes_une')
    : t('operations.code_ouvertes_n').replace('{n}', String(c.commandesOuvertes));
}

/** Whether he can get in, and whether the founder has checked him (VERIFIE-VU-1: the service's word on his own list). */
function Marques({ c }: { c: CodeRow }) {
  const ouvert = c.revokedAt === undefined;
  return (
    <View style={ACTES}>
      <Chip tone={ouvert ? 'success' : 'neutral'} label={t(ouvert ? 'fournisseurs.acces_actif' : 'fournisseurs.acces_coupe')} />
      {c.verifie === true && <Chip tone="info" label={t('fournisseurs.verifie')} />}
    </View>
  );
}

const inacheveDe = (inacheves: readonly Inacheve[], supplierId: string): Inacheve | undefined =>
  inacheves.find((e) => e.supplierId === supplierId);

/** REPONSE-PERDUE — after a lost answer: the list being read again, then what it holds. */
function PerdueDite({ etat }: { etat: Perdue['etat'] }) {
  if (etat === 'passe') return <Notice tone="success" check>{t('reponse.passe')}</Notice>;
  if (etat === 'relecture') return <Meta>{t('reponse.relecture')}</Meta>;
  return <Text style={ALERTE}>{t(etat === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Text>;
}

export function ZoneFournisseurs(p: ZoneFournisseursProps) {
  const retour = usePage(
    p.page === null ? null : `fournisseurs:${p.page === 'nouveau' ? 'nouveau' : p.page.id}`,
    () => p.onPage(null),
    p.ui.nouveau !== null,
  );
  // The live code sits above whichever page is open: it is never lost to a
  // « Retour », and every act everywhere waits for « C'est noté ».
  const carte = p.ui.nouveau === null ? null : (
    <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading, borderColor: R.brand }}>
      <SectionTitle>
        {p.ui.nouveau.supplierId === SUPPLIER_ID
          ? t('operations.code_votre')
          : t(p.ui.nouveau.revele === true ? 'operations.code_revu_pour' : 'operations.code_nouveau_pour').replace('{id}', libelleFournisseur(p.ui.nouveau.supplierId, p.contacts))}
      </SectionTitle>
      <Text style={ty(TY.stat, R.ink)} selectable>{p.ui.nouveau.code}</Text>
      {/* A REREAD code is not « il ne s'affichera plus » — he can come back. */}
      <Text style={CORPS}>
        {t(p.ui.nouveau.supplierId === SUPPLIER_ID ? 'operations.code_votre_note' : p.ui.nouveau.revele === true ? 'operations.code_revu_note' : 'operations.code_nouveau_note')}
      </Text>
      <Btn label={t('operations.code_nouveau_vu')} icon="check" onPress={p.onVu} />
    </Panel>
  );
  let corps: ReactNode;
  if (p.page === 'nouveau') corps = <PageAjout {...p} onRetour={retour} />;
  // Keyed by supplier: an admission that answers while another supplier's page
  // is open swaps the page, and his card must start from the new supplier's.
  else if (p.page !== null) corps = <PageFournisseur key={p.page.id} {...p} id={p.page.id} onRetour={retour} />;
  else corps = <ListeFournisseurs {...p} />;
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      {carte}
      {corps}
    </View>
  );
}

/**
 * A page one step down inside Fournisseurs (and Revendeuses, phase 4b):
 * « Retour » to the list, then what the page is about (the riders desk's own
 * head, phase 3b).
 */
export function TeteDePage({ titre, sous, onRetour }: { titre: string; sous?: string | undefined; onRetour: () => void }) {
  return (
    <View style={{ gap: SP.x1 }}>
      <Pressable
        onPress={onRetour}
        accessibilityRole="button"
        accessibilityLabel={t('nav.retour')}
        style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x1, alignSelf: 'flex-start' }}
      >
        <Icon name="chevronLeft" size={SP.x5} stroke={R.brand} />
        <Text style={ty(TY.bodyStrong, R.brand)}>{t('nav.retour')}</Text>
      </Pressable>
      <Text accessibilityRole="header" style={NOM}>{titre}</Text>
      {sous !== undefined && <Meta>{sous}</Meta>}
    </View>
  );
}

/* ─────────────────────────────── F-35 — the list ─────────────────────────────── */

function ListeFournisseurs(p: ZoneFournisseursProps) {
  const vue = codesView(p.read);
  if (vue === null) return null; // a refused key already escalated the whole desk
  // A card whose supplier has no code row any more: only reachable here.
  const codes = p.read.kind === 'ok' ? p.read.codes : null;
  const restees = codes === null ? [] : p.contacts.filter((c) => !codes.some((r) => r.supplierId === c.supplierId));
  return (
    <>
      <View style={{ alignItems: 'flex-start' }}>
        {/* While a code is on screen, « C'est noté » is the one primary act. */}
        <Btn kind={p.ui.nouveau === null ? 'primary' : 'secondary'} label={t('fournisseurs.ajouter')} icon="plus" onPress={() => p.onPage('nouveau')} />
      </View>

      <PhotosRestantes {...p} />

      {/* A card's erase: said here when the card is gone, or when the list could not be read again. */}
      {p.perdue?.acte === 'effacer' && (p.perdue.etat === 'passe' || p.perdue.etat === 'inconnu') && <PerdueDite etat={p.perdue.etat} />}

      {vue.kind === 'loading' && <Meta>{t(vue.message)}</Meta>}
      {p.read.kind === 'ok' && p.read.perimee === true && <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice>}
      {vue.kind === 'failed' && (
        <View style={{ gap: SP.x2, maxWidth: LAYOUT.maxReading }}>
          <Notice tone="warning">{t(vue.message)}</Notice>
          <View style={{ alignItems: 'flex-start' }}>
            <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={p.onRetry} />
          </View>
        </View>
      )}
      {vue.kind === 'empty' && <Notice tone="info">{t(vue.message)}</Notice>}
      {vue.kind === 'liste' && (
        <View style={{ gap: SP.x2 }}>
          {vue.codes.map((c) => (
            <RangeeFournisseur key={c.supplierId} c={c} contacts={p.contacts} cartesLues={p.cartesLues} inacheve={inacheveDe(p.inacheves, c.supplierId)} onOuvrir={() => p.onPage({ id: c.supplierId })} />
          ))}
        </View>
      )}

      {(restees.length > 0 || p.carteEffacee !== null) && (
        <View style={{ gap: SP.x2 }}>
          <SectionTitle>{t('operations.cartes_restees_titre')}</SectionTitle>
          <Meta>{t('operations.cartes_restees_sens')}</Meta>
          {p.carteEffacee !== null && <Notice tone="success" check>{t('operations.carte_effacee')}</Notice>}
          {restees.map((c) => (
            <Panel key={c.supplierId} style={{ gap: SP.x2 }}>
              <Text style={NOM} numberOfLines={1}>{c.name}</Text>
              <Meta>{c.supplierId}</Meta>
              {/* The same two taps as the supplier erase, with nothing about products: a card has none. */}
              {p.arme === c.supplierId ? (
                <View style={ACTES}>
                  <Btn kind="danger" label={t('operations.supprimer_def_confirmer')} onPress={() => p.onEffacerCarte(c.supplierId)} />
                  <Btn kind="quiet" label={t('operations.supprimer_def_annuler')} onPress={() => p.onArmer(null)} />
                </View>
              ) : (
                <View style={{ alignItems: 'flex-start' }}>
                  <Btn kind="quiet" label={t('operations.carte_effacer')} onPress={() => p.onArmer(c.supplierId)} />
                </View>
              )}
              {p.echecEffacer?.id === c.supplierId && <Text style={ALERTE}>{t('operations.supprimer_def_echec')}</Text>}
              {p.perdue?.acte === 'effacer' && p.perdue.pour === c.supplierId && (p.perdue.etat === 'relecture' || p.perdue.etat === 'rien') && <PerdueDite etat={p.perdue.etat} />}
            </Panel>
          ))}
        </View>
      )}
    </>
  );
}

/**
 * F-42 — photographs an erase could not destroy (kept by the device, shared
 * with Produits' deletes): counted, with the one act that retries only them.
 * The count is the device's, not one supplier's: said on the list, and on a
 * cut supplier's page — the only page with an erase — never on a live one.
 */
function PhotosRestantes({ photosRestantes, photosEnCours, onReessayerPhotos }: ZoneFournisseursProps) {
  if (photosRestantes === 0) return null;
  return (
    <View style={{ gap: SP.x2, maxWidth: LAYOUT.maxReading }}>
      <Notice tone="warning">
        {photosRestantes === 1 ? t('photos.restantes_une') : t('photos.restantes_n').replace('{n}', String(photosRestantes))}
      </Notice>
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" icon="retry" label={t(photosEnCours ? 'photos.effacement_encours' : 'photos.reessayer')} onPress={onReessayerPhotos} />
      </View>
    </View>
  );
}

/** One supplier on the list: who, whether he can get in, and what waits on him. */
function RangeeFournisseur({ c, contacts, cartesLues, inacheve, onOuvrir }: { c: CodeRow; contacts: readonly SupplierContact[]; cartesLues: boolean; inacheve: Inacheve | undefined; onOuvrir: () => void }) {
  const ouvert = c.revokedAt === undefined;
  const attente = ouvertes(c);
  const carte = contacts.find((k) => k.supplierId === c.supplierId);
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button">
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <Text style={NOM} numberOfLines={1}>{nomDe(c.supplierId, contacts)}</Text>
          {sousNom(c.supplierId, contacts) !== undefined && <Meta>{c.supplierId}</Meta>}
          <Marques c={c} />
          <Text style={CORPS}>
            {ouvert
              ? t('operations.code_cree_le').replace('{d}', dateDite(c.mintedAt))
              : t('operations.code_coupe_le').replace('{d}', dateDite(c.revokedAt ?? ''))}
          </Text>
          {attente !== null && <Text style={ALERTE}>{attente}</Text>}
          {/* LIEU-BOUTIQUE-1 — which shops a rider could not find yet, seen without opening each one. */}
          {ouvert && (carte !== undefined || cartesLues) && carte?.lieu === undefined && <Meta>{t('lieu.a_ecrire')}</Meta>}
          {inacheve !== undefined && (
            <Text style={ALERTE}>{t(inacheve.acte === 'revoke' ? 'operations.produits_coupe_inacheve' : 'operations.produits_rendu_inacheve')}</Text>
          )}
        </Panel>
      )}
    </Pressable>
  );
}

/* ──────────────────── F-36 / F-89 — « Ajouter un fournisseur » ──────────────────── */

function PageAjout(p: ZoneFournisseursProps & { onRetour: () => void }) {
  return (
    <>
      <TeteDePage titre={t('fournisseurs.ajouter')} onRetour={p.onRetour} />
      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        <Field label={t('operations.code_saisie')} hint={t('operations.code_saisie_aide')} value={p.draft} onChangeText={p.onDraft} />
        {/* What the code he is about to give opens — said before the tap. */}
        <Text style={CORPS}>{t('fournisseurs.ajout_droits')}</Text>
        {p.ui.busy === 'mint' ? (
          <Meta>{t(p.perdue?.pour === null && p.perdue.etat === 'relecture' ? 'reponse.relecture' : 'operations.code_creation_encours')}</Meta>
        ) : p.ui.nouveau !== null ? (
          <Meta>{t('operations.code_noter_dabord')}</Meta>
        ) : p.ui.busy !== null || p.effacerEnCours !== null ? (
          // One act at a time: another one runs — said, never a dead tap.
          <Meta>{t('operations.code_voir_encours')}</Meta>
        ) : (
          <View style={{ alignItems: 'flex-start' }}>
            <Btn
              label={t('fournisseurs.creer_acces')}
              icon="check"
              onPress={() => {
                if (p.draft.trim() === '') return;
                p.onCreer();
              }}
            />
          </View>
        )}
        {p.mintPour === null && p.ui.echec === 'mint' && <Text style={ALERTE}>{t('operations.code_creation_echec')}</Text>}
        {p.mintPour === null && p.ui.echec === 'numero' && <Text style={ALERTE}>{t('operations.code_numero_refuse')}</Text>}
        {p.perdue?.pour === null && p.perdue.etat !== 'relecture' && <PerdueDite etat={p.perdue.etat} />}
      </Panel>
    </>
  );
}

/* ──────────────────── F-37 to F-41 — one supplier's own page ──────────────────── */

function PageFournisseur(p: ZoneFournisseursProps & { id: string; onRetour: () => void }) {
  const { id, ui, onRetour: retour } = p;
  /** Which act is asking before it acts: a new code kills the old one, a cut takes his products off sale. */
  const [question, setQuestion] = useState<null | 'couper' | 'changer'>(null);
  /** SECOND-TAP-1 — on a narrow phone « Oui » opens where the first tap was: it waits a moment, « Annuler » never does. */
  const vientDeSOuvrir = useGardeTape(question);
  // An act on the way, or a code on screen: no question — and no armed erase —
  // is left waiting under it.
  const armeIci = p.arme === id;
  useEffect(() => {
    if (ui.busy !== null || ui.nouveau !== null) {
      setQuestion(null);
      if (armeIci) p.onArmer(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.busy, ui.nouveau]);

  if (p.read.kind !== 'ok') {
    const vue = codesView(p.read);
    return (
      <>
        <TeteDePage titre={nomDe(id, p.contacts)} sous={sousNom(id, p.contacts)} onRetour={retour} />
        {vue?.kind === 'failed' ? (
          <View style={{ gap: SP.x2, maxWidth: LAYOUT.maxReading }}>
            <Notice tone="warning">{t(vue.message)}</Notice>
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={p.onRetry} />
            </View>
          </View>
        ) : vue?.kind === 'loading' ? <Meta>{t(vue.message)}</Meta> : null}
        {/* REPONSE-PERDUE — the read again failed: what that leaves unknown about his act. */}
        {p.perdue?.pour === id && p.perdue.etat === 'inconnu' && <PerdueDite etat="inconnu" />}
      </>
    );
  }
  const c = p.read.codes.find((r) => r.supplierId === id);
  if (c === undefined) {
    return (
      <>
        <TeteDePage titre={nomDe(id, p.contacts)} sous={sousNom(id, p.contacts)} onRetour={retour} />
        <Notice tone="info">{t('fournisseurs.introuvable')}</Notice>
      </>
    );
  }

  const ouvert = c.revokedAt === undefined;
  const attente = ouvertes(c);
  const inacheve = inacheveDe(p.inacheves, id);
  const carteDuLieu = p.contacts.find((k) => k.supplierId === id);
  const occupe = ui.busy !== null || p.effacerEnCours !== null;
  const codeEnMain = ui.nouveau !== null;

  /** What the acts area says while it cannot act — in words, never a dead tap. */
  let attendre: string | null = null;
  if (p.perdue?.pour === id && p.perdue.acte === 'code' && p.perdue.etat === 'relecture') attendre = t('reponse.relecture');
  else if (ui.busy === `revoke:${id}`) attendre = t('operations.code_coupure_encours');
  else if (ui.busy === `reveal:${id}`) attendre = t('operations.code_voir_encours');
  else if (ui.busy === 'mint') attendre = t('operations.code_creation_encours');
  else if (codeEnMain) attendre = t('operations.code_noter_dabord');
  // One act at a time: while « Terminer » or an erase runs, the acts wait and say so.
  else if (occupe) attendre = t('operations.code_voir_encours');

  let actes: ReactNode;
  if (attendre !== null) {
    actes = <Meta>{attendre}</Meta>;
  } else if (!ouvert) {
    // THE WAY BACK, one tap: minting lifts the cut and restores exactly the products it retired.
    actes = (
      <View style={{ alignItems: 'flex-start' }}>
        <Btn label={t('operations.code_redonner')} icon="retry" onPress={() => p.onRedonner(id)} />
      </View>
    );
  } else if (question === 'changer') {
    actes = (
      <View style={{ gap: SP.x2 }}>
        <Text style={CORPS}>{t('fournisseurs.changer_question')}</Text>
        <View style={ACTES}>
          <Btn kind="danger" label={t('fournisseurs.changer_oui')} disabled={vientDeSOuvrir} onPress={() => { setQuestion(null); p.onRedonner(id); }} />
          <Btn kind="quiet" label={t('coursiers.retrait_annuler')} onPress={() => setQuestion(null)} />
        </View>
      </View>
    );
  } else if (question === 'couper') {
    actes = (
      <View style={{ gap: SP.x2 }}>
        <Text style={CORPS}>{t('fournisseurs.couper_question')}</Text>
        {/* CAUSE AND EFFECT BEFORE THE TAP: his products leave the sale, and come back with a new code. */}
        <Notice tone="warning">{t('operations.code_couper_effet')}</Notice>
        {attente !== null && <Text style={ALERTE}>{attente}</Text>}
        <View style={ACTES}>
          <Btn kind="danger" label={t('fournisseurs.couper_oui')} disabled={vientDeSOuvrir} onPress={() => { setQuestion(null); p.onCouper(id); }} />
          <Btn kind="quiet" label={t('coursiers.retrait_annuler')} onPress={() => setQuestion(null)} />
        </View>
      </View>
    );
  } else {
    actes = (
      <View style={ACTES}>
        {/* CODE-REVU: see again a code already given — only codes the book can show back. */}
        {c.revelable ? <Btn kind="secondary" label={t('operations.code_voir')} onPress={() => p.onVoir(id)} /> : null}
        <Btn kind="secondary" label={t('operations.code_changer')} onPress={() => setQuestion('changer')} />
        <Btn kind="quiet" label={t('operations.code_couper')} onPress={() => setQuestion('couper')} />
      </View>
    );
  }

  return (
    <>
      <TeteDePage titre={nomDe(id, p.contacts)} sous={sousNom(id, p.contacts)} onRetour={retour} />
      {p.read.perimee === true && <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice>}

      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        <SectionTitle>{t('fournisseurs.acces')}</SectionTitle>
        <Marques c={c} />
        <Text style={CORPS}>
          {ouvert
            ? t('operations.code_cree_le').replace('{d}', dateDite(c.mintedAt))
            : t('operations.code_coupe_le').replace('{d}', dateDite(c.revokedAt ?? ''))}
        </Text>
        {/* CODE-REVU: a pre-ruling code SAYS why there is no « Voir le code ». */}
        {!c.revelable && ouvert && <Meta>{t('operations.code_anterieur')}</Meta>}
        {attente !== null && question !== 'couper' && <Text style={ALERTE}>{attente}</Text>}
        {actes}
        {ui.echec === `reveal:${id}` && <Text style={ALERTE}>{t('operations.code_voir_echec')}</Text>}
        {ui.echec === `anterieur:${id}` && <Meta>{t('operations.code_anterieur')}</Meta>}
        {p.mintPour === id && ui.echec === 'mint' && <Text style={ALERTE}>{t('operations.code_creation_echec')}</Text>}
        {p.mintPour === id && ui.echec === 'numero' && <Text style={ALERTE}>{t('operations.code_numero_refuse')}</Text>}
        {p.perdue?.pour === id && p.perdue.acte !== 'effacer' && p.perdue.acte !== 'carte' && p.perdue.etat !== 'relecture' && <PerdueDite etat={p.perdue.etat} />}
        {/* CATALOGUE-PAGES-1 — the door act stood, its product walk did not reach the end. */}
        {inacheve !== undefined && (
          <View style={{ gap: SP.x2 }}>
            <Text style={ALERTE}>{t(inacheve.acte === 'revoke' ? 'operations.produits_coupe_inacheve' : 'operations.produits_rendu_inacheve')}</Text>
            {ui.busy === `finir:${id}` ? (
              <Meta>{t('operations.produits_finir_encours')}</Meta>
            ) : !codeEnMain && !occupe ? (
              <View style={{ alignItems: 'flex-start' }}>
                <Btn kind="secondary" label={t('operations.produits_finir')} onPress={() => p.onFinir(id)} />
              </View>
            ) : null}
          </View>
        )}
      </Panel>

      {!ouvert && <PhotosRestantes {...p} />}

      <CarteContact id={id} contacts={p.contacts} perdue={p.perdue?.acte === 'carte' && p.perdue.pour === id ? p.perdue.etat : null} onEnregistrer={p.onEnregistrerCarte} />

      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        <SectionTitle>{t('lieu.titre')}</SectionTitle>
        {carteDuLieu !== undefined ? (
          p.lieu(carteDuLieu)
        ) : p.cartesLues ? (
          <Meta>{t('lieu.sans_fiche_ici')}</Meta>
        ) : (
          <>
            <Notice tone="warning">{t('lieu.pas_lu')}</Notice>
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={p.onRetry} />
            </View>
          </>
        )}
      </Panel>

      {/* PURGE-FOURNISSEUR — THE ONE-WAY DOOR, only for a supplier already cut
          off, and it never fires on its first press: armed, it says what goes
          and what stands in the way, with the way out beside it. */}
      {!ouvert && (
        <Panel style={{ gap: SP.x2, maxWidth: LAYOUT.maxReading }}>
          {p.effacerEnCours === id ? (
            <Meta>{t(p.perdue?.acte === 'effacer' && p.perdue.etat === 'relecture' ? 'reponse.relecture' : 'operations.produits_finir_encours')}</Meta>
          ) : !p.clePhotosPresente ? (
            <Meta>{t('operations.supprimer_def_cle_photos')}</Meta>
          ) : p.arme === id && !occupe && !codeEnMain ? (
            <>
              <Notice tone="warning">{t('operations.supprimer_def_avert')}</Notice>
              {attente !== null && <Text style={ALERTE}>{attente}</Text>}
              <View style={ACTES}>
                <Btn kind="danger" label={t('operations.supprimer_def_confirmer')} onPress={() => p.onEffacer(id)} />
                <Btn kind="quiet" label={t('operations.supprimer_def_annuler')} onPress={() => p.onArmer(null)} />
              </View>
            </>
          ) : (
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="quiet" label={t('operations.supprimer_def')} onPress={() => p.onArmer(id)} disabled={occupe || codeEnMain} />
            </View>
          )}
          {p.echecEffacer?.id === id && (
            <Text style={ALERTE}>
              {t(
                p.echecEffacer.raison === 'commandes'
                  ? 'operations.supprimer_def_commandes'
                  : p.echecEffacer.raison === 'paiement'
                    ? 'operations.supprimer_def_paiement'
                    : p.echecEffacer.raison === 'partiel'
                      ? 'operations.supprimer_def_partiel'
                      : p.echecEffacer.raison === 'inacheve'
                        ? 'operations.supprimer_def_inacheve'
                        : 'operations.supprimer_def_echec',
              )}
            </Text>
          )}
          {p.perdue?.acte === 'effacer' && p.perdue.pour === id && (p.perdue.etat === 'rien' || p.perdue.etat === 'inconnu') && <PerdueDite etat={p.perdue.etat} />}
        </Panel>
      )}
    </>
  );
}

/**
 * F-38 — HIS CARD FOR THIS SUPPLIER: the name he gave and the number he calls,
 * through the same port and in the same words as the card on an order's page.
 * What he typed stays in the boxes when the book refuses it.
 */
function CarteContact({ id, contacts, perdue, onEnregistrer }: {
  id: string;
  contacts: readonly SupplierContact[];
  /** REPONSE-PERDUE — its last save got no answer: the cards being read again, then what they hold. */
  perdue: Perdue['etat'] | null;
  onEnregistrer: ZoneFournisseursProps['onEnregistrerCarte'];
}) {
  const carte = contacts.find((c) => c.supplierId === id);
  const [nom, setNom] = useState(carte?.name ?? '');
  const [tel, setTel] = useState(carte?.phone ?? '');
  const [etat, setEtat] = useState<null | 'envoi' | 'ok' | 'echec' | 'malformee'>(null);
  return (
    <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
      <SectionTitle>{t('fournisseurs.coordonnees')}</SectionTitle>
      <Field label={t('commandes.carte_nom')} value={nom} onChangeText={(v) => { setNom(v); setEtat(null); }} />
      <Field label={t('commandes.carte_tel')} value={tel} onChangeText={(v) => { setTel(v); setEtat(null); }} />
      {etat === 'envoi' ? (
        <Meta>{t(perdue === 'relecture' ? 'reponse.relecture' : 'operations.produits_finir_encours')}</Meta>
      ) : (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn
            kind="secondary"
            label={t('commandes.carte_enregistrer')}
            onPress={() => {
              if (nom.trim() === '') return;
              setEtat('envoi');
              // A refused key went to the key door, a lost answer says what the read again found: nothing of its own.
              void onEnregistrer({ supplierId: id, name: nom.trim(), phone: tel.trim() }).then((r) => setEtat(r === 'cle' || r === 'relue' ? null : r));
            }}
          />
        </View>
      )}
      {etat === 'ok' && <Notice tone="success" check>{t('fournisseurs.carte_ok')}</Notice>}
      {etat === 'echec' && <Text style={ALERTE}>{t('commandes.carte_echec')}</Text>}
      {etat === 'malformee' && <Text style={ALERTE}>{t('commandes.carte_malformee')}</Text>}
      {perdue !== null && perdue !== 'relecture' && <PerdueDite etat={perdue} />}
    </Panel>
  );
}
