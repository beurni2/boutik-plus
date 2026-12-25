import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { ServicePush } from './doubles/service-push.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * ═══ SONNERIE-1 — A NEW ORDER RINGS ON THE SUPPLIER'S PHONE ═══
 *
 * A supplier learned of a paid order only by opening their page, or from the
 * founder's phone call. Now a phone they asked to be warned on rings when an
 * order arrives, whether the page is open or not.
 *
 * These drive the REAL `FulfillmentDO` over the counting storage double (its
 * bounds are at its top) on a clock the test moves, with the phone makers'
 * service answering as `doubles/service-push.ts` states. The whole road on real
 * workerd, from the paid order to the ring, is `sonnerie.e2e.test.ts`.
 *
 * What must be true, asked of the push service and of the stored rows:
 *   · an order that arrives rings ITS supplier's phones, once, and nobody else's;
 *   · a ring is never a lie: an order already accepted, refused or removed
 *     before the ring leaves rings nothing;
 *   · a phone maker's outage is retried and never holds the messages between
 *     the apps; an address that is gone is forgotten; nothing is dropped in
 *     silence;
 *   · a code that is replaced, cut or erased silences every phone it opened;
 *   · the address given by a browser can only be a phone maker's.
 */

const T = Date.parse('2026-12-24T08:00:00.000Z');
const HEURE = 60 * 60 * 1000;
const ordre = (n: number): string => `ord-quote-5e471e11-0000-4000-8000-${String(n).padStart(12, '0')}`;

let push: ServicePush;
let lignes: Record<string, unknown>[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T);
  push = new ServicePush();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => push.fetch(new Request(url, init)));
  lignes = [];
  for (const voie of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, voie).mockImplementation((...args: unknown[]) => {
      lignes.push(JSON.parse(args.map(String).join(' ')) as Record<string, unknown>);
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Corps = Record<string, unknown>;

async function ouvrir(storage = new StockageCompteur(), env?: ConstructorParameters<typeof FulfillmentDO>[1]) {
  const book = new FulfillmentDO({ storage } as unknown as DurableObjectState, env);
  const post = async (path: string, body: unknown): Promise<{ status: number; json: Corps }> => {
    const r = await book.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, json: (await r.json()) as Corps };
  };
  /** The platform's clock: every wake booked up to `T + ms` runs at its hour, and is spent. */
  const jusque = async (ms: number): Promise<void> => {
    for (;;) {
      const a = await storage.getAlarm();
      if (a === null || a > T + ms) break;
      vi.setSystemTime(Math.max(a, Date.now()));
      await storage.deleteAlarm();
      await book.alarm();
    }
    vi.setSystemTime(Math.max(T + ms, Date.now()));
  };
  const admettre = (nom: string) => admettreAuCarnet(book, nom);
  /** The page's own two asks: read the key, subscribe the phone with it, give its address. */
  const allumer = async (code: string, hote?: string): Promise<string> => {
    const { json } = await post('/sonnerie/cle', { code });
    const endpoint = push.abonner(json['cle'] as string, hote);
    const r = await post('/sonnerie', { code, endpoint, cle: json['cle'] });
    expect(r, 'the phone is registered').toEqual({ status: 200, json: { ok: true } });
    return endpoint;
  };
  const payer = async (supplierId: string, orderId: string, plus: Corps = {}): Promise<Corps> => (await post('/register', {
    orderId, productVersionId: 'pv-sonnerie', offerVersion: '1', paymentMode: 'FULL_PREPAY', paidAt: new Date().toISOString(),
    zoneTo: 'Gounghin', sellerBasePrice: 8_000, productName: 'Pagne tissé', supplierId, supplierResolved: supplierId !== '',
    correlationId: 'corr-de-shop-plus', registeredAt: new Date().toISOString(), ...plus,
  })).json;
  const enAttente = (): string[] => [...storage.data.keys()].filter((k) => k.startsWith('sonner:'));
  return { storage, book, post, jusque, admettre, allumer, payer, enAttente };
}

describe('an order that arrives rings its supplier’s phone', () => {
  it('once, ten seconds after, with a ring that carries nothing: no body, no order, no name', async () => {
    const { admettre, allumer, payer, jusque, enAttente, storage } = await ouvrir();
    const awa = await admettre('Awa Ouédraogo');
    const tel = await allumer(awa.code);
    expect(await payer(awa.supplierId, ordre(1))).toEqual({ ok: true, status: 'registered' });

    await jusque(9_999);
    expect(push.rings(tel), 'the articles of one parcel are still arriving').toBe(0);
    await jusque(10_000);
    expect(push.demandes).toEqual([{ endpoint: tel, status: 201 }]);
    const ring = push.recus[0]!;
    expect(ring.corps, 'the phone maker is told nothing but « ring »').toBe('');
    expect(ring.headers['ttl'], 'a phone switched off rings when it comes back, for a day').toBe('86400');
    expect(ring.headers['urgency'], 'it wakes a sleeping phone').toBe('high');
    expect(ring.headers['topic'], 'five orders while the phone is off are one ring').toBe('commande');
    expect(ring.redirect, 'a maker’s answer never sends it to another address').toBe('manual');
    const dit = JSON.stringify([ring.headers, ring.jwt]);
    for (const prive of [awa.supplierId, 'Awa', awa.code, ordre(1), 'Pagne', '8000']) expect(dit, prive).not.toContain(prive);

    expect(enAttente(), 'ASK THE STORAGE: nothing waits').toEqual([]);
    await jusque(HEURE);
    expect(push.rings(tel), 'and it never rings again for that order').toBe(1);
    expect(await storage.getAlarm()).toBeNull();
  });

  it('a parcel of three articles is one ring; an order that comes later is another', async () => {
    const { admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    for (const n of [1, 2, 3]) {
      await payer(awa.supplierId, ordre(n));
      vi.setSystemTime(Date.now() + 2_000);
    }
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(1);
    expect(push.recus[0]!.at, 'ten seconds after the FIRST: orders that keep coming never put it off').toBe(T + 10_000);
    await payer(awa.supplierId, ordre(4));
    await jusque(2 * HEURE);
    expect(push.rings(tel)).toBe(2);
  });

  it('every phone that asked, and never the phone of another supplier', async () => {
    const { admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const issa = await admettre('Issa');
    const boutique = await allumer(awa.code);
    const maison = await allumer(awa.code, 'web.push.apple.com');
    const autre = await allumer(issa.code);
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    expect([push.rings(boutique), push.rings(maison), push.rings(autre)]).toEqual([1, 1, 0]);
    expect(push.recus.map((r) => r.jwt.aud).sort(), 'each phone maker is shown a pass made for it alone')
      .toEqual(['https://fcm.googleapis.com', 'https://web.push.apple.com']);
  });

  it('no phone asked: the order is registered as before, with no ring waiting and no wake booked', async () => {
    const { admettre, payer, storage, enAttente } = await ouvrir();
    const awa = await admettre('Awa');
    expect(await payer(awa.supplierId, ordre(1))).toEqual({ ok: true, status: 'registered' });
    expect(enAttente()).toEqual([]);
    expect(await storage.getAlarm()).toBeNull();
  });

  it('an order told twice rings once, and an order whose supplier is not found rings nobody', async () => {
    const { admettre, allumer, payer, jusque, enAttente } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    await payer(awa.supplierId, ordre(1));
    await jusque(20_000);
    expect(await payer(awa.supplierId, ordre(1))).toEqual({ ok: true, status: 'duplicate' });
    await payer('', ordre(2));
    expect(enAttente()).toEqual([]);
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(1);
  });
});

describe('a ring is never a lie', () => {
  it('an order accepted, refused or removed before the ring leaves rings nothing', async () => {
    const { admettre, allumer, payer, post, jusque, enAttente, storage } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    await payer(awa.supplierId, ordre(1));
    expect((await post('/accept', { code: awa.code, orderId: ordre(1) })).status).toBe(200);
    await payer(awa.supplierId, ordre(2));
    expect((await post('/refuse', { code: awa.code, orderId: ordre(2) })).status).toBe(200);
    await payer(awa.supplierId, ordre(3));
    await storage.delete(`order:${ordre(3)}`);
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(0);
    expect(enAttente(), 'ASK THE STORAGE: nothing waits').toEqual([]);

    // One of a parcel's two articles is still to accept: it rings.
    await payer(awa.supplierId, ordre(4));
    await payer(awa.supplierId, ordre(5));
    expect((await post('/accept', { code: awa.code, orderId: ordre(4) })).status).toBe(200);
    await jusque(2 * HEURE);
    expect(push.rings(tel)).toBe(1);
    // …and whichever of the two is taken.
    await payer(awa.supplierId, ordre(6));
    await payer(awa.supplierId, ordre(7));
    expect((await post('/accept', { code: awa.code, orderId: ordre(7) })).status).toBe(200);
    await jusque(3 * HEURE);
    expect(push.rings(tel)).toBe(2);
  });

  it('an order that arrives while a ring is out keeps a ring of its own', async () => {
    const { admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    await payer(awa.supplierId, ordre(1));
    const vrai = push.fetch;
    let pendant = true;
    push.fetch = async (r) => {
      if (pendant) {
        pendant = false;
        await payer(awa.supplierId, ordre(2));
      }
      return vrai(r);
    };
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(2);
  });

  it('an order that arrives for one supplier while another’s phone rings is never lost with the ring it joins', async () => {
    const { admettre, allumer, payer, post, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const issa = await admettre('Issa');
    await allumer(awa.code);
    const tel = await allumer(issa.code);
    await payer(awa.supplierId, ordre(1));
    vi.setSystemTime(T + 1);
    await payer(issa.supplierId, ordre(2));
    expect((await post('/accept', { code: issa.code, orderId: ordre(2) })).status).toBe(200);
    // Both rings leave on one wake. While Awa's phone rings, Issa's next order arrives.
    vi.setSystemTime(T + 10_500);
    const vrai = push.fetch;
    push.fetch = async (r) => {
      push.fetch = vrai;
      await payer(issa.supplierId, ordre(3));
      return vrai(r);
    };
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(1);
  });
});

describe('a phone maker that does not answer', () => {
  it('is asked again on the ladder, only for the phone that did not ring, and never for more than an hour', async () => {
    const { book, admettre, allumer, payer, jusque, enAttente } = await ouvrir();
    const awa = await admettre('Awa');
    const bon = await allumer(awa.code);
    const muet = await allumer(awa.code, 'updates.push.services.mozilla.com');
    push.repondra(muet, 503, 429);
    await payer(awa.supplierId, ordre(1));
    await jusque(10_500);
    await book.alarm();
    expect(push.demandes, 'a wake booked for something else does not hurry it').toHaveLength(2);
    await jusque(HEURE);
    expect([push.rings(bon), push.rings(muet)]).toEqual([1, 1]);
    expect(push.recus.map((r) => r.at - T), 'ten seconds, then one more, then five more').toEqual([10_000, 16_000]);
    expect(enAttente()).toEqual([]);

    lignes = [];
    push.repondra(muet, ...Array.from({ length: 50 }, () => 503));
    const depart = Date.now() - T;
    await payer(awa.supplierId, ordre(2));
    await jusque(depart + 5 * HEURE);
    expect(push.rings(bon), 'the phone that rang is left in peace').toBe(2);
    const essais = push.demandes.filter((d) => d.endpoint === muet && d.status === 503).length;
    expect(essais).toBe(1 + 6);
    expect(enAttente(), 'given up, not kept for ever').toEqual([]);
    // Each failed try is one line, and the last says it gives up. No line names the phone, its address or the supplier.
    expect(lignes.filter((l) => l['msg'] === 'sonnerie_sans_reponse')).toHaveLength(5);
    expect(lignes.filter((l) => l['msg'] === 'sonnerie_abandonnee')).toEqual([
      expect.objectContaining({ level: 'error', orderId: ordre(2), telephone: 'mozilla', attempts: 6, status: 503 }),
    ]);
    const dit = JSON.stringify(lignes);
    for (const prive of ['telephone-', 'https://', awa.supplierId, awa.code]) expect(dit, prive).not.toContain(prive);
  });

  it('an order that comes while one phone is still being asked rings on every phone', async () => {
    const { admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const bon = await allumer(awa.code);
    const muet = await allumer(awa.code, 'updates.push.services.mozilla.com');
    push.repondra(muet, 503, 503);
    await payer(awa.supplierId, ordre(1));
    await jusque(11_000);
    expect([push.rings(bon), push.rings(muet)]).toEqual([1, 0]);
    await payer(awa.supplierId, ordre(2));
    await jusque(HEURE);
    expect([push.rings(bon), push.rings(muet)]).toEqual([2, 1]);
  });

  it('a slow one never holds the book: past two seconds the other suppliers’ rings wait for the next wake, booked at once', async () => {
    const { book, storage, admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const issa = await admettre('Issa');
    const tels = [await allumer(awa.code), await allumer(issa.code)];
    await payer(awa.supplierId, ordre(1));
    await payer(issa.supplierId, ordre(2));
    const vrai = push.fetch;
    push.fetch = async (r) => {
      vi.setSystemTime(Date.now() + 2_000);
      return vrai(r);
    };
    vi.setSystemTime(T + 10_000);
    await storage.deleteAlarm();
    await book.alarm();
    expect(tels.map((tel) => push.rings(tel)).sort()).toEqual([0, 1]);
    expect(await storage.getAlarm()).toBe(Date.now());
    await jusque(HEURE);
    expect(tels.map((tel) => push.rings(tel))).toEqual([1, 1]);
  });

  it('one that takes the ask and stays silent is left after five seconds', async () => {
    const { admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    push.repondra(tel, 'silence');
    await payer(awa.supplierId, ordre(1));
    const debut = performance.now();
    await jusque(HEURE);
    expect(performance.now() - debut).toBeGreaterThan(4_500);
    expect(performance.now() - debut).toBeLessThan(9_000);
    expect(push.rings(tel), 'then it is asked again').toBe(1);
  });

  it('a phone whose address is gone is forgotten, and the supplier’s other phones still ring', async () => {
    const { admettre, allumer, payer, jusque, storage } = await ouvrir();
    const awa = await admettre('Awa');
    const parti = await allumer(awa.code);
    const bon = await allumer(awa.code);
    push.desabonner(parti);
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    expect(push.rings(bon)).toBe(1);
    expect(JSON.stringify([...storage.data]), 'ASK THE STORAGE: its address is no longer kept').not.toContain(parti);
    expect(push.demandes.filter((d) => d.endpoint === parti), 'and it is asked once, never again').toHaveLength(1);
    expect(lignes.filter((l) => String(l['msg']).startsWith('sonnerie')), 'a phone that was reset is no fault').toEqual([]);
    await payer(awa.supplierId, ordre(2));
    await jusque(2 * HEURE);
    expect(push.rings(bon), 'the others stay in the book').toBe(2);
    push.desabonner(bon);
    await payer(awa.supplierId, ordre(3));
    await jusque(3 * HEURE);
    expect([...storage.data.keys()].filter((k) => k.startsWith('sonnerie:')), 'no phone left, no row left').toEqual([]);
  });

  it('never holds the messages between the apps: they leave first, and keep their own next try', async () => {
    const recus: string[] = [];
    let shop = 503;
    const { admettre, allumer, payer, post, jusque, storage } = await ouvrir(undefined, {
      STOREFRONT: { fetch: async (r: Request) => { recus.push(((await r.json()) as { name: string }).name); return new Response('{}', { status: shop }); } },
      PROGRESS_WRITE_SECRET: 'test-progress-sonnerie',
    });
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    await payer(awa.supplierId, ordre(1));
    await payer(awa.supplierId, ordre(2));
    expect((await post('/accept', { code: awa.code, orderId: ordre(1) })).status).toBe(200);
    const proche = await storage.getAlarm();
    await payer(awa.supplierId, ordre(3));
    expect(await storage.getAlarm(), 'an order that arrives never puts off what leaves sooner').toBe(proche);
    // The ring's own part fails altogether: the storage refuses to say who waits.
    const list = storage.list.bind(storage);
    let refuse = true;
    storage.list = async (o: { prefix?: string } = {}) => {
      if (refuse && o.prefix === 'sonner:') throw new Error('sentinelle-lecture-refusee');
      return list(o);
    };
    await jusque(2_000);
    expect(recus, 'the message left at once, then on its own ladder').toHaveLength(2);
    shop = 200;
    await jusque(10_000);
    expect(recus).toHaveLength(3);
    expect(lignes.some((l) => l['msg'] === 'sonnerie_echec' && l['level'] === 'error')).toBe(true);
    expect(JSON.stringify(lignes)).not.toContain('sentinelle');
    refuse = false;
    await jusque(HEURE);
    expect(push.rings(tel), 'and the ring leaves once the book answers again').toBe(1);
  });
});

describe('a code that changes hands silences the phones it opened', () => {
  it('cut, replaced or erased: their rows go in the same act, and nothing rings', async () => {
    for (const acte of ['/code/revoke', '/code/mint'] as const) {
      const { admettre, allumer, payer, post, jusque, storage } = await ouvrir();
      const awa = await admettre('Awa');
      const tel = await allumer(awa.code);
      await payer(awa.supplierId, ordre(1));
      expect((await post(acte, { supplierId: awa.supplierId })).status, acte).toBe(200);
      expect(JSON.stringify([...storage.data]), `${acte}: ASK THE STORAGE`).not.toContain(tel);
      await payer(awa.supplierId, ordre(2));
      await jusque(HEURE);
      expect(push.rings(tel), acte).toBe(0);
      if (acte === '/code/revoke') {
        // An older release cut the code and left both rows where they were: erasing takes them.
        await storage.put({ [`sonnerie:${awa.supplierId}`]: { codeHash: 'ancien', adresses: [tel] }, [`sonner:${awa.supplierId}`]: { commandes: ['o-1'], depuis: 0, du: 0, essais: 0 } });
        expect((await post('/code/effacer', { supplierId: awa.supplierId })).json).toEqual({ ok: true, status: 'efface' });
        expect([...storage.data.keys()].filter((k) => k.startsWith('sonn') && k.includes(awa.supplierId))).toEqual([]);
      }
    }
  });

  it('cut while its phones are being rung: nothing comes back into the book, and no fault is said', async () => {
    const { admettre, allumer, payer, post, jusque, storage } = await ouvrir();
    const awa = await admettre('Awa');
    push.repondra(await allumer(awa.code), 410);
    push.repondra(await allumer(awa.code), 503);
    await payer(awa.supplierId, ordre(1));
    const vrai = push.fetch;
    push.fetch = async (r) => {
      push.fetch = vrai;
      expect((await post('/code/revoke', { supplierId: awa.supplierId })).status).toBe(200);
      return vrai(r);
    };
    await jusque(HEURE);
    expect(push.demandes).toHaveLength(2);
    expect([...storage.data.keys()].filter((k) => k.startsWith('sonn') && k.includes(awa.supplierId))).toEqual([]);
    expect(lignes.filter((l) => String(l['msg']).startsWith('sonnerie'))).toEqual([]);
  });

  it('a phone kept by a release that did not know it rings no more once its code is not the live one', async () => {
    const { admettre, allumer, payer, post, jusque, storage } = await ouvrir();
    const awa = await admettre('Awa');
    const tel = await allumer(awa.code);
    const kept = structuredClone(storage.data.get(`sonnerie:${awa.supplierId}`));
    const neuf = await post('/code/mint', { supplierId: awa.supplierId });
    // An older release changes a code and leaves the phones' row where it is.
    await storage.put(`sonnerie:${awa.supplierId}`, kept);
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(0);
    expect(storage.data.has(`sonnerie:${awa.supplierId}`), 'and the row goes').toBe(false);

    // The same phone asks again with the new code: it rings, alone.
    await storage.put(`sonnerie:${awa.supplierId}`, kept);
    const nouveau = await allumer(neuf.json['code'] as string);
    await payer(awa.supplierId, ordre(2));
    await jusque(2 * HEURE);
    expect([push.rings(tel), push.rings(nouveau)]).toEqual([0, 1]);
  });
});

describe('the three doors', () => {
  it('a code that opens nothing gets one uniform 401 on each, and stores nothing', async () => {
    const { post, storage } = await ouvrir();
    for (const [path, body] of [['/sonnerie/cle', {}], ['/sonnerie', { endpoint: 'https://fcm.googleapis.com/x', cle: 'k' }], ['/sonnerie/arreter', { endpoint: 'https://fcm.googleapis.com/x' }]] as const) {
      expect(await post(path, { ...body, code: 'BF-AAAA-AAAA-AAAA-AAAA' }), path).toEqual({ status: 401, json: { ok: false, reason: 'unauthorized' } });
    }
    expect([...storage.data.keys()].filter((k) => k.startsWith('sonn'))).toEqual([]);
  });

  it('one key for all, made once: two phones that ask together are given the same', async () => {
    const { post, admettre } = await ouvrir();
    const awa = await admettre('Awa');
    const [a, b] = await Promise.all([post('/sonnerie/cle', { code: awa.code }), post('/sonnerie/cle', { code: awa.code })]);
    expect(a.json['cle']).toBe(b.json['cle']);
    expect((await post('/sonnerie/cle', { code: awa.code })).json).toEqual({ ok: true, cle: a.json['cle'] });
    expect(Buffer.from(a.json['cle'] as string, 'base64url'), 'the public half only: 65 bytes, uncompressed').toHaveLength(65);
  });

  it('only a phone maker’s address is kept: anything else is refused, and nothing is ever sent to it', async () => {
    const { post, admettre, payer, jusque, storage } = await ouvrir();
    const awa = await admettre('Awa');
    const cle = (await post('/sonnerie/cle', { code: awa.code })).json['cle'];
    const dire = (endpoint: unknown, k: unknown = cle) => post('/sonnerie', { code: awa.code, endpoint, cle: k });
    const bons = [
      'https://fcm.googleapis.com/fcm/send/a', 'https://fcm.googleapis.com/wp/a', 'https://jmt17.google.com/fcm/send/a',
      'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/a', 'https://wns2-by3p.notify.windows.com/w/?token=a',
    ];
    for (const bon of bons) expect((await dire(bon)).json, bon).toEqual({ ok: true });
    for (const autre of [
      'https://example.com/a', 'https://fcm.googleapis.com.example.com/a', 'https://evilpush.apple.com/a', 'https://web.push.apple.com.evil.test/a',
      'https://updates.push.services.mozilla.com.evil.test/a', 'https://wns2-by3p.notify.windows.com.evil.test/w', 'https://un.fcm.googleapis.com/a',
      'https://127.0.0.1/a', 'https://boutik-offer.example.workers.dev/fulfillment/accept',
    ]) expect(await dire(autre), autre).toEqual({ status: 400, json: { ok: false, reason: 'service_inconnu' } });
    for (const mal of [
      'http://fcm.googleapis.com/a', 'https://fcm.googleapis.com:8443/a', 'https://moi:secret@fcm.googleapis.com/a',
      'fcm.googleapis.com/a', '', 42, null, `https://fcm.googleapis.com/${'a'.repeat(1_100)}`,
    ]) expect(await dire(mal), String(mal).slice(0, 60)).toEqual({ status: 400, json: { ok: false, reason: 'malformed' } });
    expect(await dire('https://fcm.googleapis.com/b', 7)).toEqual({ status: 400, json: { ok: false, reason: 'malformed' } });
    expect((await post('/sonnerie', { code: awa.code, endpoint: 'https://fcm.googleapis.com/b', cle, plus: 1 })).status, 'a field we do not know').toBe(400);
    expect(JSON.stringify([...storage.data])).not.toMatch(/example\.com|evil|127\.0\.0\.1|8443|secret@/);
    await payer(awa.supplierId, ordre(1));
    await jusque(20_000);
    expect(push.demandes.map((d) => d.endpoint).sort(), 'only the six good addresses were asked').toEqual([...bons].sort());
  });

  it('a phone that subscribed with another key is told the present one, and is not kept', async () => {
    const { post, admettre, storage } = await ouvrir();
    const awa = await admettre('Awa');
    const cle = (await post('/sonnerie/cle', { code: awa.code })).json['cle'];
    const r = await post('/sonnerie', { code: awa.code, endpoint: 'https://fcm.googleapis.com/vieux', cle: 'une-ancienne-cle' });
    expect(r).toEqual({ status: 409, json: { ok: false, reason: 'cle_changee', cle } });
    expect(storage.data.has(`sonnerie:${awa.supplierId}`)).toBe(false);
  });

  it('six phones at most, said plainly; the same phone twice is one phone; one that stops makes room', async () => {
    const { post, admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const tels: string[] = [];
    for (let i = 0; i < 6; i += 1) tels.push(await allumer(awa.code));
    const cle = (await post('/sonnerie/cle', { code: awa.code })).json['cle'];
    const redit = await post('/sonnerie', { code: awa.code, endpoint: tels[0], cle });
    expect(redit.json, 'the page says it again at every opening').toEqual({ ok: true });
    const septieme = push.abonner(cle as string);
    expect(await post('/sonnerie', { code: awa.code, endpoint: septieme, cle })).toEqual({ status: 409, json: { ok: false, reason: 'trop_de_telephones' } });
    expect((await post('/sonnerie/arreter', { code: awa.code, endpoint: tels[1] })).json).toEqual({ ok: true });
    expect((await post('/sonnerie/arreter', { code: awa.code, endpoint: tels[1] })).json, 'said twice, or for a phone not kept: already so').toEqual({ ok: true });
    expect((await post('/sonnerie', { code: awa.code, endpoint: septieme, cle })).json).toEqual({ ok: true });
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    expect([push.rings(tels[0]!), push.rings(tels[1]!), push.rings(septieme)]).toEqual([1, 0, 1]);
  });

  it('no supplier can stop another’s phone', async () => {
    const { post, admettre, allumer, payer, jusque } = await ouvrir();
    const awa = await admettre('Awa');
    const issa = await admettre('Issa');
    const tel = await allumer(awa.code);
    await post('/sonnerie/arreter', { code: issa.code, endpoint: tel });
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    expect(push.rings(tel)).toBe(1);
  });
});

describe('the pass shown to a phone maker', () => {
  it('is made once and shown again while it is good, then made anew before it runs out', async () => {
    const { admettre, allumer, payer, jusque, post } = await ouvrir();
    const awa = await admettre('Awa');
    await allumer(awa.code);
    const sonner = async (n: number, quand: number) => {
      vi.setSystemTime(T + quand);
      await payer(awa.supplierId, ordre(n));
      await jusque(quand + 20_000);
      await post('/accept', { code: awa.code, orderId: ordre(n) });
      return push.recus.at(-1)!;
    };
    const premier = await sonner(1, 0);
    const meme = await sonner(2, 10 * HEURE);
    const suivant = await sonner(3, 11.5 * HEURE);
    expect(premier.jwt.exp - T / 1000, 'twelve hours').toBe(12 * 3600 + 10);
    expect(meme.headers['authorization'], 'a phone maker counts how often it changes').toBe(premier.headers['authorization']);
    expect(suivant.headers['authorization']).not.toBe(premier.headers['authorization']);
    expect(push.recus).toHaveLength(3);
  });

  it('is one for each phone maker, and those that ran out are not kept', async () => {
    const { admettre, allumer, payer, jusque, post, storage } = await ouvrir();
    const awa = await admettre('Awa');
    await allumer(awa.code);
    const maison = await allumer(awa.code, 'web.push.apple.com');
    const laissezPasser = () => push.recus.splice(0).map((r) => r.headers['authorization']).sort();
    await payer(awa.supplierId, ordre(1));
    await jusque(HEURE);
    const premiers = laissezPasser();
    expect(new Set(premiers).size).toBe(2);
    await payer(awa.supplierId, ordre(2));
    await jusque(2 * HEURE);
    expect(laissezPasser()).toEqual(premiers);
    await post('/sonnerie/arreter', { code: awa.code, endpoint: maison });
    await jusque(13 * HEURE);
    await payer(awa.supplierId, ordre(3));
    await jusque(14 * HEURE);
    expect(Object.keys((storage.data.get('sonneriecle') as { passes: object }).passes)).toEqual(['https://fcm.googleapis.com']);
  });
});
