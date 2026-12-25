import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Meta, Notice, Panel } from '../ui/r2/kit';
import { TeteDePage } from '../operations/fournisseurs';
import { usePage } from '../ui/haut-de-page';
import { quandOuaga } from '../sos/view';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { plusRecentesDAbord, resolveHistoriqueService, type AlerteVue } from './historique-service';
import { ligneCommande, phraseArgent, phraseDepuis, phraseGarde, phraseMessage, titreAlerte } from './view';

/**
 * ═══ ALERTES DÉJÀ VUES — the founder's desk of alerts he has closed ═══
 *
 * Opened from « Voir les alertes déjà vues » under Séra's open alerts in
 * « Incidents », as a page of the room (BOUTIK-R2 phase 5b, pack F-75); each
 * alert opens its own read-only page. Its file comes with the room. Séra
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

const TITRE_ALERTE = ty(TY.bodyStrong, R.ink);
const CORPS = ty(TY.dense, R.ink);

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
  const [ouverte, setOuverte] = useState<AlerteVue | null>(null);
  const retour = usePage(ouverte === null ? null : `alertes:vue:${ouverte.id}`, () => setOuverte(null));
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
  if (ouverte !== null) return <PageVue a={ouverte} maintenant={maintenant} onRetour={retour} />;
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x3 }}>
      <TeteDePage titre={t('alertes.historique_titre')} sous={t('incidents.historique_sous')} onRetour={onFermer} />
      {etat.kind === 'lecture' && <Meta>{t('alertes.historique_lecture')}</Meta>}
      {etat.kind === 'sans_cle' && <Notice tone="warning">{t('alertes.sans_cle')}</Notice>}
      {etat.kind === 'echec' || (pret && illisibles) ? (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          <Notice tone="warning">{t('alertes.historique_illisible')}</Notice>
          <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={reessayer} />
        </View>
      ) : null}
      {pret && vues.length === 0 && !illisibles && <Meta>{t('alertes.historique_vide')}</Meta>}
      {pret && vues.slice(0, montrees).map((a) => <LigneVue key={a.id} a={a} maintenant={maintenant} onOuvrir={() => setOuverte(a)} />)}
      {pret && vues.length > montrees && (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind="secondary" label={t('alertes.historique_plus')} onPress={() => setMontrees((m) => m + PAR_VUE)} />
        </View>
      )}
    </View>
  );
}

/** F-75 — one alert he closed: what, which order, when he saw it. */
function LigneVue({ a, maintenant, onOuvrir }: { a: AlerteVue; maintenant: Date; onOuvrir: () => void }) {
  const quand = quandOuaga(a.vueA, maintenant);
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button" accessibilityLabel={`${titreAlerte(a)} · ${ligneCommande(a)}`}>
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <Text style={TITRE_ALERTE}>{titreAlerte(a)}</Text>
          <Text style={CORPS}>{ligneCommande(a)}</Text>
          {quand !== '' && <Meta>{t('alertes.historique_vue').replace('{quand}', quand)}</Meta>}
          <Chip tone="neutral" label={t('incidents.vue')} />
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * F-84, read only — an alert he already closed: the facts Séra kept, and
 * when « J'ai vu » was recorded. Seen is not solved, and nothing here acts.
 */
function PageVue({ a, maintenant, onRetour }: { a: AlerteVue; maintenant: Date; onRetour: () => void }) {
  const quand = quandOuaga(a.vueA, maintenant);
  const depuis = phraseDepuis(a, maintenant);
  const message = phraseMessage(a);
  const garde = phraseGarde(a.detail);
  const argent = phraseArgent(a);
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <TeteDePage titre={titreAlerte(a)} sous={ligneCommande(a)} onRetour={onRetour} />
      <Panel style={{ gap: SP.x2 }}>
        <Chip tone="neutral" label={t('incidents.vue')} />
        {depuis !== '' && <Text style={CORPS}>{depuis}</Text>}
        {message !== null && <Text style={CORPS}>{message}</Text>}
        {garde !== null && <Text style={CORPS}>{garde}</Text>}
        {argent !== null && <Text style={CORPS}>{argent}</Text>}
        {quand !== '' && <Text style={CORPS}>{t('alertes.historique_vue').replace('{quand}', quand)}</Text>}
        <Meta>{a.orderId}</Meta>
        <Meta>{t('incidents.source_sera')}</Meta>
      </Panel>
      <Meta>{t('incidents.vue_sens')}</Meta>
    </View>
  );
}
