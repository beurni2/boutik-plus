/**
 * SONNERIE-1 — a stand-in for the phone makers' ring services (Google, Apple,
 * Mozilla, Microsoft). It holds the bounds their public texts give, and answers
 * as they do, so a ring that passes here is one those texts accept:
 *   · RFC 8030 — a POST on the phone's own address; `TTL` is required (400
 *     without it); `Urgency` is one of four words; `Topic` is at most 32
 *     characters of the URL-safe alphabet; an address no longer there answers
 *     410, one never given 404; an accepted ring answers 201;
 *   · RFC 8292 — `Authorization: vapid t=…, k=…`: a JWT signed ES256 by the
 *     very key `k`, `aud` the origin of the address, `exp` in the future and at
 *     most 24 hours away (else 403); a phone that subscribed with one key
 *     refuses a ring under another (403);
 *   · Apple — `sub` must be a `mailto:` or an `https:` address (403).
 *
 * ITS BOUND: it proves our request is one these texts accept, and what our
 * service does with each answer. It never proves that a real phone rang.
 */

export interface RingRecu {
  readonly endpoint: string;
  readonly at: number;
  readonly headers: Record<string, string>;
  readonly corps: string;
  /** What the caller would do with an answer that names another address. */
  readonly redirect: string;
  readonly jwt: { readonly aud: string; readonly exp: number; readonly sub: string };
}

const octets = (b64url: string): Uint8Array =>
  Uint8Array.from(Buffer.from(b64url.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

/** What a phone's address answers next: a status, or nothing at all until the caller gives up. */
export type Reponse = number | 'silence';

export class ServicePush {
  /** Every ring accepted, in order. */
  readonly recus: RingRecu[] = [];
  /** Every ask that reached the service, whatever it answered. */
  readonly demandes: { endpoint: string; status: number; pourquoi?: string }[] = [];
  private readonly abonnes = new Map<string, string>();
  private readonly suite = new Map<string, Reponse[]>();
  private n = 0;

  /** A phone subscribes with our public key, as its browser does, and is given its address. */
  abonner(cle: string, hote = 'fcm.googleapis.com'): string {
    this.n += 1;
    const endpoint = `https://${hote}/fcm/send/telephone-${this.n}`;
    this.abonnes.set(endpoint, cle);
    return endpoint;
  }

  /** The phone unsubscribed, or was reset: its address is gone. */
  desabonner(endpoint: string): void {
    this.abonnes.delete(endpoint);
    this.suite.set(endpoint, [410]);
  }

  /** The next answers for this phone's address, one per ask; then it answers normally again. */
  repondra(endpoint: string, ...reponses: Reponse[]): void {
    this.suite.set(endpoint, [...reponses]);
  }

  fetch = async (request: Request): Promise<Response> => {
    const endpoint = request.url;
    const rendre = (status: number, pourquoi?: string): Response => {
      this.demandes.push({ endpoint, status, ...(pourquoi !== undefined ? { pourquoi } : {}) });
      return new Response(null, { status, ...(status === 201 ? { headers: { Location: `${endpoint}/m` } } : {}) });
    };
    const prevue = this.suite.get(endpoint)?.shift();
    if (prevue === 'silence') {
      this.demandes.push({ endpoint, status: 0, pourquoi: 'silence' });
      return new Promise((_, rejeter) => {
        request.signal.addEventListener('abort', () => rejeter(request.signal.reason as Error));
      });
    }
    if (prevue !== undefined && prevue >= 300) return rendre(prevue, 'prevu');

    if (request.method !== 'POST') return rendre(405, 'method');
    const cle = this.abonnes.get(endpoint);
    if (cle === undefined) return rendre(404, 'unknown address');
    const headers = Object.fromEntries([...request.headers].map(([k, v]) => [k.toLowerCase(), v]));
    if (!/^\d+$/.test(headers['ttl'] ?? '')) return rendre(400, 'TTL');
    if (!['very-low', 'low', 'normal', 'high'].includes(headers['urgency'] ?? 'normal')) return rendre(400, 'Urgency');
    if (headers['topic'] !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(headers['topic'])) return rendre(400, 'Topic');

    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), ?k=([\w-]+)$/.exec(headers['authorization'] ?? '');
    if (m === null) return rendre(401, 'no vapid');
    const [, tete, charge, signature, k] = m as unknown as [string, string, string, string, string];
    if (k !== cle) return rendre(403, 'another key than the one the phone subscribed with');
    const entete = JSON.parse(Buffer.from(octets(tete)).toString('utf8')) as { alg?: unknown };
    if (entete.alg !== 'ES256') return rendre(403, 'alg');
    const publique = await crypto.subtle.importKey('raw', octets(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const juste = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publique, octets(signature), new TextEncoder().encode(`${tete}.${charge}`),
    );
    if (!juste) return rendre(403, 'signature');
    const jwt = JSON.parse(Buffer.from(octets(charge)).toString('utf8')) as RingRecu['jwt'];
    if (jwt.aud !== new URL(endpoint).origin) return rendre(403, 'aud');
    const reste = jwt.exp - Date.now() / 1000;
    if (!(reste > 0 && reste <= 86_400)) return rendre(403, 'exp');
    if (!/^(mailto:|https:\/\/)/.test(jwt.sub)) return rendre(403, 'sub');

    this.recus.push({ endpoint, at: Date.now(), headers, corps: await request.text(), redirect: request.redirect, jwt });
    return rendre(201);
  };

  /** How many rings this phone received. */
  rings(endpoint: string): number {
    return this.recus.filter((r) => r.endpoint === endpoint).length;
  }
}
