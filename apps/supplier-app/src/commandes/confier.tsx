import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { Text, View } from 'react-native';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { t } from '../i18n';
import { Btn, Field, Notice, Panel } from '../ui/r2/kit';
import {
  readStoredCleCoursiers,
  storeCleCoursiers,
  clearStoredCleCoursiers,
  resolveCoursiersService,
} from '../coursiers/service';
import { mintCommandId } from '../offline/commandId';
import { CoursierAbsent, effacerRemise, livresEnAttente, phraseAbsentFait, phraseRefusRemise, phraseReprise } from '../coursiers/coursier-absent';
import { CartePin } from './carte-pin';
import { LieuBoutique, LieuDeLaCourse, type BoutiqueDeLaCourse } from './lieu-boutique';
import { telephonePourCourse } from './telephone';
import { reference } from './view';
import {
  resolveSeraDispatch,
  type BoardSera,
  type Ramassage,
  type SeraDispatchPort,
} from './sera-service';
import type { LivraisonRow } from '../operations/dispatch-service';
import type { PaidOrderRow } from '../operations/service';

/**
 * ═══ RB-2 — « CONFIER À UN COURSIER », the founder's dispatch act ═══
 *
 * The whole road on one card, honest at every step:
 *
 *   1. THE TASK. Séra fabricates nothing (his ruling, SE-LIVE-2c option 1):
 *      the founder relays what the BUYER gave — her confirmed pin, her
 *      quartier, her repère (typed, spoken, or the honest sentence about her
 *      point) ride the brief by themselves (CONFIER-AUTO, 2026-08-31); the
 *      zone is the only typed fallback left, for a contact with no quartier.
 *      CONFIER-ALLEGE (founder report 2026-08-08): directions and relay id
 *      are canon-optional and were pure friction here — the form stopped
 *      asking; the worker receives honest '' for both. Séra's admission gate
 *      still governs his own hand: unfunded or unprepared refuses WITH ITS
 *      REASON, said in plain French here, never flattened into « échec ».
 *   2. THE RIDER. Only riders Séra itself calls free (`assignable`) are
 *      offered — an off-shift or loaded rider is never a button.
 *   3. THE HANDOVER. On assign, the rider's own Séra app carries the course;
 *      this card says exactly that and stops. Custody is Séra's from here.
 *
 * The Séra key is the SAME one the « Coursiers » zone types — same slot,
 * typed once, cleared on refusal. The window offered is visible before the
 * tap: aujourd'hui, six heures — his act, stated, never hidden.
 */

// BOUTIK-R2 phase 3a — the pack's type roles.
const TITRE = ty(TY.section, R.ink);
const CORPS = ty(TY.dense, R.ink);
const PETIT = ty(TY.meta, R.muted);
const ROLE = ty(TY.denseStrong, R.ink);

const FENETRE_HEURES = 6;

/** VILLE (founder ruling 2026-08-09, « for the quartier section add the
 *  ouagadougou »): single-city operation — a quartier carries the city onto
 *  the rider's task line, unless it names it already. Revisit the constant
 *  when a second city opens. */
const avecLaVille = (quartier: string): string =>
  quartier === '' || /ouaga/i.test(quartier) ? quartier : `${quartier}, Ouagadougou`;

type Etape =
  | { kind: 'porte' }
  | { kind: 'chargement' }
  | { kind: 'echec' }
  | { kind: 'composer' }
  | { kind: 'choisir'; taskId: string; board: BoardSera }
  /** AUDIT-B+2 F-62 — a rider already carries it: said, with his name. */
  | { kind: 'deja'; nom: string }
  | { kind: 'confiee'; nom: string };

/**
 * REFUS-NOMMÉ (verifier BLOCKER, 2026-08-13) — the way out lives WITH the
 * refusal. The first fix pointed « order_already_has_task » at « Retirer cette
 * course » on the Coursiers tab; for a DELIVERED course that control does not
 * exist — the tab's list is built from board.queued (queued-only) +
 * board.assignments (live only), and a delivered course appears in neither.
 * So this card carries its own two-tap retire — the same destructive-act
 * grammar as the Coursiers zone (question → custody caveat → « Oui, retirer »
 * / « Annuler »), calling the same `/ops/order/retirer` door, which sweeps the
 * order's tasks whatever their state. On `retire` OR `inconnu` (idempotency is
 * by state — a re-run that finds nothing converges) he is told plainly — and
 * (AUDIT-B+2 F-63) told the cost: the door also sweeps Séra's payment and
 * readiness facts, which no producer sends again, so the order can no longer
 * be relayed from here and « Créer la course » leaves the fold.
 */
type Retrait =
  | { kind: 'aucun' }
  | { kind: 'propose' }
  | { kind: 'question' }
  | { kind: 'encours' }
  | { kind: 'retiree'; quoi: 'course' | 'article' | 'colis' };

/** PHOTO-AVANT-COURSE — the supplier's ready photo is still being read (the
 *  course waits for it), or it could not be read (read it again, or the course
 *  leaves without it by his own choice). Null: nothing to wait for. */
export type PhotoPret = { readonly etat: 'attente' } | { readonly etat: 'illisible'; readonly relire: () => void } | null;

/** The Séra key's door on an order's page: typed once, kept on this device. */
function PorteSera({ onCle }: { onCle: (cle: string) => void }) {
  const [saisie, setSaisie] = useState('');
  return (
    <View style={{ gap: SP.x2 }}>
      <Text style={CORPS}>{t('confier.cle_aide')}</Text>
      <Field label={t('coursiers.cle_placeholder')} value={saisie} onChangeText={setSaisie} secret />
      <Btn
        kind="secondary"
        label={t('commandes.cle_entrer')}
        onPress={() => {
          if (saisie.trim() === '') return void 0;
          storeCleCoursiers(saisie.trim());
          onCle(saisie.trim());
        }}
      />
    </View>
  );
}

/**
 * COURSE-REPRISE-1 — an order « En route » that Séra's board has no rider for:
 * the course left its rider elsewhere than on this console, and his order book
 * still holds the parcel as handed over, so the order could be given to nobody.
 * Its page says so, with the riders desk's own act. `orderId`: the parcel's
 * first order, as everywhere the act is offered. What the act said is handed
 * to the page, which outlives this part: the order leaves « En route ».
 */
export function SansCoursier({ orderId, onFait, onRien }: {
  orderId: string;
  onFait: (dit: string) => void;
  /** A rider has it after all: the page reads the board again. */
  onRien: () => void;
}) {
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());
  const [refusee, setRefusee] = useState(false);
  const [fini, setFini] = useState(false);
  const finir = (dit: string): void => {
    setFini(true);
    onFait(dit);
  };
  if (fini) return null;
  return (
    <Panel style={{ gap: SP.x2 }}>
      {refusee ? <Notice tone="warning">{t('coursiers.cle_refusee')}</Notice> : null}
      {cle === null ? (
        <PorteSera onCle={(k) => { setRefusee(false); setCle(k); }} />
      ) : (
        <CoursierAbsent
          sansCourse
          cle={cle}
          orderId={orderId}
          onFait={(ids) => finir(phraseReprise(ids.length === 0 ? [orderId] : ids))}
          onRien={onRien}
          onChangee={(raison, ids) => finir(phraseRefusRemise(raison, ids))}
          onCleRefusee={() => {
            // CLE-UNE-SEULE — a key typed in another room meanwhile is taken, never forgotten.
            if (readStoredCleCoursiers() === cle) clearStoredCleCoursiers();
            const k = readStoredCleCoursiers();
            setRefusee(k === null);
            setCle(k);
          }}
        />
      )}
    </Panel>
  );
}

export function ConfierCoursier({
  row,
  buyer,
  preuvePhotoRef = null,
  photoPret = null,
  articles = [],
  boutique = null,
  onConfiee,
}: {
  row: PaidOrderRow;
  buyer: LivraisonRow | null;
  /** COURSE-BRIEF — the supplier's readiness proof, travelling to the rider. */
  preuvePhotoRef?: string | null;
  photoPret?: PhotoPret;
  /** COLIS-FOURNISSEUR-1 — the names of the articles of this order's package. */
  articles?: readonly { orderId: string; libelle: string }[];
  /** LIEU-BOUTIQUE-1 — his card for the supplier, and the way to write the shop's place on it. */
  boutique?: BoutiqueDeLaCourse | null;
  onConfiee?: () => void;
}) {
  const service = useMemo(() => resolveSeraDispatch(), []);
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());
  const [etape, setEtape] = useState<Etape>(cle === null ? { kind: 'porte' } : { kind: 'chargement' });
  const [avis, setAvis] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (service === null) {
    return <Notice tone="info">{t('confier.pas_relie')}</Notice>;
  }
  return (
    <ConfierAvecService
      service={service}
      row={row}
      buyer={buyer}
      cle={cle}
      setCle={setCle}
      etape={etape}
      setEtape={setEtape}
      avis={avis}
      setAvis={setAvis}
      busy={busy}
      setBusy={setBusy}
      preuvePhotoRef={preuvePhotoRef}
      photoPret={photoPret}
      articles={articles}
      boutique={boutique}
      {...(onConfiee !== undefined ? { onConfiee } : {})}
    />
  );
}

function ConfierAvecService({
  service,
  row,
  buyer,
  cle,
  setCle,
  etape,
  setEtape,
  avis,
  setAvis,
  busy,
  setBusy,
  preuvePhotoRef,
  photoPret,
  articles,
  boutique,
  onConfiee,
}: {
  service: SeraDispatchPort;
  row: PaidOrderRow;
  buyer: LivraisonRow | null;
  /** COURSE-BRIEF — the readiness proof that travels with the relay. */
  preuvePhotoRef: string | null;
  photoPret: PhotoPret;
  articles: readonly { orderId: string; libelle: string }[];
  boutique: BoutiqueDeLaCourse | null;
  cle: string | null;
  setCle: (v: string | null) => void;
  etape: Etape;
  setEtape: (e: Etape) => void;
  avis: string | null;
  setAvis: Dispatch<SetStateAction<string | null>>;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onConfiee?: () => void;
}) {
  /**
   * ⚠ PRET-SECTIONS (founder order 2026-08-09) + CONFIER-AUTO (founder,
   * 2026-08-31: « remove the GPS section and the repere section there »):
   * what the buyer GAVE is read from the prop at render time — never copied
   * into state (the old one-shot seed captured null while her row was still
   * loading, and useState never re-seeds). The GPS and repère sections are
   * GONE from the fold entirely: her confirmed pin and her words ride the
   * brief on their own (see `composer`), with nothing for him to read back
   * or retype. The only typed fallback left is the zone, for an order whose
   * contact carries no quartier.
   */
  const [zoneSaisie, setZoneSaisie] = useState(row.zoneTo);
  /** REFUS-NOMMÉ — the retire road, offered ONLY on `order_already_has_task`. */
  const [retrait, setRetrait] = useState<Retrait>({ kind: 'aucun' });
  /** Slice 10 verifier — Séra retires ONE article of a package alone (COLIS-2):
   *  the words name the article, never « la course ». `entier` arms the whole
   *  bag, offered only after Séra refused the lone article by name. */
  const article = row.colis !== undefined && row.colis.orderIds.length > 1;
  const [entier, setEntier] = useState(false);
  /** « Le coursier ne revient pas » — Séra refused the assign because a rider
   *  checked the parcel at the stall and never sealed it: the line that says
   *  so and the way out (`verifiee`), then its « C'est fait » (`absentFait`). */
  const [verifiee, setVerifiee] = useState(false);
  const [absentFait, setAbsentFait] = useState<string | null>(null);
  /** His book's refusal by name, kept past the re-read that follows it. */
  const [absentRefus, setAbsentRefus] = useState<string | null>(null);
  const zoneDeLaCliente = avecLaVille(buyer?.contact?.quartier.trim() ?? '');
  const repereDeLaCliente = buyer?.contact?.repere.trim() ?? '';
  /** CONFIER-CARTE (founder 2026-08-31): her confirmed pin, SHOWN on a map
   *  before he relays — display-only; the same pin rides the brief by itself
   *  in `composer`, and this card changes nothing on that wire. */
  const pinDeLaCliente = buyer?.contact?.pin;
  const zone = zoneDeLaCliente !== '' ? zoneDeLaCliente : zoneSaisie;
  /** LIEU-BOUTIQUE-1 — his card for the supplier. The place on it is shown on
   *  this page exactly as it leaves. */
  const carte = boutique?.carte ?? null;
  const ramassage: Ramassage | undefined =
    carte?.lieu === undefined
      ? undefined
      : { location: { ...carte.lieu, zone: avecLaVille(carte.lieu.zone) }, telephone: telephonePourCourse(carte.phone) };
  const sansLieu = boutique !== null && ramassage === undefined;
  /** He is writing it, or correcting it. */
  const [lieuOuvert, setLieuOuvert] = useState(false);

  /** CLE-UNE-SEULE — a refusal forgets the Séra key only while it is still the
   *  stored one. A key typed in another room meanwhile is taken and the card
   *  goes on with it: a read starts again on it, an act is offered again (true). */
  const surCleRefusee = useCallback((refusee: string): boolean => {
    if (readStoredCleCoursiers() === refusee) clearStoredCleCoursiers();
    const k = readStoredCleCoursiers();
    setCle(k);
    if (k === null) setEtape({ kind: 'porte' });
    return k !== null;
  }, [setCle, setEtape]);

  /** Reads Séra's board, and says the step it leads to. */
  const charger = useCallback(async (): Promise<Etape['kind']> => {
    if (cle === null) return 'porte';
    const aller = (e: Etape): Etape['kind'] => {
      setEtape(e);
      // The course is there: « Séra ne répond pas », said when nobody could tell, is over.
      if (e.kind === 'deja' || e.kind === 'choisir') setAvis((a) => (a === t('confier.injoignable') ? null : a));
      return e.kind;
    };
    aller({ kind: 'chargement' });
    const answer = await service.board(cle);
    if (answer.kind === 'bad_key') return surCleRefusee(cle) ? 'chargement' : 'porte';
    if (answer.kind !== 'ok') return aller({ kind: 'echec' });
    // AUDIT-B+2 F-62 — a course a rider carries is not queued. Reading the
    // queue alone offered « Créer la course » again, and Séra's duplicate 200
    // brought him back to the same button with no sentence.
    const enCourse = answer.value.affectations.find((a) => a.orderId === row.orderId);
    if (enCourse !== undefined) {
      const coursier = answer.value.riders.find((r) => r.riderId === enCourse.riderId);
      return aller({ kind: 'deja', nom: coursier?.displayName ?? enCourse.riderId });
    }
    const tache = answer.value.queued.find((q) => q.orderId === row.orderId);
    return aller(tache !== undefined ? { kind: 'choisir', taskId: tache.taskId, board: answer.value } : { kind: 'composer' });
  }, [service, cle, row.orderId, setEtape, setAvis, surCleRefusee]);

  useEffect(() => {
    if (cle !== null && (etape.kind === 'porte' || etape.kind === 'chargement')) void charger();
    // `charger` identity covers cle/orderId; etape.kind deliberately absent —
    // this effect runs the FIRST load only, not on every step change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, charger]);

  const composer = async (): Promise<void> => {
    if (busy || cle === null) return;
    // CONFIER-AUTO (founder, 2026-08-31): the fold no longer carries a pin
    // field or a repère field — what the BUYER gave rides the brief on its
    // own. Her confirmed pin (canon v3.11.0: FACULTATIF) rides as {lat, lng},
    // accuracy staying behind (capture metadata, never dispatch truth). The
    // landmark is her TYPED words first (SE0.3: the words lead); when she
    // spoke instead, honest words point the rider at her note; when only her
    // point exists, they say so — canon's Location.landmark is trimmed
    // non-empty, and a fabricated place name is the one thing that must
    // never stand in for it.
    const sienne = buyer?.contact?.pin;
    const point = sienne !== undefined ? { lat: sienne.lat, lng: sienne.lng } : undefined;
    const landmark =
      repereDeLaCliente !== ''
        ? repereDeLaCliente
        : buyer?.contact?.audioRef !== undefined
          ? t('confier.repere_voix')
          : point !== undefined
            ? t('confier.repere_gps')
            : '';
    // No repère, no voice note, no pin: nothing on THIS screen can cure it,
    // so the refusal must say what to do, not « fill each field ».
    if (landmark === '') {
      setAvis(t('confier.sans_repere'));
      return;
    }
    if (zone.trim() === '') {
      setAvis(t('confier.champs_manquants'));
      return;
    }
    setBusy(true);
    setAvis(null);
    // A compose that is actually SENT resets the retire road: its answer —
    // not this screen's memory — decides whether the act is offered again.
    setRetrait({ kind: 'aucun' });
    setEntier(false);
    const start = new Date();
    const end = new Date(start.getTime() + FENETRE_HEURES * 3_600_000);
    const answer = await service.composerTache(
      cle,
      // COLIS-FOURNISSEUR-1 — a package is ONE course, composed under its
      // first order whichever article he opened: one command id for the bag,
      // so a compose from the other article replays instead of refusing.
      row.colis?.orderIds[0] ?? row.orderId,
      {
        ...(point !== undefined ? { pin: point } : {}),
        zone: zone.trim(),
        landmark,
        // CONFIER-ALLEGE (founder report 2026-08-08): canon makes these two
        // optional — an honest absence beats a fake « relais-1 » typed to
        // pass a gate. The buyer's repère is the navigation.
        directions: '',
        maskedRelay: '',
      },
      { start: start.toISOString(), end: end.toISOString() },
      /**
       * COURSE-BRIEF (founder order 2026-08-09): « nowhere to listen the
       * repère audio … it has to carry as well the proof photos ». Both facts
       * are already on this screen — the buyer's voice note and the readiness
       * photo the founder just looked at — and until now neither crossed into
       * Séra. Absent stays absent: a buyer who typed their repère instead of
       * recording it still gets a rider.
       */
      {
        ...(buyer?.contact?.audioRef !== undefined ? { repereAudioRef: buyer.contact.audioRef } : {}),
        ...(preuvePhotoRef !== null ? { preuvePhotoRefs: [preuvePhotoRef] } : {}),
        ...(articles.length > 0 ? { articles } : {}),
        ...(ramassage !== undefined ? { ramassage } : {}),
      },
    );
    setBusy(false);
    if (answer.kind === 'bad_key') {
      surCleRefusee(cle);
      return;
    }
    if (answer.kind === 'unreachable') {
      // REPONSE-PERDUE — no answer is not « not created »: he is told to try again only when the board does not show the course.
      const vu = await charger();
      if (vu === 'composer' || vu === 'echec') setAvis(t('confier.injoignable'));
      return;
    }
    if (answer.kind === 'refused') {
      // Séra's gate refusing THE FOUNDER is a fact with a name — the two
      // projection reasons mean « the facts have not arrived yet », which an
      // at-least-once outbox usually repairs within a minute.
      // REFUS-NOMMÉ (founder bug 2026-08-13): `order_already_has_task` is
      // PERMANENT by design — a delivered course's row deliberately stays on
      // Séra's book (COURSE-LIVRÉE), and only the retire door clears it. The
      // sentence names the act, and the act renders BELOW it (see `Retrait`):
      // pointing at the Coursiers tab was a dead end, because that tab's list
      // can never show a delivered course.
      setAvis(
        t(
          answer.reason === 'funding_projection_stale'
            ? 'confier.pas_finance'
            : answer.reason === 'readiness_projection_stale'
              ? 'confier.pas_prete'
              : answer.reason === 'order_already_has_task'
                ? 'confier.course_deja'
                : 'confier.refus_generique',
        ),
      );
      if (answer.reason === 'order_already_has_task') setRetrait({ kind: 'propose' });
      return;
    }
    // LIEU-BOUTIQUE-1 — his own request arrived late, and Séra kept the course
    // it made: whatever he wrote since is not on it, and only he can say so.
    if (answer.value.duplicate) setAvis(t('lieu.course_existait'));
    await charger();
  };

  const confier = async (taskId: string, riderId: string, nom: string): Promise<void> => {
    if (busy || cle === null) return;
    setBusy(true);
    setAvis(null);
    setVerifiee(false);
    setAbsentFait(null);
    setAbsentRefus(null);
    // COURSE-REPRISE-1 — his book's half still owed for this parcel goes before
    // the course leaves: until the book lets go of the last handover, the
    // supplier's card has no box for this rider's code. No answer stops nothing:
    // it stays owed, and the riders desk offers it.
    const colis = row.colis?.orderIds ?? [row.orderId];
    for (const du of livresEnAttente().filter((id) => colis.includes(id))) await effacerRemise(du);
    const answer = await service.confier(cle, taskId, riderId);
    setBusy(false);
    if (answer.kind === 'bad_key') {
      surCleRefusee(cle);
      return;
    }
    if (answer.kind === 'unreachable') {
      setAvis(t('confier.injoignable'));
      return;
    }
    if (answer.kind === 'refused' && answer.reason === 'pickup_verified_not_sealed') {
      // The RIDER is free; the course is what is held, by a check at the stall.
      setVerifiee(true);
      await charger();
      return;
    }
    if (answer.kind === 'refused' && answer.reason === 'rider_excluded_for_supplier') {
      // Founder choice 10: this rider never carries for this supplier — another rider can.
      setAvis(t('confier.coursier_exclu'));
      await charger();
      return;
    }
    if (answer.kind === 'refused') {
      // 409: the lease moved under him (rider went off shift, task taken).
      setAvis(t('confier.confier_refuse'));
      await charger();
      return;
    }
    setEtape({ kind: 'confiee', nom });
    // RELAIS-REPRISE (founder 2026-08-09): the relay must be SEEN taking —
    // the screen recharges and the order moves to « En route » at once,
    // instead of this fold quietly keeping its old segment.
    onConfiee?.();
  };

  /**
   * REFUS-NOMMÉ — the confirmed retire. SAME PORT AS THE COURSIERS ZONE
   * (`CoursiersServicePort.retirerCourse`, already contract-certified against
   * `/ops/order/retirer`), same door, same key slot — no second wire client.
   * The command id is MINTED per this app's law (`mintCommandId`, OS CSPRNG,
   * never Math.random); the door requires it for shape only — its idempotency
   * is by state, so `retire` and `inconnu` are the SAME good outcome: nothing
   * remains on the board for this order. Both clear the refusal and end the
   * road with the sentence that says so (AUDIT-B+2 F-63).
   */
  const retirerCourse = async (): Promise<void> => {
    if (busy || cle === null) return;
    const desk = resolveCoursiersService(cle);
    if (desk === null) {
      setAvis(t('confier.injoignable'));
      return;
    }
    // REPONSE-PERDUE — only a course the board showed before the act can be told retired by its absence.
    const visibleAvant = etape.kind === 'deja' || etape.kind === 'choisir';
    setBusy(true);
    setAvis(null);
    setRetrait({ kind: 'encours' });
    const answer = await desk.retirerCourse(row.orderId, mintCommandId(), entier);
    if (answer.kind === 'unreachable' || (answer.kind === 'refused' && answer.reason === 'unknown')) {
      // REPONSE-PERDUE — no answer, or one with no word in it, is not « not
      // retired »: the board, read again, says which.
      setAvis(t('reponse.relecture'));
      const lu = await service.board(cle);
      setBusy(false);
      if (lu.kind !== 'ok') {
        setAvis(t('reponse.inconnu'));
        setRetrait({ kind: lu.kind === 'bad_key' && !surCleRefusee(cle) ? 'aucun' : 'propose' });
        return;
      }
      if (lu.value.affectations.some((a) => a.orderId === row.orderId) || lu.value.queued.some((q) => q.orderId === row.orderId)) {
        setAvis(t('reponse.rien'));
        setRetrait({ kind: 'propose' });
        return;
      }
      if (visibleAvant) {
        setAvis(t('reponse.passe'));
        setRetrait({ kind: 'retiree', quoi: entier ? 'colis' : article ? 'article' : 'course' });
        return;
      }
      // A finished course is never on the board, so its absence says nothing.
      // The act stays offered: Séra's « retirer » ends the same way when sent again.
      setAvis(t('reponse.inconnu'));
      setRetrait({ kind: 'propose' });
      return;
    }
    setBusy(false);
    if (answer.kind === 'bad_key') {
      setRetrait({ kind: surCleRefusee(cle) ? 'propose' : 'aucun' });
      return;
    }
    if (answer.kind === 'refused' && answer.reason === 'colis_en_course') {
      // AUDIT-B+2 F-64 — Séra refuses one article of a package whose course
      // holds several (carried, or finished and still on its book). Said by
      // name; the bag this screen knows is offered whole, in the desk's own
      // words, and the board read again shows who has it if it is live.
      if (row.colis !== undefined) {
        setAvis(t('confier.colis_en_course'));
        setEntier(true);
        setRetrait({ kind: 'propose' });
      } else {
        setAvis(t('confier.colis_en_mains'));
        setRetrait({ kind: 'aucun' });
      }
      await charger();
      return;
    }
    if (answer.kind === 'refused' && answer.reason === 'commande_payee_en_cours') {
      // RETOUR-NOMMÉ-1 — the buyer paid and the road has not ended: Séra keeps
      // the course and wrote nothing. Said by name with where the act that
      // can help lives (« Reprendre » on the Coursiers desk); the retire is
      // taken away, Séra would refuse it again; the board read again shows
      // who has the course.
      setAvis(`${t('coursiers.course_payee')} ${t('confier.course_payee_suite')}`);
      setRetrait({ kind: 'aucun' });
      await charger();
      return;
    }
    if (answer.kind === 'refused') {
      // The door's other named refusals (`malformed`, a custody Séra could not
      // check) — the zone's own failure sentence says it without inventing a cause.
      setAvis(t('coursiers.course_echec'));
      setRetrait({ kind: 'propose' });
      return;
    }
    // `retire` or `inconnu` — the board holds nothing for this order now.
    setAvis(null);
    setRetrait({ kind: 'retiree', quoi: entier ? 'colis' : article ? 'article' : 'course' });
  };

  return (
    <Panel style={{ gap: SP.x3 }}>
      <Text style={TITRE}>{t('confier.titre')}</Text>

      {avis !== null ? <Notice tone="warning">{avis}</Notice> : null}

      {verifiee && cle !== null ? (
        <View style={{ gap: SP.x2 }}>
          <Text style={CORPS}>{t('confier.absent_verifie')}</Text>
          <CoursierAbsent
            cle={cle}
            orderId={row.colis?.orderIds[0] ?? row.orderId}
            onFait={(ids) => {
              setVerifiee(false);
              setAbsentFait(phraseAbsentFait(ids));
              void charger();
            }}
            onRien={() => {
              setVerifiee(false);
              void charger();
            }}
            // His book had nothing left to clear: the fold closes and the order is read again.
            onChangee={(raison, ids) => {
              setVerifiee(false);
              setAbsentRefus(phraseRefusRemise(raison, ids));
              void charger();
            }}
            onCleRefusee={() => {
              if (!surCleRefusee(cle)) setVerifiee(false);
            }}
          />
        </View>
      ) : absentFait !== null ? (
        <Notice tone="success" check>
          {absentFait}
        </Notice>
      ) : absentRefus !== null ? (
        <Notice tone="info">{absentRefus}</Notice>
      ) : null}

      {/* ═══ REFUS-NOMMÉ — the way out, rendered WITH the refusal ═══
          The Coursiers zone's two-tap destructive-act grammar, verbatim in
          shape: whisper control → question + custody caveat (« board yes,
          custody no », said BEFORE the tap — the server cannot see custody) →
          « Oui, retirer » / « Annuler »; in flight the armed question is GONE,
          so nothing can be tapped into silence. */}
      {retrait.kind === 'propose' ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="quiet" label={t(entier ? 'coursiers.course_retirer_colis' : 'confier.retirer')} onPress={() => setRetrait({ kind: 'question' })} />
        </View>
      ) : retrait.kind === 'question' ? (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          {entier && row.colis !== undefined ? (
            <>
              <Text style={CORPS}>{t('coursiers.course_question_colis').replace('{n}', String(row.colis.orderIds.length))}</Text>
              <Text style={PETIT}>{t('coursiers.course_colis_articles').replace('{ids}', row.colis.orderIds.map((id) => reference(id)).join(' · '))}</Text>
            </>
          ) : (
            <Text style={CORPS}>{t(article ? 'confier.retirer_question_article' : 'confier.retirer_question')}</Text>
          )}
          {/* AUDIT-B+2 F-65 — the desk's own custody sentence, word for word:
              what Séra does to a carried course (it leaves the rider's app). */}
          <Notice tone="warning">{t('coursiers.course_garde')}</Notice>
          <Btn kind="danger" label={t('coursiers.course_oui')} onPress={() => void retirerCourse()} />
          <Btn kind="secondary" label={t('coursiers.course_annuler')} onPress={() => setRetrait({ kind: 'propose' })} />
        </View>
      ) : retrait.kind === 'encours' ? (
        <Text style={PETIT}>{t('coursiers.course_encours')}</Text>
      ) : retrait.kind === 'retiree' ? (
        <Notice tone="success" check>
          {t(retrait.quoi === 'colis' ? 'confier.retiree_colis' : retrait.quoi === 'article' ? 'confier.retiree_article' : 'confier.retiree')}
        </Notice>
      ) : null}

      {etape.kind === 'porte' ? (
        <PorteSera onCle={(k) => { setCle(k); setEtape({ kind: 'chargement' }); }} />
      ) : etape.kind === 'chargement' ? (
        <Text style={CORPS}>{t('commandes.chargement')}</Text>
      ) : etape.kind === 'echec' ? (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          <Text style={CORPS}>{t('commandes.echec')}</Text>
          <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={() => void charger()} />
        </View>
      ) : etape.kind === 'composer' && retrait.kind === 'retiree' ? (
        // AUDIT-B+2 F-63 — the retire swept Séra's copy of the payment and
        // readiness facts, and no producer sends them again: a compose would
        // be refused for ever. The road ends here, said in the banner above.
        null
      ) : etape.kind === 'composer' && lieuOuvert && boutique !== null && carte !== null ? (
        // LIEU-BOUTIQUE-1 — the form stands alone: while he writes, no course can leave with the older place.
        <View style={{ gap: SP.x2 }}>
          <Text style={ROLE}>{t('lieu.titre')}</Text>
          <LieuBoutique
            ops={boutique.ops}
            cle={boutique.cle}
            carte={carte}
            onEnregistre={(c) => {
              setLieuOuvert(false);
              boutique.onEnregistre(c);
            }}
            onCleRefusee={boutique.onCleRefusee}
            onFermer={() => setLieuOuvert(false)}
          />
        </View>
      ) : etape.kind === 'composer' ? (
        <View style={{ gap: SP.x3 }}>
          <Text style={CORPS}>{t('confier.composer_aide')}</Text>
          {/* CONFIER-AUTO (founder, 2026-08-31): no GPS section, no repère
              section — what she gave rides the brief by itself (`composer`).
              PRET-SECTIONS still governs what remains: her quartier sits in
              its section read-only; only a field she did NOT give is typed.
              CONFIER-CARTE (same day): when she confirmed a point, he SEES
              it on a map before relaying — read-only, nothing to type. */}
          {pinDeLaCliente !== undefined ? (
            <View style={{ gap: SP.x2 }}>
              <Text style={ROLE}>{t('confier.carte_titre')}</Text>
              <CartePin lat={pinDeLaCliente.lat} lng={pinDeLaCliente.lng} />
            </View>
          ) : null}
          {zoneDeLaCliente !== '' ? (
            <View style={{ gap: SP.x1 }}>
              <Text style={ROLE}>{t('confier.zone')}</Text>
              <Text style={TITRE}>{zoneDeLaCliente}</Text>
            </View>
          ) : (
            <Field label={t('confier.zone')} value={zoneSaisie} onChangeText={setZoneSaisie} />
          )}
          {boutique !== null ? (
            <LieuDeLaCourse
              boutique={boutique}
              ramassage={ramassage}
              // A photo to read again comes first: the page keeps one main act.
              principal={photoPret?.etat !== 'illisible'}
              onEcrire={() => setLieuOuvert(true)}
            />
          ) : null}
          <Text style={PETIT}>{t('confier.fenetre')}</Text>
          {photoPret?.etat === 'illisible' ? (
            // The rider checks the parcel against this photo: it leaves without
            // it only on the button that says so, and that names the place too when it is missing.
            <>
              <Notice tone="warning">{t('confier.photo_illisible')}</Notice>
              <Btn label={t('confier.photo_relire')} icon="retry" onPress={photoPret.relire} />
              <Btn kind="secondary" label={t(sansLieu ? 'lieu.creer_sans_photo' : 'confier.creer_sans_photo')} onPress={() => void composer()} />
            </>
          ) : (
            <>
              {photoPret?.etat === 'attente' ? <Text style={PETIT}>{t('confier.photo_attente')}</Text> : null}
              {/* LIEU-BOUTIQUE-1 — no place to give the rider: writing it is the page's one main act,
                  and the course still leaves without it on the button that says so. */}
              <Btn
                {...(sansLieu
                  ? { kind: 'secondary', label: t('lieu.creer_sans') }
                  : { label: t('confier.creer'), icon: 'check' })}
                disabled={photoPret?.etat === 'attente'}
                onPress={() => void composer()}
              />
            </>
          )}
        </View>
      ) : etape.kind === 'choisir' ? (
        <View style={{ gap: SP.x2 }}>
          <Text style={CORPS}>{t('confier.choisir_aide')}</Text>
          {etape.board.riders.filter((r) => r.assignable).length === 0 ? (
            <>
              <Notice tone="info">{t('confier.aucun_libre')}</Notice>
              {/* FOUNDER REPORT (2026-08-08): he registered a rider, saw this
                  banner, tapped Réessayer, and NOTHING on any screen said the
                  rider was uncertified and off-shift. The board has always
                  carried the reason — now each rider is named with the one
                  step that unblocks them, so the retry has a visible target. */}
              {etape.board.riders.map((r) => (
                <Text key={r.riderId} style={PETIT}>
                  {`${r.displayName} : ${t(
                    !r.certified
                      ? 'confier.blocage_certif'
                      : !r.enService
                        ? 'confier.blocage_service'
                        : 'confier.blocage_occupe',
                  )}`}
                </Text>
              ))}
            </>
          ) : (
            etape.board.riders
              .filter((r) => r.assignable)
              .map((r, _i, libres) => (
                <Btn
                  key={r.riderId}
                  // One rider free: relaying to him is the page's one action.
                  // Several: each is a choice, none louder than the others.
                  kind={libres.length === 1 ? 'primary' : 'secondary'}
                  label={`${t('confier.confier_a')} ${r.displayName}`}
                  icon="check"
                  onPress={() => void confier(etape.taskId, r.riderId, r.displayName)}
                />
              ))
          )}
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn kind="quiet" icon="retry" label={t('commandes.reessayer')} onPress={() => void charger()} />
          </View>
        </View>
      ) : etape.kind === 'confiee' ? (
        <Notice tone="success" check>
          {`${t('confier.confiee')} ${etape.nom}. ${t('confier.confiee_suite')}`}
        </Notice>
      ) : (
        <Notice tone="info">{t('confier.deja').replace('{n}', etape.nom)}</Notice>
      )}
    </Panel>
  );
}
