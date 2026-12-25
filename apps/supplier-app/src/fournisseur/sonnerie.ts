import { useEffect, useRef, useState } from 'react';
import { garderSonnerie, lireSonnerie, oublierSonnerie, readStoredCode, type FournisseurServicePort, type SonnerieRefus } from './service';

/**
 * SONNERIE-1 — « ME PRÉVENIR ICI ».
 *
 * She taps once, her phone asks whether Boutik+ may notify her, and her browser
 * gives the page an address at the phone maker's ring service. The page hands
 * that address to the order book, which rings it for each new order
 * (offer-service worker/sonnerie.ts); the page's worker then shows the
 * notification, page open or not (sw.template.js). This file is the browser's
 * part: what this phone can do, and what it holds.
 *
 * ONE PHONE, ONE SUPPLIER. The phone holds an address only while a code is kept
 * here and its owner asked: leaving, by any road, lets it go. What this device
 * keeps besides (`lireSonnerie`) says « it was on, with that key »: without it a
 * phone gone silent (blocked in its settings, address lost) would look like one
 * that was never asked.
 *
 * NOTHING HALF MADE. An address the book did not take is let go, and every wait
 * ends: a failure is said, with the way to try again.
 *
 * The browser shapes are declared here, narrowly, as the other web-only files
 * do: this app's types carry no DOM library. A phone app has none of them, and
 * reads as a browser that cannot ring.
 */

type Permission = 'default' | 'granted' | 'denied';
interface Abonnement {
  readonly endpoint: string;
  unsubscribe(): Promise<boolean>;
}
interface Enregistrement {
  readonly pushManager: {
    getSubscription(): Promise<Abonnement | null>;
    subscribe(o: { readonly userVisibleOnly: true; readonly applicationServerKey: string }): Promise<Abonnement>;
  };
}
type Oreille = (e: { readonly data: unknown }) => void;
interface Ouvriers {
  readonly ready: Promise<Enregistrement>;
  getRegistration(): Promise<Enregistrement | undefined>;
  addEventListener(type: 'message', f: Oreille): void;
  removeEventListener(type: 'message', f: Oreille): void;
}
interface Navigateur {
  readonly userAgent?: string;
  readonly serviceWorker?: Ouvriers;
  /** iPhone and iPad only: does the page run from the home screen? */
  readonly standalone?: boolean;
  readonly permissions?: { query(o: { readonly name: 'notifications' }): Promise<{ onchange: (() => void) | null }> };
}
const g = globalThis as {
  readonly navigator?: Navigateur;
  readonly Notification?: { readonly permission: Permission; requestPermission(): Promise<Permission> };
  readonly PushManager?: unknown;
  readonly matchMedia?: (q: string) => { readonly matches: boolean };
};

/** The browser's worker, or a refusal the callers catch: `peutSonner` was asked first. */
const ouvriers = (): Ouvriers => g.navigator!.serviceWorker!;
const permission = (): Permission => g.Notification!.permission;

const peutSonner = (): boolean => g.navigator?.serviceWorker !== undefined && g.PushManager !== undefined && g.Notification !== undefined;

export const estIphone = (): boolean => g.navigator?.standalone !== undefined;

/**
 * Before iOS 16.4 an iPhone cannot ring, home screen or not. It names its
 * system in its user agent; an iPad passes for a Mac there, and is given the
 * steps.
 */
const tropAncien = (): boolean => {
  const v = /OS (\d+)_(\d+)/.exec(g.navigator?.userAgent ?? '');
  return v !== null && Number(v[1]) * 100 + Number(v[2]) < 1604;
};

/** The page runs from the phone's home screen: there is no address bar to point at. */
export const estInstallee = (): boolean => g.navigator?.standalone === true || g.matchMedia?.('(display-mode: standalone)').matches === true;

export type EtatSonnerie =
  /** This browser cannot ring; an iPhone can, once Boutik+ is on its home screen. */
  | 'impossible' | 'iphone'
  /** Blocked in the phone: she said no, or (`coupee`) it was on and no longer rings. */
  | 'refusee' | 'coupee'
  | 'eteinte'
  /** The phone's own question is on screen. */
  | 'question'
  | 'en_cours'
  | 'allumee'
  /** The book already rings as many phones as it takes for her. */
  | 'pleine'
  /** The book refuses her code: it rings nothing for it. */
  | 'code'
  | 'echec'
  /** Asked to stop, and neither the book nor the phone let go: it still rings. */
  | 'reste';

/** Past this, a worker or a phone maker that has not answered will not: on a slow line both take seconds. */
const ATTENTE_MS = 30_000;

function borner<T>(attendu: Promise<T>): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout>;
  return Promise.race([
    attendu,
    new Promise<never>((_, rejeter) => { minuteur = setTimeout(() => rejeter(new Error('attente')), ATTENTE_MS); }),
  ]).finally(() => clearTimeout(minuteur));
}

async function abonnementActuel(): Promise<Abonnement | null> {
  try {
    return (await (await ouvriers().getRegistration())?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/** The phone lets its address go: true once it holds none. */
const lacher = async (a: Abonnement | null): Promise<boolean> => a === null || borner(a.unsubscribe()).catch(() => false);

/** The book is told, and the phone lets go: either is enough to silence it. */
async function arreter(service: FournisseurServicePort, code: string): Promise<boolean> {
  const a = await abonnementActuel();
  if (a === null) return true;
  const dit = service.arreterSonnerie(code, a.endpoint);
  return (await lacher(a)) || dit;
}

/** What each refusal of the book means on the page. */
const DIT: Readonly<Record<SonnerieRefus, EtatSonnerie>> = {
  bad_code: 'code',
  trop_de_telephones: 'pleine',
  service_inconnu: 'impossible',
  cle_changee: 'echec',
  echec: 'echec',
};

/** A new address, given to the book. `encore` says whether this ask still counts: she may have left meanwhile, or the next person asked. */
async function abonner(service: FournisseurServicePort, code: string, encore: () => boolean): Promise<EtatSonnerie> {
  let fin: EtatSonnerie = 'echec';
  let a: Abonnement | null = null;
  try {
    const lue = await service.cleSonnerie(code);
    if (!lue.ok) return DIT[lue.reason];
    const { pushManager } = await borner(ouvriers().ready);
    if (encore()) await lacher(await pushManager.getSubscription());
    if (!encore()) return fin;
    a = await borner(pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: lue.cle }));
    if (encore()) {
      const pose = await service.poserSonnerie(code, a.endpoint, lue.cle);
      if (pose.ok && encore()) {
        garderSonnerie(lue.cle);
        return 'allumee';
      }
      if (!pose.ok) fin = DIT[pose.reason];
    }
  } catch {
    // no worker, no maker, or a phone that takes its yes back: « Réessayer » is there
  }
  if (a !== null) {
    // The book may hold it all the same: its yes was lost on the way, or came after she left.
    void service.arreterSonnerie(code, a.endpoint);
    // In Chrome, letting an address go drops the one the phone holds NOW: the next person's, by then.
    const tenu = await abonnementActuel();
    if (tenu?.endpoint === a.endpoint) await lacher(tenu);
  }
  if (encore()) oublierSonnerie();
  return fin;
}

/**
 * What the page's worker says to the page: the phone just rang (`nouvelle`), or
 * its notification was touched (`ouvrir`). Returns the cleanup of the effect
 * that listens.
 */
export function ecouterSonnerie(quoi: 'nouvelle' | 'ouvrir', f: () => void): () => void {
  const o = g.navigator?.serviceWorker;
  const entendre: Oreille = (e) => {
    if ((e.data as { readonly sonnerie?: unknown } | null)?.sonnerie === quoi) f();
  };
  o?.addEventListener('message', entendre);
  return () => o?.removeEventListener('message', entendre);
}

export interface Sonnerie {
  /** `null`: nothing to say, the page is not connected, or still looking at what this phone holds. */
  readonly etat: EtatSonnerie | null;
  allumer(): void;
  eteindre(): void;
  /** « Me déconnecter »: with her code, before the page forgets it. */
  quitter(): void;
}

export function useSonnerie(service: FournisseurServicePort | null, code: string | null): Sonnerie {
  const [etat, setEtat] = useState<EtatSonnerie | null>(() =>
    service === null || peutSonner() ? null : g.navigator?.standalone === false && !tropAncien() ? 'iphone' : 'impossible',
  );
  const actif = service !== null && peutSonner();
  /** Each tap and each change of code opens a turn: what an earlier one still brings is dropped. */
  const tour = useRef(0);
  /** She asked in this visit: a yes the phone brings later still counts. */
  const voulue = useRef(false);

  const poser = async (c: string, mien: number): Promise<void> => {
    setEtat('en_cours');
    const fin = await abonner(service!, c, () => mien === tour.current);
    if (mien === tour.current) setEtat(fin);
  };

  /** What this phone holds, against what it was asked: at the page's opening, and whenever its code or its settings change. */
  const regarder = async (): Promise<void> => {
    if (!actif) return;
    const mien = (tour.current += 1);
    // This tab is at the door and another is not: what the phone holds is that one's.
    if (code === null && readStoredCode() !== null) return;
    const a = await abonnementActuel();
    if (mien !== tour.current) return;
    const cle = lireSonnerie();
    if (code === null || cle === null) {
      // Left by someone who went away, or never given to the book: it rings for nobody.
      await lacher(a);
      if (mien === tour.current) setEtat(permission() === 'denied' ? 'refusee' : 'eteinte');
      return;
    }
    if (permission() !== 'granted') {
      setEtat(permission() === 'denied' ? 'coupee' : 'eteinte');
      return;
    }
    if (a === null) return poser(code, mien);
    setEtat('allumee');
    // The book may have forgotten this phone, or sign with another key: said again at each visit.
    const redit = await service!.poserSonnerie(code, a.endpoint, cle);
    if (mien === tour.current && !redit.ok && redit.reason !== 'echec') await poser(code, mien);
  };

  const allumer = (): void => {
    if (!actif || code === null) return;
    const mien = (tour.current += 1);
    voulue.current = true;
    setEtat(permission() === 'granted' ? 'en_cours' : 'question');
    // In the tap itself: a browser refuses a question that comes later.
    void g.Notification!.requestPermission().then((p) => {
      if (mien !== tour.current) return undefined;
      if (p !== 'granted') return setEtat(p === 'denied' ? 'refusee' : 'eteinte');
      return poser(code, mien);
    });
  };

  const eteindre = (): void => {
    if (!actif || code === null) return;
    const mien = (tour.current += 1);
    voulue.current = false;
    setEtat('en_cours');
    void arreter(service, code).then((fait) => {
      if (mien !== tour.current) return;
      if (fait) oublierSonnerie();
      setEtat(fait ? 'eteinte' : 'reste');
    });
  };

  const quitter = (): void => {
    if (actif && code !== null) void arreter(service, code);
  };

  useEffect(() => {
    voulue.current = false;
    void regarder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  /**
   * The phone's settings changed under the page. Chrome on Android may stop
   * waiting for her answer and take her yes later: she asked, so it goes on.
   * While its question or an ask is on its way, that one's own answer decides.
   */
  const surReglage = useRef(() => {});
  surReglage.current = () => {
    if (etat === 'question' || etat === 'en_cours') return;
    if (voulue.current && permission() === 'granted') allumer();
    else void regarder();
  };
  useEffect(() => {
    if (!actif) return undefined;
    let statut: { onchange: (() => void) | null } | null = null;
    let parti = false;
    g.navigator!.permissions?.query({ name: 'notifications' }).then(
      (s) => {
        if (parti) return;
        statut = s;
        s.onchange = () => surReglage.current();
      },
      () => undefined,
    );
    return () => {
      parti = true;
      if (statut !== null) statut.onchange = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { etat, allumer, eteindre, quitter };
}
