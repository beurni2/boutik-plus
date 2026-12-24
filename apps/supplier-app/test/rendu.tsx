import React from 'react';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, expect, vi } from 'vitest';
import { ENREGISTREMENTS, refusDuSubstitut, type Porte } from '@platform/recorded-answers';
import { GARDE_MS } from '../src/ui/r2/garde-tape';

/**
 * ═══ RENDU-RÉEL (Boutik+) — mount his real console screen and USE it ═══
 *
 * FOUNDER STANDING ORDER (2026-08-10) — « THE SCREEN IS DRIVEN, NEVER ONLY
 * READ », which names this app explicitly: « Where no harness exists yet
 * (Boutik+ supplier app, Shop+ buyer PWA, the Séra dispatch console): the first
 * slice that touches a screen there BUILDS the equivalent, or says plainly in
 * the report that it did not and why. »
 *
 * ⚠ WHAT THIS IS FOR, IN ONE LINE: every screen in this app was proven by
 * READING it — `authoring-screen.test.ts` states « this suite has no RN
 * renderer » in its own header — so a screen that renders and cannot be used
 * was invisible here exactly as it was in the rider app, where three such bugs
 * shipped in one day.
 *
 * ⚠ AND IT DRIVES THE REAL PORTS. Nothing of the app is stubbed: the screens,
 * `operations/service.ts`'s bounded row parser, the view decisions and the
 * catalog are all the shipped files. The ONLY things faked are
 * `globalThis.fetch` and `localStorage` — both native/host boundaries — so a
 * walk exercises screen → state → port → wire → parse → screen, which is every
 * layer above the Worker. (The Worker is the seam tests' job, in
 * `services/offer-service/test`.)
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance. See the bound stated in
 * `test/doubles/react-native.tsx` — there is no layout and no colour here.
 * `faso-contrast.test.ts` and `pixel-property-diff.test.ts` keep that job.
 */

/** One scripted answer. `handler` sees the path and the parsed body. */
/**
 * One scripted answer. `search` is the QUERY STRING, and it is not decoration:
 * this app's admin list is `GET /offers?supplierId=…`, so a fake that ignored
 * the scope would answer the same rows for every supplier — and a walk written
 * on it would go green over a screen that reads the wrong scope, or no scope at
 * all. That happened here: an INVENTAIRE-COMPLET mutation stayed green until
 * the fake started honouring it.
 */
export type Route = (
  path: string,
  body: Record<string, unknown> | null,
  search: URLSearchParams,
  headers: Record<string, string>,
) => { status: number; json: Record<string, unknown> } | null;

export interface Wire {
  /**
   * Every request the app made, in order — the record a test asks « was this
   * port actually CALLED », which is the question source scans cannot answer.
   *
   * HEADERS ARE RECORDED (verifier BLOCKER). Without them no walk in this app
   * could assert a CREDENTIAL, so a port sending the wrong header name, the
   * wrong scheme, or the bundled write key where the founder's ops key belongs
   * would leave every suite green while his screen silently fell back to a
   * poorer read in production — the very symptom the slice was fixing.
   */
  readonly calls: {
    path: string;
    method: string;
    body: Record<string, unknown> | null;
    headers: Record<string, string>;
  }[];
}

/**
 * ═══ REPONSES-ENREGISTREES-1 (AUDIT-B+2 F-82) — a stand-in for Shop+ or Séra
 * may only say what the real door says ═══
 *
 * The answers a walk scripts for another app's door were « certified » by a
 * comment, and twice they were kinder than the real door. Now every answer
 * given at the Shop+ or Séra base is checked against the forms that app's OWN
 * workerd suite recorded (`@platform/recorded-answers`): a door with no
 * recording, or an answer that is not a recorded form, fails the walk after it
 * runs (an outage of 500 and more is the network's — unless it names a
 * `reason`, which a screen reads as the door's word). The check cannot live
 * inside the fake: a throw there is caught by the port and becomes the offline
 * screen.
 *
 * ITS BOUND: it proves a stand-in never says what the real door never says
 * (a status, a field, a reason word). It does not prove the stand-in picks the
 * answer the real door would pick for that request.
 */
function producteurDe(origin: string): Porte['producteur'] | undefined {
  const de = (base: string | undefined) => (base === undefined ? undefined : new URL(base).origin);
  if (origin === de(process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'])) return 'shop-plus';
  if (origin === de(process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'])) return 'sera';
  return undefined;
}

const refuses: string[] = [];

/** The refusals so far, taken — for the harness's own certification. */
export function substitutsRefuses(): string[] {
  return refuses.splice(0);
}

afterEach(() => {
  const r = refuses.splice(0);
  if (r.length > 0) throw new Error(`a stand-in said what the real door never says:\n  ${r.join('\n  ')}`);
});

/**
 * ARRET-COMMANDES-CONSOLE-1 — with the Shop+ key on the device, « Vue
 * d'ensemble » asks this door at every visit, and Shop+ has not recorded its
 * answers yet. A walk about something else meets its outage, on which the
 * overview says nothing; the door's own answers are walked on the real Shop+
 * (rendu-arret-commandes.e2e.test.tsx).
 */
const ARRET_SHOP = '/checkout/arret';

/**
 * Install a fake `fetch` built from routes. Anything unrouted answers 404 and
 * is RECORDED — an unexpected call is a finding, never a silent pass.
 */
export function wire(routes: readonly Route[]): Wire {
  const calls: Wire['calls'] = [];
  const fake = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input, 'http://boutik.test');
    const path = url.pathname;
    const raw = init?.body;
    const body = typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : null;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
    const method = init?.method ?? 'GET';
    calls.push({ path, method, body, headers });
    let answer: { status: number; json: Record<string, unknown> } =
      path === ARRET_SHOP ? { status: 503, json: {} } : { status: 404, json: { error: 'no_route', path } };
    for (const r of routes) {
      const a = r(path, body, url.searchParams, headers);
      if (a !== null) {
        answer = a;
        break;
      }
    }
    const producteur = producteurDe(url.origin);
    if (producteur !== undefined) {
      const portes = ENREGISTREMENTS.filter((p) => p.producteur === producteur);
      const why = refusDuSubstitut(portes, method, path, answer.status, answer.json);
      if (why !== null) refuses.push(why);
    }
    return new Response(JSON.stringify(answer.json), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  (globalThis as { fetch: unknown }).fetch = fake;
  return { calls };
}

/**
 * The founder's own browser storage — a HOST boundary, doubled because the ops
 * key lives there and nowhere else (`readStoredOpsKey`). In-memory, cleared per
 * install, so one walk's key can never leak into the next.
 */
export function storage(seed: Readonly<Record<string, string>> = {}): Map<string, string> {
  const map = new Map<string, string>(Object.entries(seed));
  (globalThis as { localStorage: unknown }).localStorage = {
    getItem: (k: string): string | null => map.get(k) ?? null,
    setItem: (k: string, v: string): void => void map.set(k, v),
    removeItem: (k: string): void => void map.delete(k),
    clear: (): void => map.clear(),
  };
  return map;
}

/**
 * The env a WIRED build reads. The ports resolve to `null` when these are
 * unset — the app's standing « unset resolves to nothing, never to demo » law
 * — so a walk that forgot this would mount the honest not-connected screen and
 * prove nothing about the real one.
 */
export function wiredEnv(): void {
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
  // The supply port needs the base AND his typed key (CLE-FONDATEUR-1: the key
  // is read from `storage()`, never from the build — a walk that wants the
  // client seeds `boutik.operateur.cle`). The media base is what turns a photo
  // ref into a url — without it the vignette is null and untestable.
  process.env['EXPO_PUBLIC_MEDIA_BASE'] = 'http://media.test';
}

export interface Screen {
  readonly tree: ReactTestRenderer;
  /** Every string he can currently read, in render order. */
  texts(): string[];
  /** Does the screen currently show this sentence? */
  shows(fragment: string): boolean;
  /** Press the control whose label carries this text. Throws — loudly, naming
   *  what IS on screen — when nothing carries it, because « the button is not
   *  there » and « the button did nothing » must never look the same. */
  press(label: string, nth?: number): Promise<void>;
  /**
   * SECOND-TAP-1 — a finger that taps WITHOUT looking: the end of a double tap,
   * landing where a control with this label now stands. Nothing waits and
   * nothing throws; what the screen does with it is the walk's question.
   */
  tapeAveugle(label: string, nth?: number): Promise<void>;
  /** SECOND-TAP-1 — let what has just arrived under his finger stand its moment
   *  (src/ui/r2/garde-tape.ts), as a person does by reading it. `press` does it
   *  by itself; a walk that ASKS whether a control is pressable says it here. */
  laisserPoser(): Promise<void>;
  /** Is a control with this label present AND enabled? */
  canPress(label: string): boolean;
  /** Type into the ONE field on screen; ambiguity THROWS rather than guessing. */
  type(value: string, match?: string): Promise<void>;
  /** Let queued promises and effects settle. */
  settle(): Promise<void>;
  /**
   * The `<Image>` sources currently on screen, in render order — the ONE
   * appearance-adjacent thing this harness may answer, because a `source.uri`
   * is a STRING THE APP COMPUTED, not a rendered pixel. It says « this row
   * asked for this url »; it says nothing about size, crop, or whether the
   * photograph is any good.
   */
  images(): string[];
  /**
   * Fire an `<Image>`'s own `onError` — the native « this url did not paint »
   * callback. A REAL React semantic and the only way to walk the broken-image
   * path; nothing about how the image looks is claimed or claimable.
   */
  imageError(nth?: number): Promise<void>;
  /** Re-render the same tree with new props — how a walk asks « does this
   *  component honour a CHANGE », which is where per-instance state hides. */
  rerender(element: React.ReactElement): Promise<void>;
  /**
   * LISTER-VRAI-1 (AUDIT-B+2 F-50) — every control on screen that a screen
   * reader could NOT name: an `onPress` with no text inside it and no
   * `accessibilityLabel` / `aria-label`. A SEMANTIC question (the name the
   * page gives the control), never an appearance one. Returns what it found,
   * described, so a failure says which control is nameless.
   */
  sansNom(): string[];
  unmount(): void;
}

const textOf = (node: ReactTestInstance): string => {
  const out: string[] = [];
  const walk = (children: readonly (ReactTestInstance | string)[]): void => {
    for (const c of children) {
      if (typeof c === 'string') out.push(c);
      else walk(c.children);
    }
  };
  walk(node.children);
  return out.join('');
};

/**
 * Mount ONE real screen. Unlike the rider app (a single `App.tsx`), this app's
 * console is a set of tab screens taking props, so the element is the caller's
 * — and it is always a REAL component from `src/`, never a test stand-in.
 */
export async function mountEcran(element: React.ReactElement, options: { readonly crashAttendu?: boolean } = {}): Promise<Screen> {
  // React 19 wants this flag before any act(); without it every mount warns
  // « not configured to support act(...) » and effects can flush unpredictably.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(element);
  });

  const settle = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    // LISTER-VRAI-1 (AUDIT-B+2 F-56) — « DID THE TREE SURVIVE THE TAP » MUST NOT
    // BECOME TRIVIALLY TRUE. With a boundary at the root, a throw no longer
    // blanks the tree: it shows « Recharger ». So the harness looks for that
    // screen after every settle and fails the walk that reached it — unless
    // the walk is the one proving the boundary itself.
    if (options.crashAttendu !== true) {
      const arret = tree.root.findAll((n) => typeof n.type === 'string' && n.props['testID'] === 'limite-erreur');
      if (arret.length > 0) throw new Error('the tree CRASHED: the « Recharger » screen is showing — a throw was caught at the root');
    }
  };
  // The first read fires in an effect; give it its answer before returning, or
  // every caller would have to remember to settle by hand.
  await settle();

  const laisserPoser = (): Promise<void> =>
    act(async () => {
      const passe = new Promise<void>((r) => { setTimeout(r, GARDE_MS); });
      // A walk may hold the clock, or only its minutes: whichever `setTimeout` it
      // left in place is the one the app used too.
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(GARDE_MS);
      await passe;
    });

  /**
   * ⚠ A CONTROL IS ANYTHING WITH AN `onPress`, not just a `Pressable`. This app
   * has used `<Text onPress accessibilityRole="link">` for secondary actions,
   * and a harness blind to them would report real controls as absent.
   */
  const textNodes = (): ReactTestInstance[] =>
    tree.root.findAll((n) => typeof n.type === 'string' && textOf(n) !== '', { deep: true });

  /**
   * ⚠ UNPRESSABLE IS NOT PRESSABLE. `pointerEvents="none"` is a NATIVE prop,
   * not layout, and it is a real way a control renders while no thumb can
   * reach it. (Layout-based unreachability — zero height, off-screen — remains
   * outside this harness by its stated bound; the double has no layout.)
   */
  const unreachable = (n: ReactTestInstance): boolean => {
    let cur: ReactTestInstance | null = n;
    while (cur !== null) {
      if (cur.props['pointerEvents'] === 'none') return true;
      cur = (cur.parent as ReactTestInstance | null) ?? null;
    }
    return false;
  };

  /** Innermost wins: a card that wraps a button also contains its text, and
   *  pressing the wrapper is not what his thumb does. Render order is kept so
   *  `nth` still means « the third one down the screen ». */
  const innermost = (hits: ReactTestInstance[]): ReactTestInstance[] =>
    hits.filter((h) => !hits.some((other) => other !== h && h.findAll((n) => n === other).length > 0));

  /** Any node carrying the label, pressable or not — used ONLY to tell
   *  « not on screen » apart from « on screen and dead ». */
  const allWithText = (label: string): ReactTestInstance[] =>
    innermost(textNodes().filter((p) => textOf(p).includes(label)));

  /**
   * The CONTROLS carrying the label. Innermost is computed WITHIN the pressable
   * set, not across every text node — a `<Pressable onPress>` wrapping a
   * `<Text>` is the normal shape of a button, and taking the innermost node
   * overall would find the Text, which has no handler, and report every button
   * in the app as dead.
   */
  const allByLabel = (label: string): ReactTestInstance[] =>
    innermost(textNodes().filter(
      (p) => typeof p.props['onPress'] === 'function' && textOf(p).includes(label),
    ));
  const findByLabel = (label: string, nth = 0): ReactTestInstance | null =>
    allByLabel(label)[nth] ?? null;

  /** The ONE control `press` means, or why there is none. */
  const lUnique = (label: string, nth?: number): ReactTestInstance => {
    const controls = allByLabel(label);
    if (controls.length === 0) {
      // ⚠ RENDERED BUT NOT PRESSABLE is its own diagnosis, and it is the
      // whole thesis of this harness.
      const inert = allWithText(label);
      throw new Error(
        inert.length > 0
          ? `« ${label} » is ON SCREEN but has NO onPress — a dead control is exactly what this harness exists to catch`
          : `no control labelled « ${label} ». On screen: ${JSON.stringify(screen.texts())}`,
      );
    }
    // ⚠ AMBIGUITY IS REFUSED: pressing the first of several same-labelled
    // controls silently is how a test passes having pressed the wrong thing.
    if (nth === undefined && controls.length > 1) {
      throw new Error(
        `« ${label} » matches ${controls.length} controls — pass an index (an order board renders one card per row)`,
      );
    }
    const p = controls[nth ?? 0];
    if (p === undefined) {
      throw new Error(`« ${label} » has ${controls.length} control(s); asked for #${String(nth)}`);
    }
    return p;
  };

  const screen: Screen = {
    tree,
    texts: () => tree.root.findAllByType('Text' as never).map(textOf).filter((t) => t !== ''),
    shows: (fragment) => screen.texts().some((t) => t.includes(fragment)),
    images: () =>
      tree.root
        .findAllByType('Image' as never)
        .map((i) => {
          const src = i.props['source'] as { uri?: string } | undefined;
          return typeof src?.uri === 'string' ? src.uri : '';
        })
        .filter((u) => u !== ''),
    canPress: (label) => {
      const p = findByLabel(label);
      return p !== null && p.props['disabled'] !== true && !unreachable(p);
    },
    press: async (label, nth) => {
      let p = lUnique(label, nth);
      // SECOND-TAP-1 — what has just arrived under his finger waits one moment
      // (src/ui/r2/garde-tape.ts). A person reads the new screen before pressing:
      // the harness lets that moment pass, then finds and judges the control again,
      // as it stands. Out of reach, it may wait three times: against a real service
      // an answer may land meanwhile and start the moment again. A disabled one
      // (the console's « Oui ») waits its own moment, once.
      for (let i = 0; i < (unreachable(p) ? 3 : p.props['disabled'] === true ? 1 : 0); i += 1) {
        await laisserPoser();
        p = lUnique(label, nth);
      }
      if (unreachable(p)) {
        throw new Error(`« ${label} » is rendered but unreachable (pointerEvents="none")`);
      }
      expect(p.props['disabled'], `« ${label} » is on screen but disabled`).not.toBe(true);
      const onPress = p.props['onPress'] as (() => void) | undefined;
      if (typeof onPress !== 'function') {
        throw new Error(`« ${label} » has NO onPress — a dead control is what this harness exists to catch`);
      }
      await act(async () => {
        onPress();
        await Promise.resolve();
      });
      await settle();
    },
    tapeAveugle: async (label, nth) => {
      const p = findByLabel(label, nth);
      if (p === null || unreachable(p) || p.props['disabled'] === true) return;
      await act(async () => {
        (p.props['onPress'] as () => void)();
        await Promise.resolve();
      });
      await settle();
    },
    type: async (value, match) => {
      const all = tree.root.findAllByType('TextInput' as never);
      const describe = (i: (typeof all)[number]): string =>
        `${String(i.props['placeholder'] ?? '')} / ${String(i.props['accessibilityLabel'] ?? '')} / ${String(i.props['label'] ?? '')}`;
      const candidates = match === undefined ? all : all.filter((i) => describe(i).includes(match));
      if (candidates.length === 0) {
        throw new Error(
          `no field${match === undefined ? '' : ` matching « ${match} »`}. Fields: ${JSON.stringify(all.map(describe))}`,
        );
      }
      if (candidates.length > 1) {
        throw new Error(`« ${match ?? '(any)'} » is ambiguous: ${JSON.stringify(candidates.map(describe))}`);
      }
      const input = candidates[0]!;
      const onChangeText = input.props['onChangeText'] as ((v: string) => void) | undefined;
      if (typeof onChangeText !== 'function') throw new Error(`${describe(input)} does not accept typing`);
      // A real field with `editable={false}` takes no key: typing into it here would prove what no thumb can do.
      if (input.props['editable'] === false) throw new Error(`${describe(input)} is closed to typing`);
      await act(async () => {
        onChangeText(value);
      });
      await settle();
    },
    imageError: async (nth = 0) => {
      const imgs = tree.root.findAllByType('Image' as never);
      const img = imgs[nth];
      if (img === undefined) {
        throw new Error(`no <Image> #${String(nth)} on screen (there are ${imgs.length})`);
      }
      const onError = img.props['onError'] as (() => void) | undefined;
      if (typeof onError !== 'function') {
        throw new Error('this <Image> has NO onError — a url that 404s would leave a hole nobody handles');
      }
      await act(async () => {
        onError();
        await Promise.resolve();
      });
      await settle();
    },
    rerender: async (next) => {
      await act(async () => {
        tree.update(next);
      });
      await settle();
    },
    sansNom: () =>
      tree.root
        .findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function', { deep: true })
        .filter((n) => {
          const nom = n.props['accessibilityLabel'] ?? n.props['aria-label'];
          return textOf(n).trim() === '' && !(typeof nom === 'string' && nom.trim() !== '');
        })
        .map((n) => `<${String(n.type)} role=${String(n.props['accessibilityRole'] ?? '?')}> holding ${n.findAll((c) => typeof c.type === 'string').map((c) => String(c.type)).slice(1, 4).join(', ') || 'nothing'}`),
    settle,
    laisserPoser,
    unmount: () => {
      act(() => {
        tree.unmount();
      });
    },
  };
  return screen;
}
