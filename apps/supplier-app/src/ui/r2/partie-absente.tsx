import { View } from 'react-native';
import { t } from '../../i18n';
import { Btn, Notice, SectionTitle } from './kit';
import { SP } from './tokens';

/** The page's own reload, where the host has one (the web pages; never the parked phone app). */
function rechargement(): (() => void) | null {
  const lieu = (globalThis as { location?: { reload?: () => void } }).location;
  return typeof lieu?.reload === 'function' ? () => lieu.reload!() : null;
}

/**
 * RECHARGER-1 — a part of the page whose file did not come. After a release,
 * a page left open can ask for a file the new version no longer has: trying
 * again then never helps, and reloading the page does. So it is said, and
 * « Recharger la page » comes first; « Réessayer » stays for a network that
 * only blinked.
 */
export function PartieAbsente({ titre, onReessayer }: { titre?: string; onReessayer: () => void }) {
  const recharger = rechargement();
  return (
    <View style={{ gap: SP.x3, alignItems: 'flex-start' }}>
      {titre !== undefined ? <SectionTitle>{titre}</SectionTitle> : null}
      <Notice tone="warning">{t('partie.absente')}</Notice>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
        {recharger !== null ? <Btn icon="retry" label={t('partie.recharger')} onPress={recharger} /> : null}
        <Btn kind={recharger !== null ? 'secondary' : 'primary'} label={t('coursiers.reessayer')} onPress={onReessayer} />
      </View>
    </View>
  );
}
