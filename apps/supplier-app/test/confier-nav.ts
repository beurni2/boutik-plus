import { act } from 'react-test-renderer';
import { t } from '../src/i18n';
import type { Screen } from './rendu';

/**
 * CONFIER-PLUS-TARD — on an order's page, « Confier » comes in the riders
 * desk's file, after the console opens; while it comes, its place says
 * « Un instant… ». A walk that opened the page waits for it to arrive, as the
 * founder does. Nothing is set behind the screen.
 */
export async function confierArrive(screen: Screen): Promise<void> {
  const attente = t('coursiers.chargement');
  for (let i = 0; i < 200; i += 1) {
    if (!screen.shows(attente)) return;
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    await screen.settle();
  }
  throw new Error(`« Confier » never arrived on the order's page: ${JSON.stringify(screen.texts())}`);
}
