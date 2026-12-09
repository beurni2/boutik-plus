import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, BtnSoft, Card } from '../v2/components';
import { quandOuaga } from '../sos/view';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { resolveHistoriqueService, type AlerteVue } from './historique-service';
import { ligneCommande, titreAlerte } from './view';

/**
 * ═══ ALERTES DÉJÀ VUES — the founder's desk of alerts he has closed ═══
 *
 * Opened from « Voir les alertes déjà vues » under Séra's open alerts on
 * Opérations, and only then: its file comes after the console opens. It reads
 * the newest page first and shows each seen alert with when he closed it;
 * « Voir les plus anciennes » adds the next page under it while Séra names
 * one. Every state is said: reading, nothing seen yet, a page that could not
 * be read (with « Réessayer », which asks for that same page again), no Séra
 * key on this browser. A refused key is cleared like everywhere else in the
 * console, but only if it is still the key Séra refused.
 */

const TITRE = role({ f: 'BG', w: 800, s: 17 }, P.ink);
const TITRE_ALERTE = role({ f: 'BG', w: 800, s: 15 }, P.ink);
const CORPS = role({ f: 'IS', w: 400, s: 13 }, P.sub);

type Etat =
  | { kind: 'lecture' }
  | { kind: 'pret' }
  | { kind: 'echec' }
  | { kind: 'sans_cle' };

export function SHistoriqueAlertes({ onFermer }: { onFermer: () => void }) {
  const [vues, setVues] = useState<readonly AlerteVue[]>([]);
  // The next page's mark; `undefined` until the first page has answered.
  const [suite, setSuite] = useState<string | null | undefined>(undefined);
  const [illisibles, setIllisibles] = useState(false);
  const [etat, setEtat] = useState<Etat>({ kind: 'lecture' });
  const enCours = useRef(false);
  const monte = useRef(true);

  const lire = useCallback(async (depuis: string | null, depuisLeDebut: boolean): Promise<void> => {
    if (enCours.current) return;
    const k = readStoredCleCoursiers();
    if (k === null) {
      setEtat({ kind: 'sans_cle' });
      return;
    }
    const service = resolveHistoriqueService(k);
    if (service === null) {
      setEtat({ kind: 'echec' });
      return;
    }
    enCours.current = true;
    setEtat({ kind: 'lecture' });
    try {
      const page = await service.lirePage(depuis);
      if (!monte.current) return;
      if (page.kind === 'bad_key') {
        if (readStoredCleCoursiers() === k) clearStoredCleCoursiers();
        setEtat({ kind: 'sans_cle' });
        return;
      }
      if (page.kind !== 'ok') {
        // What was read before stays; the same page is asked again on « Réessayer ».
        setEtat({ kind: 'echec' });
        return;
      }
      // A page that overlaps the last one (the book moved between two reads) never shows an alert twice.
      setVues((v) => (depuisLeDebut ? page.vues : [...v, ...page.vues.filter((n) => !v.some((x) => x.id === n.id))]));
      setIllisibles((i) => (depuisLeDebut ? page.entreesIllisibles : i || page.entreesIllisibles));
      setSuite(page.suite);
      setEtat({ kind: 'pret' });
    } finally {
      enCours.current = false;
    }
  }, []);

  useEffect(() => {
    monte.current = true;
    void lire(null, true);
    return () => {
      monte.current = false;
    };
  }, [lire]);

  // A failed next page is asked for again; anything else is read again from the newest page.
  const reessayer = (): void => {
    if (etat.kind === 'echec' && typeof suite === 'string') void lire(suite, false);
    else void lire(null, true);
  };

  const maintenant = new Date();
  return (
    <Card variant="Llg" style={{ marginTop: 16, gap: 8 }}>
      <Text style={TITRE}>{t('alertes.historique_titre')}</Text>
      {vues.map((a) => (
        <LigneVue key={a.id} a={a} maintenant={maintenant} />
      ))}
      {etat.kind === 'pret' && vues.length === 0 && suite === null && !illisibles ? (
        <Text style={CORPS}>{t('alertes.historique_vide')}</Text>
      ) : null}
      {etat.kind === 'lecture' ? <Text style={CORPS}>{t('alertes.historique_lecture')}</Text> : null}
      {etat.kind === 'sans_cle' ? <Banner tone="warn">{t('alertes.sans_cle')}</Banner> : null}
      {etat.kind === 'echec' || (etat.kind === 'pret' && illisibles) ? (
        <>
          <Banner tone="warn">{t('alertes.historique_illisible')}</Banner>
          <View style={{ alignItems: 'flex-start' }}>
            <BtnGhost label={t('coursiers.reessayer')} onPress={reessayer} />
          </View>
        </>
      ) : null}
      {etat.kind === 'pret' && typeof suite === 'string' ? (
        <View style={{ alignItems: 'flex-start' }}>
          <BtnSoft label={t('alertes.historique_plus')} onPress={() => void lire(suite, false)} />
        </View>
      ) : null}
      <View style={{ alignItems: 'flex-start' }}>
        <BtnGhost label={t('perdu.fermer')} onPress={onFermer} />
      </View>
    </Card>
  );
}

function LigneVue({ a, maintenant }: { a: AlerteVue; maintenant: Date }) {
  const quand = quandOuaga(a.vueA, maintenant);
  return (
    <View style={{ gap: 2 }}>
      <Text style={TITRE_ALERTE}>{titreAlerte(a)}</Text>
      <Text style={CORPS}>{ligneCommande(a)}</Text>
      {quand !== '' ? <Text style={CORPS}>{t('alertes.historique_vue').replace('{quand}', quand)}</Text> : null}
    </View>
  );
}
