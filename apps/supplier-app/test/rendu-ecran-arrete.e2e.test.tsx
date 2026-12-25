import React, { useState } from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { admettre } from './admettre';
import { ouvrir } from './console-nav';
import { miniflareDuDepot } from './bundle-voisin';
import { AppV2 } from '../src/v2/AppV2';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { direEcranArrete } from '../src/fournisseur/ecran-arrete';
import { avecLimite } from '../src/ui/limite-erreur';
import { quandOuaga } from '../src/sos/view';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL + THE SEAM — ECRAN-ARRETE-1: from a supplier's page that stopped to « J'ai vu » ═══
 *
 * Each side has its own walks; here they are one line, on the BUILT order
 * service. A supplier's page, whole, inside the boundary its entry gives it,
 * has read their orders when something in it throws: their screen says Boutik+
 * is told. The founder's whole console says it above every page, names them
 * from the card he wrote, and his « J'ai vu » takes away the stop he read and
 * not the one that came while he was reading. What is left is asked of the
 * BOOK, never of the page.
 *
 * The throw is the walk's own, beside the real page: no app code is stubbed.
 * It carries the places a built page's error has, which a test file's has not.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_DIR = fileURLToPath(new URL('../../../services/offer-service', import.meta.url));
const Miniflare = miniflareDuDepot();

const OPS = 'seam-ops-secret-ecran-arrete-kkkk';
const CLE_OPS = 'boutik.operateur.cle';
const CLE_CODE = 'boutik.fournisseur.code';
const JAI_VU = t('alertes.vu');

const PANNE = Object.assign(new TypeError('undefined is not an object'), {
  stack: 'TypeError: undefined is not an object\n    at rendre (https://boutik-plus-fournisseur.pages.dev/_expo/static/js/web/index-1a2b3c4d5e6f70819293a4b5c6d7e8f9.js:12:3456)',
});
let casser = (): void => {};
function Casse(): null {
  const [non, setNon] = useState(false);
  casser = () => setNon(true);
  if (non) throw PANNE;
  return null;
}
const SaPage = avecLimite(function Page() {
  return <><FournisseurApp /><Casse /></>;
}, direEcranArrete);

let livre!: InstanceType<typeof Miniflare>;
let awa!: Awaited<ReturnType<typeof admettre>>;
let dir = '';
const previous = globalThis.fetch;
const erreurs = console.error;

async function demander(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  return JSON.parse(text) as Record<string, unknown>;
}
/** THE BOOK's own word on the pages that stopped. */
const auCarnet = async (): Promise<{ fois: number; dernier: string }[]> => (await demander('/fulfillment/retards'))['ecrans'] as never;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Their phone, their code: the page opens, reads their orders, and stops. */
async function saPageSArrete(): Promise<void> {
  storage({ [CLE_CODE]: awa.code });
  const screen = await mountEcran(<SaPage />, { crashAttendu: true });
  await attendre(screen, () => screen.shows(t('fournisseur.a_jour')), 'their page');
  await act(async () => { casser(); });
  await attendre(screen, () => screen.shows(t('limite.dit')), '« L’équipe Boutik+ est prévenue. »');
  expect(screen.shows(t('limite.titre'))).toBe(true);
  expect(screen.canPress(t('limite.recharger'))).toBe(true);
  screen.unmount();
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ecran-arrete-'));
  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(join(OFFER_DIR, 'dist', 'worker', 'worker.mjs'), 'utf8') }],
    compatibilityDate: /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(join(OFFER_DIR, 'wrangler.toml'), 'utf8'))![1],
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: dir,
    bindings: { FULFILLMENT_OPS_SECRET: OPS },
  });
  awa = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo');
  await demander('/fulfillment/supplier-contact', { supplierId: awa.supplierId, name: 'Awa Ouédraogo', phone: '70 11 22 33' });
}, 60_000);
afterAll(async () => {
  await livre?.dispose();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  console.error = () => {}; // the crash is said there, as it must be
  wiredEnv(); // offer at http://offer.test
  // NOT A FAKE: every call is ROUTED to the real Worker; nothing else is on this network.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host !== 'offer.test') throw new TypeError('Failed to fetch');
    // `keepalive` is a promise the browser keeps by itself: nothing of it is on the wire, and the local runner refuses the word.
    return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, { ...init, keepalive: undefined } as never);
  }) as unknown as typeof globalThis.fetch;
});
afterEach(() => {
  console.error = erreurs;
  globalThis.fetch = previous;
});

describe('ECRAN-ARRETE-1 — one line, from the page that stopped to the founder’s « J’ai vu »', () => {
  it('their screen says Boutik+ is told; his console says who, when and where; « J’ai vu » is for the stop he read', async () => {
    await saPageSArrete();
    const [premier, ...autres] = await auCarnet();
    expect(autres).toEqual([]);
    expect(premier).toMatchObject({ supplierId: awa.supplierId, nom: 'Awa Ouédraogo', telephone: '70 11 22 33', fois: 1, erreur: 'TypeError', ou: ['index-1a2b3c4d:12:3456'] });

    storage({ [CLE_OPS]: OPS });
    const s = await mountEcran(<AppV2 />);
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    await attendre(s, () => s.shows(t('incidents.ligne_ecran_un')), 'the line above his overview');
    await s.press(t('incidents.voir'));
    await attendre(s, () => s.shows(t('incidents.ecrans_titre')), 'the pages in Incidents');
    expect(s.canPress('Appeler Awa Ouédraogo')).toBe(true);
    expect(s.shows(t('incidents.ecran_un').replace('{quand}', quandOuaga(premier!.dernier, new Date())))).toBe(true);
    expect(s.shows('TypeError · index-1a2b3c4d:12:3456')).toBe(true);

    // While he reads, they opened their page again, and it stopped again.
    await saPageSArrete();
    storage({ [CLE_OPS]: OPS });
    await s.press(JAI_VU);
    await attendre(s, () => s.shows(t('incidents.ecran_encore')), 'the stop he had not seen');
    const [second] = await auCarnet();
    expect(second!.fois).toBe(2);
    expect(s.shows(t('incidents.ecran_n').replace('{n}', '2').replace('{quand}', quandOuaga(second!.dernier, new Date())))).toBe(true);

    await s.press(JAI_VU);
    await attendre(s, () => !s.shows(t('incidents.ecrans_titre')), 'taken away');
    expect(await auCarnet(), 'and the book holds none').toEqual([]);
    await ouvrir(s, 'Commandes');
    await attendre(s, () => s.shows(t('commandes.titre')), 'Commandes');
    expect(s.shows(t('incidents.ligne_ecran_un'))).toBe(false);
    s.unmount();
  }, 60_000);
});
