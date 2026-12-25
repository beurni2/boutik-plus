import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { ordreLectures } from '../ui/ordre-lectures';
import { mintCommandId } from '../offline/commandId';
import { Appeler, appelerQui } from '../commandes/appeler';
import { NomCommande } from '../commandes/reference';
import { resolveCoursiersService, type CoursierAnswer, type CoursiersServicePort, type NextOwner } from './service';
import { reponsePerdue } from './view';
import {
  LEVIERS_IDLE,
  SAISIE_VIDE,
  annuler,
  cleRemise,
  commencer,
  completer,
  composerFenetre,
  demander,
  echoue,
  nextOwnerKey,
  phraseDepuis,
  phraseFenetre,
  questionRelue,
  raisonKey,
  refReprise,
  refusFinKey,
  refusFixerKey,
  refusRenvoiKey,
  remiseApresPerte,
  remiseMots,
  remiseRelue,
  renvoiArticles,
  reussi,
  saisieKey,
  surQuoi,
  tableauLeviers,
  tableauRelu,
  type Acte,
  type CodeBloque,
  type Fait,
  type FenetreSaisie,
  type LeviersUi,
  type TableauLeviers,
} from './leviers-vue';

/**
 * Founder choice 12 — the four rescue buttons on his riders desk, each on
 * Séra's own door with his Séra key: unlock a locked code, fix a rider's next
 * passage, send a parcel back to the seller, let a rider end his shift with a
 * parcel. Séra's board says what each button may act on; every act is asked
 * first (except the fix, whose form is the question), one act is on the wire
 * at a time, its command is reused on a retry, and the board is read again
 * after every yes — a row leaves because Séra says so, never because this
 * screen hoped it would.
 */

const CORPS = ty(TY.dense, R.ink);
const NOM = ty(TY.bodyStrong, R.ink);
/** Two acts side by side, wrapping on a narrow phone. */
const ACTES = { flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 } as const;

type Lecture =
  | { readonly kind: 'chargement' }
  | { readonly kind: 'echec' }
  /** `perimee`: the last read of the whole desk failed; these rows stay, and are said to be old. */
  | { readonly kind: 'ok'; readonly tableau: TableauLeviers; readonly perimee?: true };

export interface Leviers {
  readonly lecture: Lecture;
  readonly ui: LeviersUi;
  /** REPONSE-PERDUE — the act whose answer was lost, while the board is read again. */
  readonly relit: Acte | null;
  readonly saisies: Readonly<Record<string, FenetreSaisie>>;
  readonly repreneur: string;
  /** `enRoute`: the board already asked for the whole desk (zone.tsx), taken as this read. */
  recharger(enRoute: Promise<CoursierAnswer<unknown>>): Promise<void>;
  demander(acte: Acte): void;
  annuler(): void;
  /** Closes an open question that is not on the wire, as leaving its page or tab does. */
  fermerQuestion(): void;
  saisir(orderId: string, champ: keyof FenetreSaisie, valeur: string): void;
  setRepreneur(v: string): void;
  debloquer(row: CodeBloque): void;
  fixer(orderId: string): void;
  renvoyer(orderId: string): void;
  autoriserFin(riderId: string, choix: 'base' | 'autre', packageIds: readonly string[]): void;
}

export function useLeviers(cle: string, onCleRefusee: () => void): Leviers {
  const [lecture, setLecture] = useState<Lecture>({ kind: 'chargement' });
  const [ui, setUi] = useState<LeviersUi>(LEVIERS_IDLE);
  /** What he typed, per course: kept across a refusal, cleared by Séra's yes. */
  const [saisies, setSaisies] = useState<Readonly<Record<string, FenetreSaisie>>>({});
  const [repreneur, setRepreneur] = useState('');
  const [relit, setRelit] = useState<Acte | null>(null);
  const [ordre] = useState(ordreLectures);
  /** The rows as they stand when an answer lands. */
  const lu = useRef(lecture);
  lu.current = lecture;

  /** A board that came back: the rows now, unless a newer one is on screen. */
  const poser = useCallback((n: number, recu: TableauLeviers): boolean => {
    const avant = ordre.tient() && lu.current.kind === 'ok' ? lu.current.tableau : null;
    if (ordre.arrive(n, true) !== 'ecrire') return false;
    const tableau = completer(recu, avant);
    setUi((prev) => questionRelue(remiseRelue(prev, tableau), tableau));
    setLecture({ kind: 'ok', tableau });
    return true;
  }, [ordre]);

  // A re-read keeps the rows on screen until Séra's new board lands.
  const recharger = useCallback(async (enRoute?: Promise<CoursierAnswer<unknown>>): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null) return;
    if (enRoute === undefined) ordre.acte();
    const n = ordre.demander();
    const answer = await (enRoute ?? service.tableau());
    if (answer.kind === 'ok') {
      poser(n, tableauLeviers(answer.value));
      return;
    }
    const sort = ordre.arrive(n, false);
    if (sort === 'ignorer') return;
    if (answer.kind === 'bad_key') onCleRefusee();
    else setLecture((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : { kind: 'echec' }));
  }, [cle, onCleRefusee, ordre, poser]);

  /** REPONSE-PERDUE — what Séra lists after a lost answer: the board read again for it, or a newer one the minute has brought since. */
  const apresPerte = (n: number, relu: CoursierAnswer<unknown>): TableauLeviers | null => {
    const recu = relu.kind === 'ok' ? tableauRelu(relu.value) : null;
    if (recu !== null && poser(n, recu)) return recu;
    return ordre.tient() && lu.current.kind === 'ok' ? lu.current.tableau : null;
  };

  useEffect(() => {
    void recharger();
  }, [recharger]);

  // Stable, so the desk can close an open question when he leaves its page or tab; an act on the wire keeps
  // its own. What he typed for the next owner is cleared when a new end-of-shift question opens.
  const fermerQuestion = useCallback((): void => {
    setUi((prev) => annuler(prev));
  }, []);

  /** ONE call on his word, then the board again. A press while another act is out is answered, not swallowed. */
  const agir = async <T,>(
    acte: Acte,
    empreinte: string,
    appel: (s: CoursiersServicePort, commandId: string) => Promise<CoursierAnswer<T>>,
    refus: (reason: string | null) => string,
    fait: (v: T) => Fait,
    /** REPONSE-PERDUE — what the board, read again after a lost answer, says about this act. */
    relire?: (tableau: TableauLeviers | null) => Fait | 'rien' | 'inconnu',
  ): Promise<boolean> => {
    const service = resolveCoursiersService(cle);
    if (service === null) return false;
    const started = commencer(ui, acte, mintCommandId, empreinte);
    if (started === null) {
      if (ui.enVol !== null) setUi((prev) => ({ ...prev, attente: acte }));
      return false;
    }
    setUi(started.ui);
    const answer = await appel(service, started.commandId);
    if (answer.kind === 'bad_key') {
      setUi(LEVIERS_IDLE);
      onCleRefusee();
      return false;
    }
    // REPONSE-PERDUE — no answer is not a refusal: the act stays on the wire
    // while Séra's board, read again, says whether it happened. Its command is
    // kept unless it did, so a retry stays the same act.
    if (relire !== undefined && reponsePerdue(answer)) {
      setRelit(acte);
      ordre.acte();
      const n = ordre.demander();
      const relu = await service.tableau();
      setRelit(null);
      if (relu.kind === 'bad_key') {
        setUi(LEVIERS_IDLE);
        onCleRefusee();
        return false;
      }
      const verdict = relire(apresPerte(n, relu));
      if (typeof verdict === 'string') {
        setUi((prev) => echoue(prev, acte, verdict === 'rien' ? 'reponse.rien' : 'reponse.inconnu'));
        return false;
      }
      setUi((prev) => reussi(prev, acte, verdict));
      return true;
    }
    if (answer.kind !== 'ok') {
      setUi((prev) => echoue(prev, acte, refus(answer.kind === 'refused' ? answer.reason : null)));
      return false;
    }
    setUi((prev) => reussi(prev, acte, fait(answer.value)));
    void recharger();
    return true;
  };

  return {
    lecture,
    ui,
    relit,
    saisies,
    repreneur,
    recharger,
    demander: (acte) => {
      if (acte.startsWith('fin:') && ui.demande !== acte) setRepreneur('');
      setUi((prev) => demander(prev, acte, lecture.kind === 'ok' ? surQuoi(acte, lecture.tableau) : ''));
    },
    annuler: () => {
      setRepreneur('');
      setUi((prev) => annuler(prev));
    },
    fermerQuestion,
    saisir: (orderId, champ, valeur) => setSaisies((prev) => ({ ...prev, [orderId]: { ...(prev[orderId] ?? SAISIE_VIDE), [champ]: valeur } })),
    setRepreneur,
    debloquer: (row) => {
      const cleRow = cleRemise(row);
      void agir(
        `remise:${cleRow}`,
        // Locked again since, it is another lock: a new command, never the replay of the first unlock.
        row.depuis,
        (s, id) => s.debloquer(row.orderIds[0]!, id, row.verrou),
        // Every refusal of a kind reads that kind's one calm sentence; its aide says what to do.
        () => remiseMots(row.verrou).refus,
        (v) => ({ kind: 'remise', cle: cleRow, orderIds: row.orderIds, status: v.status, ...(row.verrou !== undefined ? { verrou: row.verrou } : {}) }),
        (tableau) => {
          const relu = remiseApresPerte(tableau, cleRow);
          return relu !== 'passe'
            ? relu
            : { kind: 'remise', cle: cleRow, orderIds: row.orderIds, status: 'debloque', sansReponse: true, ...(row.verrou !== undefined ? { verrou: row.verrou } : {}) };
        },
      );
    },
    fixer: (orderId) => {
      const acte: Acte = `fixer:${orderId}`;
      const composee = composerFenetre(saisies[orderId] ?? SAISIE_VIDE, new Date());
      if (!composee.ok) {
        // Said here, nothing sent.
        setUi((prev) => echoue(prev, acte, saisieKey(composee.reason)));
        return;
      }
      const { fenetre } = composee;
      void agir(
        acte,
        `${fenetre.start}|${fenetre.end}`,
        (s, id) => s.reprogrammer(orderId, fenetre, id),
        (reason) => (reason === null ? 'reprog.injoignable' : refusFixerKey(reason)),
        () => ({ kind: 'fixer', orderId, fenetre }),
      ).then((ok) => {
        if (ok) setSaisies(({ [orderId]: _fait, ...reste }) => reste);
      });
    },
    renvoyer: (orderId) => {
      void agir(
        `renvoi:${orderId}`,
        '',
        (s, id) => s.renvoyer(orderId, id),
        (reason) => (reason === null ? 'reprog.injoignable' : refusRenvoiKey(reason)),
        (v) => ({ kind: 'renvoi', orderId, colis: v.colis ?? null }),
      );
    },
    autoriserFin: (riderId, choix, packageIds) => {
      const acte: Acte = `fin:${riderId}`;
      let nextOwner: NextOwner;
      if (choix === 'base') {
        // The base has no task of its own yet: its reference is the parcels themselves.
        nextOwner = { kind: 'return_to_hub_task', ref: packageIds.join(',') };
      } else {
        const qui = refReprise(repreneur);
        if (qui === null) {
          // A hand-over to nobody is refused here, and nothing is sent.
          setUi((prev) => echoue(prev, acte, 'fin_service.coursier_manquant'));
          return;
        }
        nextOwner = { kind: 'reassignment', ref: qui };
      }
      void agir(
        acte,
        '',
        (s, id) => s.autoriserFinDeService(riderId, nextOwner, id),
        (reason) => (reason === null ? 'fin_service.echec' : refusFinKey(reason)),
        () => ({ kind: 'fin', riderId }),
      ).then((ok) => {
        if (ok) setRepreneur('');
      });
    },
  };
}

/** The pressed button waited: another act was still on the wire. */
function Attente({ l, acte }: { l: Leviers; acte: Acte }) {
  return l.ui.attente === acte ? <Meta>{t('coursiers.un_acte')}</Meta> : null;
}

/** His console's way to an order's own page; absent when the desk stands alone. */
export type VoirCommande = ((orderId: string) => void) | undefined;

/**
 * SUIVI-VRAI-1 — what he needs before he acts on a course: its rider to call,
 * and its order, whose page holds the supplier's number and the buyer's.
 */
export function Joindre({ nom, telephone, orderId, onVoirCommande }: {
  nom: string | undefined;
  telephone: string | undefined;
  orderId: string;
  onVoirCommande: VoirCommande;
}) {
  return (
    <View style={ACTES}>
      <Appeler label={appelerQui(nom ?? '')} telephone={telephone ?? ''} />
      {onVoirCommande !== undefined && <Btn kind="secondary" label={t('finances.voir_commande')} onPress={() => onVoirCommande(orderId)} />}
    </View>
  );
}

/**
 * « À régler » — the live rescue work of the riders desk (pack F-58 to F-60):
 * Séra's board, said once when it did not come, then its two lists, and one
 * « Relire », which reads the whole desk again and takes nothing away.
 */
export function LeviersCartes({ l, onRelire, onVoirCommande }: { l: Leviers; onRelire: () => void; onVoirCommande: VoirCommande }) {
  return (
    <View style={{ gap: SP.x5 }}>
      {l.lecture.kind === 'chargement' ? <Meta>{t('reprog.chargement')}</Meta> : null}
      {l.lecture.kind === 'ok' && l.lecture.perimee === true ? <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice> : null}
      {l.lecture.kind === 'echec' ? (
        <View style={{ gap: SP.x1 }}>
          <Notice tone="warning">{t('reprog.echec')}</Notice>
          <Meta>{t('reprog.echec_aide')}</Meta>
        </View>
      ) : null}
      <CodesBloques l={l} onVoirCommande={onVoirCommande} />
      <PassagesAFixer l={l} onVoirCommande={onVoirCommande} />
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn kind="secondary" icon="retry" label={t('reprog.relire')} onPress={onRelire} />
      </View>
    </View>
  );
}

/**
 * Pack F-58 — each locked code by its kind and its parcels: never the code
 * itself, which this desk never holds. Its one act unlocks that lock alone,
 * asked first.
 */
function CodesBloques({ l, onVoirCommande }: { l: Leviers; onVoirCommande: VoirCommande }) {
  const maintenant = new Date();
  return (
    <View style={{ gap: SP.x3 }}>
      <SectionTitle>{t('remise.section')}</SectionTitle>
      {l.ui.faits.map((f, i) =>
        f.kind !== 'remise' ? null : f.status === 'pas_bloque' ? (
          <Notice key={`fait-${i}`} tone="info">{`${f.orderIds.join(' · ')} — ${t('remise.pas_bloque')}`}</Notice>
        ) : (
          <Notice key={`fait-${i}`} tone="success" check>
            {`${f.orderIds.join(' · ')} — ${f.sansReponse === true ? `${t('reponse.passe')} ` : ''}${t(remiseMots(f.verrou).fait)}`}
          </Notice>
        ),
      )}
      {/* « none » only from a board read whole: a partial read may hide the very code he is looking for. */}
      {l.lecture.kind === 'ok' && l.lecture.tableau.bloques.length === 0 && !l.lecture.tableau.partiel ? <Meta>{t('remise.vide')}</Meta> : null}
      {l.lecture.kind === 'ok'
        ? l.lecture.tableau.bloques.map((row) => {
            const cleRow = cleRemise(row);
            const acte: Acte = `remise:${cleRow}`;
            const mots = remiseMots(row.verrou);
            const depuis = row.depuis === '' ? '' : phraseDepuis('remise.depuis', row.depuis, maintenant);
            const echec = l.ui.echecs[acte];
            return (
              <Panel key={cleRow} style={{ gap: SP.x2 }}>
                <Text style={NOM}>{t(mots.genre)}</Text>
                <Text style={CORPS}>{t(mots.intro)}</Text>
                <Text style={CORPS}>{t(mots.avant)}</Text>
                {row.riderName !== '' ? <Text style={CORPS}>{row.riderName}</Text> : null}
                {row.orderIds.map((id) => <NomCommande key={id} orderId={id} />)}
                {depuis !== '' ? <Meta>{depuis}</Meta> : null}
                <Joindre nom={row.riderName} telephone={row.riderTel} orderId={row.orderIds[0]!} onVoirCommande={onVoirCommande} />
                {l.ui.enVol === acte ? (
                  <Meta>{t(l.relit === acte ? 'reponse.relecture' : 'remise.en_cours')}</Meta>
                ) : l.ui.demande === acte ? (
                  <View style={{ gap: SP.x2 }}>
                    <Text style={CORPS}>{t(mots.question)}</Text>
                    <Meta>{t('remise.confirmer_aide')}</Meta>
                    <View style={ACTES}>
                      <Btn label={t('remise.confirmer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.debloquer(row)} />
                      <Btn kind="quiet" label={t('remise.annuler')} onPress={l.annuler} />
                    </View>
                  </View>
                ) : (
                  <View style={{ gap: SP.x2 }}>
                    <View style={{ alignSelf: 'flex-start' }}>
                      <Btn kind="secondary" label={t(mots.debloquer)} onPress={() => l.demander(acte)} />
                    </View>
                    {echec !== undefined ? (
                      <>
                        <Text style={CORPS}>{t(echec)}</Text>
                        {/* « Relisez le tableau » is a refusal's: the other sentences already say what to do. */}
                        {echec === mots.refus && <Meta>{t('remise.refus_aide')}</Meta>}
                      </>
                    ) : null}
                    <Attente l={l} acte={acte} />
                  </View>
                )}
              </Panel>
            );
          })
        : null}
      {l.lecture.kind === 'ok' && l.lecture.tableau.partiel ? (
        <View style={{ gap: SP.x1 }}>
          <Notice tone="info">{t('remise.partiel')}</Notice>
          <Meta>{t('remise.partiel_aide')}</Meta>
        </View>
      ) : null}
    </View>
  );
}

/** « Renvoyer au vendeur » on a row of either list (pack F-60), its question under it when he asked. */
function LevierRenvoi({ l, orderId }: { l: Leviers; orderId: string }) {
  const acte: Acte = `renvoi:${orderId}`;
  const echec = l.ui.echecs[acte];
  if (l.ui.enVol === acte) return <Meta>{t('reprog.en_cours')}</Meta>;
  if (l.ui.demande === acte) {
    return (
      <View style={{ gap: SP.x2 }}>
        <Text style={NOM}>{t('reprog.renvoi_titre')}</Text>
        <Meta>{orderId}</Meta>
        {/* The money sentence is what the decision means, read before every act. */}
        <Text style={CORPS}>{t('reprog.renvoi_confirm')}</Text>
        <View style={ACTES}>
          <Btn label={t('reprog.renvoi_confirmer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.renvoyer(orderId)} />
          <Btn kind="quiet" label={t('coursiers.course_annuler')} onPress={l.annuler} />
        </View>
      </View>
    );
  }
  return (
    <View style={{ gap: SP.x2 }}>
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn kind="secondary" label={t('reprog.renvoyer')} onPress={() => l.demander(acte)} />
      </View>
      {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
      <Attente l={l} acte={acte} />
    </View>
  );
}

/**
 * Pack F-59 — a course whose next passage is his to fix: the day and the two
 * hours, in Ouagadougou time, checked here before anything is sent; nothing is
 * said fixed until Séra says so. Courses already on their second passage are
 * listed under them, with only the way home left.
 */
function PassagesAFixer({ l, onVoirCommande }: { l: Leviers; onVoirCommande: VoirCommande }) {
  const maintenant = new Date();
  const tableau = l.lecture.kind === 'ok' ? l.lecture.tableau : null;
  const vide = tableau !== null && tableau.aFixer.length === 0 && tableau.deuxiemes.length === 0;
  return (
    <View style={{ gap: SP.x3 }}>
      <SectionTitle>{t('reprog.section')}</SectionTitle>
      {l.ui.faits.map((f, i) => {
        if (f.kind === 'fixer') {
          return <Notice key={`fait-${i}`} tone="success" check>{`${f.orderId} — ${phraseFenetre(f.fenetre)} ${t('reprog.fait_aide')}`}</Notice>;
        }
        if (f.kind !== 'renvoi') return null;
        return (
          <View key={`fait-${i}`} style={{ gap: SP.x1 }}>
            <Notice tone="success" check>{`${f.orderId} — ${t(f.colis === null ? 'reprog.renvoi_fait' : 'reprog.renvoi_fait_colis')}`}</Notice>
            {(f.colis === null ? [] : renvoiArticles(f.colis)).map((a) => (
              <Meta key={`${a.orderId}-${a.key}`}>{`${a.orderId} — ${t(a.key)}`}</Meta>
            ))}
          </View>
        );
      })}
      {vide ? (
        <View style={{ gap: SP.x1 }}>
          <Meta>{t('reprog.vide')}</Meta>
          <Meta>{t('reprog.vide_aide')}</Meta>
        </View>
      ) : null}
      {tableau !== null && !vide ? <Text style={CORPS}>{t('reprog.intro')}</Text> : null}
      {(tableau?.aFixer ?? []).map((course) => {
        const acte: Acte = `fixer:${course.orderId}`;
        const etat = course.riderName === undefined
          ? t(raisonKey(course.reasonCode))
          : `${t(raisonKey(course.reasonCode))} · ${t('reprog.colis_avec')} ${course.riderName}`;
        if (course.retourSeul === true) {
          // Part of the package already rides home: home is the only road left.
          return (
            <Panel key={course.orderId} style={{ gap: SP.x2 }}>
              <NomCommande orderId={course.orderId} />
              <Text style={CORPS}>{etat}</Text>
              <Text style={CORPS}>{t('reprog.colis_retour_seul')}</Text>
              <Joindre nom={course.riderName} telephone={course.riderTel} orderId={course.orderId} onVoirCommande={onVoirCommande} />
              <LevierRenvoi l={l} orderId={course.orderId} />
            </Panel>
          );
        }
        const depuis = phraseDepuis('reprog.depuis', course.recordedAt, maintenant);
        const saisie = l.saisies[course.orderId] ?? SAISIE_VIDE;
        const echec = l.ui.echecs[acte];
        return (
          <Panel key={course.orderId} style={{ gap: SP.x3 }}>
            <View style={{ gap: SP.x1 }}>
              <NomCommande orderId={course.orderId} />
              <Text style={CORPS}>{etat}</Text>
              {depuis !== '' ? <Meta>{depuis}</Meta> : null}
            </View>
            <Joindre nom={course.riderName} telephone={course.riderTel} orderId={course.orderId} onVoirCommande={onVoirCommande} />
            <Field label={t('reprog.jour')} value={saisie.jour} onChangeText={(v) => l.saisir(course.orderId, 'jour', v)} />
            <Field label={t('reprog.debut')} value={saisie.debut} onChangeText={(v) => l.saisir(course.orderId, 'debut', v)} />
            <Field label={t('reprog.fin')} value={saisie.fin} onChangeText={(v) => l.saisir(course.orderId, 'fin', v)} />
            <Meta>{t('reprog.heures_ouaga')}</Meta>
            {l.ui.enVol === acte ? (
              <Meta>{t('reprog.en_cours')}</Meta>
            ) : (
              <View style={{ alignSelf: 'flex-start' }}>
                <Btn label={t('reprog.fixer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.fixer(course.orderId)} />
              </View>
            )}
            {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
            <LevierRenvoi l={l} orderId={course.orderId} />
          </Panel>
        );
      })}
      {(tableau?.deuxiemes ?? []).map((course) => {
        const etat = course.riderName === undefined
          ? t('reprog.deuxieme_etat')
          : `${t('reprog.deuxieme_etat')} · ${t('reprog.colis_avec')} ${course.riderName}`;
        return (
          <Panel key={course.orderId} style={{ gap: SP.x2 }}>
            <NomCommande orderId={course.orderId} />
            <Text style={CORPS}>{etat}</Text>
            <Meta>{course.fenetre === null ? t('reprog.deuxieme_sans_fenetre') : phraseFenetre(course.fenetre)}</Meta>
            <Joindre nom={course.riderName} telephone={course.riderTel} orderId={course.orderId} onVoirCommande={onVoirCommande} />
            <LevierRenvoi l={l} orderId={course.orderId} />
          </Panel>
        );
      })}
    </View>
  );
}

/**
 * On a rider's page, and only when Séra places a parcel with him and has no
 * shift end allowed yet (pack F-61): the parcels he holds, then let him end his
 * shift with them, naming where they go next — Séra checks that next owner.
 * The question stays open on the wire and after a refusal.
 */
export function FinDeService({ l, riderId }: { l: Leviers; riderId: string }) {
  const acte: Acte = `fin:${riderId}`;
  const garde = l.lecture.kind === 'ok' ? l.lecture.tableau.gardes[riderId] : undefined;
  const fait = l.ui.faits.some((f) => f.kind === 'fin' && f.riderId === riderId);
  const echec = l.ui.echecs[acte];
  let levier: ReactNode = null;
  if (garde?.enAttente !== undefined && garde.enAttente !== null) {
    levier = <Text style={CORPS}>{`${t('fin_service.en_attente')} · ${t(nextOwnerKey(garde.enAttente))}`}</Text>;
  } else if (garde !== undefined && garde.packageIds.length > 0) {
    levier =
      l.ui.demande === acte ? (
        <View style={{ gap: SP.x3 }}>
          <Text style={NOM}>{t('fin_service.question')}</Text>
          <Meta>{t('fin_service.colis_tenus').replace('{ids}', garde.packageIds.join(' · '))}</Meta>
          <Meta>{t('fin_service.aide')}</Meta>
          {l.ui.enVol === acte ? (
            <Meta>{t('reprog.en_cours')}</Meta>
          ) : (
            <>
              <Btn kind="secondary" label={t('fin_service.base')} onPress={() => l.autoriserFin(riderId, 'base', garde.packageIds)} />
              <Field label={t('fin_service.coursier_qui')} value={l.repreneur} onChangeText={l.setRepreneur} />
              <Btn kind="secondary" label={t('fin_service.autre_coursier')} onPress={() => l.autoriserFin(riderId, 'autre', garde.packageIds)} />
              <Btn kind="quiet" label={t('fin_service.annuler')} onPress={l.annuler} />
            </>
          )}
          {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
          <Attente l={l} acte={acte} />
        </View>
      ) : (
        <View style={{ gap: SP.x2 }}>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn kind="secondary" label={t('fin_service.autoriser')} onPress={() => l.demander(acte)} />
          </View>
          {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
          <Attente l={l} acte={acte} />
        </View>
      );
  }
  if (!fait && levier === null) return null;
  return (
    <Panel style={{ gap: SP.x2 }}>
      {fait ? <Notice tone="success" check>{t('fin_service.fait')}</Notice> : null}
      {levier}
    </Panel>
  );
}
