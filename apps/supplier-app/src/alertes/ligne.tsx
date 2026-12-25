import { useEffect, useRef, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { LAYOUT, SP } from '../ui/r2/tokens';
import { Btn, Notice } from '../ui/r2/kit';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { readStoredOpsKey, resolveOperationsService } from '../operations/service';
import { ALERTES_RELECTURE_MS, resolveAlertesService } from './service';

/**
 * BOUTIK-R2 phase 5b — Séra's open alerts live in « Incidents », each on its
 * own page. While Séra holds any open, ONE line says how many, and the way
 * there. His rulings of 2026-11-27 and 28 put the alerts above every room so
 * none is missed; this line is what keeps that, and the rider SOS strip stays
 * above every page.
 *
 * Since the last phase (his « agree », 2026-12-14) the line is mounted ONCE,
 * by the console's frame, under the SOS strip: above every page with the menu
 * — Vue d'ensemble, Commandes, Produits, Finances and every room of the desk —
 * and not on « Incidents » itself, nor over the product form or the Studio,
 * which « Voir dans Incidents » would close with his work in it.
 *
 * It says nothing when nothing is known open: the room itself says why (no
 * key, Séra not answering, not linked). What it once read never vanishes
 * without a word: a failed read keeps the count; a refused or missing key
 * keeps it too and says the key is needed (cleared like everywhere else, only
 * if it is still the one Séra refused); a read with entries it could not
 * understand claims no number, since « nothing shown » is not « nothing open ».
 *
 * MESSAGES-EN-RETARD — it also says how many messages his acts left for Shop+
 * or Séra are still not taken past one hour, as the book counts them on his
 * operator key, on the same minute. No operator key on this device: nothing is
 * said about them. A failed read keeps the count it had, and so does a refused
 * key: the rooms that use the key forget it, never this line. Only a read of
 * none takes the count away.
 *
 * ECRAN-ARRETE-1 — and, from the same read, how many suppliers have a page
 * that stopped since his last « J'ai vu ».
 */
interface Etat {
  readonly n: number;
  /** Séra's list held entries this console could not read: no count is claimed. */
  readonly partiel: boolean;
  /** No Séra key on this browser now (never typed, or refused): what was read is no longer re-read. */
  readonly sansCle: boolean;
  /** MESSAGES-EN-RETARD — the book's count of late messages, as last read; 0 says nothing. */
  readonly retards: number;
  /** ECRAN-ARRETE-1 — the suppliers whose page stopped, by the same read. */
  readonly ecrans: number;
}

export function LigneAlertesOuvertes({ onVoir }: { onVoir: () => void }) {
  const [etat, setEtat] = useState<Etat>({ n: 0, partiel: false, sansCle: false, retards: 0, ecrans: 0 });
  const { width } = useWindowDimensions();
  // Lines up with the page under it, like the SOS strip above it.
  const marge = width >= LAYOUT.breakpointDesktop ? SP.x8 : SP.x4;
  const monte = useRef(true);
  const enCours = useRef(false);

  useEffect(() => {
    monte.current = true;
    const lireAlertes = async (): Promise<void> => {
      const k = readStoredCleCoursiers();
      const service = k === null ? null : resolveAlertesService(k);
      if (k === null || service === null) {
        setEtat((e) => ({ ...e, sansCle: true }));
        return;
      }
      const lu = await service.lire();
      if (!monte.current) return;
      if (lu.kind === 'bad_key') {
        if (readStoredCleCoursiers() === k) clearStoredCleCoursiers();
        setEtat((e) => ({ ...e, sansCle: readStoredCleCoursiers() === null }));
      } else if (lu.kind === 'ok') setEtat((e) => ({ ...e, n: lu.alertes.length, partiel: lu.entreesIllisibles, sansCle: false }));
      // A read that fails keeps what it had: an alert shown must not vanish because the network did.
    };
    const lireRetards = async (): Promise<void> => {
      const cle = readStoredOpsKey();
      const ops = cle === null ? null : resolveOperationsService();
      if (cle === null || ops === null) {
        setEtat((e) => ({ ...e, retards: 0, ecrans: 0 }));
        return;
      }
      const r = await ops.listRetards(cle);
      if (monte.current && r.ok) setEtat((e) => ({ ...e, retards: r.total, ecrans: r.ecrans.length }));
    };
    const lire = async (): Promise<void> => {
      if (enCours.current) return;
      enCours.current = true;
      try {
        await Promise.all([lireAlertes(), lireRetards()]);
      } finally {
        enCours.current = false;
      }
    };
    void lire();
    const arreter = rafraichirQuandVisible(lire, ALERTES_RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, []);

  const { n, partiel, sansCle, retards, ecrans } = etat;
  const alertes = n > 0 || partiel;
  if (!alertes && retards === 0 && ecrans === 0) return null;
  return (
    <View style={{ paddingHorizontal: marge, paddingTop: SP.x3, gap: SP.x2, alignItems: 'flex-start' }}>
      {alertes && (
        <Notice tone="danger">
          {partiel ? t('incidents.ligne_partielle') : n === 1 ? t('incidents.ligne_une') : t('incidents.ligne_n').replace('{n}', String(n))}
        </Notice>
      )}
      {alertes && sansCle && <Notice tone="warning">{t('alertes.sans_cle')}</Notice>}
      {retards > 0 && (
        <Notice tone="warning">
          {retards === 1 ? t('incidents.ligne_retard_un') : t('incidents.ligne_retards_n').replace('{n}', String(retards))}
        </Notice>
      )}
      {ecrans > 0 && (
        <Notice tone="warning">
          {ecrans === 1 ? t('incidents.ligne_ecran_un') : t('incidents.ligne_ecrans_n').replace('{n}', String(ecrans))}
        </Notice>
      )}
      <Btn kind="secondary" label={t('incidents.voir')} onPress={onVoir} />
    </View>
  );
}
