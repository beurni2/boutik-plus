import type { Route } from './rendu';

/**
 * ═══ SÉRA'S ALERT BOOK, DOUBLED: the founder's two door-payment alerts ═══
 *
 * Two door moments put a payment the provider confirmed beside a parcel that
 * will not end in her hands: she paid at the door and then changed her mind
 * (`door_paid_then_refused`), or her door payment was confirmed once the
 * course would no longer be delivered (`door_paid_but_course_refused`). Custody
 * records each as a `reconciliation.alert.v1`, and logistics keeps it in the
 * founder's alert book as ONE line per order and scenario.
 *
 * ⚠ CONTRACT-CERTIFIED to Séra logistics at sera 5d432bd
 * (`services/logistics-service/worker/`), never kinder than it:
 * · `GET /ops/alertes` → 200 `{ ok: true, alertes }`: open alerts only, oldest
 *   `since` first, ties by id (`logistics-do.ts:3342-3344`, `:1028-1040`).
 * · Each line is the founder's view `{ id: '<scenario>:<orderId>', scenario,
 *   orderId, since }`, `since` being custody's envelope `serverTime`; no
 *   `detail`, no `orderIds`, no amount, no name (`lireAlerte`,
 *   `logistics-do.ts:547-560`; the scenario union at `:490`). Custody emits
 *   them at `custody-spine.ts:854-862` (`door-paid-then-refused-<order>`) and
 *   `:974-979` (`door-settled-<signal>`).
 * · `POST /ops/alertes/ack` `{ id, by }` → 200 `{ ok: true, duplicate: false,
 *   alerte: { …view, acknowledgedAt, acknowledgedBy } }`; asked again, the
 *   first answer with `duplicate: true`; an id the book does not hold → 404
 *   `{ ok: false, reason: 'alerte_inconnue' }`; a body it cannot read → 400
 *   `{ ok: false, reason: 'malformed' }` (`logistics-do.ts:3351-3373`, `:668-670`).
 * · Any key but the ops key → 401 `{ error: 'unauthorized' }` (`index.ts:126-129`).
 *
 * Every other door at Séra's base meets a network fault: an outage is never
 * kinder than a door. The real Worker's line for each scenario is checked
 * against `vueLogistique` in `rendu-alertes.e2e.test.tsx`.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

export type ScenarioPorte = 'door_paid_then_refused' | 'door_paid_but_course_refused';

/** One line of the book, as logistics serves it to the founder. */
export type VueLogistique = {
  readonly id: string;
  readonly scenario: string;
  readonly orderId: string;
  readonly since: string;
};

export function vueLogistique(scenario: ScenarioPorte, orderId: string, since: string): VueLogistique {
  return { id: `${scenario}:${orderId}`, scenario, orderId, since };
}

type Json = Record<string, unknown>;
type Fermee = { readonly alerte: Json };

export interface LivreDouble {
  /** Every close the console sent, in order, with the key it rode on. */
  readonly acks: { id: unknown; by: unknown; auth: string | null }[];
  /** How many times the list was asked for. */
  lectures(): number;
  /** Ask the book, never the screen: the ids it still holds open. */
  ouvertes(): string[];
  /** While true, every close is lost on the network before it reaches the book. */
  couperAck(coupe: boolean): void;
  /** The book's answer to one request at its base. */
  repondre(input: string, init?: RequestInit): Promise<Response>;
  /**
   * The same book as a route on the harness's checked path, so every answer
   * it gives is judged against Séra's recorded forms. A close lost on the
   * network is no answer at all: `couperAck` applies to `repondre` only.
   */
  route: Route;
}

/**
 * The book holding `lignes` open. A line may be one the real Worker never
 * sends (an unknown scenario): harsher than the door, never kinder.
 */
export function livreLogistique(base: string, cleOps: string, lignes: readonly Json[]): LivreDouble {
  const ouvertes = new Map<string, Json>(lignes.map((l) => [String(l['id']), l]));
  const fermees = new Map<string, Fermee>();
  const acks: LivreDouble['acks'] = [];
  let lectures = 0;
  let coupe = false;

  /** The book's answer to one of its two doors; null when the network lost the close. */
  const servir = (route: 'GET /ops/alertes' | 'POST /ops/alertes/ack', corps: Json | null, auth: string | null): { status: number; json: Json } | null => {
    if (route === 'POST /ops/alertes/ack') {
      acks.push({ id: corps?.['id'], by: corps?.['by'], auth });
      if (coupe) return null;
    } else {
      lectures += 1;
    }
    if (auth !== `Bearer ${cleOps}`) return { status: 401, json: { error: 'unauthorized' } };
    if (route === 'GET /ops/alertes') {
      const liste = [...ouvertes.values()].sort((a, b) => {
        const d = Date.parse(String(a['since'])) - Date.parse(String(b['since']));
        return d !== 0 ? d : String(a['id']) < String(b['id']) ? -1 : String(a['id']) > String(b['id']) ? 1 : 0;
      });
      return { status: 200, json: { ok: true, alertes: liste } };
    }
    const id = corps?.['id'];
    const by = corps?.['by'];
    if (typeof id !== 'string' || id.trim() === '' || id.length > 1024 || typeof by !== 'string' || by.trim() === '' || by.length > 256) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    const deja = fermees.get(id);
    if (deja !== undefined) return { status: 200, json: { ok: true, duplicate: true, alerte: deja.alerte } };
    const ligne = ouvertes.get(id);
    if (ligne === undefined) return { status: 404, json: { ok: false, reason: 'alerte_inconnue' } };
    const alerte = { ...ligne, acknowledgedAt: new Date().toISOString(), acknowledgedBy: by };
    ouvertes.delete(id);
    fermees.set(id, { alerte });
    return { status: 200, json: { ok: true, duplicate: false, alerte } };
  };

  const repondre = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const methode = init?.method ?? 'GET';
    const route = `${methode} ${url.pathname}`;
    if (route !== 'GET /ops/alertes' && route !== 'POST /ops/alertes/ack') throw new TypeError('Failed to fetch');
    const corps = (route === 'POST /ops/alertes/ack' && typeof init?.body === 'string' ? JSON.parse(init.body) : null) as Json | null;
    const r = servir(route, corps, new Headers(init?.headers).get('Authorization'));
    if (r === null) throw new TypeError('Failed to fetch');
    return Response.json(r.json, { status: r.status });
  };

  const route: Route = (path, body, _search, headers) => {
    const auth = headers['authorization'] ?? null;
    if (path === '/ops/alertes' && body === null) return servir('GET /ops/alertes', null, auth);
    if (path === '/ops/alertes/ack') return servir('POST /ops/alertes/ack', body, auth);
    return null;
  };

  return {
    acks,
    lectures: () => lectures,
    ouvertes: () => [...ouvertes.keys()],
    couperAck: (c) => {
      coupe = c;
    },
    repondre,
    route,
  };
}
