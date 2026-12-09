import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { BtnGhost, C07BtnPrimary, Card, Input } from '../v2/components';
import { mintCommandId } from '../offline/commandId';
import { resolveCoursiersService, type CoursierAnswer, type CoursiersServicePort, type NextOwner } from './service';
import {
  LEVIERS_IDLE,
  SAISIE_VIDE,
  annuler,
  cleRemise,
  commencer,
  composerFenetre,
  demander,
  echoue,
  nextOwnerKey,
  phraseDepuis,
  phraseFenetre,
  raisonKey,
  refReprise,
  refusFinKey,
  refusFixerKey,
  refusRenvoiKey,
  remiseMots,
  remiseRelue,
  renvoiArticles,
  reussi,
  saisieKey,
  tableauLeviers,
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

const TITRE = role({ f: 'BG', w: 800, s: 17 }, P.ink);
const CORPS = role({ f: 'IS', w: 400, s: 13 }, P.sub);
const NOM = role({ f: 'BG', w: 800, s: 15 }, P.ink);
const PETIT = role({ f: 'IS', w: 400, s: 12 }, P.sub);
const LIGNE = { marginTop: 14, borderTopWidth: 1, borderTopColor: P.divider, paddingTop: 12, gap: 6 } as const;

type Lecture = { readonly kind: 'chargement' } | { readonly kind: 'echec' } | { readonly kind: 'ok'; readonly tableau: TableauLeviers };

export interface Leviers {
  readonly lecture: Lecture;
  readonly ui: LeviersUi;
  readonly saisies: Readonly<Record<string, FenetreSaisie>>;
  readonly repreneur: string;
  recharger(): void;
  demander(acte: Acte): void;
  annuler(): void;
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
  /** Only the newest board read writes the desk: an older one landing late never puts back a row Séra already cleared. */
  const derniere = useRef(0);

  // A re-read keeps the rows on screen until Séra's new board lands.
  const recharger = useCallback(async (): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null) return;
    const n = ++derniere.current;
    const answer = await service.tableau();
    if (n !== derniere.current) return;
    if (answer.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    if (answer.kind !== 'ok') {
      setLecture({ kind: 'echec' });
      return;
    }
    const tableau = tableauLeviers(answer.value);
    setUi((prev) => remiseRelue(prev, tableau.bloques));
    setLecture({ kind: 'ok', tableau });
  }, [cle, onCleRefusee]);

  useEffect(() => {
    void recharger();
  }, [recharger]);

  /** ONE call on his word, then the board again. A press while another act is out is answered, not swallowed. */
  const agir = async <T,>(
    acte: Acte,
    empreinte: string,
    appel: (s: CoursiersServicePort, commandId: string) => Promise<CoursierAnswer<T>>,
    refus: (reason: string | null) => string,
    fait: (v: T) => Fait,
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
    saisies,
    repreneur,
    recharger: () => void recharger(),
    demander: (acte) => {
      if (acte.startsWith('fin:') && ui.demande !== acte) setRepreneur('');
      setUi((prev) => demander(prev, acte));
    },
    annuler: () => {
      setRepreneur('');
      setUi((prev) => annuler(prev));
    },
    saisir: (orderId, champ, valeur) => setSaisies((prev) => ({ ...prev, [orderId]: { ...(prev[orderId] ?? SAISIE_VIDE), [champ]: valeur } })),
    setRepreneur,
    debloquer: (row) => {
      const cleRow = cleRemise(row);
      void agir(
        `remise:${cleRow}`,
        '',
        (s, id) => s.debloquer(row.orderIds[0]!, id, row.verrou),
        // Every refusal of a kind reads that kind's one calm sentence; its aide says what to do.
        () => remiseMots(row.verrou).refus,
        () => ({ kind: 'remise', cle: cleRow, orderIds: row.orderIds, ...(row.verrou !== undefined ? { verrou: row.verrou } : {}) }),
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
  return l.ui.attente === acte ? <Text style={PETIT}>{t('coursiers.un_acte')}</Text> : null;
}

function Relire({ l }: { l: Leviers }) {
  return (
    <View style={{ marginTop: 12, alignItems: 'flex-start' }}>
      <BtnGhost label={t('reprog.relire')} onPress={l.recharger} />
    </View>
  );
}

/** The two cards of live rescue work, above the roster. */
export function LeviersCartes({ l }: { l: Leviers }) {
  return (
    <>
      <CodesBloques l={l} />
      <PassagesAFixer l={l} />
    </>
  );
}

function CodesBloques({ l }: { l: Leviers }) {
  const maintenant = new Date();
  return (
    <Card variant="Llg" style={{ marginTop: 16 }}>
      <Text style={TITRE}>{t('remise.section')}</Text>
      {l.ui.faits.map((f, i) =>
        f.kind === 'remise' ? (
          <Text key={`fait-${i}`} style={[CORPS, { marginTop: 8 }]}>{`${f.orderIds.join(' · ')} — ${t(remiseMots(f.verrou).fait)}`}</Text>
        ) : null,
      )}
      {l.lecture.kind === 'chargement' ? <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.chargement')}</Text> : null}
      {l.lecture.kind === 'echec' ? (
        <>
          <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.echec')}</Text>
          <Text style={[PETIT, { marginTop: 4 }]}>{t('reprog.echec_aide')}</Text>
        </>
      ) : null}
      {l.lecture.kind === 'ok' && l.lecture.tableau.bloques.length === 0 ? (
        <Text style={[CORPS, { marginTop: 8 }]}>{t('remise.vide')}</Text>
      ) : null}
      {l.lecture.kind === 'ok'
        ? l.lecture.tableau.bloques.map((row) => {
            const cleRow = cleRemise(row);
            const acte: Acte = `remise:${cleRow}`;
            const mots = remiseMots(row.verrou);
            const depuis = row.depuis === '' ? '' : phraseDepuis('remise.depuis', row.depuis, maintenant);
            const echec = l.ui.echecs[acte];
            return (
              <View key={cleRow} style={LIGNE}>
                <Text style={NOM}>{t(mots.genre)}</Text>
                <Text style={CORPS}>{t(mots.intro)}</Text>
                <Text style={CORPS}>{t(mots.avant)}</Text>
                {row.riderName !== '' ? <Text style={CORPS}>{row.riderName}</Text> : null}
                <Text style={PETIT}>{row.orderIds.join(' · ')}</Text>
                {depuis !== '' ? <Text style={PETIT}>{depuis}</Text> : null}
                {l.ui.enVol === acte ? (
                  <Text style={CORPS}>{t('remise.en_cours')}</Text>
                ) : l.ui.demande === acte ? (
                  <View style={{ marginTop: 6, gap: 8 }}>
                    <Text style={CORPS}>{t(mots.question)}</Text>
                    <Text style={PETIT}>{t('remise.confirmer_aide')}</Text>
                    <C07BtnPrimary label={t('remise.confirmer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.debloquer(row)} />
                    <BtnGhost label={t('remise.annuler')} onPress={l.annuler} />
                  </View>
                ) : (
                  <View style={{ marginTop: 6, gap: 6 }}>
                    <BtnGhost label={t(mots.debloquer)} onPress={() => l.demander(acte)} />
                    {echec !== undefined ? (
                      <>
                        <Text style={CORPS}>{t(echec)}</Text>
                        <Text style={PETIT}>{t('remise.refus_aide')}</Text>
                      </>
                    ) : null}
                    <Attente l={l} acte={acte} />
                  </View>
                )}
              </View>
            );
          })
        : null}
      {l.lecture.kind === 'ok' && l.lecture.tableau.partiel ? (
        <>
          <Text style={[CORPS, { marginTop: 10 }]}>{t('remise.partiel')}</Text>
          <Text style={[PETIT, { marginTop: 4 }]}>{t('remise.partiel_aide')}</Text>
        </>
      ) : null}
      <Relire l={l} />
    </Card>
  );
}

/** « Renvoyer au vendeur » on a row of either list, its question under it when he asked. */
function LevierRenvoi({ l, orderId }: { l: Leviers; orderId: string }) {
  const acte: Acte = `renvoi:${orderId}`;
  const echec = l.ui.echecs[acte];
  if (l.ui.enVol === acte) return <Text style={CORPS}>{t('reprog.en_cours')}</Text>;
  if (l.ui.demande === acte) {
    return (
      <View style={{ marginTop: 6, gap: 8 }}>
        <Text style={CORPS}>{t('reprog.renvoi_titre')}</Text>
        <Text style={PETIT}>{orderId}</Text>
        {/* The money sentence is what the decision means, read before every act. */}
        <Text style={CORPS}>{t('reprog.renvoi_confirm')}</Text>
        <C07BtnPrimary label={t('reprog.renvoi_confirmer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.renvoyer(orderId)} />
        <BtnGhost label={t('coursiers.course_annuler')} onPress={l.annuler} />
      </View>
    );
  }
  return (
    <View style={{ marginTop: 6, gap: 6 }}>
      <BtnGhost label={t('reprog.renvoyer')} onPress={() => l.demander(acte)} />
      {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
      <Attente l={l} acte={acte} />
    </View>
  );
}

function PassagesAFixer({ l }: { l: Leviers }) {
  const maintenant = new Date();
  const tableau = l.lecture.kind === 'ok' ? l.lecture.tableau : null;
  const vide = tableau !== null && tableau.aFixer.length === 0 && tableau.deuxiemes.length === 0;
  return (
    <Card variant="Llg" style={{ marginTop: 16 }}>
      <Text style={TITRE}>{t('reprog.section')}</Text>
      {l.ui.faits.map((f, i) => {
        if (f.kind === 'fixer') {
          return <Text key={`fait-${i}`} style={[CORPS, { marginTop: 8 }]}>{`${f.orderId} — ${phraseFenetre(f.fenetre)} ${t('reprog.fait_aide')}`}</Text>;
        }
        if (f.kind !== 'renvoi') return null;
        return (
          <View key={`fait-${i}`} style={{ marginTop: 8, gap: 4 }}>
            <Text style={CORPS}>{`${f.orderId} — ${t(f.colis === null ? 'reprog.renvoi_fait' : 'reprog.renvoi_fait_colis')}`}</Text>
            {(f.colis === null ? [] : renvoiArticles(f.colis)).map((a) => (
              <Text key={`${a.orderId}-${a.key}`} style={PETIT}>{`${a.orderId} — ${t(a.key)}`}</Text>
            ))}
          </View>
        );
      })}
      {l.lecture.kind === 'chargement' ? <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.chargement')}</Text> : null}
      {l.lecture.kind === 'echec' ? (
        <>
          <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.echec')}</Text>
          <Text style={[PETIT, { marginTop: 4 }]}>{t('reprog.echec_aide')}</Text>
        </>
      ) : null}
      {vide ? (
        <>
          <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.vide')}</Text>
          <Text style={[PETIT, { marginTop: 4 }]}>{t('reprog.vide_aide')}</Text>
        </>
      ) : null}
      {tableau !== null && !vide ? <Text style={[CORPS, { marginTop: 8 }]}>{t('reprog.intro')}</Text> : null}
      {(tableau?.aFixer ?? []).map((course) => {
        const acte: Acte = `fixer:${course.orderId}`;
        const etat = course.riderName === undefined
          ? t(raisonKey(course.reasonCode))
          : `${t(raisonKey(course.reasonCode))} · ${t('reprog.colis_avec')} ${course.riderName}`;
        if (course.retourSeul === true) {
          // Part of the package already rides home: home is the only road left.
          return (
            <View key={course.orderId} style={LIGNE}>
              <Text style={NOM}>{course.orderId}</Text>
              <Text style={CORPS}>{etat}</Text>
              <Text style={CORPS}>{t('reprog.colis_retour_seul')}</Text>
              <LevierRenvoi l={l} orderId={course.orderId} />
            </View>
          );
        }
        const depuis = phraseDepuis('reprog.depuis', course.recordedAt, maintenant);
        const saisie = l.saisies[course.orderId] ?? SAISIE_VIDE;
        const echec = l.ui.echecs[acte];
        return (
          <View key={course.orderId} style={LIGNE}>
            <Text style={NOM}>{course.orderId}</Text>
            <Text style={CORPS}>{etat}</Text>
            {depuis !== '' ? <Text style={PETIT}>{depuis}</Text> : null}
            <Input label={t('reprog.jour')} value={saisie.jour} onChangeText={(v) => l.saisir(course.orderId, 'jour', v)} />
            <Input label={t('reprog.debut')} value={saisie.debut} onChangeText={(v) => l.saisir(course.orderId, 'debut', v)} />
            <Input label={t('reprog.fin')} value={saisie.fin} onChangeText={(v) => l.saisir(course.orderId, 'fin', v)} />
            <Text style={PETIT}>{t('reprog.heures_ouaga')}</Text>
            {l.ui.enVol === acte ? (
              <Text style={CORPS}>{t('reprog.en_cours')}</Text>
            ) : (
              <C07BtnPrimary label={t('reprog.fixer')} icon="check" disabled={l.ui.enVol !== null} onPress={() => l.fixer(course.orderId)} />
            )}
            {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
            <LevierRenvoi l={l} orderId={course.orderId} />
          </View>
        );
      })}
      {(tableau?.deuxiemes ?? []).map((course) => {
        const etat = course.riderName === undefined
          ? t('reprog.deuxieme_etat')
          : `${t('reprog.deuxieme_etat')} · ${t('reprog.colis_avec')} ${course.riderName}`;
        return (
          <View key={course.orderId} style={LIGNE}>
            <Text style={NOM}>{course.orderId}</Text>
            <Text style={CORPS}>{etat}</Text>
            <Text style={PETIT}>{course.fenetre === null ? t('reprog.deuxieme_sans_fenetre') : phraseFenetre(course.fenetre)}</Text>
            <LevierRenvoi l={l} orderId={course.orderId} />
          </View>
        );
      })}
      <Relire l={l} />
    </Card>
  );
}

/**
 * On a rider's card, and only when Séra places a parcel with him and has no
 * shift end allowed yet: let him end his shift with it, naming where it goes
 * next. The question stays open on the wire and after a refusal.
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
        <View style={{ gap: 8 }}>
          <Text style={CORPS}>{t('fin_service.question')}</Text>
          <Text style={PETIT}>{t('fin_service.aide')}</Text>
          {l.ui.enVol === acte ? (
            <Text style={CORPS}>{t('reprog.en_cours')}</Text>
          ) : (
            <>
              <BtnGhost label={t('fin_service.base')} onPress={() => l.autoriserFin(riderId, 'base', garde.packageIds)} />
              <Input label={t('fin_service.coursier_qui')} value={l.repreneur} onChangeText={l.setRepreneur} />
              <BtnGhost label={t('fin_service.autre_coursier')} onPress={() => l.autoriserFin(riderId, 'autre', garde.packageIds)} />
              <BtnGhost label={t('fin_service.annuler')} onPress={l.annuler} />
            </>
          )}
          {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
          <Attente l={l} acte={acte} />
        </View>
      ) : (
        <View style={{ gap: 6 }}>
          <BtnGhost label={t('fin_service.autoriser')} onPress={() => l.demander(acte)} />
          {echec !== undefined ? <Text style={CORPS}>{t(echec)}</Text> : null}
          <Attente l={l} acte={acte} />
        </View>
      );
  }
  if (!fait && levier === null) return null;
  return (
    <View style={{ marginTop: 10, gap: 6 }}>
      {fait ? <Text style={CORPS}>{t('fin_service.fait')}</Text> : null}
      {levier}
    </View>
  );
}
