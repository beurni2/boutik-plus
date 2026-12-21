import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bloc } from './_region.js';
import {
  clearStoredCode,
  readStoredCode,
  resolveFournisseurService,
  storeCode,
  type CommandeRow,
} from '../src/fournisseur/service';
import {
  PRET_REPOS,
  etapeOf,
  fournisseurVue,
  modeVisible,
  pretChoisir,
  pretEnvoyer,
  pretIssue,
  pretPhotoEnMain,
  pretPhotoRefusee,
  pretRefusKey,
} from '../src/fournisseur/view';
import { catalog } from '../src/i18n';

/**
 * READINESS-WIRE-1b-ii — the fournisseur surface's PURE CORE, by value.
 *
 * The card's one primary action follows the TRUE state (paid → accepter,
 * accepted → préparer, readied → nothing), the work sits above the archive,
 * and every server refusal of « Produit prêt » keeps its own French sentence —
 * because each asks a DIFFERENT act of the supplier.
 */

const keys = new Set(catalog.map((e) => e.key));

function row(orderId: string, paidAt: string, over: Partial<CommandeRow> = {}): CommandeRow {
  return {
    orderId, productName: 'Pagne tissé', productVersionId: 'pv-1', offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY', paidAt, sellerBasePrice: 8_000, ...over,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the card’s one action follows the TRUE state', () => {
  it('paid → a_accepter · accepted → a_preparer · readied → prete (readyAt wins over acceptedAt)', () => {
    expect(etapeOf(row('o1', '2026-08-02T08:00:00.000Z'))).toBe('a_accepter');
    expect(etapeOf(row('o2', '2026-08-02T08:00:00.000Z', { fulfillment: { acceptedAt: '2026-08-02T08:05:00.000Z' } }))).toBe('a_preparer');
    expect(etapeOf(row('o3', '2026-08-02T08:00:00.000Z', { fulfillment: { acceptedAt: '2026-08-02T08:05:00.000Z', readyAt: '2026-08-02T08:10:00.000Z' } }))).toBe('prete');
  });

  it('THE WORK SITS ABOVE THE ARCHIVE: à accepter first (oldest paid first), then à préparer, then the done ones newest first', () => {
    const vue = fournisseurVue({
      kind: 'ok',
      rows: [
        row('done-old', '2026-08-02T06:00:00.000Z', { fulfillment: { readyAt: '2026-08-02T07:00:00.000Z' } }),
        row('prep-1', '2026-08-02T08:00:00.000Z', { fulfillment: { acceptedAt: '2026-08-02T08:05:00.000Z' } }),
        row('new-2', '2026-08-02T09:00:00.000Z'),
        row('new-1', '2026-08-02T07:30:00.000Z'),
        row('done-new', '2026-08-02T08:30:00.000Z', { fulfillment: { readyAt: '2026-08-02T09:00:00.000Z' } }),
      ],
    });
    if (vue.kind !== 'liste') throw new Error(vue.kind);
    expect(vue.commandes.map((c) => c.orderId)).toEqual(['new-1', 'new-2', 'prep-1', 'done-new', 'done-old']);
    expect(vue.aFaire).toBe(3); // the headline counts only what needs hands
  });

  it('honest states map to their own catalog keys, and every key exists', () => {
    for (const [read, kind, message] of [
      [{ kind: 'loading' }, 'loading', 'fournisseur.chargement'],
      [{ kind: 'not_configured' }, 'not_configured', 'fournisseur.non_configure'],
      [{ kind: 'bad_code' }, 'bad_code', 'fournisseur.code_refuse'],
      [{ kind: 'failed' }, 'failed', 'fournisseur.echec'],
      [{ kind: 'ok', rows: [] }, 'empty', 'fournisseur.vide'],
    ] as const) {
      const vue = fournisseurVue(read);
      expect(vue.kind, message).toBe(kind);
      expect('message' in vue && vue.message, kind).toBe(message);
      expect(keys.has(message), `${message} missing from catalog`).toBe(true);
    }
  });
});

describe('the « Produit prêt » reducer — one flow at a time, Law-7 honest, refusals by name', () => {
  it('choosing arms the send; choosing during another order’s send is IGNORED', () => {
    expect(pretChoisir(PRET_REPOS, 'o1', 'blob:x')).toEqual({ etat: 'photo_choisie', orderId: 'o1', previewUri: 'blob:x' });
    expect(pretChoisir({ etat: 'envoi', orderId: 'o2' }, 'o1', 'blob:x')).toBeNull();
    expect(pretEnvoyer({ etat: 'photo_choisie', orderId: 'o1', previewUri: 'blob:x' })).toEqual({ etat: 'envoi', orderId: 'o1' });
    expect(pretEnvoyer(PRET_REPOS)).toBeNull(); // no photo, no send — ever
  });

  it('SUCCESS and already_ready both demand a RE-READ — what the card shows is the stored truth, never this screen’s hope', () => {
    expect(pretIssue('o1', { ok: true, status: 'ready', confirmedAt: 'x' })).toEqual({ ui: PRET_REPOS, then: 'refresh' });
    expect(pretIssue('o1', { ok: false, reason: 'already_ready' })).toEqual({ ui: PRET_REPOS, then: 'refresh' });
  });

  it('a refused CODE escalates the whole screen back to the door', () => {
    expect(pretIssue('o1', { ok: false, reason: 'bad_code' })).toEqual({ ui: PRET_REPOS, then: 'bad_code' });
  });

  it('EVERY refusal keeps its own sentence, each key in the catalog — expired invites a retry, terms mismatch says call, never a generic wall', () => {
    for (const [reason, key] of [
      ['challenge_expired', 'fournisseur.pret_defi_perime'],
      ['challenge_missing_or_mismatched', 'fournisseur.pret_defi_perime'],
      ['challenge_already_used', 'fournisseur.pret_defi_perime'],
      ['locked_terms_mismatch', 'fournisseur.pret_termes'],
      ['not_accepted', 'fournisseur.pret_pas_acceptee'],
      ['not_yours_or_unknown', 'fournisseur.pret_impossible'],
      ['not_canonical_or_foreign_secret', 'fournisseur.pret_impossible'],
      ['unreachable', 'fournisseur.pret_echec'],
      ['photo_not_uploaded', 'fournisseur.pret_photo_echec'],
    ] as const) {
      expect(pretRefusKey(reason), reason).toBe(key);
      expect(keys.has(key), `${key} missing from catalog`).toBe(true);
      const issue = pretIssue('o9', { ok: false, reason });
      expect(issue.then, reason).toBe('none');
      expect(issue.ui).toEqual({ etat: 'refus', orderId: 'o9', messageKey: key });
    }
    const photo = pretIssue('o9', { ok: false, reason: 'photo_echec' });
    expect(photo.ui).toEqual({ etat: 'refus', orderId: 'o9', messageKey: 'fournisseur.pret_photo_echec' });
  });
});

describe('FOURNISSEUR-VRAI-1 — the photo stays in his hand, a refusal never crosses cards, the payment way only while moving', () => {
  it('F-21 — a photo the phone could not open is its own refusal on HIS card — and never overwrites another card\'s send in flight', () => {
    expect(pretPhotoRefusee(PRET_REPOS, 'o1', 'fournisseur.pret_photo_illisible'))
      .toEqual({ etat: 'refus', orderId: 'o1', messageKey: 'fournisseur.pret_photo_illisible' });
    expect(pretPhotoRefusee({ etat: 'photo_choisie', orderId: 'o2', previewUri: 'data:x' }, 'o1', 'fournisseur.pret_photo_illisible'))
      .toEqual({ etat: 'refus', orderId: 'o1', messageKey: 'fournisseur.pret_photo_illisible' });
    // card A is SENDING: a refusal on card B must not touch it
    expect(pretPhotoRefusee({ etat: 'envoi', orderId: 'oA' }, 'oB', 'fournisseur.pret_photo_illisible')).toBeNull();
    expect(keys.has('fournisseur.pret_photo_illisible')).toBe(true);
  });

  it('F-22 — a refusal a retry can cure keeps the photo, and the send can start again from it; one no retry can cure drops it', () => {
    for (const reason of ['unreachable', 'challenge_expired', 'challenge_missing_or_mismatched', 'challenge_already_used', 'photo_not_uploaded'] as const) {
      const ui = pretIssue('o1', { ok: false, reason }, 'data:photo').ui;
      expect(pretPhotoEnMain(ui), reason).toBe('data:photo');
      expect(pretEnvoyer(ui), reason).toEqual({ etat: 'envoi', orderId: 'o1' });
    }
    const photo = pretIssue('o1', { ok: false, reason: 'photo_echec' }, 'data:photo').ui;
    expect(pretPhotoEnMain(photo)).toBe('data:photo');
    for (const reason of ['locked_terms_mismatch', 'not_accepted', 'not_yours_or_unknown', 'not_canonical_or_foreign_secret'] as const) {
      const ui = pretIssue('o1', { ok: false, reason }, 'data:photo').ui;
      expect(pretPhotoEnMain(ui), reason).toBeNull();
      expect(pretEnvoyer(ui), reason).toBeNull();
    }
    // a refusal with no photo in hand (F-21) arms nothing
    expect(pretEnvoyer({ etat: 'refus', orderId: 'o1', messageKey: 'fournisseur.pret_photo_illisible' })).toBeNull();
    expect(pretPhotoEnMain({ etat: 'photo_choisie', orderId: 'o1', previewUri: 'data:y' })).toBe('data:y');
    expect(pretPhotoEnMain({ etat: 'envoi', orderId: 'o1' })).toBeNull();
    expect(pretPhotoEnMain(PRET_REPOS)).toBeNull();
  });

  it('F-09 — the payment way shows while the order moves, never once it is finished', () => {
    expect(['a_accepter', 'a_preparer', 'prete', 'en_route'].every((e) => modeVisible(e as never))).toBe(true);
    expect(['livree', 'retournee', 'refusee'].some((e) => modeVisible(e as never))).toBe(false);
  });
});

describe('the port — Bearer code, refusals by status, malformed rows dropped', () => {
  function stubFetch(reply: () => Promise<Response>) {
    const spy = vi.fn((_url: string, _init?: RequestInit) => reply());
    vi.stubGlobal('fetch', spy);
    return spy;
  }

  it('unset base resolves to NOTHING — never demo', () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', '');
    expect(resolveFournisseurService()).toBeNull();
  });

  it('listMine: the code travels as Bearer on /fulfillment/mine; 401 → bad_code; malformed rows DROPPED', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example/');
    const good = row('ord-true', '2026-08-02T08:00:00.000Z');
    const spy = stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, orders: [good, { orderId: '' }, { ...good, orderId: 'ord-franc', sellerBasePrice: 0.5 }, null] })),
    );
    const res = await resolveFournisseurService()!.listMine('BF-AAAA-BBBB-CCCC-DDDD');
    if (!res.ok) throw new Error(res.reason);
    expect(res.orders.map((r) => r.orderId)).toEqual(['ord-true']);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://offer.example/fulfillment/mine');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer BF-AAAA-BBBB-CCCC-DDDD');

    stubFetch(async () => new Response('no', { status: 401 }));
    expect(await resolveFournisseurService()!.listMine('k')).toEqual({ ok: false, reason: 'bad_code' });
  });

  it('FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-26) — the buyer\'s zone is neither required nor kept: a row WITHOUT it parses (the server after the change), and a row WITH it (the server still live while this page deploys first) parses with the zone left on the wire', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const sans = row('ord-sans-zone', '2026-08-02T08:00:00.000Z');
    stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, orders: [sans, { ...row('ord-avec-zone', '2026-08-02T09:00:00.000Z'), zoneTo: '1200 Logements' }] })),
    );
    const res = await resolveFournisseurService()!.listMine('k');
    if (!res.ok) throw new Error(res.reason);
    expect(res.orders.map((r) => r.orderId)).toEqual(['ord-sans-zone', 'ord-avec-zone']);
    for (const r of res.orders) expect(Object.keys(r)).not.toContain('zoneTo');
    expect(JSON.stringify(res.orders)).not.toContain('1200 Logements');
  });

  it('a MALFORMED fulfillment mark drops the WHOLE ROW — demoting it to « no mark » would re-arm « Accepter » on an already-accepted order (verifier N4)', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const good = row('ord-clean', '2026-08-02T08:00:00.000Z', { fulfillment: { acceptedAt: '2026-08-02T08:05:00.000Z' } });
    stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, orders: [
        good,
        { ...row('ord-mark-junk', '2026-08-02T08:00:00.000Z'), fulfillment: 'accepted' },
        { ...row('ord-mark-badiso', '2026-08-02T08:00:00.000Z'), fulfillment: { acceptedAt: 'pas une date' } },
        { ...row('ord-mark-empty', '2026-08-02T08:00:00.000Z'), fulfillment: {} },
      ] })),
    );
    const res = await resolveFournisseurService()!.listMine('k');
    if (!res.ok) throw new Error(res.reason);
    // only the clean row survives — and it keeps its mark, so its card shows
    // « Produit prêt », never a second « Accepter »
    expect(res.orders).toEqual([good]);
  });

  it('accept: body is EXACTLY {orderId} (identity is the header, never a body byte); 404 → not_yours_or_unknown', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, status: 'accepted', acceptedAt: 'x' })));
    expect(await resolveFournisseurService()!.accept('code-1', 'ord-1')).toEqual({ ok: true });
    const [, init] = spy.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({ orderId: 'ord-1' });
    stubFetch(async () => new Response(JSON.stringify({ ok: false, reason: 'not_yours_or_unknown' }), { status: 404 }));
    expect(await resolveFournisseurService()!.accept('code-1', 'ord-x')).toEqual({ ok: false, reason: 'not_yours_or_unknown' });
  });

  it('ready: forwards the confirmation whole; every NAMED server refusal survives to the caller; junk → unreachable', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const port = resolveFournisseurService()!;
    const conf = {
      orderId: 'o1', photoRef: { ref: 'media/x', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
      readinessChallenge: 'srch-x', qty: 1, variant: 'pv-1', availableConfirmed: true, at: '2026-08-02T08:00:00.000Z',
    };
    for (const reason of ['challenge_expired', 'locked_terms_mismatch', 'not_accepted', 'photo_not_uploaded'] as const) {
      stubFetch(async () => new Response(JSON.stringify({ ok: false, reason }), { status: 409 }));
      expect(await port.ready('c', conf), reason).toEqual({ ok: false, reason });
    }
    stubFetch(async () => new Response(JSON.stringify({ ok: true, status: 'ready', confirmedAt: 't1' })));
    expect(await port.ready('c', conf)).toEqual({ ok: true, status: 'ready', confirmedAt: 't1' });
    stubFetch(async () => new Response(JSON.stringify({ ok: false, reason: 'quelque_chose_de_neuf' }), { status: 409 }));
    expect(await port.ready('c', conf)).toEqual({ ok: false, reason: 'unreachable' }); // an unknown name is never invented into a sentence
  });

  it('the code storage: round-trip in a browser store, null without one, empty reads as null', () => {
    expect(readStoredCode()).toBeNull();
    const bag = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => void bag.set(k, v),
      removeItem: (k: string) => void bag.delete(k),
    });
    storeCode('BF-XXXX-YYYY-ZZZZ-WWWW');
    expect(readStoredCode()).toBe('BF-XXXX-YYYY-ZZZZ-WWWW');
    expect([...bag.keys()]).toEqual(['boutik.fournisseur.code']);
    clearStoredCode();
    expect(bag.size).toBe(0);
  });
});

describe('[source-text checks] the screen’s wiring the pure tests cannot see (verifier M1/M2/M3)', () => {
  const app = readFileSync(join(import.meta.dirname, '..', 'src/fournisseur/FournisseurApp.tsx'), 'utf8');
  const uploader = readFileSync(join(import.meta.dirname, '..', 'src/fournisseur/media-upload.ts'), 'utf8');
  // Batch 22 — the « prêt » flow after the photo choice loads on first use (founder
  // choice 17), through this one module; the sheet opens from feuille-photo.ts.
  const flux = readFileSync(join(import.meta.dirname, '..', 'src/fournisseur/pret-flux.ts'), 'utf8');
  const feuille = readFileSync(join(import.meta.dirname, '..', 'src/fournisseur/feuille-photo.ts'), 'utf8');

  it('the photo funnel: the picker’s STRIPPED derivative is what previews, and its bytes are what upload — no laxer path for readiness proof', () => {
    // choisirPhoto hands the reducer the derivative (EXIF/XMP/IPTC-stripped,
    // post-condition-checked), never shot.original
    // PIN EVOLVED (CARTE-PHOTO-2): onto the card as it is when the photo comes in.
    expect(app).toContain('pretChoisir(prev, orderId, shot.derivative.uri)');
    expect(app).not.toContain('shot.original');
    // envoyer reads bytes from that SAME previewUri
    // PIN EVOLVED (batch 22): through the lazy « prêt » module, which hands on the
    // very same reader.
    expect(app).toContain('await flux.bytesFromUri(previewUri)');
    expect(flux).toContain("export { bytesFromUri } from '../supply/uri-bytes';");
  });

  it('the upload seam is the UPLOAD-ONLY module — rewiring to resolveMediaService re-ships the revoke client (verifier M1)', () => {
    // PIN EVOLVED (batch 22): the page reaches the upload seam only through the
    // lazy « prêt » module, which hands on the upload-only module itself.
    expect(app).toContain('flux.resolveReadinessUpload()');
    expect(flux).toContain("export { resolveReadinessUpload } from './media-upload';");
    // the ban is on the IMPORT (prose may NAME the finding — the B+I-15
    // false-positive lesson): no import statement may reach resolveMediaService
    // or its module, on any line — nor in the two modules the page now loads
    for (const src of [app, flux, feuille]) {
      expect(src).not.toMatch(/import[\s\S]{0,200}?resolveMediaService/);
      expect(src).not.toMatch(/export[\s\S]{0,200}?resolveMediaService/);
      expect(src).not.toMatch(/from '\.\.\/supply\/media'/);
    }
    // and the module's WHOLE import surface is pinned verbatim — the pure
    // wire vocabulary, crypto, one type; never '../supply/media', the module
    // whose class carries the revoke client. Any new import (of anything)
    // must come explain itself here.
    expect(uploader.split('\n').filter((l) => l.startsWith('import '))).toEqual([
      "import * as Crypto from 'expo-crypto';",
      "import { hexOfDigest, readUploadResult } from '../supply/media-wire';",
      "import type { MediaRefInput } from '../supply/assets';",
      // PREUVE-PRETE-1 (F-27) — the call's time limit. The module imports
      // nothing at all (pinned below), so it cannot carry a revoke client.
      "import { fetchBorne, PHOTO_MS } from '../reseau';",
      // PHOTO-PORTE-2 — his code as the Bearer every one of his acts sends,
      // from his own page's port, which carries no revoke client either.
      "import { enTete } from './service';",
    ]);
    const reseau = readFileSync(join(import.meta.dirname, '..', 'src', 'reseau.ts'), 'utf8');
    expect(reseau.split('\n').filter((l) => l.startsWith('import '))).toEqual([]);
  });

  it('the challenge is fetched at SEND, before the upload — the whole act sits inside one 10-minute window', () => {
    const envoyer = bloc(app, 'const envoyer', 'const vue = fournisseurVue(read, zone);');
    const challengeAt = envoyer.indexOf('service.challenge(code, commande.orderId)');
    const uploadAt = envoyer.indexOf('await upload(code, bytes)');
    const readyAt = envoyer.indexOf('service.ready(code,');
    expect(challengeAt).toBeGreaterThan(-1);
    expect(uploadAt).toBeGreaterThan(challengeAt);
    expect(readyAt).toBeGreaterThan(uploadAt);
  });

  it('only the NEWEST read writes the screen — removing the token check lets a stale interval read re-arm « Accepter » after an accept (verifier M3)', () => {
    expect(app).toContain('readSeq.current += 1');
    expect(app).toContain('if (seq !== readSeq.current) return;');
    // and the post-act re-reads stay FORCED past the in-flight guard
    expect(app).toContain("if (issue.then === 'refresh') await load(true)");
    expect(app).toContain("if (res.ok || res.reason === 'annulee') await load(true)");
  });

  it('every fournisseur.* key the screen renders exists in the catalog', () => {
    const used = [...app.matchAll(/t\('(fournisseur\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5); // the extraction itself must see the screen
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });
});
