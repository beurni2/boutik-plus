import { Linking } from 'react-native';
import { t } from '../i18n';
import { Btn } from '../ui/r2/kit';
import { numeroAAppeler } from './telephone';

/**
 * « Appeler Issa » — a call button for a number typed by hand, and nothing at
 * all when the text is not one number: the button would dial nothing.
 */
export function Appeler({ label, telephone }: { label: string; telephone: string }) {
  const numero = numeroAAppeler(telephone);
  if (numero === '') return null;
  return (
    <Btn
      kind="secondary"
      label={label}
      onPress={() => {
        // The founder's own device dials; the number never leaves it.
        void Linking.openURL(`tel:${numero}`);
      }}
    />
  );
}

/** « Appeler » and who answers. */
export const appelerQui = (nom: string): string => `${t('commandes.appeler')} ${nom}`;
