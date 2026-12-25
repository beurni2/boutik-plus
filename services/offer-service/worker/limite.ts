/**
 * ═══ PLAFONDS-PORTES-1 — ONE CEILING PER CALLER ADDRESS ON THE SUPPLIER'S OWN DOORS ═══
 *
 * WHY: thirteen doors on this Worker open on the supplier's personal code and
 * nothing else — his orders, his products, accept, refuse, the readiness
 * challenge, its photograph and proof, the pickup and return checks, the three
 * that make his phone ring, and the one a stopped page speaks through. Every
 * ask makes the order book read a code (and, on the acts, a body), and the two
 * checks also ask Séra. So the asks one address may make in a minute are held
 * to one count shared by the thirteen doors, asked HERE, before the book is
 * reached.
 * The founder's doors (his own key) have a count of their own at the same
 * ceiling (`admisFondateur`); the machine doors (Shop+, Séra) are never
 * counted.
 *
 * WHAT: Cloudflare's Rate Limiting binding (`[[ratelimits]]` in wrangler.toml,
 * LIMITE_FOURNISSEURS) — a per-colo count, no storage of ours, keyed by the
 * caller's address as the edge stamps it. Past the ceiling the door answers
 * `429 too_many_requests` with a `Retry-After`, in the `{ ok, reason }` shape
 * these doors already answer; his app reads every answer but 401 as « try
 * again », never as a wrong code, and keeps his code.
 *
 * THE NUMBER IS FOR OUAGADOUGOU, NOT FOR A DATACENTRE (wrangler.toml has the
 * arithmetic): many phones sit behind one carrier address, so the ceiling is
 * one per neighbourhood, set at twice a busy market hall.
 *
 * WHAT IT BOUNDS: the work one address can make the book and Séra do.
 *
 * FAIL OPEN, BY LAW: no binding (a deploy before its config, a test suite
 * that binds none) or a binding that throws leaves the door OPEN — a platform
 * hiccup must never lock every supplier out of his orders.
 *
 * The same rules as Shop+'s own ceiling module, copied rather than imported:
 * the two repos share no runtime code.
 */

/** The binding's shape (workers-types `RateLimit`), as this module uses it. */
export interface Limiteur {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The caller as Cloudflare names it — set by the edge, never by the client. */
export const CLE_SANS_ADRESSE = 'sans-adresse';
export function cleAppelant(request: Request): string {
  const adresse = request.headers.get('CF-Connecting-IP');
  return adresse === null ? CLE_SANS_ADRESSE : cleAdresse(adresse);
}

/**
 * An IPv6 site is handed a whole /48 — 65 536 /64s, each 2^64 addresses — so
 * keyed on the full address, or even on the /64, one caller would step to a
 * fresh count whenever it liked; keyed on the /48 it is one caller. IPv4 —
 * every Burkina mobile network today, behind carrier NAT — is the address
 * itself, and so is an IPv4-mapped form.
 */
export function cleAdresse(adresse: string): string {
  if (!adresse.includes(':') || adresse.includes('.')) return adresse;
  const [tete = '', queue = ''] = adresse.split('::');
  const gauche = tete === '' ? [] : tete.split(':');
  const droite = queue === '' ? [] : queue.split(':');
  const zeros = Array.from({ length: Math.max(8 - gauche.length - droite.length, 0) }, () => '0');
  return [...gauche, ...zeros, ...droite]
    .slice(0, 3)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':') + '::/48';
}

async function demander(limiteur: Limiteur | undefined, key: string): Promise<boolean> {
  if (limiteur === undefined) return true;
  try {
    return (await limiteur.limit({ key })).success;
  } catch {
    return true;
  }
}

/** Is this request within the ceiling? Open when no ceiling exists or it cannot be asked. */
export async function admis(limiteur: Limiteur | undefined, request: Request): Promise<boolean> {
  return demander(limiteur, cleAppelant(request));
}

/**
 * THE FOUNDER'S DOORS HAVE THEIR OWN COUNT, on the same binding and at the
 * same ceiling: every ask on a door his own key opens — right key, wrong key
 * or none — counts against the caller's address, before any key is
 * compared. Kept apart from the count above so neither spends the other.
 * Open like `admis`.
 */
export const PREFIXE_FONDATEUR = 'fondateur:';
export async function admisFondateur(limiteur: Limiteur | undefined, request: Request): Promise<boolean> {
  return demander(limiteur, PREFIXE_FONDATEUR + cleAppelant(request));
}

export const RETRY_AFTER_S = 60;

/** The refusal, by name, in the supplier doors' own `{ ok, reason }` shape. */
export function refusLimite(): Response {
  return Response.json({ ok: false, reason: 'too_many_requests' }, { status: 429, headers: { 'Retry-After': String(RETRY_AFTER_S) } });
}
