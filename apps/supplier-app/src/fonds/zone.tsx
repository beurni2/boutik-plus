import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Field, Ligne, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { Choix, ChoixListe } from '../v2/formulaire-r2';
import { useCouche } from '../ui/retour-web';
import { ordreLectures } from '../ui/ordre-lectures';
import { formatF } from '../v2/money';
import { TeteDePage } from '../operations/fournisseurs';
import {
  clearStoredCleFonds,
  readStoredCleFonds,
  resolveFondsService,
  storeCleFonds,
  type ActeFondsResult,
  type FauteFonds,
  type FondsServicePort,
  type LectureFonds,
  type LivreFonds,
  type ReclamationRow,
} from './service';
import {
  etatPillule,
  fondsPillule,
  fondsVue,
  remboursementCarte,
  type FondsRead,
  type LectureRemboursements,
  type RemboursementCarte,
} from './view';
import { montantEntier } from './service';
import { mintCommandId } from '../offline/commandId';
import { readStoredCleC, resolveDispatchService } from '../operations/dispatch-service';
import { dateDite } from '../ui/dates';

/**
 * FONDS-CONSOLE-B+ — the « Fonds » room of the founder's console (founder
 * order 2026-08-06: the fund desk lives HERE, redesigned — no separate URL).
 * BOUTIK-R2 phase 5a (pack F-65 to F-70): the last declaration and the claims
 * on the first page; declaring, opening a claim and each claim on pages of
 * their own, « Retour » to the list.
 *
 * THE 5-SECOND TEST for its owner: one question answered first — « le fonds
 * peut-il couvrir ce qui est engagé ? » The buyer-first law renders before any
 * figure, always. Declared amounts are DECLARED: recording one moves no money
 * at any bank, and recording a claim as settled pays no one — the payment was
 * made outside, and its reference is what is kept.
 *
 * The pure decisions live in ./view.ts; the impure substance (service, reads,
 * retries, the key) lives here; every state is designed and TRUE — loading,
 * not-configured, key-refused, unreachable with retry, and the honest empty.
 */

const TITRE = ty(TY.bodyStrong, R.ink);
const CORPS = ty(TY.dense, R.ink);
const TON = { ok: 'success', attente: 'warning', pause: 'neutral', alerte: 'danger' } as const;

export const RAISON_MESSAGE: Record<Exclude<ActeFondsResult, { ok: true }>['reason'], string> = {
  bad_key: 'fonds.cle_refusee',
  duplicate: 'fonds.deja_ouverte',
  not_forward: 'fonds.pas_en_arriere',
  settlement_ref_required: 'fonds.ref_requise',
  close_reason_required: 'fonds.motif_requis',
  sera_routing: 'fonds.faute_sera_note',
  invalid: 'fonds.champ_manquant',
  zero_amount: 'fonds.montant_zero',
  unreachable: 'fonds.injoignable',
};

const FAUTES_OUVERTURE: ReadonlyArray<{ faute: FauteFonds; labelKey: string }> = [
  { faute: 'seller', labelKey: 'fonds.faute_vendeur' },
  { faute: 'buyer', labelKey: 'fonds.faute_cliente' },
  { faute: 'payment_provider', labelKey: 'fonds.faute_operateur' },
  { faute: 'platform_system', labelKey: 'fonds.faute_plateforme' },
  { faute: 'unresolved', labelKey: 'fonds.faute_a_classer' },
];
const nomFaute = (f: FauteFonds): string => t(FAUTES_OUVERTURE.find((x) => x.faute === f)?.labelKey ?? 'fonds.faute_a_classer');

/** Which page of the room is open: the list, or one step down from it. */
type PageFonds = null | { kind: 'declarer' } | { kind: 'ouvrir' } | { kind: 'reclamation'; orderId: string };

/** What he typed on the declaration page: kept across « Retour », with the
 *  command's id minted at first open — any retry replays the SAME command, so
 *  the book appends once; both reset only after a success. ACTE-NOUVEAU —
 *  `envoye` is the form that id was sent with: the book replays an id it has
 *  seen as its first act, so a form changed since goes with a new id. */
interface BrouillonDeclaration { solde: string; capital: string; commandId: string; envoye?: { soldeFcfa: number; capitalFcfa: number | undefined } }
interface BrouillonReclamation { commande: string; montant: string; motif: string; faute: FauteFonds; preuve: string }
const DECLARATION_VIDE: BrouillonDeclaration = { solde: '', capital: '', commandId: '' };
const RECLAMATION_VIDE: BrouillonReclamation = { commande: '', montant: '', motif: '', faute: 'seller', preuve: '' };

export function SZoneFonds() {
  const service = useMemo<FondsServicePort | null>(() => resolveFondsService(), []);
  const [cle, setCle] = useState<string | null>(() => readStoredCleFonds());
  if (service === null) {
    return (
      <View style={{ marginTop: SP.x4 }}>
        <Notice tone="info">{t('fonds.non_configure')}</Notice>
      </View>
    );
  }
  if (cle === null) {
    return <PorteFonds onOuverte={(k) => { storeCleFonds(k); setCle(k); }} />;
  }
  return (
    <LivreFondsZone
      service={service}
      cle={cle}
      onCleRefusee={() => {
        if (readStoredCleFonds() === cle) clearStoredCleFonds();
        setCle(null);
      }}
    />
  );
}

/** The fund's own door — its key is the founder's alone, distinct from every other. */
function PorteFonds({ onOuverte }: { onOuverte: (cle: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <Panel style={{ marginTop: SP.x4, gap: SP.x3 }}>
      <Text style={TITRE}>{t('fonds.cle_libelle')}</Text>
      <Text style={CORPS}>{t('fonds.cle_explication')}</Text>
      <Field label={t('fonds.cle_libelle')} value={draft} onChangeText={setDraft} secret />
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn
          label={t('fonds.cle_ouvrir')}
          icon="check"
          onPress={() => {
            if (draft.trim() !== '') onOuverte(draft.trim());
          }}
        />
      </View>
      <Meta>{t('fonds.cle_reste_ici')}</Meta>
    </Panel>
  );
}

function LivreFondsZone({ service, cle, onCleRefusee }: {
  service: FondsServicePort;
  cle: string;
  onCleRefusee: () => void;
}) {
  const [read, setRead] = useState<FondsRead>({ kind: 'loading' });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remb, setRemb] = useState<LectureRemboursements>({ kind: 'inutile' });
  const [page, setPage] = useState<PageFonds>(null);
  const [declaration, setDeclaration] = useState<BrouillonDeclaration>(DECLARATION_VIDE);
  const [reclamation, setReclamation] = useState<BrouillonReclamation>(RECLAMATION_VIDE);
  // A ref, not state: two taps before the screen redraws both see it.
  const pageEnCours = useRef(false);
  const [ordre] = useState(ordreLectures);
  /** The book as last read: an act whose answer was lost decides from it once it was read since. */
  const lu = useRef<LivreFonds | null>(null);

  // A page of the room is a layer: the browser's Back closes it first.
  useCouche(
    page === null ? null : page.kind === 'reclamation' ? `fonds:reclamation:${page.orderId}` : `fonds:${page.kind}`,
    () => ouvrirPage(null),
  );
  function ouvrirPage(p: PageFonds): void {
    // What an act answered belongs to the page it was made on.
    setFeedback(null);
    setPage(p);
  }

  /** The buyers' refunds, from the ONE key-C read the console already makes
   *  (the Commandes tab's): asked once per view, only for a seller-fault
   *  claim in the book. A refused key C is said as « not read » — this desk
   *  never clears or rewrites it. */
  async function lireRemboursements(): Promise<void> {
    const cleC = readStoredCleC();
    const dispatch = cleC === null ? null : resolveDispatchService();
    if (cleC === null || dispatch === null) {
      setRemb({ kind: 'sans_cle' });
      return;
    }
    setRemb({ kind: 'lecture' });
    const l = await dispatch.listLivraisons(cleC);
    setRemb(l.ok ? { kind: 'lu', rows: new Map(l.rows.map((r) => [r.orderId, r] as const)), illisibles: l.illisibles } : { kind: 'illisible' });
  }

  async function charger(): Promise<void> {
    setRead((prev) => (prev.kind === 'lecture' && prev.lecture.ok ? prev : { kind: 'loading' }));
    const n = ordre.demander();
    await montrer(n, await service.lire(cle));
  }

  /** What the book answered, shown — with the buyers' refunds beside it when a claim needs them.
   *  No answer takes nothing he was reading away, unless he has acted since. */
  async function montrer(n: number, lecture: LectureFonds): Promise<void> {
    const sort = ordre.arrive(n, lecture.ok);
    if (sort === 'ignorer') return;
    if (sort === 'garder' && !lecture.ok && lecture.reason !== 'bad_key') {
      setRead((prev) => (prev.kind === 'lecture' ? { ...prev, perimee: true } : prev));
      return;
    }
    setRead({ kind: 'lecture', lecture });
    if (lecture.ok) {
      lu.current = lecture.livre;
      // The book has answered: what was said of its silence goes.
      setFeedback((f) => (f === 'reponse.inconnu' || f === 'fonds.injoignable' ? null : f));
    }
    if (lecture.ok && lecture.livre.reclamations.some((r) => r.clienteDabord)) await lireRemboursements();
    else setRemb({ kind: 'inutile' });
  }

  /** The next older page of closed claims, added once each below the others.
   *  A page that fails keeps what is shown, and the way to try again. */
  async function lirePlusAnciennes(avant: number): Promise<void> {
    if (pageEnCours.current) return;
    pageEnCours.current = true;
    const lue = await service.lirePlusAnciennes(cle, avant);
    pageEnCours.current = false;
    if (!lue.ok) {
      if (lue.reason === 'bad_key') onCleRefusee();
      else setFeedback('fonds.injoignable');
      return;
    }
    setFeedback(null);
    setRead((prev) => {
      // A page is added only where it was asked for: after a reload it is not
      // the next one any more, and would leave a gap.
      if (prev.kind !== 'lecture' || !prev.lecture.ok || prev.lecture.livre.plusAnciennes !== avant) return prev;
      const livre = prev.lecture.livre;
      const deja = new Set(livre.reclamations.map((r) => r.orderId));
      return {
        ...prev,
        lecture: {
          ok: true,
          livre: {
            ...livre,
            reclamations: [...livre.reclamations, ...lue.reclamations.filter((r) => !deja.has(r.orderId))],
            nonReconnues: livre.nonReconnues + lue.nonReconnues,
            plusAnciennes: lue.plusAnciennes,
          },
        },
      };
    });
    if (remb.kind === 'inutile' && lue.reclamations.some((r) => r.clienteDabord)) await lireRemboursements();
  }
  useEffect(() => {
    void charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const vue = fondsVue(read);
  useEffect(() => {
    if (vue.kind === 'bad_key') onCleRefusee();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vue.kind]);

  /** REPONSE-PERDUE — what an act whose answer was lost was about (the claim's
   *  order, or the declaration), until the book has been read and said it. */
  const perdu = useRef<string | null>(null);

  /** Returns true iff the act landed — a page closes and its typing clears ONLY
   *  then, so a failure keeps what he typed and its commandId for an
   *  idempotent retry (verifier round 1, note 2).
   *  REPONSE-PERDUE — a lost answer is never said as a failure: the book is
   *  read again first, and `issue` says what it holds of this act. */
  async function agir(acte: Promise<ActeFondsResult>, sujet: string, issue: (livre: LivreFonds) => string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setFeedback(null);
    const r = await acte;
    // After a lost answer, « already there » or « not forward » may be the
    // book holding that first act: it is read again, never taken at its word.
    const relire = !r.ok && (r.reason === 'unreachable' || ((r.reason === 'duplicate' || r.reason === 'not_forward') && perdu.current === sujet));
    if (!relire) setBusy(false);
    if (r.ok) {
      perdu.current = null;
      ordre.acte();
      await charger();
      return true;
    }
    if (r.reason === 'bad_key') {
      onCleRefusee();
      return false;
    }
    if (!relire) {
      setFeedback(RAISON_MESSAGE[r.reason]);
      return false;
    }
    perdu.current = sujet;
    setFeedback('reponse.relecture');
    ordre.acte();
    const n = ordre.demander();
    const lecture = await service.lire(cle);
    if (lecture.ok) await montrer(n, lecture);
    // The book on screen says it, were it one he asked for meanwhile.
    const livre = ordre.tient() ? lu.current : null;
    if (livre === null) {
      setBusy(false);
      if (!lecture.ok && lecture.reason === 'bad_key') onCleRefusee();
      else setFeedback('reponse.inconnu');
      return false;
    }
    const dit = issue(livre);
    perdu.current = null;
    setBusy(false);
    setFeedback(dit);
    return dit === 'reponse.passe';
  }

  // A claim the book no longer holds (a reload after a page of older claims
  // was dropped) has no page to stay on.
  const livre = vue.kind === 'livre' ? vue.livre : null;
  const ouverte = page?.kind === 'reclamation' && livre !== null ? livre.reclamations.find((r) => r.orderId === page.orderId) : undefined;
  useEffect(() => {
    if (page?.kind === 'reclamation' && livre !== null && ouverte === undefined) setPage(null);
  }, [page, livre, ouverte]);

  if (vue.kind === 'loading') {
    return (
      <View style={{ marginTop: SP.x4 }}>
        <Meta>{t('fonds.lecture')}</Meta>
      </View>
    );
  }
  if (vue.kind === 'bad_key') return null; // the effect above re-opens the door
  if (vue.kind === 'not_configured' || vue.kind === 'failed') {
    return (
      <View style={{ marginTop: SP.x4, gap: SP.x3, alignItems: 'flex-start' }}>
        <Notice tone={vue.kind === 'failed' ? 'warning' : 'info'}>{t(vue.message)}</Notice>
        {vue.kind === 'failed' && <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={() => void charger()} />}
      </View>
    );
  }

  const retour = (): void => ouvrirPage(null);
  const ancien = read.kind === 'lecture' && read.perimee === true ? <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice> : null;
  /** What the last act answered: a refusal, or what the book read again holds. */
  const refus =
    feedback === null ? null
    : feedback === 'reponse.passe' ? <Notice tone="success" check>{t(feedback)}</Notice>
    : feedback === 'reponse.relecture' ? <Meta>{t(feedback)}</Meta>
    : <Notice tone="warning">{t(feedback)}</Notice>;

  if (page?.kind === 'declarer') {
    return (
      <PageDeclarer
        brouillon={declaration}
        onBrouillon={setDeclaration}
        busy={busy}
        refus={refus}
        onRetour={retour}
        onDeclarer={(soldeFcfa, capitalFcfa) => {
          // ACTE-NOUVEAU — the same form sent again keeps its id (the book
          // appends it once); a form changed since it was sent is a new act.
          const envoye = declaration.envoye;
          const commandId = envoye === undefined || (envoye.soldeFcfa === soldeFcfa && envoye.capitalFcfa === capitalFcfa) ? declaration.commandId : mintCommandId();
          setDeclaration((d) => ({ ...d, commandId, envoye: { soldeFcfa, capitalFcfa } }));
          const avant = vue.livre.figures.declareLe;
          void agir(
            service.declarer(cle, { soldeFcfa, ...(capitalFcfa !== undefined ? { capitalFcfa } : {}), commandId }),
            'declaration',
            // His is the declaration newer than the one he saw, at his figure.
            (l) => (l.figures.declareLe !== avant && l.figures.soldeFcfa === soldeFcfa ? 'reponse.passe' : 'reponse.rien'),
          ).then((ok) => {
            if (!ok) return;
            setDeclaration(DECLARATION_VIDE);
            setPage(null);
          });
        }}
      />
    );
  }
  if (page?.kind === 'ouvrir') {
    return (
      <PageOuvrir
        brouillon={reclamation}
        onBrouillon={setReclamation}
        busy={busy}
        refus={refus}
        onRetour={retour}
        onOuvrir={(input) => {
          void agir(service.ouvrir(cle, input), input.orderId, (l) => {
            const c = l.reclamations.find((r) => r.orderId === input.orderId);
            if (c === undefined) return 'reponse.rien';
            // The book keeps the first claim of an order: his only if it holds what he sent.
            return c.motif === input.motif && c.faute === input.faute && c.montantFcfa === input.montantFcfa && c.preuve === input.preuve
              ? 'reponse.passe'
              : 'fonds.deja_ouverte';
          }).then((ok) => {
            if (!ok) return;
            setReclamation(RECLAMATION_VIDE);
            // The book answered: the new claim's own page (pack F-68 → F-69).
            setPage({ kind: 'reclamation', orderId: input.orderId });
          });
        }}
      />
    );
  }
  if (page?.kind === 'reclamation' && ouverte !== undefined) {
    return (
      <PageReclamation
        row={ouverte}
        remboursement={ouverte.clienteDabord ? remboursementCarte(ouverte.orderId, remb) : null}
        busy={busy}
        ancien={ancien}
        refus={refus}
        onRetour={retour}
        onAvancer={(vers, detail) =>
          agir(service.avancer(cle, ouverte.orderId, vers, detail), ouverte.orderId, (l) => {
            const c = l.reclamations.find((r) => r.orderId === ouverte.orderId);
            if (c?.etat === vers && (vers !== 'resolved' || c.reglementRef === detail) && (vers !== 'closed_no_payout' || c.motifClassement === detail)) return 'reponse.passe';
            return c?.etat === ouverte.etat ? 'reponse.rien' : 'fonds.pas_en_arriere';
          })
        }
      />
    );
  }

  const { figures } = vue.livre;
  const pilluleFonds = fondsPillule(figures.etatFonds);
  const ouvertes = vue.livre.reclamations.filter((r) => r.etat === 'opened').length;
  const enExamen = vue.livre.reclamations.filter((r) => r.etat === 'under_review').length;

  return (
    <View style={{ marginTop: SP.x4, gap: SP.x3 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn kind="quiet" icon="retry" label={t('operations.actualiser')} onPress={() => void charger()} />
      </View>
      {ancien}

      {/* THE LAW FIRST — before any figure, always (B+I-13). */}
      <Notice tone="success">{t('fonds.loi_cliente')}</Notice>
      {vue.livre.nonReconnues > 0 && <Notice tone="warning">{t('fonds.lignes_non_reconnues')}</Notice>}

      {/* ═══ F-65 — the last declaration: when, how much, what is engaged ═══ */}
      <Panel style={{ gap: SP.x2 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: SP.x2 }}>
          <SectionTitle>{t('fonds.derniere_declaration')}</SectionTitle>
          <Chip tone={TON[pilluleFonds.tone]} label={t(pilluleFonds.labelKey)} />
        </View>
        <View>
          <Ligne label={t('fonds.declare_le')} valeur={figures.declareLe === null ? t('fonds.pas_declare') : dateDite(figures.declareLe)} />
          <Ligne label={t('fonds.solde_declare')} valeur={figures.soldeFcfa === null ? t('fonds.pas_declare') : formatF(figures.soldeFcfa)} fort />
          <Ligne label={t('fonds.engages')} valeur={formatF(figures.engagesFcfa)} />
          <Ligne label={t('fonds.reste')} valeur={figures.resteFcfa === null ? t('fonds.pas_declare') : formatF(figures.resteFcfa)} />
        </View>
        <Meta>{t('fonds.aucun_mouvement')}</Meta>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            kind="secondary"
            label={t('fonds.declarer')}
            onPress={() => {
              if (declaration.commandId === '') setDeclaration((d) => ({ ...d, commandId: mintCommandId() }));
              ouvrirPage({ kind: 'declarer' });
            }}
          />
        </View>
      </Panel>

      {refus}

      {/* ═══ F-67 — the claims: one row each, grouped by fault; each opens its page ═══ */}
      <View style={{ marginTop: SP.x3, gap: SP.x1 }}>
        <SectionTitle>{t('fonds.reclamations_titre')}</SectionTitle>
        <Meta>{t('fonds.reclamations_sens')}</Meta>
        {/* Lines it could not read may be open claims: the count is a floor, said as one. */}
        <Meta strong>
          {t(vue.livre.nonReconnues > 0 ? 'fonds.compte_incomplet' : 'fonds.compte').replace('{o}', String(ouvertes)).replace('{e}', String(enExamen))}
        </Meta>
      </View>
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label={t('fonds.ouvrir_titre')} icon="plus" onPress={() => ouvrirPage({ kind: 'ouvrir' })} />
      </View>
      {vue.vide ? (
        <Notice tone="info">{t('fonds.aucune_reclamation')}</Notice>
      ) : (
        vue.groupes.map((g) => (
          <View key={g.faute} style={{ gap: SP.x2 }}>
            <Meta strong>{t(g.titreKey)}</Meta>
            {g.rows.map((r) => (
              <RangeeReclamation key={r.orderId} row={r} onOuvrir={() => ouvrirPage({ kind: 'reclamation', orderId: r.orderId })} />
            ))}
          </View>
        ))
      )}
      {vue.livre.plusAnciennes !== null && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            kind="secondary"
            label={t('fonds.plus_anciennes')}
            onPress={() => {
              if (vue.livre.plusAnciennes !== null) void lirePlusAnciennes(vue.livre.plusAnciennes);
            }}
          />
        </View>
      )}

      <View style={{ marginTop: SP.x4, alignSelf: 'flex-start' }}>
        <Btn kind="quiet" label={t('console.oublier_cle')} onPress={onCleRefusee} />
      </View>
    </View>
  );
}

/** F-67 — one claim in the list: which order, how much, where it stands, what happened. */
function RangeeReclamation({ row, onOuvrir }: { row: ReclamationRow; onOuvrir: () => void }) {
  const pill = etatPillule(row.etat);
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button" accessibilityLabel={`${row.orderId} · ${t(pill.labelKey)}`}>
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SP.x3 }}>
            <Text style={[TITRE, { flexShrink: 1 }]} numberOfLines={1}>{row.orderId}</Text>
            <Text style={TITRE}>{formatF(row.montantFcfa)}</Text>
          </View>
          <Chip tone={TON[pill.tone]} label={t(pill.labelKey)} />
          <Text style={CORPS} numberOfLines={2}>{row.motif}</Text>
        </Panel>
      )}
    </Pressable>
  );
}

/** The buyer's refund, as Shop+ judges it, in the Commandes tab's own words —
 *  or why it could not be read. */
function RemboursementShop({ carte }: { carte: RemboursementCarte }) {
  if (carte.kind === 'phrase') {
    return (
      <>
        <Text style={CORPS}>{t(carte.phraseKey)}</Text>
        {carte.illisibles !== undefined && (
          <Text style={CORPS}>
            {carte.illisibles === 1 ? t('listes.illisibles_une') : t('listes.illisibles_n').replace('{n}', String(carte.illisibles))}
          </Text>
        )}
      </>
    );
  }
  return (
    <View style={{ gap: SP.x1 }}>
      <Meta strong>{t('fonds.remb_selon_shop')}</Meta>
      <Chip tone={TON[carte.ton]} label={t(carte.labelKey)} />
      {carte.raisonKey !== null && <Text style={CORPS}>{t(carte.raisonKey)}</Text>}
    </View>
  );
}

/**
 * F-69 / F-70 — ONE CLAIM ON ITS OWN PAGE: the claim, its proof, where it
 * stands, the buyer's refund beside a seller-fault claim, then the one next
 * step the book allows. Recording « réglée » keeps the reference of a payment
 * already made outside; it pays no one.
 */
function PageReclamation({ row, remboursement, busy, ancien, refus, onRetour, onAvancer }: {
  row: ReclamationRow;
  remboursement: RemboursementCarte | null;
  busy: boolean;
  /** The claim as the book said it before a reading that did not come. */
  ancien: ReactNode;
  refus: ReactNode;
  onRetour: () => void;
  onAvancer: (vers: 'under_review' | 'resolved' | 'closed_no_payout', detail?: string) => Promise<boolean>;
}) {
  const pill = etatPillule(row.etat);
  const [forme, setForme] = useState<null | 'regler' | 'classer'>(null);
  const [refDraft, setRefDraft] = useState('');
  const [motifDraft, setMotifDraft] = useState('');
  const avancer = (vers: 'under_review' | 'resolved' | 'closed_no_payout', detail?: string): void => {
    if (busy) return;
    void onAvancer(vers, detail).then((ok) => {
      if (ok) setForme(null);
    });
  };
  const enCours = row.etat === 'opened' || row.etat === 'under_review';
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <TeteDePage titre={row.orderId} sous={nomFaute(row.faute)} onRetour={onRetour} />
      {ancien}
      <Panel style={{ gap: SP.x2 }}>
        <Chip tone={TON[pill.tone]} label={t(pill.labelKey)} />
        <Ligne label={t('fonds.montant_libelle')} valeur={formatF(row.montantFcfa)} fort />
        <Ligne label={t('fonds.ouverte_le')} valeur={dateDite(row.ouverteLe)} />
        <Text style={CORPS}>{row.motif}</Text>
        <Meta>{`${t('fonds.preuve')} ${row.preuve}`}</Meta>
        {row.reglementRef !== undefined && <Text style={CORPS}>{`${t('fonds.reglee_ref')} ${row.reglementRef}`}</Text>}
        {row.motifClassement !== undefined && <Text style={CORPS}>{`${t('fonds.classee_motif')} ${row.motifClassement}`}</Text>}
      </Panel>

      {row.clienteDabord && (
        <Panel style={{ gap: SP.x2 }}>
          <Text style={TITRE}>{t('fonds.ne_rembourse_pas')}</Text>
          {remboursement !== null && <RemboursementShop carte={remboursement} />}
        </Panel>
      )}

      {refus}

      {row.etat === 'opened' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={t('fonds.passer_examen')} icon="check" disabled={busy} onPress={() => avancer('under_review')} />
        </View>
      )}
      {row.etat === 'under_review' && forme !== 'regler' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={t('fonds.marquer_reglee')} icon="check" disabled={busy} onPress={() => setForme('regler')} />
        </View>
      )}
      {row.etat === 'under_review' && forme === 'regler' && (
        <Panel style={{ gap: SP.x3 }}>
          <Field label={t('fonds.ref_paiement')} value={refDraft} onChangeText={setRefDraft} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
            <Btn
              label={t('fonds.confirmer_reglee')}
              icon="check"
              disabled={busy || refDraft.trim() === ''}
              onPress={() => avancer('resolved', refDraft.trim())}
            />
            <Btn kind="quiet" label={t('fonds.annuler')} disabled={busy} onPress={() => setForme(null)} />
          </View>
        </Panel>
      )}
      {enCours && forme !== 'classer' && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="secondary" label={t('fonds.classer')} disabled={busy} onPress={() => setForme('classer')} />
        </View>
      )}
      {enCours && forme === 'classer' && (
        <Panel style={{ gap: SP.x3 }}>
          <Field label={t('fonds.classer_pourquoi')} value={motifDraft} onChangeText={setMotifDraft} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
            <Btn
              kind="secondary"
              label={t('fonds.confirmer_classement')}
              icon="check"
              disabled={busy || motifDraft.trim() === ''}
              onPress={() => avancer('closed_no_payout', motifDraft.trim())}
            />
            <Btn kind="quiet" label={t('fonds.annuler')} disabled={busy} onPress={() => setForme(null)} />
          </View>
        </Panel>
      )}
    </View>
  );
}

/** F-66 — the declaration on a page of its own: the balance, the opening
 *  capital the first time, and the reminder that no money moves. */
function PageDeclarer({ brouillon, onBrouillon, busy, refus, onRetour, onDeclarer }: {
  brouillon: BrouillonDeclaration;
  onBrouillon: (b: BrouillonDeclaration) => void;
  busy: boolean;
  refus: ReactNode;
  onRetour: () => void;
  onDeclarer: (soldeFcfa: number, capitalFcfa: number | undefined) => void;
}) {
  const [invalide, setInvalide] = useState(false);
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <TeteDePage titre={t('fonds.declarer')} onRetour={onRetour} />
      <Panel style={{ gap: SP.x3 }}>
        <Field label={t('fonds.solde_libelle')} value={brouillon.solde} onChangeText={(v) => onBrouillon({ ...brouillon, solde: v })} chiffres />
        <Field label={t('fonds.capital_libelle')} value={brouillon.capital} onChangeText={(v) => onBrouillon({ ...brouillon, capital: v })} chiffres />
        <Meta>{t('fonds.aucun_mouvement')}</Meta>
        {invalide && <Notice tone="warning">{t('fonds.montant_invalide')}</Notice>}
        {refus}
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            label={t('fonds.enregistrer_solde')}
            icon="check"
            disabled={busy}
            onPress={() => {
              if (busy) return;
              const s = montantEntier(brouillon.solde);
              const cap = brouillon.capital.trim() === '' ? undefined : montantEntier(brouillon.capital);
              if (s === null || cap === null) {
                setInvalide(true);
                return;
              }
              setInvalide(false);
              onDeclarer(s, cap);
            }}
          />
        </View>
      </Panel>
    </View>
  );
}

/** F-68 — opening a claim on a page of its own: the order, the amount owed,
 *  what happened, who is at fault and the proof's reference. */
function PageOuvrir({ brouillon, onBrouillon, busy, refus, onRetour, onOuvrir }: {
  brouillon: BrouillonReclamation;
  onBrouillon: (b: BrouillonReclamation) => void;
  busy: boolean;
  refus: ReactNode;
  onRetour: () => void;
  onOuvrir: (input: { orderId: string; motif: string; faute: FauteFonds; montantFcfa: number; preuve: string }) => void;
}) {
  const [manque, setManque] = useState<string | null>(null);
  const b = brouillon;
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <TeteDePage titre={t('fonds.ouvrir_titre')} sous={t('fonds.ouvrir_sens')} onRetour={onRetour} />
      <Panel style={{ gap: SP.x3 }}>
        <Field label={t('fonds.commande_libelle')} value={b.commande} onChangeText={(v) => onBrouillon({ ...b, commande: v })} />
        <Field label={t('fonds.montant_libelle')} value={b.montant} onChangeText={(v) => onBrouillon({ ...b, montant: v })} chiffres />
        <Field label={t('fonds.motif_libelle')} value={b.motif} onChangeText={(v) => onBrouillon({ ...b, motif: v })} />
        <View style={{ gap: SP.x2 }}>
          <Text style={ty(TY.denseStrong, R.ink)}>{t('fonds.faute_libelle')}</Text>
          <ChoixListe>
            {FAUTES_OUVERTURE.map(({ faute: f, labelKey }) => (
              <Choix key={f} label={t(labelKey)} actif={b.faute === f} onPress={() => onBrouillon({ ...b, faute: f })} />
            ))}
          </ChoixListe>
          <Meta>{t('fonds.faute_sera_note')}</Meta>
        </View>
        <Field label={t('fonds.preuve_libelle')} value={b.preuve} onChangeText={(v) => onBrouillon({ ...b, preuve: v })} />
        {manque !== null && <Notice tone="warning">{t(manque)}</Notice>}
        {refus}
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn
            label={t('fonds.enregistrer_reclamation')}
            icon="check"
            disabled={busy}
            onPress={() => {
              if (busy) return;
              if (b.commande.trim() === '' || b.motif.trim() === '' || b.preuve.trim() === '') {
                setManque('fonds.champ_manquant');
                return;
              }
              const m = montantEntier(b.montant);
              if (m === null) {
                setManque('fonds.montant_invalide');
                return;
              }
              // A claim opens only for money owed: refused here, before the
              // append-only book, and said as what it is.
              if (m === 0) {
                setManque('fonds.montant_zero');
                return;
              }
              setManque(null);
              onOuvrir({ orderId: b.commande.trim(), motif: b.motif.trim(), faute: b.faute, montantFcfa: m, preuve: b.preuve.trim() });
            }}
          />
        </View>
      </Panel>
    </View>
  );
}
