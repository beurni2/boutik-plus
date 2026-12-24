import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { quandOuaga } from '../sos/view';
import { dateDite } from '../ui/dates';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { useGardeTape } from '../ui/r2/garde-tape';
import { Btn, Chip, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { RAYONS } from '../v2/categorie-details';
import { Choix, ChoixListe } from '../v2/formulaire-r2';
import type { ArretCommandesResult, ComptesServicePort } from './dispatch-service';
import { Question } from './revendeuses';
import type { CategorieArretee, OperationsServicePort } from './service';

/**
 * ARRET-CATEGORIE-1 — Paramètres › « Arrêter les ventes » (Execution Contract
 * §7.2, the kill switch of « any single product category »).
 *
 * The page says what the BOOK says: which categories are stopped and since
 * when, or that nothing is. He picks one on the shelves of the product form,
 * says yes once, and the list the book answers is what he reads. A list that
 * could not be read claims nothing and offers no act, only « Réessayer »: « on
 * ne sait pas » is never « rien n'est arrêté ».
 *
 * Left open, both stops ask again every minute, without a word, so the page
 * never keeps saying what was true an hour ago: he may stop on his phone and
 * read on his computer. Never under an open question, nor under the shelves: a
 * line that moves, or an « Oui » that turns into the other one, would take his
 * finger. And only the newest answer writes the page.
 */

const RELECTURE_MS = 60_000;

const NOM = ty(TY.bodyStrong, R.ink);
const ALERTE = ty(TY.denseStrong, R.warningText);
const COLONNE = { gap: SP.x3, maxWidth: LAYOUT.maxReading } as const;

type Etat =
  | { readonly kind: 'lecture' }
  /** The board above already says the key was refused: the page claims nothing under it. */
  | { readonly kind: 'refusee' }
  | { readonly kind: 'echec' }
  | { readonly kind: 'ok'; readonly categories: readonly CategorieArretee[] };

export function ArretCategories({ service, opsKey, onCleRefusee }: {
  service: OperationsServicePort;
  opsKey: string;
  onCleRefusee: () => void;
}) {
  const [etat, setEtat] = useState<Etat>({ kind: 'lecture' });
  const [rayons, setRayons] = useState(false);
  const [question, setQuestion] = useState<{ readonly category: string; readonly stopped: boolean } | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [rate, setRate] = useState(false);
  const vientDeSOuvrir = useGardeTape(question === null ? null : `${String(question.stopped)}:${question.category}`);

  const tour = useRef(0);
  const occupe = useRef(false);
  occupe.current = question !== null || rayons || envoi;

  const lire = async (enSilence = false): Promise<void> => {
    const mien = (tour.current += 1);
    if (!enSilence) setEtat({ kind: 'lecture' });
    const r = await service.lireArrets(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (mien !== tour.current || (enSilence && occupe.current)) return;
    if (!r.ok && r.reason === 'bad_key') {
      setEtat({ kind: 'refusee' });
      return onCleRefusee();
    }
    setEtat(r.ok ? { kind: 'ok', categories: r.categories } : { kind: 'echec' });
  };
  useEffect(() => {
    void lire();
    return rafraichirQuandVisible(() => (occupe.current ? undefined : lire(true)), RELECTURE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agir = async (category: string, stopped: boolean): Promise<void> => {
    tour.current += 1; // a read asked before his act no longer writes the page
    setQuestion(null);
    setRayons(false);
    setEnvoi(true);
    setRate(false);
    const r = await service.arreterCategorie(opsKey, category, stopped).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    setEnvoi(false);
    if (!r.ok && r.reason === 'bad_key') {
      setEtat({ kind: 'refusee' });
      return onCleRefusee();
    }
    if (r.ok) return setEtat({ kind: 'ok', categories: r.categories });
    // No answer is not a « no »: the book may have written it before the answer
    // was lost. The list is read again, and the page says what it says now.
    setRate(true);
    void lire();
  };

  if (etat.kind === 'refusee') return null;
  if (etat.kind === 'lecture' || envoi) return <Meta>{t('coursiers.chargement')}</Meta>;
  if (etat.kind === 'echec') {
    return (
      <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
        <Notice tone="warning">{t('arret.lecture_echec')}</Notice>
        <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={() => { void lire(); }} />
      </View>
    );
  }

  const arretees = [...etat.categories].sort((a, b) => (a.since < b.since ? 1 : -1));
  const demande = question === null ? null : (
    <Question
      texte={t(question.stopped ? 'arret.question' : 'arret.remettre_question').replace('{categorie}', question.category)}
      oui={t(question.stopped ? 'arret.oui' : 'arret.remettre_oui')}
      sur={!question.stopped}
      attend={vientDeSOuvrir}
      onOui={() => { void agir(question.category, question.stopped); }}
      onNon={() => setQuestion(null)}
    />
  );
  return (
    <>
      <Meta>{t('arret.sens')}</Meta>
      {rate && <Text style={ALERTE}>{t('arret.incertain')}</Text>}
      {arretees.length === 0 && <Text style={NOM}>{t('arret.aucune')}</Text>}
      {arretees.map((a) => (
        <Panel key={a.category} style={COLONNE}>
          <Text style={NOM}>{a.category}</Text>
          <Chip tone="warning" label={t('arret.depuis').replace('{date}', dateDite(a.since))} />
          {question?.stopped === false && question.category === a.category ? demande : (
            <View style={{ alignItems: 'flex-start' }}>
              <Btn
                kind="secondary"
                label={t('arret.remettre')}
                a11y={`${a.category} : ${t('arret.remettre')}`}
                onPress={() => { setRayons(false); setQuestion({ category: a.category, stopped: false }); }}
              />
            </View>
          )}
        </Panel>
      ))}
      {question?.stopped === true ? (
        <Panel style={COLONNE}>{demande}</Panel>
      ) : rayons ? (
        <Panel style={COLONNE}>
          <SectionTitle>{t('arret.laquelle')}</SectionTitle>
          <View style={{ alignItems: 'flex-start' }}>
            <Btn kind="quiet" label={t('comptes.annuler')} onPress={() => setRayons(false)} />
          </View>
          {RAYONS.map((r) => (
            <View key={r.titre} style={{ gap: SP.x2 }}>
              <Meta strong>{r.titre}</Meta>
              <ChoixListe>
                {r.categories.filter((c) => !arretees.some((a) => a.category === c)).map((c) => (
                  <Choix key={c} label={c} actif={false} onPress={() => setQuestion({ category: c, stopped: true })} />
                ))}
              </ChoixListe>
            </View>
          ))}
        </Panel>
      ) : (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind="secondary" label={t('arret.choisir')} onPress={() => { setQuestion(null); setRayons(true); }} />
        </View>
      )}
    </>
  );
}

/**
 * ARRET-COMMANDES-CONSOLE-1 — on the same page, every new order at once,
 * stopped at Shop+ itself: its buyers get no new price. On its own key and its
 * own read, so neither stop waits for the other.
 *
 * The page says what SHOP+ says, and since when. An answer that did not come
 * claims nothing and offers no act, only « Réessayer »: « on ne sait pas » is
 * never « les clientes peuvent commander ». A stop held by Shop+'s own settings
 * is said as such, without a button: this one could not lift it.
 */
export function ArretCommandes({ comptes, cleC, onCleRefusee }: {
  comptes: ComptesServicePort;
  cleC: string;
  onCleRefusee: () => void;
}) {
  const [etat, setEtat] = useState<ArretCommandesResult | null>(null);
  const [question, setQuestion] = useState(false);
  const [rate, setRate] = useState(false);
  const vientDeSOuvrir = useGardeTape(question ? 'question' : null);

  const tour = useRef(0);
  const occupe = useRef(false);
  occupe.current = question || etat === null;

  const demander = async (stopped?: boolean, enSilence = false): Promise<void> => {
    const mien = (tour.current += 1);
    if (!enSilence) {
      setQuestion(false);
      setEtat(null);
    }
    if (stopped !== undefined) setRate(false);
    const r = await comptes.arretCommandes(cleC, stopped).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (mien !== tour.current || (enSilence && occupe.current)) return;
    if (!r.ok && r.reason === 'unreachable' && stopped !== undefined) {
      // No answer is not a « no »: Shop+ may have written it before the answer
      // was lost. It is asked again, and the page says what it says now.
      setRate(true);
      return demander();
    }
    setEtat(r);
    if (!r.ok && r.reason === 'bad_key') onCleRefusee();
  };
  useEffect(() => {
    void demander();
    return rafraichirQuandVisible(() => (occupe.current ? undefined : demander(undefined, true)), RELECTURE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (etat === null) return <Meta>{t('coursiers.chargement')}</Meta>;
  if (!etat.ok) {
    return (
      <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
        <Notice tone="warning">{t('arret.tout_lecture_echec')}</Notice>
        <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={() => { void demander(); }} />
      </View>
    );
  }
  const arretees = etat.depuis !== null;
  return (
    <Panel style={COLONNE}>
      {rate && <Text style={ALERTE}>{t('arret.tout_incertain')}</Text>}
      {etat.reglage ? (
        <Text style={ALERTE}>{t('arret.tout_reglage')}</Text>
      ) : (
        <>
          {etat.depuis === null ? (
            <Text style={NOM}>{t('arret.tout_ouvert')}</Text>
          ) : (
            <>
              <Text style={ALERTE}>{t('arret.tout_arrete').replace('{quand}', quandOuaga(etat.depuis, new Date()))}</Text>
              <Meta>{t('arret.tout_arrete_sens')}</Meta>
            </>
          )}
          {question ? (
            <Question
              texte={t(arretees ? 'arret.tout_reprendre_question' : 'arret.tout_question')}
              oui={t(arretees ? 'arret.tout_reprendre_oui' : 'arret.tout_oui')}
              sur={arretees}
              attend={vientDeSOuvrir}
              onOui={() => { void demander(!arretees); }}
              onNon={() => setQuestion(false)}
            />
          ) : (
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="secondary" label={t(arretees ? 'arret.tout_reprendre' : 'arret.tout_choisir')} onPress={() => setQuestion(true)} />
            </View>
          )}
        </>
      )}
    </Panel>
  );
}
