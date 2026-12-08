import { dirname, join } from 'node:path';
import { SERA } from './bundle-voisin';

/**
 * ═══ THE RIDER'S PHONE, PRESSING SOS — the rider app's OWN path, from the
 * Séra clone the logistics bundle came from (`SERA_REPO`) ═══
 *
 * A seam that raised with a hand-written body would prove a body no phone
 * sends. So every step is the rider app's own code, imported from the clone:
 * the gesture's `command_id` from its mint, the outbox entry from its
 * `appendSosRaise`, the send from its `flush` through its ONE sender
 * (`resolveSosSender`), which takes the rider door with his code and the door
 * for alerts with no name when the app holds no code, under the phone's own id
 * (`phoneIdOf`).
 *
 * The intent is the one the app's SOS press builds: the signed-in rider's id,
 * or an empty one when nobody is signed in; the dispatch hours the app sends;
 * on shift when his shift was started; the course he is on, or none.
 *
 * The only doubles are the phone's two files — the outbox and the phone id —
 * kept in memory: native storage, never app code.
 */

type FetchFn = typeof globalThis.fetch;

interface Fichier {
  read(): Promise<string | null>;
  write(serialized: string): Promise<void>;
  keepAside(raw: string): Promise<void>;
}

/** A file on the phone, in memory. */
function fichier(): Fichier {
  let contenu: string | null = null;
  return {
    read: async () => contenu,
    write: async (s) => {
      contenu = s;
    },
    keepAside: async () => undefined,
  };
}

/** A rider signed in on the phone: his code, his id, the course he is on. */
export interface Session {
  readonly code: string;
  readonly riderId: string;
  readonly activeCourseId: string | null;
}

export interface Appui {
  /** The `command_id` the rider app minted at the gesture. */
  readonly commandId: string;
  /** What the rider app's own flush got back for it. */
  readonly issue: string;
  /** What the sender reported as still owed, and why. */
  readonly refus: readonly string[];
  /** Codes the rider door refused (the app signs him out on these). */
  readonly codesRefuses: readonly string[];
}

interface Modules {
  mintCommandId: () => string;
  appendSosRaise: (store: Fichier, commandId: string, intent: unknown) => Promise<void>;
  flush: (store: Fichier, send: unknown) => Promise<{ commandId: string; outcome: string }[]>;
  resolveSosSender: (parts: Record<string, unknown>) => unknown;
  phoneIdOf: (store: Fichier) => Promise<string>;
  hours: string;
}

async function modules(): Promise<Modules> {
  const app = join(dirname(SERA.bundle), '..', '..', '..', 'apps/rider-app');
  const charger = async (chemin: string, noms: readonly string[]): Promise<Record<string, unknown>> => {
    const mod = (await import(join(app, chemin))) as Record<string, unknown>;
    for (const nom of noms) {
      if (mod[nom] === undefined) throw new Error(`the rider app at ${app} has no ${nom} in ${chemin}`);
    }
    return mod;
  };
  const commandId = await charger('src/offline/commandId.ts', ['mintCommandId']);
  const sos = await charger('src/offline/sos.ts', ['appendSosRaise']);
  const outbox = await charger('src/offline/outbox.ts', ['flush']);
  const wire = await charger('src/net/sos-wire.ts', ['resolveSosSender']);
  const phone = await charger('src/offline/phoneId.ts', ['phoneIdOf']);
  const safety = await charger('src/safety.ts', ['SANDBOX_DISPATCH_HOURS']);
  return {
    mintCommandId: commandId['mintCommandId'] as Modules['mintCommandId'],
    appendSosRaise: sos['appendSosRaise'] as Modules['appendSosRaise'],
    flush: outbox['flush'] as Modules['flush'],
    resolveSosSender: wire['resolveSosSender'] as Modules['resolveSosSender'],
    phoneIdOf: phone['phoneIdOf'] as Modules['phoneIdOf'],
    hours: safety['SANDBOX_DISPATCH_HOURS'] as string,
  };
}

/** One phone, with its own outbox and its own phone id. */
export async function telephoneDuCoursier(base: string, fetchFn: FetchFn): Promise<{ sos(session: Session | null): Promise<Appui> }> {
  const m = await modules();
  const outbox = fichier();
  const telephone = fichier();
  return {
    sos: async (session) => {
      const commandId = m.mintCommandId();
      await m.appendSosRaise(outbox, commandId, {
        riderId: session?.riderId ?? '',
        hours: m.hours,
        onShift: session !== null,
        activeCourseId: session?.activeCourseId ?? null,
        raisedAt: new Date().toISOString(),
      });
      const refus: string[] = [];
      const codesRefuses: string[] = [];
      const envoyer = m.resolveSosSender({
        base,
        code: session?.code ?? null,
        riderId: session?.riderId ?? null,
        phoneId: () => m.phoneIdOf(telephone),
        onUnauthorized: (code: string) => codesRefuses.push(code),
        onRefus: (id: string, why: string) => refus.push(`${id} ${why}`),
        fetchFn,
      });
      const resultats = await m.flush(outbox, envoyer);
      return { commandId, issue: resultats.find((r) => r.commandId === commandId)?.outcome ?? 'not_sent', refus, codesRefuses };
    },
  };
}
