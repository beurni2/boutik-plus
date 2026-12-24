/**
 * The V2 shell: machine-driven router + effect runner.
 * BOUTIK-R2 phase 2 — the chrome is the console frame (`cadre.tsx`): a side
 * menu on a laptop, a rail on a tablet, « Menu » on a phone; no menu while a
 * layer owns the screen (the product form, the Studio). It replaced the
 * status zone, the woven stripe and the Dock. Overlays keep their z-order
 * (sheet 60 · toast 80 · célébration 90) — each positions itself via styles.ts.
 *
 * Effects are DATA from reduce() (§4.3 timers: boot 750 · toast 2800 ·
 * moderation 6000 · studioTick 620 · celebration 2200); this shell is the only
 * place they touch setTimeout. 'tween'/'haptic' are inert here for now — §7
 * motion wiring is sequenced LAST per the standing value-match-first order.
 *
 * THE REGISTERED PREVIEW ROOT. This comment used to say the opposite ("NOT the
 * registered root: E1 App.tsx stays root") and was stale — corrected here rather
 * than left to mislead the next reader, since this commit edits this file.
 * `expo-preview.yml` defaults `EXPO_PUBLIC_ROOT` to `v2` (founder ruling
 * 2026-07-17) and `index.ts` mounts AppV2 for that value, so every preview
 * publish — main-push and bare dispatch alike — lands HERE. AUDIT-B+2 F-60
 * retired E1's App.tsx and its `root=e1`: this is now the only app root
 * (`fournisseur` mounts the supplier page).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import {
  bootEffect, initialState, reduce,
  type A, type Effect, type S, type Tab, type View as MachineView,
} from './machine';

import { ToastStack } from './components';
import { LigneAlertesOuvertes } from '../alertes/ligne';
import { CadreConsole, SegmentFinances, cheminDe, destinationDe, type Destination } from './cadre';
import { S01 } from './screens1';
import { SCommandesReel } from '../commandes/screen';
import { SGainsReel, type VueFinances } from '../gains/screen';
import { RappelArret } from '../accueil/arret';
import { SAccueilReel } from '../accueil/screen';
import { SListerReal, type ListingSession } from './lister-real';
import { SProduitsReal, type ProduitsCache } from './produits-real';
import { SOperations, type ZoneConsole } from '../operations/screen';
import { operateurHashPresent, readStoredOpsKey } from '../operations/service';
import { porteOperateurOuverte } from '../operations/view';
import { SUPPLIER_ID } from '../supply/service';
import { useWebFonts } from '../ui/web-fonts';
import { useCouche } from '../ui/retour-web';
import { S26StudioReal, type CaptureSet } from './studio-real';
import { SBandeauSos } from '../sos/strip';

export function AppV2({ startTab, startView }: { startTab?: Tab; startView?: MachineView }) {
  // BOUTIK-WEB-W1: on web the Faso Premium faces load at runtime (no config
  // plugin there); never gates a render — see src/ui/web-fonts.ts.
  useWebFonts();
  const stRef = useRef<S | null>(null);
  if (stRef.current === null) {
    const s0 = initialState();
    stRef.current = { ...s0, tab: startTab ?? s0.tab, view: startView ?? s0.view };
  }
  const [st, setSt] = useState<S>(stRef.current);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const dRef = useRef<(a: A) => void>(() => {});

  const run = useCallback((fx: Effect[]) => {
    for (const e of fx) {
      if (e.kind === 'timer') {
        const h = setTimeout(() => {
          timers.current.delete(h);
          dRef.current(e.action);
        }, e.afterMs);
        timers.current.add(h);
      }
      // 'tween' / 'haptic': inert until the §7 motion pass (see header).
    }
  }, []);

  const d = useCallback(
    (a: A) => {
      // COMBINED SLICE — a NEW listing starts clean: opening the wizard resets
      // the shell-held session (captures, code-suggestion state). This is what
      // makes the « cleared when a new wizard opens » claim TRUE in code, and
      // what stops product A's captures or code state reaching product B.
      if (a.t === 'OPEN_WIZ') {
        captures.current = null;
        // `pourFournisseur` resets WITH the rest: product A aimed at another
        // supplier must not silently aim product B there too.
        listing.current = { codeTouched: false, suffixBytes: null, pourFournisseur: '', video: null, roles: null };
      }
      const out = reduce(stRef.current as S, a);
      stRef.current = out.s;
      setSt(out.s);
      run(out.fx);
    },
    [run],
  );
  dRef.current = d;

  useEffect(() => {
    run([bootEffect]); // §4.3 T01: 750ms skeleton → BOOT_DONE
    const pending = timers.current;
    return () => {
      for (const h of pending) clearTimeout(h);
      pending.clear();
    };
  }, [run]);

  // COMBINED SLICE — the Studio's approved captures AND the listing session
  // (code-suggestion state), owned at the SHELL: studio and wizard are sibling
  // views, so SListerReal UNMOUNTS on every studio round-trip — refs living
  // inside it would reset and the suggestion would overwrite his edited code
  // (verifier finding). Both are cleared in d() when a new wizard opens.
  const captures = useRef<CaptureSet | null>(null);
  const listing = useRef<ListingSession>({ codeTouched: false, suffixBytes: null, pourFournisseur: '', video: null, roles: null });
  // PRODUITS-READ-1 — the last successful list, held at the SHELL so it survives
  // the tab switch that unmounts SProduitsReal. A ref, so it dies with the
  // process: a list of offers that no longer exist is a fabrication with a
  // timestamp, and there is no invalidation signal to make persistence safe.
  const produits = useRef<ProduitsCache>({ rows: null, asOf: null });

  // CONSOLE-1 — the founder's operator key, held at the SHELL and never in the
  // machine: the machine is pure demo-safe state, and the key is a credential.
  // Present ⇒ the menu shows Réseau and Incidents. The door for a fresh browser
  // is the web-only #operateur hash (boutik-plus-web.pages.dev/#operateur),
  // which shows them so the key screen becomes reachable; on native it never
  // exists.
  const [opsKey, setOpsKey] = useState<string | null>(() => readStoredOpsKey());
  // The door, ONCE OPEN THIS SESSION, STAYS OPEN: a refused key clears back to
  // the key screen — the tab must not vanish under the founder mid-recovery,
  // and the bad-key moment IS the key-rotation moment. A fresh browser opens it
  // only by the hash, or when a screen sends him there to type his key.
  const [porteDejaOuverte, setPorteDejaOuverte] = useState(() => readStoredOpsKey() !== null || operateurHashPresent());
  // CLE-FONDATEUR-1 — a key saved this session, or standing on the tab, opens
  // the door too; `porteOperateurOuverte` decides, the effect makes it stick.
  const operateurDoor = porteOperateurOuverte(porteDejaOuverte, opsKey, st.tab === 'operations');
  useEffect(() => {
    if (operateurDoor && !porteDejaOuverte) setPorteDejaOuverte(true);
  }, [operateurDoor, porteDejaOuverte]);

  // BOUTIK-R2 phase 2 — which room of the operator desk is open. Held at the
  // SHELL, beside the machine's tab: the menu's destination is the pair
  // (`destinationDe`), and opening one sets both (`cheminDe`).
  const [zoneOps, setZoneOps] = useState<ZoneConsole>('fournisseurs');
  const ou = destinationDe(st.tab, zoneOps);
  // BOUTIK-R2 phase 5a — the sales or the refunds, when Finances is on its
  // own tab; and the order a Finances page asked Commandes to open.
  const [vueFinances, setVueFinances] = useState<VueFinances>('ventes');
  const [commandeDemandee, setCommandeDemandee] = useState<string | null>(null);
  // ARRET-COMMANDES-CONSOLE-1 — « Voir l'arrêt » opens Paramètres on the page
  // of the stop; from the menu, Paramètres opens where it always does.
  const [versArret, setVersArret] = useState(false);
  const aller = (dest: Destination): void => {
    setCommandeDemandee(null);
    setVersArret(false);
    // Finances from the menu opens on its first view, the paid sales.
    if (dest === 'finances') setVueFinances('ventes');
    // From a room of the desk, Finances opens « Fonds », itself a room of the
    // desk: the desk stays mounted, so a code he created and has not handed
    // over yet, or a key half typed, is still there when he comes back.
    // Everywhere else it opens « Ventes payées »; the choice at the top switches.
    if (dest === 'finances' && operateurDoor && st.tab === 'operations') {
      setZoneOps('fonds');
      return;
    }
    const c = cheminDe(dest);
    if (c.zone !== undefined) setZoneOps(c.zone);
    d({ t: 'TAB', tab: c.tab });
  };
  // A page that sends him to type his key lands in Fournisseurs, where the
  // operator key is typed — never in whichever room was open last. (The
  // photo key is typed in Paramètres since phase 4c.)
  const dPages = (a: A): void => {
    if (a.t === 'TAB') setCommandeDemandee(null);
    if (a.t === 'TAB' && a.tab === 'operations') setZoneOps('fournisseurs');
    d(a);
  };

  // BOUTIK-WEB — THE 430px PHONE FRAME WAS REVERTED BY FOUNDER RULING
  // (2026-07-27, verbatim: *"the whole webapp the way it was, was good and my
  // issue was the photo part only"*). The app takes the full browser width
  // again; the PHOTO display alone stays constrained — see the fiche gallery
  // in screens1.tsx, where the cap now lives.
  const v = st.view;
  // F-57: the wizard and the Studio are a layer — the phone's Back does what
  // the header's back does (a wizard step, then out), never leaves the page
  // with his listing in memory. The key carries the step, so each Back steps.
  useCouche(v === null ? null : v.s === 'add' ? `add:${st.wiz.step}` : 'studio', () => d({ t: 'BACK' }));

  return (
    <View style={{ flex: 1 }}>
      <CadreConsole
        ou={ou}
        onAller={aller}
        operateur={operateurDoor}
        plein={st.loading || v !== null}
        // SOS-DESK — a rider's open SOS, above every destination and view
        // after boot; held by the frame, outside the content, so no switch
        // unmounts it.
        haut={st.loading ? null : (
          <>
            <SBandeauSos operateur={operateurDoor} />
            {/* His « agree » (2026-12-14): Séra's open alerts counted in ONE
                line above every page with the menu, not in each room — and
                not on « Incidents » itself, nor over the product form or the
                Studio, which « Voir dans Incidents » would close. */}
            {operateurDoor && v === null && ou !== 'incidents' && <LigneAlertesOuvertes onVoir={() => aller('incidents')} />}
            {v === null && ou === 'ensemble' && (
              <RappelArret
                onVoir={() => {
                  aller('parametres');
                  setVersArret(true);
                }}
              />
            )}
          </>
        )}
      >
        {!st.loading && v === null && ou === 'finances' && (
          <SegmentFinances
            ouvert={st.tab === 'operations' ? 'fonds' : vueFinances}
            fonds={operateurDoor}
            onChoisir={(c) => {
              if (c === 'fonds') {
                setZoneOps('fonds');
                d({ t: 'TAB', tab: 'operations' });
                return;
              }
              setVueFinances(c);
              d({ t: 'TAB', tab: 'argent' });
            }}
          />
        )}
        {st.loading ? (
          <S01 />
        ) : v === null ? (
          st.tab === 'home' ? (
            // RB-4 (founder direction 2026-08-08) — the REAL home: his offers,
            // the real paid-order book, counts of real rows. The demo store's
            // last route into the shell ends here.
            <SAccueilReel d={dPages} opsKey={opsKey} />
          ) : st.tab === 'produits' ? (
            // PRODUITS-READ-1 — REAL offers, read from the service. Since
            // RB-4 the seed store has NO route into this shell at all.
            <SProduitsReal st={st} d={dPages} supplierId={SUPPLIER_ID} cache={produits} onKeySaved={setOpsKey} />
          ) : st.tab === 'commandes' ? (
            // RB-1 (founder direction 2026-08-08) — the REAL paid-order book,
            // not the demo store: the console's board and Livraisons flows
            // live here now, and the console zones are retired.
            // CLE-UNE-SEULE — the operator key it reads with is this frame's,
            // and a key it saves or keeps after a refusal comes back here.
            <SCommandesReel ouvrir={commandeDemandee} opsKey={opsKey} onOpsKey={setOpsKey} />
          ) : st.tab === 'operations' ? (
            <SOperations
              zone={zoneOps}
              versArret={versArret}
              opsKey={opsKey}
              onKeySaved={setOpsKey}
              // Stays ON the operations tab: with the key null, SOperations
              // renders the key screen — the recovery is one paste away,
              // never a hunt for a vanished tab.
              onKeyCleared={() => setOpsKey(null)}
              onVoirCommande={(orderId) => {
                setCommandeDemandee(orderId);
                d({ t: 'TAB', tab: 'commandes' });
              }}
            />
          ) : (
            // RB-3 (founder direction 2026-08-08) — the REAL gains: each paid
            // order's frozen money split behind key C, never the demo ledger.
            <SGainsReel
              vue={vueFinances}
              onVoirCommande={(orderId) => {
                setCommandeDemandee(orderId);
                d({ t: 'TAB', tab: 'commandes' });
              }}
            />
          )
        ) : v.s === 'add' ? (
          // COMBINED SLICE (founder reversal): « Lister un produit » opens HIS
          // five-step wizard again — the real writes run THROUGH it. SListerReal
          // wraps the untouched S20Wizard with the real plumbing (uploads,
          // publish, outcome states); publier.tsx is DELETED — one path, his.
          // The machine action and the view id are unchanged.
          <SListerReal st={st} d={dPages} captures={captures} session={listing} onKeySaved={setOpsKey} />
        ) : v.s === 'studio' ? (
          // Studio is REAL: his S26 design over expo-camera + the proven strip
          // pipeline. The capture set lives HERE (view 'studio' and view 'add' are siblings,
          // so a set approved in one must survive the switch to the other).
          <S26StudioReal d={d} onApproved={(set) => { captures.current = set; }} />
        ) : (
          // unreachable id-miss guard: land back on the current tab, never crash
          <SAccueilReel d={dPages} opsKey={opsKey} />
        )}
      </CadreConsole>
      <ToastStack toasts={st.toasts} />
    </View>
  );
}
