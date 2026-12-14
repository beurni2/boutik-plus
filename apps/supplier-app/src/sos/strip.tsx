import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { Btn, Notice, Panel } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { resolveSosService, SOS_RELECTURE_MS, type SosOuvert } from './service';
import { phraseCourse, phraseRecu, quandOuaga, titreSos } from './view';

/**
 * ═══ SOS-DESK — the strip above every screen of the console ═══
 *
 * Mounted ONCE by the shell, above the tab content, so it survives every tab
 * and view switch and keeps reading while he works anywhere in the console.
 * While Séra holds an open SOS, the strip shows it, newest first, until Séra
 * itself answers « acknowledged » to his « J'ai vu, j'appelle », or, on an
 * alert with no name, to his « Fausse alerte ».
 *
 * Every state is said, never implied: no Séra address in this build, no Séra
 * key on this browser, Séra not answering. Those sentences are for the founder
 * only (`operateur`): the same root is a supplier's app. With nothing open,
 * the strip takes no space.
 *
 * A refused key never takes an alert away: what was shown was read from Séra,
 * and Séra still holds it open. The no-key sentence then shows above it, door
 * or no door, because only a browser with a working Séra key could have read it.
 *
 * It re-reads every 15 s while the page is in front of him and not while the
 * tab is hidden (the console's refresh rule, CROISSANCE-1): a hidden strip
 * cannot be seen, and on his return it reads at once.
 */

const CORPS = ty(TY.dense, R.ink);

/** The strip lines up with the page under it: the same side margin at every width. */
function useMarge(): number {
  const { width } = useWindowDimensions();
  return width >= LAYOUT.breakpointDesktop ? SP.x8 : SP.x4;
}

type Envoi = 'envoi' | 'echec';
/** « Fausse alerte » on a card with no name: asked, being sent, or not confirmed by Séra. */
type Fausse = 'question' | 'envoi' | 'echec';

export function SBandeauSos({ operateur }: { operateur: boolean }) {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const relie = typeof base === 'string' && base.trim() !== '';
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());
  const [ouverts, setOuverts] = useState<readonly SosOuvert[]>([]);
  const [illisible, setIllisible] = useState(false);
  const [dernierLu, setDernierLu] = useState<string | null>(null);
  const [envois, setEnvois] = useState<Readonly<Record<string, Envoi>>>({});
  const [fausses, setFausses] = useState<Readonly<Record<string, Fausse>>>({});
  const marge = useMarge();
  const { height } = useWindowDimensions();
  const lectureEnCours = useRef(false);
  const envoisEnCours = useRef(new Set<string>());
  // Séra never reopens an answered alert: a read that left before his answer
  // landed must not bring it back.
  const repondus = useRef(new Set<string>());
  const monte = useRef(true);

  const sansCle = useCallback((): void => {
    setCle(null);
    setIllisible(false);
    setDernierLu(null);
  }, []);

  const cleRefusee = useCallback((refusee: string): void => {
    // Cleared on 401, like every other key in this console, but only if it is
    // still the key Séra refused: one typed meanwhile in « Coursiers » stays.
    if (readStoredCleCoursiers() === refusee) clearStoredCleCoursiers();
    const k = readStoredCleCoursiers();
    if (k === null) sansCle();
    else setCle(k);
  }, [sansCle]);

  const charger = useCallback(async (): Promise<void> => {
    if (lectureEnCours.current) return;
    // Read from the browser each time: the key is typed in « Coursiers ».
    const k = readStoredCleCoursiers();
    if (k === null) {
      sansCle();
      return;
    }
    setCle(k);
    const service = resolveSosService(k);
    if (service === null) return;
    lectureEnCours.current = true;
    try {
      const lu = await service.lire();
      if (!monte.current) return;
      if (lu.kind === 'bad_key') {
        cleRefusee(k);
        return;
      }
      if (lu.kind !== 'ok') {
        // What was read before stays: an alert he was shown must not vanish
        // because the network did.
        setIllisible(true);
        return;
      }
      setOuverts(lu.ouverts.filter((o) => !repondus.current.has(o.commandId)));
      setIllisible(false);
      setDernierLu(new Date().toISOString());
    } finally {
      lectureEnCours.current = false;
    }
  }, [sansCle, cleRefusee]);

  useEffect(() => {
    monte.current = true;
    void charger();
    const arreter = rafraichirQuandVisible(() => {
      void charger();
    }, SOS_RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, [charger]);

  const repondre = useCallback(async (commandId: string): Promise<void> => {
    if (envoisEnCours.current.has(commandId)) return;
    const k = readStoredCleCoursiers();
    const service = k === null ? null : resolveSosService(k);
    if (k === null || service === null) {
      // No key to answer with: say so on the card, never a button that does nothing.
      setEnvois((e) => ({ ...e, [commandId]: 'echec' }));
      return;
    }
    envoisEnCours.current.add(commandId);
    setEnvois((e) => ({ ...e, [commandId]: 'envoi' }));
    try {
      const r = await service.repondre(commandId);
      if (!monte.current) return;
      if (r.kind === 'acknowledged') {
        // Only Séra's word takes the alert away.
        repondus.current.add(commandId);
        setOuverts((o) => o.filter((x) => x.commandId !== commandId));
        setEnvois((e) => {
          const reste = { ...e };
          delete reste[commandId];
          return reste;
        });
        return;
      }
      setEnvois((e) => ({ ...e, [commandId]: 'echec' }));
      if (r.kind === 'bad_key') cleRefusee(k);
    } finally {
      envoisEnCours.current.delete(commandId);
    }
  }, [cleRefusee]);

  const fausse = useCallback((commandId: string, etat: Fausse | null): void => {
    setFausses((f) => {
      const reste = { ...f };
      if (etat === null) delete reste[commandId];
      else reste[commandId] = etat;
      return reste;
    });
  }, []);

  /** His « Oui, fausse alerte »: only Séra's « acknowledged » takes the card away. */
  const direFausse = useCallback(async (commandId: string): Promise<void> => {
    if (envoisEnCours.current.has(commandId)) return;
    const k = readStoredCleCoursiers();
    const service = k === null ? null : resolveSosService(k);
    if (k === null || service === null) {
      fausse(commandId, 'echec');
      return;
    }
    envoisEnCours.current.add(commandId);
    fausse(commandId, 'envoi');
    try {
      const r = await service.fausseAlerte(commandId);
      if (!monte.current) return;
      if (r.kind === 'acknowledged') {
        repondus.current.add(commandId);
        setOuverts((o) => o.filter((x) => x.commandId !== commandId));
        fausse(commandId, null);
        return;
      }
      fausse(commandId, 'echec');
      if (r.kind === 'bad_key') cleRefusee(k);
    } finally {
      envoisEnCours.current.delete(commandId);
    }
  }, [cleRefusee, fausse]);

  if (!relie) return operateur ? <Ligne texte={t('sos.pas_relie')} /> : null;
  if (cle === null && ouverts.length === 0) return operateur ? <Ligne texte={t('sos.sans_cle')} /> : null;
  if (ouverts.length === 0 && !illisible) return null;
  const maintenant = new Date();
  return (
    <View style={{ paddingHorizontal: marge, paddingTop: SP.x3, gap: SP.x2 }}>
      {cle === null ? <Notice tone="warning">{t('sos.sans_cle')}</Notice> : null}
      {illisible ? (
        <Notice tone="warning">
          {dernierLu === null
            ? t('sos.illisible')
            : t('sos.illisible_depuis').replace('{quand}', quandOuaga(dernierLu, maintenant))}
        </Notice>
      ) : null}
      {/* Several open alerts scroll inside half the window: the screen he is on stays reachable. */}
      <ScrollView style={{ maxHeight: height / 2 }} contentContainerStyle={{ gap: SP.x2 }}>
        {ouverts.map((o) => (
          <CarteSos
            key={o.commandId}
            o={o}
            maintenant={maintenant}
            envoi={envois[o.commandId]}
            onRepondre={() => void repondre(o.commandId)}
            faux={fausses[o.commandId]}
            onFausse={() => fausse(o.commandId, 'question')}
            onOui={() => void direFausse(o.commandId)}
            onAnnuler={() => fausse(o.commandId, null)}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function Ligne({ texte }: { texte: string }) {
  const marge = useMarge();
  return (
    <View style={{ paddingHorizontal: marge, paddingTop: SP.x3 }}>
      <Notice tone="warning">{texte}</Notice>
    </View>
  );
}

function CarteSos({ o, maintenant, envoi, onRepondre, faux, onFausse, onOui, onAnnuler }: {
  o: SosOuvert;
  maintenant: Date;
  envoi: Envoi | undefined;
  onRepondre: () => void;
  faux: Fausse | undefined;
  onFausse: () => void;
  onOui: () => void;
  onAnnuler: () => void;
}) {
  const recu = phraseRecu(o.recuA, maintenant);
  return (
    <Panel style={{ gap: SP.x2 }}>
      <Notice tone="danger">{titreSos(o)}</Notice>
      {o.riderId === null ? <Text style={CORPS}>{t('sos.sans_nom')}</Text> : null}
      {recu !== '' ? <Text style={CORPS}>{recu}</Text> : null}
      {/* No course line when the phone did not say: « Pas en course » would be false. */}
      {o.enCourse !== null ? <Text style={CORPS}>{phraseCourse(o.enCourse)}</Text> : null}
      {envoi === 'echec' ? <Text style={CORPS}>{t('sos.ack_echec')}</Text> : null}
      {/* With no rider there is no number to call: the label promises only that he saw it. */}
      <View style={{ alignItems: 'flex-start' }}>
        <Btn
          label={envoi === 'envoi' ? t('sos.envoi') : o.riderId === null ? t('sos.vu_sans_nom') : t('sos.vu')}
          icon="check"
          disabled={envoi === 'envoi' || faux === 'envoi'}
          onPress={onRepondre}
        />
      </View>
      {/* Only an alert with no name may be a pocket press: he is asked first, and « Annuler » sends nothing. */}
      {o.riderId === null && envoi !== 'envoi' ? (
        faux === undefined ? (
          <Btn kind="quiet" label={t('sos.fausse_alerte')} onPress={onFausse} />
        ) : (
          <>
            <Text style={CORPS}>{t('sos.fausse_question')}</Text>
            {faux === 'echec' ? <Text style={CORPS}>{t('sos.ack_echec')}</Text> : null}
            {faux === 'envoi' ? (
              <Text style={CORPS}>{t('sos.envoi')}</Text>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
                <Btn kind="secondary" label={t('sos.fausse_oui')} onPress={onOui} />
                <Btn kind="quiet" label={t('sos.annuler')} onPress={onAnnuler} />
              </View>
            )}
          </>
        )
      ) : null}
    </Panel>
  );
}
