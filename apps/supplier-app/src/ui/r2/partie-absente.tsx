import { useEffect, useRef, useState, type ReactNode } from 'react';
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

/**
 * A section whose file comes after the console opens. A file that does not
 * come (a page opened with no network after a release) costs that section
 * only: it says so, and « Réessayer » asks for the file again. RECHARGER-1 —
 * after a release the new version may no longer have that file, so it says
 * that too and offers « Recharger la page » first. `titre` names the section
 * above the line when its title lives in the file that did not come.
 * (Here since CONFIER-PLUS-TARD: the console's rooms and his order cards use it.)
 */
export function SectionPlusTard<M>({ charger, attente, titre, children }: {
  charger: () => Promise<M>;
  attente: ReactNode;
  titre?: string;
  children: (m: M) => ReactNode;
}) {
  const [section, setSection] = useState<{ readonly m: M } | 'chargement' | 'echec'>('chargement');
  const monte = useRef(true);
  const demander = (): void => {
    setSection('chargement');
    charger().then(
      (m) => { if (monte.current) setSection({ m }); },
      () => { if (monte.current) setSection('echec'); },
    );
  };
  useEffect(() => {
    monte.current = true;
    demander();
    return () => { monte.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (section === 'chargement') return <>{attente}</>;
  if (section === 'echec') {
    return (
      <View style={{ marginTop: SP.x4 }}>
        <PartieAbsente {...(titre !== undefined ? { titre } : {})} onReessayer={demander} />
      </View>
    );
  }
  return <>{children(section.m)}</>;
}
