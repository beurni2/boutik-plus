import { useEffect, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { readStoredCleC, resolveComptesService } from '../operations/dispatch-service';
import { Btn, Notice } from '../ui/r2/kit';
import { LAYOUT, SP } from '../ui/r2/tokens';

/**
 * ARRET-COMMANDES-CONSOLE-1 — while Shop+ takes no new order, his overview says
 * it first, with the way to the page that starts them again: a stop he forgot
 * is a shop that sells nothing.
 *
 * Mounted by the console's frame on « Vue d'ensemble » alone, so every visit
 * asks Shop+ again. No key on this device, or no answer: nothing is said here;
 * the page of the stop says why.
 */
export function RappelArret({ onVoir }: { onVoir: () => void }) {
  const [arretees, setArretees] = useState(false);
  const { width } = useWindowDimensions();
  useEffect(() => {
    let monte = true;
    const cleC = readStoredCleC();
    const comptes = cleC === null ? null : resolveComptesService();
    if (cleC !== null && comptes !== null) {
      void comptes.arretCommandes(cleC).then((r) => {
        if (monte && r.ok) setArretees(r.depuis !== null || r.reglage);
      });
    }
    return () => {
      monte = false;
    };
  }, []);
  if (!arretees) return null;
  return (
    // Lines up with the page under it, like the alerts' line above it.
    <View style={{ paddingHorizontal: width >= LAYOUT.breakpointDesktop ? SP.x8 : SP.x4, paddingTop: SP.x3, gap: SP.x2, alignItems: 'flex-start' }}>
      <Notice tone="warning">{t('accueil.arret')}</Notice>
      <Btn kind="secondary" label={t('accueil.arret_voir')} onPress={onVoir} />
    </View>
  );
}
