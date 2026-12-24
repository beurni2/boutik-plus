import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { dateDite } from '../ui/dates';
import { useGardeTape } from '../ui/r2/garde-tape';
import { Btn, Chip, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { RAYONS } from '../v2/categorie-details';
import { Choix, ChoixListe } from '../v2/formulaire-r2';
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
 */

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

  const lire = async (): Promise<void> => {
    setEtat({ kind: 'lecture' });
    const r = await service.lireArrets(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (!r.ok && r.reason === 'bad_key') {
      setEtat({ kind: 'refusee' });
      return onCleRefusee();
    }
    setEtat(r.ok ? { kind: 'ok', categories: r.categories } : { kind: 'echec' });
  };
  useEffect(() => {
    void lire();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agir = async (category: string, stopped: boolean): Promise<void> => {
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
