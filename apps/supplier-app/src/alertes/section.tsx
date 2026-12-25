import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { TeteDePage } from '../operations/fournisseurs';
import { PartieAbsente } from '../ui/r2/partie-absente';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { quandOuaga } from '../sos/view';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { ALERTES_RELECTURE_MS, resolveAlertesService, type AlerteOuverte } from './service';
import { ligneCommande, phraseArgent, phraseDepuis, phraseGarde, phraseMessage, suiteAlerte, titreAlerte } from './view';

/**
 * ═══ ALERTES — Séra's open problems, in the « Incidents » room ═══
 *
 * BOUTIK-R2 phase 5b (pack F-74, F-84): the open alerts are rows in the
 * Incidents room, each opening its own page; every other room keeps one line
 * with their count (`./ligne.tsx`). While Séra holds an alert open, it shows,
 * in Séra's order, until Séra itself answers his « J'ai vu » with the alert
 * closed. « J'ai vu » closes the ALERT at Séra; it never says the problem is
 * solved. Every state is said, never implied: not linked to Séra, no Séra key
 * on this browser, Séra not answering, an entry of Séra's list it could not
 * read, and the honest empty list.
 *
 * A refused key never takes an alert away: what was shown was read from Séra,
 * and Séra still holds it open. It re-reads once a minute while the page is
 * in front of him, and at once on his return (CROISSANCE-1). The room keeps
 * this section mounted while one of its other pages is open (`visible`), so
 * an alert he closed never comes back from a read that left before.
 */

/** The way home of a cancelled order's sealed parcel, loaded on his first press with the riders desk it belongs to — never with the console. */
const actesRenvoi = (): Promise<typeof import('../coursiers/zone')> => import('../coursiers/zone');

const TITRE = ty(TY.bodyStrong, R.ink);
const CORPS = ty(TY.dense, R.ink);

type Envoi = 'envoi' | 'echec' | 'sans_cle';

export function SAlertesSera({ page, onPage, onRetour, visible, onVoirCommande }: {
  /** The alert whose page is open, by its id; null: the list. */
  page: string | null;
  onPage: (id: string | null) => void;
  /** He leaves the alert's page; `onPage(null)` is the page that closes by itself. */
  onRetour: () => void;
  /** False while another page of the room is open: the reads go on, nothing is drawn. */
  visible: boolean;
  onVoirCommande: (orderId: string) => void;
}) {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const relie = typeof base === 'string' && base.trim() !== '';
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());
  const [alertes, setAlertes] = useState<readonly AlerteOuverte[]>([]);
  const [lu, setLu] = useState(false);
  const [illisible, setIllisible] = useState(false);
  const [entreesIllisibles, setEntreesIllisibles] = useState(false);
  const [dernierLu, setDernierLu] = useState<string | null>(null);
  const [envois, setEnvois] = useState<Readonly<Record<string, Envoi>>>({});
  /** What the list says after a page closed by itself: his « J'ai vu » landed, or Séra closed it. */
  const [apres, setApres] = useState<'vue' | 'fermee' | null>(null);
  const lectureEnCours = useRef(false);
  const envoisEnCours = useRef(new Set<string>());
  // Séra never reopens a closed alert: a read that left before his close
  // landed must not bring it back.
  const fermees = useRef(new Set<string>());
  const monte = useRef(true);
  // The page open NOW: an answer that lands after he moved on must not close another page.
  const pageOuverte = useRef(page);
  pageOuverte.current = page;

  const sansCle = useCallback((): void => {
    setCle(null);
    setIllisible(false);
    setDernierLu(null);
  }, []);

  const cleRefusee = useCallback((refusee: string): void => {
    // Cleared on 401, like every other key in this console, but only if it is
    // still the key Séra refused: one typed meanwhile in « Livraisons » stays.
    if (readStoredCleCoursiers() === refusee) clearStoredCleCoursiers();
    const k = readStoredCleCoursiers();
    if (k === null) sansCle();
    else setCle(k);
  }, [sansCle]);

  const charger = useCallback(async (): Promise<void> => {
    if (lectureEnCours.current) return;
    // Read from the browser each time: the key is typed in « Livraisons ».
    const k = readStoredCleCoursiers();
    if (k === null) {
      sansCle();
      return;
    }
    setCle(k);
    const service = resolveAlertesService(k);
    if (service === null) return;
    lectureEnCours.current = true;
    try {
      const lecture = await service.lire();
      if (!monte.current) return;
      if (lecture.kind === 'bad_key') {
        cleRefusee(k);
        return;
      }
      if (lecture.kind !== 'ok') {
        // What was read before stays: an alert he was shown must not vanish
        // because the network did.
        setIllisible(true);
        return;
      }
      setAlertes(lecture.alertes.filter((a) => !fermees.current.has(a.id)));
      setEntreesIllisibles(lecture.entreesIllisibles);
      setIllisible(false);
      setLu(true);
      setDernierLu(new Date().toISOString());
    } finally {
      lectureEnCours.current = false;
    }
  }, [sansCle, cleRefusee]);

  useEffect(() => {
    monte.current = true;
    void charger();
    const arreter = rafraichirQuandVisible(charger, ALERTES_RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, [charger]);

  // An alert whose page is open and that Séra no longer holds open (closed
  // from another screen, or by Séra): its page closes, and the list says why.
  // When the read held entries it could not understand, the alert may be one
  // of them: the page closes on the list's own « could not be read », never on
  // « closed ».
  const ouverte = page === null ? undefined : alertes.find((a) => a.id === page);
  useEffect(() => {
    if (page !== null && lu && ouverte === undefined) {
      setApres(entreesIllisibles ? null : 'fermee');
      onPage(null);
    }
  }, [page, lu, ouverte, entreesIllisibles, onPage]);

  const marquerVu = useCallback(async (id: string): Promise<void> => {
    if (envoisEnCours.current.has(id)) return;
    const k = readStoredCleCoursiers();
    if (k === null) {
      // No key to close it with: the page says where the key goes, and nothing is sent.
      setEnvois((e) => ({ ...e, [id]: 'sans_cle' }));
      return;
    }
    const service = resolveAlertesService(k);
    if (service === null) {
      setEnvois((e) => ({ ...e, [id]: 'echec' }));
      return;
    }
    envoisEnCours.current.add(id);
    setEnvois((e) => ({ ...e, [id]: 'envoi' }));
    try {
      const r = await service.marquerVu(id);
      if (!monte.current) return;
      if (r.kind === 'vu') {
        // Only Séra's word takes the alert away; its page goes back to the list.
        fermees.current.add(id);
        setAlertes((a) => a.filter((x) => x.id !== id));
        setEnvois((e) => {
          const reste = { ...e };
          delete reste[id];
          return reste;
        });
        // His page, if it is still the one in front of him; the list, if he is on it.
        if (pageOuverte.current === id || pageOuverte.current === null) setApres('vue');
        if (pageOuverte.current === id) onPage(null);
        return;
      }
      setEnvois((e) => ({ ...e, [id]: 'echec' }));
      if (r.kind === 'bad_key') cleRefusee(k);
    } finally {
      envoisEnCours.current.delete(id);
    }
  }, [cleRefusee, onPage]);

  if (!visible) return null;
  const maintenant = new Date();

  if (ouverte !== undefined) {
    return (
      <PageAlerte
        a={ouverte}
        maintenant={maintenant}
        envoi={envois[ouverte.id]}
        sansCle={cle === null}
        onRetour={onRetour}
        onVu={() => void marquerVu(ouverte.id)}
        onVoirCommande={() => onVoirCommande(ouverte.orderId)}
        onCleRefusee={cleRefusee}
      />
    );
  }

  return (
    <View style={{ marginTop: SP.x5, gap: SP.x3 }}>
      <SectionTitle>{t('incidents.alertes_titre')}</SectionTitle>
      {apres !== null && <Notice tone={apres === 'vue' ? 'success' : 'info'} check={apres === 'vue'}>{t(apres === 'vue' ? 'incidents.alerte_vue' : 'incidents.alerte_fermee')}</Notice>}
      {!relie ? (
        <Notice tone="warning">{t('alertes.pas_relie')}</Notice>
      ) : (
        <>
          {cle === null && <Notice tone="warning">{t('alertes.sans_cle')}</Notice>}
          {illisible ? (
            <Notice tone="warning">
              {dernierLu === null
                ? t('alertes.illisible')
                : t('alertes.illisible_depuis').replace('{quand}', quandOuaga(dernierLu, maintenant))}
            </Notice>
          ) : entreesIllisibles ? (
            <Notice tone="warning">{t('alertes.illisible')}</Notice>
          ) : null}
          {cle !== null && !lu && !illisible && <Meta>{t('alertes.historique_lecture')}</Meta>}
          {lu && alertes.length === 0 && !illisible && !entreesIllisibles && <Meta>{t('incidents.alertes_vide')}</Meta>}
          {alertes.map((a) => (
            <RangeeAlerte key={a.id} a={a} maintenant={maintenant} onOuvrir={() => { setApres(null); onPage(a.id); }} />
          ))}
        </>
      )}
    </View>
  );
}

/** F-74 — one open alert in the list: what, which order, since when, not seen yet. */
function RangeeAlerte({ a, maintenant, onOuvrir }: { a: AlerteOuverte; maintenant: Date; onOuvrir: () => void }) {
  const depuis = phraseDepuis(a, maintenant);
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button" accessibilityLabel={`${titreAlerte(a)} · ${ligneCommande(a)}`}>
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <Text style={TITRE}>{titreAlerte(a)}</Text>
          <Text style={CORPS}>{ligneCommande(a)}</Text>
          {depuis !== '' && <Meta>{depuis}</Meta>}
          <Chip tone="warning" label={t('incidents.pas_vue')} />
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * F-84 — ONE ALERT ON ITS OWN PAGE: what Séra says, the order or parcel, the
 * facts it carries, what to do next, the way home of a cancelled sealed
 * parcel where Séra allows it, then « J'ai vu ». The page says that « J'ai vu »
 * closes the alert and does not solve what it is about.
 */
function PageAlerte({ a, maintenant, envoi, sansCle, onRetour, onVu, onVoirCommande, onCleRefusee }: {
  a: AlerteOuverte;
  maintenant: Date;
  envoi: Envoi | undefined;
  /** No Séra key on this browser any more (refused, or never typed): said where it goes. */
  sansCle: boolean;
  onRetour: () => void;
  onVu: () => void;
  onVoirCommande: () => void;
  onCleRefusee: (cle: string) => void;
}) {
  const depuis = phraseDepuis(a, maintenant);
  const message = phraseMessage(a);
  const garde = phraseGarde(a.detail);
  const argent = phraseArgent(a);
  const suite = suiteAlerte(a);
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <TeteDePage titre={titreAlerte(a)} sous={ligneCommande(a)} onRetour={onRetour} />
      <Panel style={{ gap: SP.x2 }}>
        <Chip tone="warning" label={t('incidents.pas_vue')} />
        {depuis !== '' && <Text style={CORPS}>{depuis}</Text>}
        {message !== null && <Text style={CORPS}>{message}</Text>}
        {garde !== null && <Text style={CORPS}>{garde}</Text>}
        {argent !== null && <Text style={CORPS}>{argent}</Text>}
        <Meta>{a.orderId}</Meta>
        <Meta>{t('incidents.source_sera')}</Meta>
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind="secondary" label={t('finances.voir_commande')} onPress={onVoirCommande} />
        </View>
      </Panel>
      {suite !== null && <Notice tone="info">{suite}</Notice>}
      {/* A cancelled order's sealed parcel is on no desk of missed deliveries: its way home is offered here. */}
      {a.scenario === 'order_cancelled_after_seal' && <RenvoiSurAlerte orderId={a.orderId} onCleRefusee={onCleRefusee} />}
      <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
        <Meta>{t('incidents.vu_sens')}</Meta>
        {envoi === 'echec' && <Notice tone="warning">{t('alertes.ack_echec')}</Notice>}
        {(envoi === 'sans_cle' || sansCle) && <Notice tone="warning">{t('alertes.sans_cle')}</Notice>}
        <Btn
          label={envoi === 'envoi' ? t('sos.envoi') : t('alertes.vu')}
          icon="check"
          disabled={envoi === 'envoi'}
          onPress={onVu}
        />
      </View>
    </View>
  );
}

/** « Renvoyer au vendeur » on the alert; the act itself is loaded on the first press and opens on its question. */
function RenvoiSurAlerte({ orderId, onCleRefusee }: { orderId: string; onCleRefusee: (cle: string) => void }) {
  const [m, setM] = useState<typeof import('../coursiers/zone') | null>(null);
  const [echec, setEchec] = useState(false);
  const charger = (): void => {
    setEchec(false);
    actesRenvoi().then((mod) => setM(() => mod), () => setEchec(true));
  };
  if (m !== null) return <m.RenvoiAnnulee orderId={orderId} onCleRefusee={onCleRefusee} />;
  // RECHARGER-1 — its file did not come: after a release, reloading the page is what helps.
  if (echec) return <PartieAbsente onReessayer={charger} />;
  return (
    <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
      <Btn kind="secondary" label={t('reprog.renvoyer')} onPress={charger} />
    </View>
  );
}
