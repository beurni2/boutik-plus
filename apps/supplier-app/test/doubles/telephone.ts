/**
 * ═══ RENDU-RÉEL — the supplier's phone and its browser, stood in (SONNERIE-1) ═══
 *
 * To be warned of an order, the page asks four things of the browser: may I
 * show notifications (`Notification`), the worker that will show them
 * (`navigator.serviceWorker`), an address at the phone maker's ring service
 * (`pushManager`), and whether the page runs from the home screen. None exists
 * in Node: they are host boundaries, doubled here, and installed only by the
 * walks that need them (every other walk meets a browser that cannot ring).
 *
 * ═══ BOUNDS (§9.8) — it refuses what a browser refuses ═══
 *
 * · THE QUESTION. While nothing is decided, `requestPermission()` asks and
 *   waits for the person (`repondre`); once decided it answers what was decided,
 *   without asking. Two asks at once get the one answer. `laisserPasser` is
 *   Chrome 155 on Android giving up: the ask ends on « default », and the yes
 *   that comes later (`reglage`) reaches the page only as a permission `change`.
 * · THE WORKER. `ready` waits until a worker is there, for ever if none comes;
 *   `getRegistration` answers at once, with none when there is none.
 * · THE ADDRESS. `subscribe` refuses without permission (NotAllowedError),
 *   without `userVisibleOnly`, with a key that is not a P-256 public key
 *   (InvalidAccessError), or under another key while a subscription stands
 *   (InvalidStateError); under the same key it hands back the one that stands.
 *   Blocking the notifications takes the subscription away, as browsers do.
 * · LETTING GO. `unsubscribe` drops the address the phone holds when it is asked,
 *   whichever subscription it is asked on: Chrome does so (push_subscription.cc,
 *   push_messaging_manager.cc), so an ask that comes late takes the newer one.
 *   Its answer may come later (`lacher`); « no » leaves the address where it was.
 * · THE MAKER is the caller's: `fabricant` gives the address (a walk on the
 *   real order service passes the maker's stand-in there).
 * · It proves what the page asks of a browser and does with the answers. It
 *   never proves that a real phone rang. APPEARANCE: nothing.
 */
type Permission = 'default' | 'granted' | 'denied';

const erreur = (name: string): Error => Object.assign(new Error(name), { name });

/** A public key as browsers take it: 65 bytes, uncompressed, base64url. */
const cleValide = (cle: unknown): boolean => {
  if (typeof cle !== 'string' || !/^[\w-]+$/.test(cle)) return false;
  const octets = Buffer.from(cle.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return octets.length === 65 && octets[0] === 4;
};

export interface AbonnementDouble {
  readonly endpoint: string;
  readonly cle: string;
  unsubscribe(): Promise<boolean>;
}

export class Telephone {
  permission: Permission;
  /** Times the browser put its question to the person. */
  questions = 0;
  abonnement: AbonnementDouble | null = null;
  /** The page's worker: false until the browser has one ready. */
  worker: boolean;
  /** What the maker's service gives for a key: an address, or a throw when it cannot be reached. */
  fabricant: (cle: string) => string | Promise<string>;
  /** What the phone answers when a subscription is let go. */
  lacher: () => Promise<boolean> = async () => true;
  /** Addresses this phone gave up. */
  readonly rendues: string[] = [];
  private readonly attente: ((p: Permission) => void)[] = [];
  private readonly attenteWorker: ((r: unknown) => void)[] = [];
  private readonly oreilles = new Set<(e: { readonly data: unknown }) => void>();
  private readonly statuts = new Set<{ onchange: (() => void) | null }>();
  private n = 0;

  constructor(o: { readonly permission?: Permission; readonly worker?: boolean; readonly fabricant?: (cle: string) => string | Promise<string> } = {}) {
    this.permission = o.permission ?? 'default';
    this.worker = o.worker ?? true;
    this.fabricant = o.fabricant ?? (() => `https://fcm.googleapis.com/fcm/send/telephone-${String((this.n += 1))}`);
  }

  /** The person answers the question on screen. */
  repondre(p: 'granted' | 'denied'): void {
    this.permission = p;
    this.dire();
    for (const f of this.attente.splice(0)) f(p);
  }

  /** The question goes away unanswered: closed, or given up by the browser. */
  laisserPasser(): void {
    for (const f of this.attente.splice(0)) f('default');
  }

  /** The person changes the site's setting, in the browser's own page. */
  reglage(p: Permission): void {
    this.permission = p;
    if (p !== 'granted') this.abonnement = null;
    this.dire();
  }

  /** The page's worker is ready at last. */
  installer(): void {
    this.worker = true;
    for (const f of this.attenteWorker.splice(0)) f(this.enregistrement);
  }

  /** The page's worker speaks to the page. */
  message(data: unknown): void {
    for (const f of [...this.oreilles]) f({ data });
  }

  /** The `message` listeners the page holds right now. */
  get ecouteurs(): number {
    return this.oreilles.size;
  }

  /** A subscription this phone already holds when the page opens. */
  dejaAbonne(endpoint: string, cle: string): void {
    this.abonnement = this.faire(endpoint, cle);
  }

  private dire(): void {
    for (const s of [...this.statuts]) s.onchange?.();
  }

  private faire(endpoint: string, cle: string): AbonnementDouble {
    return {
      endpoint,
      cle,
      unsubscribe: async () => {
        const tenu = this.abonnement;
        this.abonnement = null;
        const fait = tenu !== null && (await this.lacher());
        if (fait) this.rendues.push(tenu.endpoint);
        else this.abonnement ??= tenu;
        return fait;
      },
    };
  }

  private readonly enregistrement = {
    pushManager: {
      getSubscription: async (): Promise<AbonnementDouble | null> => this.abonnement,
      subscribe: async (o: { readonly userVisibleOnly?: unknown; readonly applicationServerKey?: unknown }): Promise<AbonnementDouble> => {
        if (this.permission !== 'granted') throw erreur('NotAllowedError');
        if (o.userVisibleOnly !== true) throw erreur('NotAllowedError');
        const cle = o.applicationServerKey;
        if (!cleValide(cle)) throw erreur('InvalidAccessError');
        if (this.abonnement !== null) {
          if (this.abonnement.cle !== cle) throw erreur('InvalidStateError');
          return this.abonnement;
        }
        this.abonnement = this.faire(await this.fabricant(cle as string), cle as string);
        return this.abonnement;
      },
    },
  };

  readonly navigateur = {
    serviceWorker: {
      getReady: (): Promise<unknown> =>
        this.worker ? Promise.resolve(this.enregistrement) : new Promise((r) => { this.attenteWorker.push(r); }),
      getRegistration: async (): Promise<unknown> => (this.worker ? this.enregistrement : undefined),
      addEventListener: (type: string, f: (e: { readonly data: unknown }) => void): void => {
        if (type === 'message') this.oreilles.add(f);
      },
      removeEventListener: (type: string, f: (e: { readonly data: unknown }) => void): void => {
        if (type === 'message') this.oreilles.delete(f);
      },
    },
    permissions: {
      query: async (o: { readonly name: string }): Promise<unknown> => {
        if (o.name !== 'notifications') throw new TypeError(o.name);
        const s = { onchange: null as (() => void) | null };
        Object.defineProperty(s, 'state', { get: () => (this.permission === 'default' ? 'prompt' : this.permission) });
        this.statuts.add(s);
        return s;
      },
    },
  };

  readonly notification = {
    requestPermission: (): Promise<Permission> => {
      if (this.permission !== 'default') return Promise.resolve(this.permission);
      this.questions += 1;
      return new Promise((r) => { this.attente.push(r); });
    },
  };
}

const g = globalThis as { navigator?: object; Notification?: unknown; PushManager?: unknown; matchMedia?: unknown };
const POSEES = ['serviceWorker', 'permissions', 'standalone', 'userAgent'] as const;

const poser = (nom: (typeof POSEES)[number], descripteur: PropertyDescriptor): void => {
  Object.defineProperty(g.navigator, nom, { configurable: true, ...descripteur });
};

/** The page opens in this phone's browser, or from its home screen (`ecranAccueil`: an Android phone says it by `display-mode`). */
export function installerTelephone(t: Telephone, ecranAccueil = false): Telephone {
  const { getReady, ...conteneur } = t.navigateur.serviceWorker;
  Object.defineProperty(conteneur, 'ready', { get: getReady });
  poser('serviceWorker', { value: conteneur });
  poser('permissions', { value: t.navigateur.permissions });
  const N = { requestPermission: t.notification.requestPermission };
  Object.defineProperty(N, 'permission', { get: () => t.permission });
  g.Notification = N;
  g.PushManager = class PushManager {};
  if (ecranAccueil) g.matchMedia = (q: string) => ({ matches: q === '(display-mode: standalone)' });
  return t;
}

/** What Safari says of itself: an iPhone names its system (`version`, « 18_6 »), an iPad passes for a Mac (`null`). */
const safari = (version: string | null): string =>
  `Mozilla/5.0 (${version === null ? 'Macintosh; Intel Mac OS X 10_15_7' : `iPhone; CPU iPhone OS ${version} like Mac OS X`}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15`;

/** An iPhone: `standalone` says whether the page runs from the home screen; from Safari, it has no way to ring. */
export function installerIphone(t: Telephone, standalone: boolean, version: string | null = '18_6'): void {
  poser('userAgent', { value: safari(version) });
  if (standalone) installerTelephone(t);
  else poser('serviceWorker', { value: { getRegistration: async () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined } });
  poser('standalone', { value: standalone });
}

/** Many browsers inside other apps have one part and not another. */
export function retirerPartie(nom: 'serviceWorker' | 'Notification' | 'PushManager'): void {
  delete ((nom === 'serviceWorker' ? g.navigator : g) as Record<string, unknown>)[nom];
}

export function retirerTelephone(): void {
  for (const nom of POSEES) delete (g.navigator as Record<string, unknown>)[nom];
  delete g.Notification;
  delete g.PushManager;
  delete g.matchMedia;
}
