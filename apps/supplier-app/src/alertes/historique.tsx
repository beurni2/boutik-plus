import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, BtnSoft, Card } from '../v2/components';
import { quandOuaga } from '../sos/view';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { plusRecentesDAbord, resolveHistoriqueService, type AlerteVue } from './historique-service';
import { ligneCommande, titreAlerte } from './view';

/**
 * ═══ ALERTES DÉJÀ VUES — the founder's desk of alerts he has closed ═══
 *
 * Opened from « Voir les alertes déjà vues » under Séra's open alerts on
 * Opérations, and only then: its file comes after the console opens. Séra
 * pages its book in its own storage order, not by time, so the desk reads
 * every page before it shows anything, then shows the alerts he closed
 * newest first, 200 at a time; « Voir les plus anciennes » shows the next 200
 * of what was read, with no new read. Every state is said: reading, nothing
 * seen yet, a book that could not be read whole (with « Réessayer », which
 * picks up at the page that failed and keeps the pages already read), no Séra
 * key on this browser. A refused key is cleared like everywhere else in the
 * console, but only if it is still the key Séra refused.
 */

/** How many seen alerts the desk shows at once, and adds on « Voir les plus anciennes ». */
const PAR_VUE = 200;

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
  const [illisibles, setIllisibles] = useState(false);
  const [montrees, setMontrees] = useState(PAR_VUE);
  const [etat, setEtat] = useState<Etat>({ kind: 'lecture' });
  // What the pages read so far hold, and the mark of the page still to read (`null`: the first).
  const lues = useRef<AlerteVue[]>([]);
  const illisiblesLues = useRef(false);
  const apres = useRef<string | null>(null);
  const enCours = useRef(false);
  const monte = useRef(true);

  const lire = useCallback(async (depuisLeDebut: boolean): Promise<void> => {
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
    if (depuisLeDebut) {
      lues.current = [];
      illisiblesLues.current = false;
      apres.current = null;
    }
    enCours.current = true;
    setEtat({ kind: 'lecture' });
    try {
      for (;;) {
        const page = await service.lirePage(apres.current);
        if (!monte.current) return;
        if (page.kind === 'bad_key') {
          if (readStoredCleCoursiers() === k) clearStoredCleCoursiers();
          setEtat({ kind: 'sans_cle' });
          return;
        }
        if (page.kind !== 'ok') {
          // The pages already read stay; « Réessayer » asks for this one again.
          setEtat({ kind: 'echec' });
          return;
        }
        lues.current = [...lues.current, ...page.vues];
        illisiblesLues.current = illisiblesLues.current || page.entreesIllisibles;
        apres.current = page.suite;
        if (page.suite === null) break;
      }
      setVues(plusRecentesDAbord(lues.current));
      setIllisibles(illisiblesLues.current);
      setMontrees(PAR_VUE);
      setEtat({ kind: 'pret' });
    } finally {
      enCours.current = false;
    }
  }, []);

  useEffect(() => {
    monte.current = true;
    void lire(true);
    return () => {
      monte.current = false;
    };
  }, [lire]);

  // A book cut short picks up at the page that failed; a whole book with entries it could not read is read again.
  const reessayer = (): void => {
    void lire(etat.kind !== 'echec');
  };

  const maintenant = new Date();
  const pret = etat.kind === 'pret';
  return (
    <Card variant="Llg" style={{ marginTop: 16, gap: 8 }}>
      <Text style={TITRE}>{t('alertes.historique_titre')}</Text>
      {pret ? vues.slice(0, montrees).map((a) => <LigneVue key={a.id} a={a} maintenant={maintenant} />) : null}
      {pret && vues.length === 0 && !illisibles ? <Text style={CORPS}>{t('alertes.historique_vide')}</Text> : null}
      {etat.kind === 'lecture' ? <Text style={CORPS}>{t('alertes.historique_lecture')}</Text> : null}
      {etat.kind === 'sans_cle' ? <Banner tone="warn">{t('alertes.sans_cle')}</Banner> : null}
      {etat.kind === 'echec' || (pret && illisibles) ? (
        <>
          <Banner tone="warn">{t('alertes.historique_illisible')}</Banner>
          <View style={{ alignItems: 'flex-start' }}>
            <BtnGhost label={t('coursiers.reessayer')} onPress={reessayer} />
          </View>
        </>
      ) : null}
      {pret && vues.length > montrees ? (
        <View style={{ alignItems: 'flex-start' }}>
          <BtnSoft label={t('alertes.historique_plus')} onPress={() => setMontrees((m) => m + PAR_VUE)} />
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
