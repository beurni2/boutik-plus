import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { Appeler, appelerQui } from '../commandes/appeler';
import { NomCommande } from '../commandes/reference';
import { reference, referenceCourte } from '../commandes/view';
import { Btn, Chip, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { Onglets } from '../v2/formulaire-r2';
import { Icon } from '../v2/components';
import { usePage } from '../ui/haut-de-page';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { ordreLectures } from '../ui/ordre-lectures';
import { mintCommandId } from '../offline/commandId';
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
import {
  clearStoredCleCoursiers,
  courseRows,
  readStoredCleCoursiers,
  resolveCoursiersService,
  storeCleCoursiers,
  type CourseRow,
  type CoursierAnswer,
  type CoursierRow,
  type CoursiersServicePort,
} from './service';
import type { RemiseRefusNomme } from '../operations/service';
import { CoursierAbsent, effacerRemise, livresEnAttente, phraseAbsentFait, phraseRefusRemise, phraseReprise } from './coursier-absent';
import { FinDeService, Joindre, LeviersCartes, useLeviers, type VoirCommande } from './leviers';
import {
  COURSIERS_IDLE,
  acteDemarre,
  acteRegle,
  avisInscrireKey,
  codePillule,
  coursiersVue,
  etatPillule,
  oublierCode,
  refuserActe,
  retraitDepuisAnswer,
  type CoursesRead,
  type CoursiersRead,
  type CoursiersUi,
  retraitCoursierDemande,
  retraitCoursierAnnule,
  motifRefusRetrait,
  encoreInscrit,
  questionDepassee,
  rangeeDe,
  rangeeRelue,
  reponsePerdue,
} from './view';
import { dateDite } from '../ui/dates';
import { PartieAbsente } from '../ui/r2/partie-absente';

// The send-home on a cancelled order's alert is one of this desk's acts, and it
// rides in this file's lazy chunk: code shared by two lazy files is moved by the
// bundler into one the console loads at once.
export { RenvoiAnnulee } from '../alertes/renvoi';

/**
 * SE-LIVE-4e-B+ — the « Livraisons » desk of the founder's console.
 *
 * FOUNDER ORDER (2026-08-06, standing): « i do not want a separate url for
 * that, put in boutik+'s ops console ». The REGISTRY does not move: this
 * console is a second client of the logistics Worker's key-gated door, exactly
 * as the Fonds zone is a second client of `protection-service`.
 *
 * BOUTIK-R2 phase 3b (pack F-48 to F-61) — the desk on four tabs, one Séra
 * read each: « À régler » (locked codes and passages to fix — his live rescue
 * work, first as it always was), « Courses » (Séra's board, each course on its
 * own page), « Coursiers » (the roster, each rider on his own page, and the
 * sign-up page) and « Restrictions » (« ne porte jamais », read when he opens
 * it). Every act keeps its rules, its question and its Séra door; only where
 * it is drawn changed. Kit and R2 tokens only; the pure decisions live in
 * ./view.ts and ./leviers-vue.ts.
 *
 * ACTUALISER-VRAI-1 — while he looks at it, the desk reads Séra again each
 * minute (`relireTout`), and says so over its lists. That read takes nothing
 * from the screen: not while it is on its way, not when it fails.
 */

const NOM = ty(TY.section, R.ink);
const CORPS = ty(TY.dense, R.ink);
const PETIT = ty(TY.meta, R.muted);
/** The one-time code: read at arm's length, or down a phone line. */
const CODE = ty(TY.stat, R.ink);
/** Two acts side by side, wrapping on a narrow phone. */
const ACTES = { flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 } as const;
const TON = { ok: 'success', attente: 'warning' } as const;

type Onglet = 'regler' | 'courses' | 'coursiers' | 'restrictions';
type Page = { readonly kind: 'course'; readonly id: string } | { readonly kind: 'coursier'; readonly id: string } | { readonly kind: 'inscrire' };

const RELECTURE_MS = 60_000;
/** One read of the whole desk, by the minute or « Actualiser la liste »: its one board of Séra, which every tab drawn from it takes. */
type Relecture = { readonly board: Promise<CoursierAnswer<unknown>> };

export function SZoneCoursiers({ onVoirCommande, relire }: {
  onVoirCommande?: VoirCommande;
  /** What « Actualiser la liste » asks of this desk: it keeps it current, and gives it up when it closes. */
  relire?: MutableRefObject<() => void>;
} = {}) {
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());
  // One identity per key: the desk's first reads hang on it, and a new one at
  // each render had every list read again, and go blank, each minute.
  const onCleRefusee = useCallback((): void => {
    // CLE-UNE-SEULE — the key refused is the one this desk holds. Another
    // tab may have kept a newer one since: that one is taken up and read
    // with, never wiped along with the old.
    const gardee = readStoredCleCoursiers();
    if (gardee !== null && gardee !== cle) {
      setCle(gardee);
      return;
    }
    clearStoredCleCoursiers();
    setCle(null);
  }, [cle]);

  // UNSET ⇒ nothing, never a demo registry: a console showing invented riders
  // would send him minting codes for people who do not exist.
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  if (typeof base !== 'string' || base.trim() === '') {
    return (
      <View style={{ marginTop: SP.x4, gap: SP.x2 }}>
        <Notice tone="info">{t('coursiers.pas_relie')}</Notice>
        <Meta>{t('coursiers.pas_relie_aide')}</Meta>
      </View>
    );
  }

  if (cle === null) {
    return <PorteCoursiers onOuverte={(k) => { storeCleCoursiers(k); setCle(k); }} />;
  }
  return (
    <LivreCoursiers
      cle={cle}
      relire={relire}
      onVoirCommande={onVoirCommande}
      onCleRefusee={onCleRefusee}
      onOublier={() => {
        clearStoredCleCoursiers();
        setCle(null);
      }}
    />
  );
}

/** Its own door — the Séra ops key is the founder's alone, distinct from the
 *  ops key, key C and the fund key. Typed, never bundled. */
function PorteCoursiers({ onOuverte }: { onOuverte: (cle: string) => void }) {
  const [draft, setDraft] = useState('');
  const trimmed = draft.trim();
  return (
    <Panel style={{ marginTop: SP.x4, gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
      <SectionTitle>{t('coursiers.cle_titre')}</SectionTitle>
      <Text style={CORPS}>{t('coursiers.cle_aide')}</Text>
      <Field label={t('coursiers.cle_placeholder')} value={draft} onChangeText={setDraft} secret />
      <Btn
        label={t('coursiers.cle_entrer')}
        icon="check"
        onPress={() => {
          if (trimmed !== '') onOuverte(trimmed);
        }}
      />
    </Panel>
  );
}

/**
 * A page one step down inside Livraisons: « Retour » to the tab he came from,
 * then what the page is about. The desk's own title stays above it, with
 * Séra's alerts.
 */
function TeteDePage({ titre, sous, onRetour }: { titre: string; sous?: string | undefined; onRetour: () => void }) {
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

function LivreCoursiers({ cle, relire, onVoirCommande, onCleRefusee, onOublier }: {
  cle: string;
  relire: MutableRefObject<() => void> | undefined;
  onVoirCommande: VoirCommande;
  onCleRefusee: () => void;
  /** He asks to forget the key: forgotten, whatever another tab kept. */
  onOublier: () => void;
}) {
  const [read, setRead] = useState<CoursiersRead>({ kind: 'chargement' });
  const [ui, setUi] = useState<CoursiersUi>(COURSIERS_IDLE);
  const [avis, setAvis] = useState<string | null>(null);
  /** Séra's named refusal of the last code act (mint or revoke), said in the notice. */
  const [motifActe, setMotifActe] = useState<string | null>(null);
  const [nouvelId, setNouvelId] = useState('');
  const [nouveauNom, setNouveauNom] = useState('');
  const [nouveauTel, setNouveauTel] = useState('');
  /** Founder choice 12 — the four rescue buttons, read off Séra's board. */
  const leviers = useLeviers(cle, onCleRefusee);
  const [onglet, setOnglet] = useState<Onglet>('regler');
  const [page, setPage] = useState<Page | null>(null);
  /** The page closed by itself because its course or rider left Séra's lists: said on the list.
   *  `passe`: his removal's answer was lost and the roster read again had him gone. */
  const [partie, setPartie] = useState<'course' | 'coursier' | 'passe' | null>(null);
  /** REPONSE-PERDUE — a removal whose answer never came, by rider: the roster
   *  read again, then what it found. */
  const [relu, setRelu] = useState<{ riderId: string; etape: 'relecture' | 'passe' | 'rien' | 'inconnu' } | null>(null);
  const [nCourses, setNCourses] = useState<number | undefined>(undefined);
  /** « Restrictions » reads only once he opens it, then stays as he left it. */
  const [restrictionsVues, setRestrictionsVues] = useState(false);
  /** The code whose « Retirer le code » question is open (pack F-56: its own confirmation): that one, never a newer one. */
  const [questionCode, setQuestionCode] = useState<string | null>(null);
  const [relecture, setRelecture] = useState<Relecture | null>(null);
  const [ordre] = useState(ordreLectures);
  /** This browser kept the key (a private window may not): the day it holds it no more, he forgot it or changed it from another tab. */
  const cleGardee = useMemo(() => readStoredCleCoursiers() === cle, [cle]);

  const charger = useCallback(async (toutLeBureau = false): Promise<void> => {
    const service: CoursiersServicePort | null = resolveCoursiersService(cle);
    if (service === null) {
      setRead({ kind: 'echec' });
      return;
    }
    // After his act, and when he asks for the list alone, the roster blanks:
    // a page never offers an act on a rider Séra has not just confirmed.
    if (!toutLeBureau) {
      ordre.acte();
      setRead({ kind: 'chargement' });
    }
    const n = ordre.demander();
    const answer = await service.liste();
    const sort = ordre.arrive(n, answer.kind === 'ok');
    if (sort === 'ignorer') return;
    if (answer.kind === 'bad_key') {
      // Cleared on 401, like every other key in this console.
      setRead({ kind: 'cle_refusee' });
      onCleRefusee();
      return;
    }
    if (answer.kind === 'ok') setRead({ kind: 'ok', coursiers: answer.value });
    else setRead((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : { kind: 'echec' }));
  }, [cle, onCleRefusee, ordre]);

  useEffect(() => {
    void charger();
  }, [charger]);

  /**
   * ACTUALISER-VRAI-1 — the whole desk read again, by the minute and when he
   * asks for it (« Actualiser la liste », « Relire »). One board serves every
   * tab drawn from it: for each one Séra asks its custody book again about the
   * parcels on the road.
   */
  const relireTout = async (): Promise<void> => {
    const service = resolveCoursiersService(cle);
    // A refused key closes the desk, and a one-time code with it: nothing is read while one is on screen.
    if (service === null || ui.nouveau !== null) return;
    // The key he forgot or changed from another tab is let go here too, unless
    // an act on a rider is out: its one-time code may be on its way back.
    if (cleGardee && ui.busy === null && readStoredCleCoursiers() !== cle) {
      onCleRefusee();
      return;
    }
    const board = service.tableau();
    setRelecture({ board });
    // The roster he is waiting for is on its way already: this read never takes its place.
    await Promise.all([leviers.recharger(board), read.kind === 'chargement' ? null : charger(true)]);
  };
  const dernierRelire = useRef(relireTout);
  dernierRelire.current = relireTout;
  useEffect(() => {
    const lire = (): Promise<void> => dernierRelire.current();
    if (relire !== undefined) relire.current = lire;
    const arreter = rafraichirQuandVisible(lire, RELECTURE_MS);
    return () => {
      arreter();
      // The key forgotten or the room left: « Actualiser la liste » never reads with it again.
      if (relire !== undefined) relire.current = () => {};
    };
  }, [relire]);

  const fermerLevier = leviers.fermerQuestion;
  /**
   * Leaving a page or a tab closes what it had open: its questions (nothing
   * armed waits for his return; an act on the wire keeps its own) and the
   * roster's sentences, which were said about the place he leaves.
   */
  const quitter = useCallback((): void => {
    setQuestionCode(null);
    setAvis(null);
    setMotifActe(null);
    setUi((prev) => {
      const sansQuestion = prev.demandeRetrait !== null ? retraitCoursierAnnule(prev) : prev;
      return sansQuestion.echec === null ? sansQuestion : { ...sansQuestion, echec: null };
    });
    fermerLevier();
  }, [fermerLevier]);
  const fermerPage = useCallback((): void => {
    setPage(null);
    quitter();
  }, [quitter]);
  // A page is a layer: the browser's Back closes it first.
  const retour = usePage(
    page === null ? null : page.kind === 'inscrire' ? 'livraisons:inscrire' : `livraisons:${page.kind}:${page.id}`,
    fermerPage,
    ui.nouveau !== null,
    // After an act on a rider the roster is blank until Séra has listed them again.
    onglet === 'coursiers' && (read.kind === 'chargement' ? null : read.kind === 'ok'),
  );
  // A rider Séra no longer lists has no page to stay on: back to the list, which says so.
  useEffect(() => {
    if (page?.kind === 'coursier' && read.kind === 'ok' && !read.coursiers.some((c) => c.riderId === page.id)) {
      fermerPage();
      setPartie(relu?.riderId === page.id && relu.etape !== 'rien' ? 'passe' : 'coursier');
    }
  }, [page, read, fermerPage, relu]);
  // REPONSE-PERDUE — « attendez la prochaine lecture »: a roster read since his act still lists him, so nothing changed.
  useEffect(() => {
    if (relu?.etape === 'inconnu' && read.kind === 'ok' && ordre.tient() && read.coursiers.some((c) => c.riderId === relu.riderId)) setRelu({ ...relu, etape: 'rien' });
  }, [read, relu, ordre]);

  /** One act at a time — and nothing runs while a one-time code is on screen. */
  const lancer = useCallback(
    async (
      acte: 'mint' | `revoke:${string}` | `certify:${string}` | `reveal:${string}` | `retire:${string}`,
      riderId: string,
      appel: (
        s: CoursiersServicePort,
      ) => Promise<{ ok: boolean; code?: string | undefined; revele?: boolean; badKey?: boolean; motif?: string | undefined }>,
    ): Promise<boolean> => {
      const refus = refuserActe(ui);
      if (refus !== null) {
        setAvis(t(refus));
        return false;
      }
      const service = resolveCoursiersService(cle);
      if (service === null) return false;
      const started = acteDemarre(ui, acte);
      if (started === null) return false;
      setUi(started);
      setQuestionCode(null);
      setAvis(null);
      setMotifActe(null);
      setRelu(null);
      const r = await appel(service);
      if (r.badKey === true) {
        setUi(COURSIERS_IDLE);
        setRead({ kind: 'cle_refusee' });
        onCleRefusee();
        return false;
      }
      setMotifActe(!r.ok && r.motif !== undefined ? r.motif : null);
      setUi((prev) =>
        acteRegle(
          prev,
          acte,
          r.ok
            ? {
                ok: true,
                riderId,
                ...(r.code !== undefined ? { code: r.code } : {}),
                ...(r.revele === true ? { revele: true } : {}),
              }
            : { ok: false, ...(r.motif !== undefined ? { motif: r.motif } : {}) },
        ),
      );
      // The roster reflects the server only AFTER the server answered.
      if (r.ok) await charger();
      return r.ok;
    },
    [ui, cle, charger, onCleRefusee],
  );

  const vue = coursiersVue(read);
  const roster = read.kind === 'ok' ? read.coursiers : [];

  /**
   * THE ONE-TIME CODE IS THE WHOLE DESK — not a card on top of a busy one.
   *
   * FOUNDER REPORT (2026-08-08): « after i generate the code the screen becomes
   * confusing. » The code card used to render ABOVE the live roster, whose
   * « Donner un code » was as loud as « C'est noté », and every one of those
   * buttons was SILENTLY DEAD behind an early return. A guard that protects the
   * code by making buttons LIE is worse than no guard.
   *
   * So the desk steps aside — its tabs and pages with it. One primary action:
   * note the code, tap « C'est noté », and the desk returns where he was.
   * `refuserActe` keeps the same rule in the pure logic (defence in depth).
   * The board's courses and the restrictions stay mounted underneath, drawing
   * nothing, so an act of theirs on the wire keeps its answer.
   */
  const libre = ui.nouveau === null;
  const carteCode: ReactNode =
    ui.nouveau === null ? null : (
      <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
        {/* CODE-REVU: a REREAD code keeps the same whole-desk treatment but
            its own sentence; a fresh mint says he can see it again too
            (CLE-FONDATEUR-1 corrected « il ne s'affiche qu'une fois »). */}
        <SectionTitle>{t(ui.nouveau.revele === true ? 'coursiers.revu_titre' : 'coursiers.nouveau_titre')}</SectionTitle>
        <Meta>{ui.nouveau.riderId}</Meta>
        <Text style={CODE} selectable>{ui.nouveau.code}</Text>
        <Text style={CORPS}>{t(ui.nouveau.revele === true ? 'coursiers.revu_aide' : 'coursiers.nouveau_aide')}</Text>
        <Btn
          label={t('coursiers.note')}
          icon="check"
          onPress={() => {
            setUi((prev) => oublierCode(prev));
            setAvis(null);
          }}
        />
      </Panel>
    );

  /**
   * The roster's sentences — a refusal of « un seul geste à la fois », or a
   * code act that did not go through. Said on the riders' tab and pages only.
   *
   * A failed REREAD names itself (CODE-REVU verifier MINOR-5). A failed
   * REMOVAL is not here at all (verifier MAJOR): it speaks next to the rider
   * it concerns, in its own words — one failure, one sentence, where the tap
   * was.
   */
  const avisCodes: ReactNode = (
    <>
      {avis !== null && <Notice tone="warning">{avis}</Notice>}
      {ui.echec !== null && !ui.echec.startsWith('retire:') && (
        <Notice tone="warning">
          {t(
            ui.echec.startsWith('reveal:')
              ? 'coursiers.voir_echec'
              : motifActe === 'rider_carrying' && (ui.echec === 'mint' || ui.echec.startsWith('revoke:'))
                ? 'coursiers.code_en_course'
                : motifActe === 'rider_id_retired' && ui.echec === 'mint'
                  ? 'coursiers.id_retire'
                  : 'coursiers.acte_echoue',
          )}
        </Notice>
      )}
    </>
  );

  const choisir = (o: Onglet): void => {
    quitter();
    setPartie(null);
    setOnglet(o);
    if (o === 'restrictions') setRestrictionsVues(true);
  };
  const ouvrir = (p: Page): void => {
    quitter();
    setPartie(null);
    setPage(p);
  };
  const tableau = leviers.lecture.kind === 'ok' ? leviers.lecture.tableau : null;
  const ligne = page?.kind === 'coursier' ? roster.find((c) => c.riderId === page.id) : undefined;

  /** What stands on « Coursiers » and a rider's page is old: the roster, or the board his courses and his parcels come from. */
  const pasAJour = (read.kind === 'ok' && read.perimee === true) || (leviers.lecture.kind === 'ok' && leviers.lecture.perimee === true);

  const bureau: ReactNode = (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      {carteCode}
      {libre && page === null && (
        <Onglets
          items={[
            {
              cle: 'regler',
              label: t('coursiers.onglet_regler'),
              // A count over a partial read would promise a total nobody has.
              n: tableau === null || tableau.partiel ? undefined : tableau.bloques.length + tableau.aFixer.length + tableau.deuxiemes.length,
              actif: onglet === 'regler',
              onPress: () => choisir('regler'),
            },
            { cle: 'courses', label: t('coursiers.onglet_courses'), n: nCourses, actif: onglet === 'courses', onPress: () => choisir('courses') },
            {
              cle: 'coursiers',
              label: t('coursiers.onglet_coursiers'),
              n: read.kind === 'ok' ? read.coursiers.length : undefined,
              actif: onglet === 'coursiers',
              onPress: () => choisir('coursiers'),
            },
            { cle: 'restrictions', label: t('coursiers.onglet_restrictions'), actif: onglet === 'restrictions', onPress: () => choisir('restrictions') },
          ]}
        />
      )}
      {libre && page === null && partie !== null && (
        <Notice tone="info">{t(partie === 'course' ? 'reprog.refus_no_active_course' : partie === 'passe' ? 'reponse.passe' : 'coursiers.retrait_inconnu')}</Notice>
      )}

      {/* Live rescue work first: a locked code or a parcel waiting for its next passage. */}
      {libre && page === null && onglet === 'regler' && <LeviersCartes l={leviers} onRelire={() => void relireTout()} onVoirCommande={onVoirCommande} />}

      {/* ── PURGE-ESSAI-COURSES — Séra's board, each course on its own page.
             Always mounted, so a removal or a sweep on the wire keeps its
             sentence when he looks at another tab. ── */}
      <CoursesDuTableau
        cle={cle}
        relecture={relecture}
        onVoirCommande={onVoirCommande}
        onCleRefusee={onCleRefusee}
        visible={libre && (page?.kind === 'course' || (page === null && onglet === 'courses'))}
        ouverte={page?.kind === 'course' ? page.id : null}
        onOuvrir={(id) => ouvrir({ kind: 'course', id })}
        onRetour={retour}
        onFermer={fermerPage}
        onPartie={() => {
          fermerPage();
          setPartie('course');
        }}
        onCompte={setNCourses}
      />

      {/* ── The roster (pack F-54): one primary, then one row per rider. ── */}
      {libre && page === null && onglet === 'coursiers' && (
        <>
          {avisCodes}
          {pasAJour && <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice>}
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn label={t('coursiers.inscrire_titre')} icon="plus" onPress={() => ouvrir({ kind: 'inscrire' })} />
          </View>
          {vue !== null && vue.kind !== 'liste' && (
            <Panel style={{ gap: SP.x2 }}>
              <Text style={CORPS}>{t(vue.message)}</Text>
              {vue.kind === 'echec' && (
                <View style={{ alignSelf: 'flex-start' }}>
                  <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={() => void charger()} />
                </View>
              )}
              {vue.kind === 'vide' && <Meta>{t('coursiers.vide_aide')}</Meta>}
            </Panel>
          )}
          {vue !== null && vue.kind === 'liste' && (
            <View style={{ gap: SP.x3 }}>
              {vue.coursiers.map((c) => (
                <RangeeCoursier
                  key={c.riderId}
                  c={c}
                  courses={tableau === null || tableau.partiel ? undefined : (tableau.courses[c.riderId] ?? 0)}
                  onOuvrir={() => ouvrir({ kind: 'coursier', id: c.riderId })}
                />
              ))}
            </View>
          )}
        </>
      )}

      {/* ── One rider (pack F-56): what his code and his certification are,
             then the acts, then his removal, each with its own question. ── */}
      {libre && page?.kind === 'coursier' && (
        <>
          <TeteDePage titre={ligne?.displayName ?? page.id} sous={page.id} onRetour={retour} />
          {avisCodes}
          {pasAJour && <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice>}
          {ligne === undefined ? (
            <Panel style={{ gap: SP.x2 }}>
              <Text style={CORPS}>{t(vue !== null && vue.kind !== 'liste' ? vue.message : 'coursiers.chargement')}</Text>
              {read.kind === 'echec' && (
                <View style={{ alignSelf: 'flex-start' }}>
                  <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={() => void charger()} />
                </View>
              )}
            </Panel>
          ) : (
            <PageCoursier
              c={ligne}
              ui={ui}
              questionCode={questionCode === null ? null : questionCode === codeDe(ligne) ? 'ouverte' : 'changee'}
              setQuestionCode={(o) => setQuestionCode(o ? codeDe(ligne) : null)}
              finDeService={<FinDeService l={leviers} riderId={ligne.riderId} />}
              tient={tableau?.gardes[ligne.riderId]?.packageIds ?? []}
              lancer={lancer}
              setAvis={setAvis}
              setUi={setUi}
              relu={relu?.riderId === ligne.riderId ? relu.etape : null}
              onRelu={(etape) => {
                // Nobody knows: the roster on screen is from before his act.
                if (etape === 'inconnu') ordre.acte();
                setRelu({ riderId: ligne.riderId, etape });
              }}
            />
          )}
        </>
      )}

      {/* ── Sign up a rider (pack F-55). ── */}
      {libre && page?.kind === 'inscrire' && (
        <>
          <TeteDePage titre={t('coursiers.inscrire_titre')} onRetour={retour} />
          {avisCodes}
          <Panel style={{ gap: SP.x3, maxWidth: LAYOUT.maxReading }}>
            <Field label={t('coursiers.champ_id')} value={nouvelId} onChangeText={setNouvelId} />
            <Field label={t('coursiers.champ_nom')} value={nouveauNom} onChangeText={setNouveauNom} />
            <Field label={t('coursiers.champ_tel')} hint={t('coursiers.champ_tel_aide')} value={nouveauTel} onChangeText={setNouveauTel} />
            {/* The warning follows what he types, BEFORE the tap — « this rider
                already has a code and the new one kills it now » is a fact he
                needs first, not a refusal afterwards. */}
            {nouvelId.trim() !== '' ? (
              <Text style={CORPS}>{t(avisInscrireKey(read, nouvelId))}</Text>
            ) : null}
            <Btn
              label={t('coursiers.inscrire')}
              icon="check"
              onPress={() => {
                const riderId = nouvelId.trim();
                const displayName = nouveauNom.trim();
                const phoneAlias = nouveauTel.trim();
                if (riderId === '' || displayName === '' || phoneAlias === '') return;
                void lancer('mint', riderId, async (s) => {
                  const reg = await s.inscrire({ riderId, displayName, phoneAlias });
                  if (reg.kind === 'bad_key') return { ok: false, badKey: true };
                  if (reg.kind === 'unreachable') return { ok: false };
                  // An id a removed rider used is never given again: no code, and he chooses another.
                  if (reg.kind === 'refused' && reg.reason === 'rider_id_retired') return { ok: false, motif: reg.reason };
                  // `already_registered` is not a failure to mint — fall through
                  // and give the existing rider a code, which is what he came for.
                  const a = await s.donnerCode(riderId);
                  // Cleared ONLY on a code that actually came back: a form still
                  // holding the name he just registered reads as « it did not
                  // work » and invites a second submit — which would destroy the
                  // code he is holding. A failure keeps what he typed.
                  if (a.kind === 'ok') {
                    setNouvelId('');
                    setNouveauNom('');
                    setNouveauTel('');
                  }
                  return {
                    ok: a.kind === 'ok',
                    code: a.kind === 'ok' ? a.value : undefined,
                    badKey: a.kind === 'bad_key',
                    ...(a.kind === 'refused' ? { motif: a.reason } : {}),
                  };
                }).then((ok) => {
                  // After « C'est noté », his new rider's page: certifying him is the next step.
                  // The roster was read again before this line, so the page finds him.
                  if (ok) setPage({ kind: 'coursier', id: riderId });
                });
              }}
            />
          </Panel>
        </>
      )}

      {/* ── Founder choice 10 — « ne porte jamais pour ce fournisseur » (pack F-57). ── */}
      {restrictionsVues && (
        <Restrictions cle={cle} relecture={relecture} coursiers={roster} onCleRefusee={onCleRefusee} visible={libre && page === null && onglet === 'restrictions'} />
      )}

      {/* F-70 — the Séra key, removable from this device where it was typed. */}
      {libre && page === null && (
        <View style={{ marginTop: SP.x4, gap: SP.x2 }}>
          <SectionTitle>{t('coursiers.cle_titre')}</SectionTitle>
          <Meta>{t('coursiers.cle_aide')}</Meta>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn kind="secondary" label={t('console.oublier_cle')} onPress={onOublier} />
          </View>
        </View>
      )}
    </View>
  );
  return (
    <>
      {/* Over the lists it is true of; not over a one-time code, while nothing is read. */}
      {libre && page === null && <Meta>{t('console.auto')}</Meta>}
      {bureau}
    </>
  );
}

/** The code this rider holds: another one given since is another code. */
const codeDe = (c: CoursierRow): string => `${c.riderId} ${c.mintedAt ?? ''}`;

/** One rider in the roster (pack F-54): who, his id, whether he holds a code, and whether he can take a course. */
function RangeeCoursier({ c, courses, onOuvrir }: {
  c: CoursierRow;
  /** His courses in progress from the board; `undefined` when the board was not read whole. */
  courses: number | undefined;
  onOuvrir: () => void;
}) {
  const pill = codePillule(c);
  const etat = etatPillule(c);
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button">
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <Text style={NOM} numberOfLines={1}>{c.displayName}</Text>
          <Meta>{c.riderId}</Meta>
          <Chip tone={TON[pill.ton]} label={t(pill.label)} />
          <Text style={CORPS}>{t(etat.label)}</Text>
          {courses === 1 ? <Meta>{t('coursiers.courses_un')}</Meta> : null}
          {courses !== undefined && courses > 1 ? <Meta>{t('coursiers.courses_n').replace('{n}', String(courses))}</Meta> : null}
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * One rider on his own page (pack F-56): his code and whether he can take a
 * course, then the acts, then his removal.
 *
 * ONE PRIMARY, IN PROCESS ORDER (founder reports 2026-08-08): « when I tap
 * donner un code and got the code it comes back again donner un code » — a
 * full-green « Donner un code » over a rider whose code is already ACTIVE
 * reads as « it did not work », and tapping it destroys the live code. And his
 * rider could never take a course because certification had NO button. So:
 * not certified → « Certifier » is the one primary; certified without a code →
 * « Donner un code »; a live code → every code act is secondary.
 */
function PageCoursier({ c, ui, questionCode, setQuestionCode, finDeService, tient, lancer, setAvis, setUi, relu, onRelu }: {
  c: CoursierRow;
  ui: CoursiersUi;
  /** `changee`: it was asked about a code he no longer has. */
  questionCode: 'ouverte' | 'changee' | null;
  setQuestionCode: (ouverte: boolean) => void;
  finDeService: ReactNode;
  /** The parcels Séra's board says he still holds; empty when none or unread. */
  tient: readonly string[];
  lancer: (
    acte: 'mint' | `revoke:${string}` | `certify:${string}` | `reveal:${string}` | `retire:${string}`,
    riderId: string,
    appel: (s: CoursiersServicePort) => Promise<{ ok: boolean; code?: string | undefined; revele?: boolean; badKey?: boolean; motif?: string | undefined }>,
  ) => Promise<boolean>;
  setAvis: (a: string | null) => void;
  setUi: (u: CoursiersUi) => void;
  /** REPONSE-PERDUE — where his removal stands when its answer was lost: the roster read again, then what it found. */
  relu: 'relecture' | 'passe' | 'rien' | 'inconnu' | null;
  onRelu: (etape: 'relecture' | 'passe' | 'rien' | 'inconnu') => void;
}) {
  const pill = codePillule(c);
  const etat = etatPillule(c);
  const mint = (): void => {
    // No silent early return: `lancer` refuses an act while one is in flight
    // and SAYS SO (« un seul geste à la fois »).
    void lancer('mint', c.riderId, async (s) => {
      const a = await s.donnerCode(c.riderId);
      return {
        ok: a.kind === 'ok',
        code: a.kind === 'ok' ? a.value : undefined,
        badKey: a.kind === 'bad_key',
        ...(a.kind === 'refused' ? { motif: a.reason } : {}),
      };
    });
  };
  return (
    <>
      <Panel style={{ gap: SP.x2 }}>
        <Chip
          tone={TON[pill.ton]}
          label={c.mintedAt !== undefined ? `${t(pill.label)} · ${t('coursiers.depuis')} ${dateDite(c.mintedAt)}` : t(pill.label)}
        />
        <Chip tone={TON[etat.ton]} label={t(etat.label)} />
        {c.telephone !== undefined && <Text style={CORPS}>{c.telephone}</Text>}
        <Appeler label={appelerQui(c.displayName)} telephone={c.telephone ?? ''} />
      </Panel>

      <Panel style={{ gap: SP.x3 }}>
        {!c.certified && (
          <Btn
            label={t('coursiers.certifier')}
            icon="check"
            onPress={() => {
              void lancer(`certify:${c.riderId}`, c.riderId, async (s) => {
                const a = await s.certifier(c.riderId);
                return { ok: a.kind === 'ok', badKey: a.kind === 'bad_key' };
              });
            }}
          />
        )}
        {c.hasCode ? (
          <>
            {/* CODE-REVU (founder 2026-08-09): tap and SEE AGAIN the code
                already given. Only codes minted after the ruling can answer;
                older ones say so in one honest line. */}
            {c.revelable ? (
              <Btn
                kind="secondary"
                label={t('coursiers.voir')}
                onPress={() => {
                  void lancer(`reveal:${c.riderId}`, c.riderId, async (s) => {
                    const a = await s.voirCode(c.riderId);
                    if (a.kind === 'refused' && a.reason === 'code_anterieur') {
                      // Stale list: the roster refresh hides the button; the sentence says why.
                      setAvis(t('coursiers.code_anterieur'));
                      return { ok: true, badKey: false };
                    }
                    return {
                      ok: a.kind === 'ok',
                      code: a.kind === 'ok' ? a.value : undefined,
                      revele: true,
                      badKey: a.kind === 'bad_key',
                    };
                  });
                }}
              />
            ) : (
              <Meta>{t('coursiers.code_anterieur')}</Meta>
            )}
            <Meta>{t('coursiers.remplace_note')}</Meta>
            <Btn kind="secondary" label={t('coursiers.donner_nouveau')} onPress={mint} />
            {/* Pack F-56 — taking the code away is destructive (he can no
                longer enter Séra): its own question, its own second tap. */}
            {questionCode === 'ouverte' ? (
              <View style={{ gap: SP.x2 }}>
                <Text style={CORPS}>{t('coursiers.code_retrait_question')}</Text>
                <View style={ACTES}>
                  <Btn
                    kind="danger"
                    label={t('coursiers.code_retrait_oui')}
                    onPress={() => {
                      setQuestionCode(false);
                      void lancer(`revoke:${c.riderId}`, c.riderId, async (s) => {
                        const a = await s.retirerCode(c.riderId);
                        return { ok: a.kind === 'ok', badKey: a.kind === 'bad_key', ...(a.kind === 'refused' ? { motif: a.reason } : {}) };
                      });
                    }}
                  />
                  <Btn kind="quiet" label={t('coursiers.retrait_annuler')} onPress={() => setQuestionCode(false)} />
                </View>
              </View>
            ) : (
              <>
                {questionCode === 'changee' && <Text style={CORPS}>{t('coursiers.question_changee')}</Text>}
                <Btn kind="quiet" label={t('coursiers.retirer')} onPress={() => setQuestionCode(true)} />
              </>
            )}
          </>
        ) : (
          <Btn kind={c.certified ? 'primary' : 'secondary'} label={t('coursiers.donner')} onPress={mint} />
        )}
      </Panel>

      {finDeService}

      {/* ⚠ RETIRER LE COURSIER — off the roster, not just locked out.
          Founder, 2026-08-12. « Retirer le code » keeps the rider and kills his
          key; this erases the row and the key with it. Same two-tap grammar as
          the course removal — a destructive control is the last place to grow
          a second dialect. A refusal is NAMED: a rider carrying a parcel is
          told to end the course, never just « ça n'a pas marché ». */}
      <Panel style={{ gap: SP.x2 }}>
        {ui.busy === `retire:${c.riderId}` ? (
          /* IN FLIGHT, SAID OUT LOUD. The armed question is gone by now
             (`acteDemarre`), so there is no « Oui, le retirer » left to tap
             into silence. */
          <Meta>{t(relu === 'relecture' ? 'reponse.relecture' : 'coursiers.retrait_encours')}</Meta>
        ) : ui.demandeRetrait === c.riderId ? (
          <>
            <Text style={CORPS}>{t('coursiers.retrait_question')}</Text>
            {/* ⚠ THE CUSTODY BOUND, ASKED BEFORE THE TAP — not assumed by the
                server, which cannot see it. Séra's board is not custody truth
                (SE-I04): so the question is put to the one person who knows,
                in words, at the moment of the decision — and « Oui, le
                retirer » IS the answer. */}
            {/* When the board already names parcels in his hands, the
                answer is known: no « oui » to give, the end of service first. */}
            <Notice tone="warning">
              {tient.length > 0 ? t('coursiers.retrait_tient').replace('{ids}', tient.join(' · ')) : t('coursiers.retrait_question_colis')}
            </Notice>
            <View style={ACTES}>
              <Btn
                kind="danger"
                label={t('coursiers.retrait_oui')}
                disabled={tient.length > 0}
                onPress={() => {
                  void lancer(`retire:${c.riderId}`, c.riderId, async (s) => {
                    const a = await s.retirerCoursier(c.riderId);
                    // REPONSE-PERDUE — no answer is not a failed removal: the
                    // roster, read again, says whether he has left.
                    if (reponsePerdue(a)) {
                      onRelu('relecture');
                      const lu = await s.registre();
                      if (lu.kind === 'bad_key') return { ok: false, badKey: true };
                      const inscrit = lu.kind === 'ok' ? encoreInscrit(lu.value, c.riderId) : null;
                      onRelu(inscrit === null ? 'inconnu' : inscrit ? 'rien' : 'passe');
                      return { ok: inscrit === false };
                    }
                    return {
                      ok: a.kind === 'ok',
                      badKey: a.kind === 'bad_key',
                      ...(a.kind === 'refused' ? { motif: a.reason } : {}),
                    };
                  });
                }}
              />
              <Btn kind="quiet" label={t('coursiers.retrait_annuler')} onPress={() => setUi(retraitCoursierAnnule(ui))} />
            </View>
          </>
        ) : (
          <Btn
            kind="quiet"
            label={t('coursiers.retrait_bouton')}
            onPress={() => {
              const asked = retraitCoursierDemande(ui, c.riderId);
              if (asked === null) {
                const refus = refuserActe(ui);
                if (refus !== null) setAvis(t(refus));
                return void 0;
              }
              setUi(asked);
            }}
          />
        )}
        {ui.echec === `retire:${c.riderId}` ? (
          <Text style={CORPS}>{t(relu === 'rien' ? 'reponse.rien' : relu === 'inconnu' ? 'reponse.inconnu' : motifRefusRetrait(ui.motifRetrait ?? ''))}</Text>
        ) : null}
      </Panel>
    </>
  );
}

/** Founder choice 10 — the section and its reads load when he opens the tab, never with the desk. */
const sectionExclusions = (): Promise<typeof import('./exclusions')> => import('./exclusions');

function Restrictions({ cle, relecture, coursiers, onCleRefusee, visible }: {
  cle: string;
  relecture: Relecture | null;
  coursiers: readonly CoursierRow[];
  onCleRefusee: () => void;
  visible: boolean;
}) {
  const [section, setSection] = useState<Awaited<ReturnType<typeof sectionExclusions>> | 'chargement' | 'echec'>('chargement');
  const demander = useCallback((): void => {
    setSection('chargement');
    void sectionExclusions().then(setSection, () => setSection('echec'));
  }, []);
  useEffect(() => {
    demander();
  }, [demander]);
  // Hidden, it takes no room and draws nothing, while the section under it stays mounted with what he chose and what is on the wire.
  return (
    <View style={visible ? { gap: SP.x3 } : { display: 'none' }}>
      {visible && <SectionTitle>{t('coursiers.exclu_titre')}</SectionTitle>}
      {visible && <Meta>{t('coursiers.exclu_sens')}</Meta>}
      {!visible ? null : section === 'chargement' ? (
        <Meta>{t('coursiers.chargement')}</Meta>
      ) : section === 'echec' ? (
        // RECHARGER-1 — after a release this file is gone for good: reloading helps, « Réessayer » stays for a blink.
        <PartieAbsente onReessayer={demander} />
      ) : null}
      {typeof section === 'object' && <section.NePorteJamais cle={cle} relecture={relecture} coursiers={coursiers} onCleRefusee={onCleRefusee} visible={visible} />}
    </View>
  );
}

/** COURSE-REPRISE-1 — why Séra keeps a course with its rider: he checked the
 *  parcel at the stall without sealing it, or he already holds it. */
type Garde = 'verifie' | 'chez_lui';
function gardeDe(answer: CoursierAnswer<unknown>): Garde | null {
  if (answer.kind !== 'refused') return null;
  return answer.reason === 'pickup_verified_not_sealed' ? 'verifie' : answer.reason === 'custody_begun' ? 'chez_lui' : null;
}

/**
 * ═══ PURGE-ESSAI-COURSES — the Séra board, and how he empties it ═══
 *
 * Founder ruling (2026-08-10): « Board yes, custody no » — the test courses
 * leave the dispatch board; the custody ledger stays (append-only proof, on
 * no console). The retire door lives in `logistics-service`; this desk is a
 * second client of the SAME key-gated door it already opens for the roster.
 *
 * NEVER WITH THE ROSTER, DELIBERATELY: the roster read beside it must not be
 * delayed, blanked or failed by a board that is slow. Each desk answers for
 * itself; `relecture` is the board already asked for the whole desk.
 *
 * BOUTIK-R2 phase 3b (pack F-48, F-51 to F-53) — one row per course, and each
 * course on its own page holding the acts its card held, under the same rules.
 * It stays mounted when another tab shows (`visible`), so an act on the wire
 * keeps its answer (« le coursier ne revient pas » keeps its own, per order);
 * it tells the tab its count and closes the page when Séra no longer lists
 * the course.
 */
function CoursesDuTableau({ cle, relecture, onVoirCommande, onCleRefusee, visible, ouverte, onOuvrir, onRetour, onFermer, onPartie, onCompte }: {
  cle: string;
  relecture: Relecture | null;
  onVoirCommande: VoirCommande;
  onCleRefusee: () => void;
  visible: boolean;
  /** The course whose page is open, or null for the list. */
  ouverte: string | null;
  onOuvrir: (orderId: string) => void;
  /** He leaves the page. The two below are the course leaving the board: the list says it. */
  onRetour: () => void;
  onFermer: () => void;
  onPartie: () => void;
  onCompte: (n: number | undefined) => void;
}) {
  const [read, setRead] = useState<CoursesRead>({ kind: 'chargement' });
  const [ui, setUi] = useState<RetraitUi>(RETRAIT_IDLE);
  /** AUDIT-B+2 F-64 — the row whose one-article retire Séra refused
   *  `colis_en_course`: named under it until the next act. */
  const [enMains, setEnMains] = useState<string | null>(null);
  /** RETOUR-NOMMÉ-1 — the row whose retire Séra kept because the buyer paid
   *  (`commande_payee_en_cours`): said under it until the next act. */
  const [payee, setPayee] = useState<string | null>(null);
  /** The take-back of that row: the question asked (and kept while the call is
   *  out), his « he has it » (`gardee`), or how Séra answered. */
  const [reprise, setReprise] = useState<{ orderId: string; etape: 'question' | 'gardee' | Garde | 'echec' | 'rien' } | null>(null);
  const [repriseBusy, setRepriseBusy] = useState(false);
  /** How Séra answered the take-back, said once the row has changed or left
   *  the board: the course taken back, or a course that had already changed. */
  const [avisCarte, setAvisCarte] = useState<string | null>(null);
  /** The orders the last sweep left on the board because their buyer paid. */
  const [gardees, setGardees] = useState<readonly string[]>([]);
  /** « Le coursier ne revient pas » after Séra's yes: the orders whose book half
   *  this device still owes, read again with every board read. */
  const [livres, setLivres] = useState<readonly string[]>(() => livresEnAttente());
  /** REPONSE-PERDUE — a retire or a take-back whose answer never came, on the
   *  course as he saw it: the board read again, then what that read found.
   *  « It went through » leaves the page and is said on the list. */
  const [relu, setRelu] = useState<{ course: CourseRow; acte: 'retrait' | 'reprise'; etape: 'relecture' | 'rien' | 'inconnu' } | null>(null);
  /** ACTUALISER-VRAI-1 — the courses the open question was asked about, as he saw them then. */
  const [posees, setPosees] = useState<readonly CourseRow[]>([]);
  /** The sweep's question closed because one of its courses had changed: said where it stood. */
  const [balayageChange, setBalayageChange] = useState(false);
  const [ordre] = useState(ordreLectures);

  const charger = useCallback(async (enRoute?: Relecture['board'], apresActe = enRoute === undefined): Promise<void> => {
    setLivres(livresEnAttente());
    const service = resolveCoursiersService(cle);
    if (service === null) {
      setRead({ kind: 'echec' });
      return;
    }
    if (apresActe) ordre.acte();
    const n = ordre.demander();
    const answer = await service.courses(enRoute);
    const sort = ordre.arrive(n, answer.kind === 'ok');
    if (sort === 'ignorer') return;
    if (answer.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    if (answer.kind === 'ok') setRead({ kind: 'ok', courses: answer.value });
    else setRead((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : { kind: 'echec' }));
  }, [cle, onCleRefusee, ordre]);

  useEffect(() => {
    void charger();
  }, [charger]);
  // On `relecture` alone: read again under a newer key, an old board's refusal would forget that key.
  useEffect(() => {
    if (relecture !== null) void charger(relecture.board);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relecture]);

  useEffect(() => {
    onCompte(read.kind === 'ok' ? read.courses.length : undefined);
  }, [read, onCompte]);
  // A course Séra no longer lists has no page to stay on: back to the list. When
  // his own act on the page already said what happened, or is about to, that
  // sentence is the one he reads there; otherwise the list says the course has left.
  useEffect(() => {
    if (relu?.etape === 'inconnu' && relu.course.orderId === ouverte) return;
    if (ouverte !== null && read.kind === 'ok' && !read.courses.some((c) => c.orderId === ouverte)) {
      if (avisCarte !== null) onFermer();
      else onPartie();
    }
  }, [ouverte, read, onPartie, onFermer, avisCarte, relu]);
  // A page opens without another course's sentence on it. Leaving a page closes
  // the questions it had open; an act on the wire keeps its own.
  useEffect(() => {
    if (ouverte !== null) {
      setAvisCarte(null);
      return;
    }
    setUi((prev) => (prev.demande !== null ? retraitAnnule(prev) : prev));
    if (!repriseBusy) setReprise((prev) => (prev?.etape === 'question' ? null : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ouverte]);
  // The sweep's question belongs to the list he sees: opening a course or another tab closes it.
  useEffect(() => {
    if (visible && ouverte === null) return;
    setUi((prev) => (prev.sweep.kind === 'demande' ? sweepAnnule(prev) : prev));
    setBalayageChange(false);
  }, [visible, ouverte]);
  // ACTUALISER-VRAI-1 — a question holds for the courses he was shown: a board
  // that has one of them otherwise closes it before he can answer, and he is
  // told. An act on the wire keeps its own; a course that has left closes its
  // page, which says it.
  useLayoutEffect(() => {
    const balayage = ui.sweep.kind === 'demande';
    if (!balayage && ui.demande === null && (reprise?.etape !== 'question' || repriseBusy)) return;
    if (read.kind !== 'ok' || !questionDepassee(posees, read.courses)) return;
    if (balayage) {
      setUi(sweepAnnule(ui));
      setBalayageChange(true);
      return;
    }
    setUi(retraitAnnule(ui));
    if (!repriseBusy) setReprise(null);
    if (read.courses.some((c) => c.orderId === posees[0]?.orderId)) setAvisCarte(t('coursiers.course_reprise_changee'));
  }, [read, ui, reprise, repriseBusy, posees]);

  /** What stands about that course's payment and take-back is over; another course's stays on its page. */
  const clore = (orderId: string): void => {
    setPayee((p) => (p === orderId ? null : p));
    setReprise((r) => (r?.orderId === orderId ? null : r));
  };
  /** His next act on a course speaks for it now; an act lost on another one still waits for its reading. */
  const oublierPerdue = (orderId: string): void => setRelu((r) => (r?.course.orderId === orderId ? null : r));

  /** ONE named call, then the BOARD is asked again — never this screen's hope
   *  that a row is gone. A package a rider carries leaves only whole
   *  (`colisEntier`, COLIS-2); one article of it is refused by name. */
  const retirer = async (orderId: string, colisEntier: boolean): Promise<'ok' | 'bad_key' | 'echec' | 'colis_en_course' | 'payee' | Garde | 'perdue'> => {
    const service = resolveCoursiersService(cle);
    if (service === null) return 'echec';
    setEnMains(null);
    setPayee(null);
    setReprise(null);
    setAvisCarte(null);
    oublierPerdue(orderId);
    const answer = await service.retirerCourse(orderId, mintCommandId(), colisEntier);
    if (answer.kind === 'refused' && answer.reason === 'colis_en_course') {
      setUi(RETRAIT_IDLE);
      setEnMains(orderId);
      return 'colis_en_course';
    }
    // RETOUR-NOMMÉ-1 — the buyer paid and the road has not ended: Séra keeps
    // the course and wrote nothing. Not a failed retire; the caller says it.
    if (answer.kind === 'refused' && answer.reason === 'commande_payee_en_cours') {
      setUi(RETRAIT_IDLE);
      return 'payee';
    }
    // COURSE-REPRISE-1 — the parcel was checked at the stall, or is already
    // with its rider: Séra asks that before the payment, and trying again never
    // helps. The caller says which, with the way out.
    const garde = gardeDe(answer);
    if (garde !== null) {
      setUi(RETRAIT_IDLE);
      return garde;
    }
    // REPONSE-PERDUE — no answer is not a failed retire: it stays in flight
    // until the caller has read the board again.
    if (reponsePerdue(answer)) return 'perdue';
    const settled = retraitSettled(orderId, retraitDepuisAnswer(answer));
    setUi(settled.ui);
    if (settled.then === 'refresh') return 'ok';
    return settled.then === 'bad_key' ? 'bad_key' : 'echec';
  };

  /** COURSE-REPRISE-1 — Séra gave the course back. When the supplier had
   *  confirmed its rider's code, his order book still holds the parcel as
   *  handed over, so the book lets go too and « Course reprise » is said only
   *  after both. While the book does not answer, that half alone stays offered
   *  above the list. `sansReponse`: Séra's answer was lost and its board no
   *  longer has the course with its rider; when his book has the order ended or
   *  its parcel gone, the course left that way, and nobody took it back. Each
   *  end names its orders: he can be on another course's page by then. */
  const finirReprise = async (orderId: string, articles: readonly string[], sansReponse: boolean): Promise<void> => {
    const r = await effacerRemise(orderId);
    clore(orderId);
    if (sansReponse && r?.ok === false && r.reason !== 'unknown_order') {
      setAvisCarte(`${t('coursiers.course_reprise_changee')} ${t('coursiers.absent_commandes').replace('{ids}', articles.join(' · '))}`);
    } else if (r !== null) {
      const dit = r.ok ? phraseReprise(articles) : phraseRefusRemise(r.reason as RemiseRefusNomme, articles);
      setAvisCarte(sansReponse ? `${t('reponse.passe')} ${dit}` : dit);
    }
    void charger(undefined, false);
  };

  /** RETOUR-NOMMÉ-1 — Séra's take-back of ONE course, reached only through
   *  « Non, reprendre la course »: his answer to the custody question is what
   *  the port sends. Then the BOARD is asked again. */
  const reprendre = async (course: CourseRow, assignmentId: string): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null || repriseBusy) return;
    const { orderId } = course;
    setRepriseBusy(true);
    const answer = await service.reprendreCourse(assignmentId, mintCommandId());
    if (reponsePerdue(answer)) return relire(course, 'reprise');
    if (answer.kind === 'ok') {
      ordre.acte();
      await finirReprise(orderId, articlesDe(course), false);
      setRepriseBusy(false);
      return;
    }
    setRepriseBusy(false);
    if (answer.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    if (answer.kind === 'refused' && (answer.reason === 'not_active' || answer.reason === 'unknown_assignment')) {
      // No longer Séra's to take back: the row's question is over and the
      // board read below shows where it is now.
      clore(orderId);
      setAvisCarte(t('coursiers.course_reprise_changee'));
    } else setReprise({ orderId, etape: gardeDe(answer) ?? 'echec' });
    if (answer.kind !== 'unreachable') void charger();
  };

  /**
   * REPONSE-PERDUE — his act's answer never came: it may have happened. The act
   * stays closed to a second send while the BOARD is read again. Then nobody
   * knows, until a board read since his act stands on his screen: this one, one
   * the minute has brought meanwhile, or the next.
   */
  const relire = async (course: CourseRow, acte: 'retrait' | 'reprise'): Promise<void> => {
    setRelu({ course, acte, etape: 'relecture' });
    const service = resolveCoursiersService(cle);
    ordre.acte();
    const n = ordre.demander();
    const board = service === null ? null : await service.tableau();
    if (acte === 'retrait') setUi(RETRAIT_IDLE);
    else {
      setRepriseBusy(false);
      setReprise(null);
    }
    if (board?.kind === 'bad_key') {
      setRelu(null);
      onCleRefusee();
      return;
    }
    if (board?.kind === 'ok' && rangeeRelue(board.value, course.orderId) !== null && ordre.arrive(n, true) === 'ecrire') setRead({ kind: 'ok', courses: courseRows(board.value) });
    setRelu({ course, acte, etape: 'inconnu' });
  };

  /**
   * REPONSE-PERDUE — what that board says of his act. Still as he saw it, the
   * button is his again, and « rien n'a changé » is said for as long as that is
   * true. Off the board, or off its rider for a take-back, it went through; his
   * book's half then follows at once, wherever he is, and names its order.
   * Still there but otherwise, the course changed by itself. That, and a course
   * gone, are said on the list or on its own page: while he is on another
   * course's, they wait for him.
   */
  useLayoutEffect(() => {
    if (relu === null || relu.etape === 'relecture' || read.kind !== 'ok' || !ordre.tient()) return;
    const { course, acte, etape } = relu;
    const rangee = rangeeDe(read.courses, course.orderId);
    const fait = acte === 'retrait' ? rangee === undefined : rangee?.confiee !== true;
    if (rangee !== undefined && !questionDepassee([course], [rangee])) {
      if (etape === 'inconnu') setRelu({ course, acte, etape: 'rien' });
    } else if (etape === 'rien') {
      setRelu(null);
    } else if (fait && acte === 'reprise') {
      setRelu(null);
      void finirReprise(course.orderId, articlesDe(course), true);
    } else if (ouverte === null || ouverte === course.orderId) {
      setRelu(null);
      setAvisCarte(t(fait ? 'reponse.passe' : 'coursiers.course_reprise_changee'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, relu, ouverte]);

  /** An owed book half, named by its order and what is left to do, with the
   *  act's own retry: his book alone, never Séra again. Shown whatever the board read
   *  gave, since his book does not need Séra to answer — on the list, or on
   *  its own course's page, never both. */
  const livreDu = (orderId: string): ReactNode => {
    const fini = (avis: string) => {
      clore(orderId);
      setAvisCarte(avis);
      void charger();
    };
    return (
      <Panel key={`livre-${orderId}`} style={{ gap: SP.x2 }}>
        <NomCommande orderId={orderId} />
        <CoursierAbsent
          cle={cle}
          orderId={orderId}
          onFait={(ids) => fini(phraseReprise(ids.length === 0 ? [orderId] : ids))}
          onRien={() => void charger()}
          onChangee={(raison, ids) => fini(phraseRefusRemise(raison, ids))}
          onCleRefusee={onCleRefusee}
        />
      </Panel>
    );
  };

  if (!visible) return null;

  const reessayer = (
    <View style={{ alignSelf: 'flex-start' }}>
      <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={() => { void charger(); }} />
    </View>
  );
  const pasAJour = read.kind === 'ok' && read.perimee === true ? <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice> : null;
  const enMainsEntier = (c: CourseRow): boolean => c.confiee && c.colis !== undefined;
  const statut = (c: CourseRow): string =>
    c.confiee
      ? t(c.proposee === true ? 'coursiers.course_proposee' : 'coursiers.course_confiee').replace('{n}', c.coursierNom ?? c.coursier ?? '')
      : t('coursiers.course_attente');
  /** One question at a time: the row whose custody question is open, or whose
   *  take-back is out. Its retire lever and the sweep wait for it. */
  const questionOuverte = reprise?.etape === 'question' ? reprise.orderId : null;

  // ── One course on its own page (pack F-51): what it is, then its acts. ──
  if (ouverte !== null) {
    const c = read.kind === 'ok' ? read.courses.find((x) => x.orderId === ouverte) : undefined;
    // REPONSE-PERDUE — what the board read again said about this course's own act.
    const reluRetrait = relu?.course.orderId === ouverte && relu.acte === 'retrait' ? relu.etape : null;
    const reluReprise = relu?.course.orderId === ouverte && relu.acte === 'reprise' ? relu.etape : null;
    const etapeReprise = reprise !== null && reprise.orderId === ouverte ? reprise.etape : null;
    return (
      <View style={{ gap: SP.x4 }}>
        <TeteDePage titre={reference(ouverte)} sous={c === undefined ? undefined : statut(c)} onRetour={onRetour} />
        {pasAJour}
        {avisCarte !== null && <Notice tone="info">{avisCarte}</Notice>}
        {livres.includes(ouverte) && livreDu(ouverte)}
        {c === undefined ? (
          <Panel style={{ gap: SP.x2 }}>
            <Text style={CORPS}>{t('coursiers.courses_echec')}</Text>
            {reessayer}
          </Panel>
        ) : (
          <Panel style={{ gap: SP.x3 }}>
            <Meta>{c.orderId}</Meta>
            {c.colis !== undefined && <Meta>{articlesDits(c.colis)}</Meta>}
            {c.controle !== undefined ? (
              <Meta>
                {t('coursiers.controle_ligne')
                  .replace('{libelle}', t('coursiers.controle_ramassage'))
                  .replace('{ref}', referenceCourte(c.orderId))
                  .replace('{n}', String(c.controle.dwellSec))
                  .replace('{cible}', t(c.controle.withinTarget ? 'coursiers.controle_dans_cible' : 'coursiers.controle_hors_cible'))}
              </Meta>
            ) : null}
            <Joindre nom={c.coursierNom} telephone={c.coursierTel} orderId={c.orderId} onVoirCommande={onVoirCommande} />
            {ui.busy === c.orderId ? (
              <Meta>{t(reluRetrait === 'relecture' ? 'reponse.relecture' : 'coursiers.course_encours')}</Meta>
            ) : ui.demande === c.orderId ? (
              <View style={{ gap: SP.x2 }}>
                {enMainsEntier(c) && c.colis !== undefined ? (
                  <Text style={CORPS}>{t('coursiers.course_question_colis').replace('{n}', String(c.colis.length))}</Text>
                ) : (
                  <Text style={CORPS}>{t('coursiers.course_question')}</Text>
                )}
                {/* COLIS-2 — one article of a waiting package leaves alone;
                    the board files the course under this one, so the others
                    go back to be composed again. */}
                {!c.confiee && c.colis !== undefined ? (
                  <Text style={CORPS}>{t('coursiers.course_colis_attente').replace('{n}', String(c.colis.length))}</Text>
                ) : null}
                {/* A CARRIED COURSE IS THE DANGEROUS ONE — said here, at the
                    moment of the decision (AUDIT-B+2 F-65: what Séra actually
                    does, the same sentence everywhere). */}
                {c.confiee ? <Notice tone="warning">{t('coursiers.course_garde')}</Notice> : null}
                <View style={ACTES}>
                  <Btn
                    kind="danger"
                    label={t('coursiers.course_oui')}
                    onPress={() => {
                      const started = retraitStart(ui, c.orderId);
                      if (started === null) return void 0;
                      setUi(started);
                      void retirer(c.orderId, enMainsEntier(c)).then((r) => {
                        if (r === 'bad_key') onCleRefusee();
                        else if (r === 'ok' || r === 'colis_en_course') void charger();
                        // RETOUR-NOMMÉ-1 — kept by Séra because the buyer paid:
                        // said on the page, and the board asked again.
                        else if (r === 'payee') {
                          setPayee(c.orderId);
                          void charger();
                        } else if (r === 'verifie' || r === 'chez_lui') {
                          setReprise({ orderId: c.orderId, etape: r });
                          void charger();
                        } else if (r === 'perdue') void relire(c, 'retrait');
                      });
                    }}
                  />
                  <Btn kind="quiet" label={t('coursiers.course_annuler')} onPress={() => setUi(retraitAnnule(ui))} />
                </View>
              </View>
            ) : questionOuverte === c.orderId ? null : (
              <View style={{ alignSelf: 'flex-start' }}>
                <Btn
                  kind="secondary"
                  label={t(enMainsEntier(c) ? 'coursiers.course_retirer_colis' : 'coursiers.course_retirer')}
                  onPress={() => {
                    const asked = retraitDemande(ui, c.orderId);
                    if (asked === null) return void 0;
                    if (!repriseBusy) setReprise(null);
                    oublierPerdue(c.orderId);
                    setAvisCarte(null);
                    setPosees([c]);
                    setUi(asked);
                  }}
                />
              </View>
            )}
            {reluRetrait === 'rien' || reluRetrait === 'inconnu' ? (
              <Text style={CORPS}>{t(reluRetrait === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Text>
            ) : ui.echec === c.orderId ? (
              <Text style={CORPS}>{t('coursiers.course_echec')}</Text>
            ) : enMains === c.orderId ? (
              <Text style={CORPS}>{t('coursiers.course_colis_en_mains')}</Text>
            ) : payee === c.orderId || etapeReprise !== null || reluReprise !== null ? (
              <View style={{ gap: SP.x2 }}>
                {payee === c.orderId ? <Text style={CORPS}>{t('coursiers.course_payee')}</Text> : null}
                {/* « Reprendre » only while Séra's board still shows the stall
                    stop ahead: nobody holds the parcel yet. After « Oui, il
                    l'a pris » the course stays with its rider. Séra's refusal
                    because he already has it, or checked it, is said here even
                    once the board read again drops the stall stop, and a
                    take-back on the wire stays said until its own answer. */}
                {etapeReprise === 'chez_lui' ? (
                  <Text style={CORPS}>{t('coursiers.course_reprise_chez_lui')}</Text>
                ) : etapeReprise === 'verifie' ? (
                  // Its book half owed: offered once, at the top of the page, never twice.
                  livres.includes(c.orderId) ? null : (
                    <>
                      {/* A course no rider has any more continues with nobody. */}
                      <Text style={CORPS}>{t(c.confiee ? 'coursiers.course_reprise_verifie' : 'confier.absent_verifie')}</Text>
                      <CoursierAbsent
                        cle={cle}
                        orderId={c.orderId}
                        onFait={(ids, sansReponse) => {
                          setPayee(null);
                          setReprise(null);
                          // REPONSE-PERDUE — Séra's answer was lost and its board said yes: that comes first.
                          setAvisCarte(sansReponse === true ? `${t('reponse.passe')} ${phraseAbsentFait(ids)}` : phraseAbsentFait(ids));
                          void charger();
                        }}
                        onRien={() => setReprise({ orderId: c.orderId, etape: 'rien' })}
                        onChangee={(raison, ids) => {
                          setPayee(null);
                          setReprise(null);
                          setAvisCarte(phraseRefusRemise(raison, ids));
                          void charger();
                        }}
                        onCleRefusee={onCleRefusee}
                      />
                    </>
                  )
                ) : etapeReprise === 'gardee' || (c.reprendre === undefined && !(repriseBusy && questionOuverte === c.orderId)) ? null : questionOuverte === c.orderId ? (
                  <>
                    {/* The articles it carries are named at the top of the page. */}
                    <Text style={CORPS}>{t('coursiers.course_reprendre_question')}</Text>
                    {repriseBusy ? (
                      <Meta>{t(reluReprise === 'relecture' ? 'reponse.relecture' : 'coursiers.course_reprise_encours')}</Meta>
                    ) : (
                      <View style={ACTES}>
                        <Btn
                          kind="secondary"
                          label={t('coursiers.course_reprendre_non')}
                          onPress={() => {
                            if (c.reprendre !== undefined) void reprendre(c, c.reprendre);
                          }}
                        />
                        <Btn kind="secondary" label={t('coursiers.course_reprendre_oui')} onPress={() => setReprise({ orderId: c.orderId, etape: 'gardee' })} />
                      </View>
                    )}
                  </>
                ) : (
                  <>
                    {reluReprise === 'rien' || reluReprise === 'inconnu' ? (
                      <Text style={CORPS}>{t(reluReprise === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Text>
                    ) : etapeReprise === 'echec' ? (
                      <Text style={CORPS}>{t('coursiers.course_reprise_echec')}</Text>
                    ) : etapeReprise === 'rien' ? (
                      <Text style={CORPS}>{t('coursiers.absent_rien')}</Text>
                    ) : (
                      <Meta>{t('coursiers.course_payee_reprendre')}</Meta>
                    )}
                    <View style={{ alignSelf: 'flex-start' }}>
                      <Btn
                        kind="secondary"
                        label={t('coursiers.course_reprendre')}
                        onPress={() => {
                          oublierPerdue(c.orderId);
                          setAvisCarte(null);
                          setPosees([c]);
                          setReprise({ orderId: c.orderId, etape: 'question' });
                        }}
                      />
                    </View>
                  </>
                )}
              </View>
            ) : null}
          </Panel>
        )}
      </View>
    );
  }

  if (read.kind === 'chargement') return <Meta>{t('coursiers.courses_chargement')}</Meta>;
  if (read.kind === 'echec') {
    return (
      <View style={{ gap: SP.x3 }}>
        <Notice tone="warning">{t('coursiers.courses_echec')}</Notice>
        {reessayer}
        {livres.map(livreDu)}
      </View>
    );
  }

  const sweep = ui.sweep;
  const confiees = posees.filter((c) => c.confiee).length;
  return (
    <View style={{ gap: SP.x3 }}>
      {pasAJour}
      {avisCarte !== null && <Notice tone="info">{avisCarte}</Notice>}
      {livres.map(livreDu)}
      {read.courses.length === 0 ? (
        <Meta>{t('coursiers.courses_vide')}</Meta>
      ) : (
        <>
          {read.courses.map((c) => (
            <RangeeCourse key={c.orderId} c={c} statut={statut(c)} enPause={sweep.kind === 'encours'} onOuvrir={() => onOuvrir(c.orderId)} />
          ))}

          {/* The sweep, under the list: one question for the set, the ids it
              named carried inside it, one call per course. */}
          <View style={{ marginTop: SP.x2, paddingTop: SP.x3, borderTopWidth: 1, borderTopColor: R.border, gap: SP.x2 }}>
            {sweep.kind === 'encours' ? (
              <Meta>
                {t('coursiers.courses_balayage_encours')
                  .replace('{n}', String(sweep.faits))
                  .replace('{t}', String(sweep.total))}
              </Meta>
            ) : sweep.kind === 'demande' ? (
              <>
                <Text style={CORPS}>{t('coursiers.courses_balayage_question').replace('{n}', String(sweep.orderIds.length))}</Text>
                {/* AUDIT-B+2 F-65 — the sweep retired carried courses without a
                    word; it now says how many, and what that does. */}
                {confiees > 0 ? (
                  <>
                    <Text style={CORPS}>
                      {confiees === 1
                        ? t('coursiers.courses_balayage_une_confiee')
                        : t('coursiers.courses_balayage_confiees').replace('{c}', String(confiees))}
                    </Text>
                    <Notice tone="warning">{t('coursiers.course_garde')}</Notice>
                  </>
                ) : null}
                {/* Slice 10 verifier — a waiting package leaves by its first
                    article alone (COLIS-2); its mates go back to « Prêt à
                    livrer », as the single retire already says. */}
                {posees.some((c) => !c.confiee && c.colis !== undefined) ? (
                  <Text style={CORPS}>{t('coursiers.courses_balayage_colis')}</Text>
                ) : null}
                <View style={ACTES}>
                  <Btn
                    kind="danger"
                    label={t('coursiers.courses_balayage_oui')}
                    disabled={questionOuverte !== null}
                    onPress={() => {
                      if (questionOuverte !== null) return void 0;
                      const started = sweepStart(ui);
                      if (started === null) return void 0;
                      setUi(started.ui);
                      setGardees([]);
                      void (async () => {
                        let vivant = started.ui;
                        let faits = 0;
                        let echecs = 0;
                        const restees: string[] = [];
                        let cleRefusee = false;
                        for (const orderId of started.orderIds) {
                          // A bag a rider carries is ONE call for the whole bag —
                          // one article of it would be refused every time.
                          const rangee = posees.find((c) => c.orderId === orderId);
                          const r = await retirer(orderId, rangee !== undefined && enMainsEntier(rangee));
                          if (r === 'ok') faits += 1;
                          // RETOUR-NOMMÉ-1 — kept by Séra because the buyer
                          // paid: neither retired nor failed, named at the end.
                          else if (r === 'payee') restees.push(orderId);
                          // One checked at the stall, or with its rider, counts
                          // here too: his own act on its page says why.
                          else {
                            echecs += 1;
                            if (r === 'bad_key') cleRefusee = true;
                          }
                          vivant = sweepAvance(vivant);
                          setUi(vivant);
                          if (cleRefusee) break;
                        }
                        setUi(sweepFini(vivant, faits, echecs));
                        setGardees(restees);
                        if (cleRefusee) onCleRefusee();
                        else void charger();
                      })();
                    }}
                  />
                  <Btn kind="quiet" label={t('coursiers.course_annuler')} onPress={() => setUi(sweepAnnule(ui))} />
                </View>
              </>
            ) : sweep.kind === 'fini' ? (
              <>
                <Meta>
                  {sweep.echecs === 0
                    ? t('coursiers.courses_balayage_fini').replace('{n}', String(sweep.faits))
                    : t('coursiers.courses_balayage_reste')
                        .replace('{n}', String(sweep.faits))
                        .replace('{e}', String(sweep.echecs))}
                </Meta>
                {gardees.length > 0 ? <Meta>{t('coursiers.courses_balayage_payees').replace('{ids}', gardees.join(' · '))}</Meta> : null}
              </>
            ) : (
              <>
                {balayageChange && <Text style={CORPS}>{t('coursiers.question_changee')}</Text>}
                <View style={{ alignSelf: 'flex-start' }}>
                  <Btn
                    kind="quiet"
                    label={t('coursiers.courses_balayage')}
                    // A take-back still on the wire holds its question: the sweep waits, said by a button that cannot be pressed.
                    disabled={questionOuverte !== null}
                    onPress={() => {
                      if (questionOuverte !== null) return void 0;
                      const asked = sweepDemande(ui, read.courses.map((c) => c.orderId));
                      if (asked === null) return void 0;
                      setBalayageChange(false);
                      setPosees(read.courses);
                      setUi(asked);
                    }}
                  />
                </View>
              </>
            )}
          </View>
        </>
      )}
    </View>
  );
}

/** Every order the course carries, named when it comes back. */
const articlesDe = (c: CourseRow): readonly string[] => c.colis ?? [c.orderId];

/** The orders one parcel holds, each by the name every other room gives it. */
const articlesDits = (ids: readonly string[]): string => t('coursiers.course_colis_articles').replace('{ids}', ids.map((id) => reference(id)).join(' · '));

/** One course on Séra's board (pack F-48): which order, who carries it, and what it holds. The whole row opens its page. */
function RangeeCourse({ c, statut, enPause, onOuvrir }: { c: CourseRow; statut: string; enPause: boolean; onOuvrir: () => void }) {
  return (
    <Pressable onPress={onOuvrir} disabled={enPause} accessibilityRole="button">
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <NomCommande orderId={c.orderId} coupe />
          <Chip tone={c.confiee ? 'info' : 'neutral'} label={statut} />
          {c.colis !== undefined && <Text style={PETIT}>{articlesDits(c.colis)}</Text>}
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * CONFIER-PLUS-TARD — his order card's « Confier » comes in THIS file, after
 * the console opens. It shares the rider-absent part and the board's reading
 * with this desk; loaded as a file of its own, the web build moved those
 * shared parts into a common file the console fetches at once (measured: the
 * first load stayed within 342 B of the signed limit). Loaded here, it costs
 * the first load nothing (measured: 3 213 B left).
 */
export { ConfierCoursier, SansCoursier } from '../commandes/confier';
// LIEU-BOUTIQUE-1 — the shop's place is written from « Confier » and from the
// supplier's own page: one form, in this same file, for the same reason.
export { LieuBoutique } from '../commandes/lieu-boutique';
