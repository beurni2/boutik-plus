/**
 * SONNERIE-1 — A PHONE MAKER ASKED TO RING A PHONE (Web Push: RFC 8030, 8292).
 *
 * Once a supplier says yes on her phone, her browser gives our page an address
 * at its maker's ring service (Google, Apple, Mozilla, Microsoft). One POST on
 * that address rings the phone, page open or not. This file holds what such an
 * ask must be; who rings, and when, belongs to the order book
 * (fulfillment-do.ts).
 *
 * THE RING CARRIES NOTHING: no body, so no order, product, name or amount. The
 * phone shows fixed words from its own copy of the page. What a maker learns
 * is that this address was rung, and when.
 *
 * THE KEY IS THE BOOK'S OWN. A maker rings only for the key the phone
 * subscribed with. The book makes one pair at the first need and keeps it: no
 * secret for the founder to set, and none in a page. A phone that subscribed
 * with another key is told the present one, and subscribes again.
 */

/** The makers' ring services, by the host of the addresses they give. An address anywhere else is refused: this Worker never calls it. */
const FABRICANTS = [
  // Chrome; its beta and dev versions are given Google's second host.
  [/^(fcm\.googleapis\.com|jmt17\.google\.com)$/, 'google'],
  [/\.push\.services\.mozilla\.com$/, 'mozilla'],
  [/\.push\.apple\.com$/, 'apple'],
  [/\.notify\.windows\.com$/, 'microsoft'],
] as const;

/** Real addresses run to about 400 characters. */
const ADRESSE_MAX = 1_024;

const fabricantDe = (url: URL): string | undefined => FABRICANTS.find(([hote]) => hote.test(url.hostname))?.[1];

/** The address a browser gave, as it is kept, or why it is not. */
export function lireAdresse(brute: unknown): { readonly adresse: string } | { readonly refus: 'malformed' | 'service_inconnu' } {
  let url: URL;
  try {
    url = new URL(typeof brute === 'string' && brute.length <= ADRESSE_MAX ? brute : '');
  } catch {
    return { refus: 'malformed' };
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return { refus: 'malformed' };
  return fabricantDe(url) === undefined ? { refus: 'service_inconnu' } : { adresse: url.href };
}

/** A phone as a log line may name it: its maker, never its address. */
export const telephoneDit = (adresse: string): string => fabricantDe(new URL(adresse)) ?? 'inconnu';

const COURBE = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/** The book's key pair, and the passes it signed: one per maker's address, shown again while good. */
export interface CleSonnerie {
  /** What a phone subscribes with: the public half (raw, base64url). */
  readonly publique: string;
  readonly privee: JsonWebKey;
  readonly passes: Readonly<Record<string, { readonly jwt: string; readonly fin: number }>>;
}

const enTexte = (octets: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(octets))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jsonEnTexte = (v: unknown): string => enTexte(new TextEncoder().encode(JSON.stringify(v)));

export async function fabriquerCle(): Promise<CleSonnerie> {
  const paire = (await crypto.subtle.generateKey(COURBE, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    publique: enTexte((await crypto.subtle.exportKey('raw', paire.publicKey)) as ArrayBuffer),
    privee: (await crypto.subtle.exportKey('jwk', paire.privateKey)) as JsonWebKey,
    passes: {},
  };
}

/** A maker refuses a pass good for more than a day, and Apple one that changes more than once an hour. */
const PASSE_MS = 12 * 60 * 60 * 1000;
const PASSE_MARGE_MS = 60 * 60 * 1000;
/** Who a maker writes to about our rings: the suppliers' page, never a person's address. */
const NOTRE_PAGE = 'https://boutik-plus-fournisseur.pages.dev';

/** The pass for this address, and the key row to keep when it had to be made. */
export async function passePour(adresse: string, cle: CleSonnerie, now: number): Promise<{ readonly jwt: string; readonly aGarder?: CleSonnerie }> {
  const origine = new URL(adresse).origin;
  const deja = cle.passes[origine];
  if (deja !== undefined && deja.fin - now > PASSE_MARGE_MS) return { jwt: deja.jwt };
  const exp = Math.floor((now + PASSE_MS) / 1000);
  const dit = `${jsonEnTexte({ typ: 'JWT', alg: 'ES256' })}.${jsonEnTexte({ aud: origine, exp, sub: NOTRE_PAGE })}`;
  const privee = await crypto.subtle.importKey('jwk', cle.privee, COURBE, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privee, new TextEncoder().encode(dit));
  const jwt = `${dit}.${enTexte(signature)}`;
  const vifs = Object.entries(cle.passes).filter(([, p]) => p.fin > now);
  return { jwt, aGarder: { ...cle, passes: { ...Object.fromEntries(vifs), [origine]: { jwt, fin: exp * 1000 } } } };
}

/** A maker that takes the ask and never answers is one failed try after this. */
const SONNERIE_TIMEOUT_MS = 5_000;

/** One ring asked: the maker's answer, or nothing when none came in time. */
export async function sonnerTelephone(adresse: string, jwt: string, publique: string): Promise<number | undefined> {
  try {
    const reponse = await fetch(adresse, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${publique}`,
        // A phone that is off rings when it comes back, for a day; one topic, so
        // several orders meanwhile are one ring; urgent, so a sleeping phone wakes.
        TTL: '86400',
        Topic: 'commande',
        Urgency: 'high',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(SONNERIE_TIMEOUT_MS),
    });
    await reponse.body?.cancel().catch(() => undefined);
    return reponse.status;
  } catch {
    return undefined;
  }
}
