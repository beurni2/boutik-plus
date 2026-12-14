import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — THE COMMANDES TAB READS THE BOOK AGAIN BY ITSELF ═══
 *
 * The founder leaves « Commandes » open. A new order is paid, a message to
 * Séra becomes late: the tab reads the book again every minute
 * (REFRESH_EVERY_MS = 60 000, the period « Opérations » already uses,
 * src/operations/screen.tsx), only while he is looking (the same
 * `rafraichirQuandVisible`), and « Actualiser la liste » asks for it at once.
 * A slow read never lands over a newer one: only the newest read writes the
 * tab (the monotonic read token « Opérations » keeps for its code list).
 *
 * Only `fetch`, the browser storage and the interval clock are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'boutik.operateur.cle';
const REFRESH_EVERY_MS = 60_000;
const BASE = {
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin',
  sellerBasePrice: 9_000, supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-05T07:00:01.000Z',
  productVersionId: 'pv-1', paidAt: '2026-12-05T07:00:00.000Z',
};
const PRETE = { ...BASE, orderId: 'o1', productName: 'Pagne wax', fulfillment: { acceptedAt: '2026-12-05T07:10:00.000Z', readyAt: '2026-12-05T07:30:00.000Z' } };
const NOUVELLE = { ...BASE, orderId: 'o2', productName: 'Bazin riche' };

function routes(etat: { nouvelle: boolean }): Route[] {
  return [
    (path) =>
      path === '/fulfillment/orders'
        ? { status: 200, json: { ok: true, orders: [PRETE, ...(etat.nouvelle ? [NOUVELLE] : [])] } }
        : null,
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  ];
}
const lectures = (calls: { path: string }[]): number => calls.filter((c) => c.path === '/fulfillment/orders').length;
async function minute(s: Screen): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(REFRESH_EVERY_MS);
  });
  await s.settle();
}

beforeEach(() => wiredEnv());
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the Commandes tab reads the book again', () => {
  it('every minute while it is open: a newly paid order appears without leaving the tab', async () => {
    storage({ [OPS]: 'cle-ops' });
    const etat = { nouvelle: false };
    const fil = wire(routes(etat));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(lectures(fil.calls)).toBe(1);
    etat.nouvelle = true;
    await minute(s);
    expect(lectures(fil.calls), 'the tab did not read the book again after a minute').toBe(2);
    expect(s.shows('Bazin riche'), JSON.stringify(s.texts())).toBe(true);
    s.unmount();
  });

  it('« Actualiser la liste » is there, pressable, and reads the book at once', async () => {
    storage({ [OPS]: 'cle-ops' });
    const etat = { nouvelle: false };
    const fil = wire(routes(etat));
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    etat.nouvelle = true;
    expect(s.canPress(t('operations.actualiser')), JSON.stringify(s.texts())).toBe(true);
    await s.press(t('operations.actualiser'));
    await s.settle();
    expect(lectures(fil.calls)).toBe(2);
    expect(s.shows('Bazin riche')).toBe(true);
    s.unmount();
  });

  it('a slow read that answers after a newer one never puts the older list back', async () => {
    storage({ [OPS]: 'cle-ops' });
    const etat = { nouvelle: false };
    wire(routes(etat));
    // The minute's read is held; its answer is the book as it was when asked.
    const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
    let n = 0;
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => {
      lacher = r;
    });
    (globalThis as { fetch: unknown }).fetch = async (i: string, init?: RequestInit) => {
      const chemin = new URL(i, 'http://x').pathname;
      const reponse = inner(i, init);
      if (chemin === '/fulfillment/orders') {
        n += 1;
        if (n === 2) {
          await tenue;
        }
      }
      return reponse;
    };
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await minute(s); // the second read leaves and waits
    etat.nouvelle = true;
    await s.press(t('operations.actualiser')); // the third read answers at once, with the new order
    await s.settle();
    expect(s.shows('Bazin riche')).toBe(true);
    lacher(); // the older answer lands last
    await s.settle();
    await s.settle();
    expect(n).toBe(3);
    expect(s.shows('Bazin riche'), 'the older list was put back over the newer one').toBe(true);
    s.unmount();
  });

  it('a minute whose read gets no answer keeps the book and the opened card on screen, and says so; the next good read clears it', async () => {
    storage({ [OPS]: 'cle-ops' });
    let panne = false;
    // No network for the book's read while `panne`: the fetch rejects, as a browser's does.
    const fil = wire([
      (path) => {
        if (panne && path === '/fulfillment/orders') throw new TypeError('Failed to fetch');
        return null;
      },
      ...routes({ nouvelle: true }),
    ]);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Bazin riche');
    // The order's own page (BOUTIK-R2 phase 3a): its « Retour », its acts, no tab bar.
    const surLaPage = (): boolean => s.canPress('Retour') && s.canPress('Retirer cette commande') && !s.canPress('Incidents');
    expect(surLaPage(), 'the page opened').toBe(true);

    panne = true;
    await minute(s);
    expect(lectures(fil.calls), 'the minute asked the book again').toBe(2);
    expect(s.shows(t('commandes.echec')), `the book was blanked. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows('Bazin riche'), 'the order left the screen').toBe(true);
    expect(surLaPage(), 'the opened page closed').toBe(true);
    expect(s.shows(t('commandes.lecture_partielle')), 'the read that did not answer is not said').toBe(true);

    panne = false;
    await minute(s);
    expect(lectures(fil.calls)).toBe(3);
    expect(s.shows(t('commandes.lecture_partielle')), 'the line outlived a good read').toBe(false);
    expect(surLaPage(), 'the page stays open').toBe(true);
    s.unmount();
  });
});
