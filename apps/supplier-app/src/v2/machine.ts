/**
 * WO-FP-PIXEL §4 — the state machine, PURE (no React, no RN): state shape
 * (§3.1), transitions (§4.3 — texts verbatim, delays exact), CTA-disable
 * (§4.4).
 *
 * Timers are returned as DATA ({afterMs, action}) so the exact §4 delays
 * (boot 750 · tween 800 · moderation 6000 · toast 2800) are ASSERTABLE without
 * rendering; the app shell runs them with setTimeout.
 *
 * LISTER-VRAI-1 (founder 2026-09-30, « make room »): the demo board's order
 * lifecycle, sheets, simulator, studio mock-up, relevé, trust screen and
 * sign-up walkthrough are GONE with the screens that dispatched them, and so is
 * the seed they read. What remains is what the live console dispatches: boot,
 * tabs, the product form, the studio hand-off and the toasts. The publish
 * branch of WIZ_NEXT stays literally intact (§9.5, pinned) — the wizard's
 * wrapper keeps it unreachable.
 */
import { composeVariantes, detailsParDefaut, memesQuestions } from './categorie-details';
import { netLineRefusal } from '../supply/authoring';
import type { Product } from './seed';
import { TILE_GRADIENT } from '../ui/v2/palette';

// ── §3.1 state ────────────────────────────────────────────────────────────────
// CONSOLE-1: 'operations' is the founder's operator surface. It is a TAB like
// any other to the machine (pure, no special case); WHO SEES IT is decided at
// the shell (AppV2) — the console's menu shows its rooms only once the
// operator door is open (BOUTIK-R2 phase 2, `cadre.tsx`).
export type Tab = 'home' | 'produits' | 'commandes' | 'argent' | 'operations';
export type View = null | { s: 'add' | 'studio' };
// `code` and `zone` are ADDITIVE (combined slice): the product code (derived
// from the name, editable) and the supplier's quartier (founder reversal
// 2026-07-25: he chooses it per listing — a field he leaves unchanged is
// different from a field the system decided for him). Every §4 transition and
// §9 rule is untouched by them. `zone` NEVER travels: the supply projection
// stays seven fields; it is boutik-side data ahead of the delivery work.
//
// `B` and `C` ARE `null` UNTIL HE TYPES THEM (LISTER-VRAI-1, AUDIT-B+2 F-98 —
// founder 2026-09-30, « Price starts empty »: « you type the price and
// commission yourself »). The form used to open on the demo board's 10 000 /
// 1 000 F, and those published if he never touched them. `null` and not `0`
// because a commission of 0 is a real answer he may give.
//
// `stock` likewise (audit F-09, « no fabricated defaults »): the form opened
// on 5, and 5 published if he never looked at it. He types his quantity.
//
// BOUTIK-R2 phase 2b (founder card 2026-12-14, « Yes, four sections as in the
// pack »): the form is FOUR sections, one step each — 0 Informations (category,
// name, code, the category's questions), 1 Offre (price, commission,
// quantity), 2 Médias (the Studio, the optional video), 3 Vérification (the
// full statement, whom it is for, his photo confirmation, « Publier »). Same
// fields, same publish, same checks as his five steps.
export type Wiz = {
  step: 0 | 1 | 2 | 3; cat: string; name: string; code: string; zone: string; B: number | null; C: number | null; details: readonly string[]; stock: number | null; photos: boolean;
  /**
   * BOUTIK-R2 phase 2b — the section he went back FROM with « Modifier » or a
   * section tab, while he has not come forward to it again. « Retour » (and the
   * phone's Back) returns him there once the section he is on holds its
   * checks, so going back to fix his price never costs him the listing.
   * Screen state only: it never travels with the product.
   */
  retour: 0 | 1 | 2 | 3 | null;
};

export type S = {
  loading: boolean;
  tab: Tab;
  view: View;
  toasts: { id: number; m: string }[];
  products: Record<string, Product>; // written only by the frozen publish branch
  porder: string[]; // product display order
  pseq: number;
  wiz: Wiz;
  tseq: number; // toast id sequence
};

export const WIZ_RESET: Wiz = { step: 0, cat: 'Mode femme', name: '', code: '', zone: '', B: null, C: null, details: detailsParDefaut('Mode femme'), stock: null, photos: false, retour: null };

export function initialState(): S {
  return {
    loading: true,
    tab: 'home',
    view: null,
    toasts: [],
    products: {},
    porder: [],
    pseq: 1,
    wiz: { ...WIZ_RESET },
    tseq: 1,
  };
}

// ── timers as data (§4.3 exact ms) ────────────────────────────────────────────
export const MS = { boot: 750, tween: 800, toast: 2800, moderation: 6000 } as const;
export type Effect =
  | { kind: 'timer'; afterMs: number; action: A }
  | { kind: 'tween' } // pending/paid counter re-tween (800ms, cubic — §7)
  | { kind: 'haptic' };

export type A =
  | { t: 'BOOT_DONE' } // T01 after 750ms
  | { t: 'TAB'; tab: Tab } // T02
  | { t: 'OPEN_WIZ' } // T04
  | { t: 'BACK' } // T07 (+ wizard step-back §4.1)
  | { t: 'WIZ_SET'; patch: Partial<Wiz> }
  | { t: 'WIZ_NEXT' } // T18/T19
  | { t: 'OPEN_STUDIO' } // T20
  | { t: 'STUDIO_APPROVE' } // T24
  | { t: 'MOD_APPROVED'; id: string } // T19 +6000ms
  | { t: 'TOAST_EXPIRE'; id: number }; // T29

const NEW_GLYPH = '\u{1F9E5}'; // 🧥 U+1F9E5 (T19; escape — chrome gate)

const toast = (s: S, m: string, fx: Effect[]): S => {
  const id = s.tseq;
  fx.push({ kind: 'timer', afterMs: MS.toast, action: { t: 'TOAST_EXPIRE', id } });
  return { ...s, toasts: [...s.toasts, { id, m }], tseq: id + 1 };
};

/** The four sections, in order; the last one publishes. */
export const ETAPE = { informations: 0, offre: 1, medias: 2, verification: 3 } as const;

/** §4.4 — CTA-disable conditions, pure predicates. */
export const disabled = {
  // THE EMPTY-NAME BLOCK (combined slice, founder technique: make the frozen
  // rule UNREACHABLE, never edit it). §9.5 FROZEN turns an empty name into
  // « Robe brodée bogolan » at the publish branch — harmless on the demo board,
  // a fabricated product title through a REAL write. Blocking continue on the name's section
  // with an empty name means the machine can never reach that fallback through
  // the wizard's own footer (the only WIZ_NEXT dispatcher in the app). The rule
  // at the publish branch stays literally intact. Second, independent refusal:
  // the real write's core returns `name_required` regardless.
  // ZONE LEFT THE STEP GATE WITH THE INPUT (founder ruling 2026-07-26 —
  // Quartier is boutique data, out of the listing flow; device incident: the
  // input was removed while this gate still demanded it, so Continue could
  // never enable). The published record's zone comes from SUPPLIER_ZONE at
  // formFromWiz; the Wiz field stays, unused, so §9's frozen shape is intact.
  // The quantity he has not typed (or a typed 0: the old counter never went
  // under 1) holds « Offre » here, in the reducer, so no tab, no « Retour »
  // and no future dispatcher can carry an empty one on.
  wizContinue: (s: S) =>
    (s.wiz.step === ETAPE.informations && s.wiz.name.trim() === '') ||
    (s.wiz.step === ETAPE.offre && (s.wiz.stock === null || s.wiz.stock < 1)) ||
    (s.wiz.step === ETAPE.medias && !s.wiz.photos),
  /** The section he is on holds every check its « Continuer » holds (the
   *  footer's own conditions: the name, the photos, a price that leaves him a net). */
  sectionTenue: (s: S) =>
    !disabled.wizContinue(s) &&
    !(s.wiz.step === ETAPE.offre && (s.wiz.B === null || s.wiz.C === null || netLineRefusal(s.wiz.B, s.wiz.C) !== null)),
  wizB: (w: Wiz) => w.B === null || w.B <= 500,
  wizC: (w: Wiz) => w.C === null || w.C <= 0,
  wizStock: (w: Wiz) => w.stock === null || w.stock <= 1,
};

/** A field of the section he is on whose check is not met. */
export type ChampAReprendre = 'nom' | 'prix' | 'commission' | 'stock';

/**
 * T04 — what « Continuer » names when it cannot go on: each field of THIS
 * section whose check is not met, from the same rules that hold the section
 * (`wizContinue`, and the net line on « Offre »). Empty ⇒ he may go on.
 */
export function champsAReprendre(s: S): readonly ChampAReprendre[] {
  const w = s.wiz;
  if (w.step === ETAPE.informations) return w.name.trim() === '' ? ['nom'] : [];
  if (w.step !== ETAPE.offre) return [];
  const refus = w.B === null || w.C === null ? null : netLineRefusal(w.B, w.C);
  const out: ChampAReprendre[] = [];
  if (w.B === null || refus === 'base_price_invalid' || refus === 'base_price_below_floor') out.push('prix');
  if (w.C === null || refus === 'commission_invalid' || refus === 'commission_leaves_no_net') out.push('commission');
  if (w.stock === null || w.stock < 1) out.push('stock');
  return out;
}

/** F-17 — nothing typed or chosen yet: the form is exactly as it opened. */
export function formulaireVierge(w: Wiz): boolean {
  const r = WIZ_RESET;
  return (
    w.cat === r.cat && w.name === r.name && w.code === r.code && w.B === r.B && w.C === r.C &&
    w.stock === r.stock && w.photos === r.photos &&
    w.details.length === r.details.length && w.details.every((v, i) => v === r.details[i])
  );
}

/**
 * T05 — would choosing `cat` wipe answers he TYPED? Asked of the reducer's own
 * rule (WIZ_SET below), never a copy of it: the answers are swapped away, and
 * at least one of them was his own words rather than a default.
 */
export function categorieEffaceReponses(s: S, cat: string): boolean {
  if (cat === s.wiz.cat) return false;
  const apres = reduce(s, { t: 'WIZ_SET', patch: { cat } }).s.wiz.details;
  if (apres === s.wiz.details) return false;
  const defauts = detailsParDefaut(s.wiz.cat);
  return s.wiz.details.some((v, i) => v.trim() !== '' && v !== defauts[i]);
}

export function reduce(s: S, a: A): { s: S; fx: Effect[] } {
  const fx: Effect[] = [];
  switch (a.t) {
    case 'BOOT_DONE':
      fx.push({ kind: 'tween' });
      return { s: { ...s, loading: false }, fx };
    case 'TAB': {
      const ns = { ...s, tab: a.tab, view: null as View };
      if (a.tab === 'home' || a.tab === 'argent') fx.push({ kind: 'tween' });
      return { s: ns, fx };
    }
    case 'OPEN_WIZ':
      return { s: { ...s, wiz: { ...WIZ_RESET }, view: { s: 'add' } }, fx };
    case 'BACK': {
      // Gone back with « Modifier »: « Retour » returns him where he was, once
      // this section holds its checks (never past a check he has not met).
      if (s.view?.s === 'add' && s.wiz.retour !== null && s.wiz.retour > s.wiz.step && disabled.sectionTenue(s)) {
        return { s: { ...s, wiz: { ...s.wiz, step: s.wiz.retour, retour: null } }, fx };
      }
      // §4.1: wizard step-back; step 0 exits
      if (s.view?.s === 'add' && s.wiz.step > 0) return { s: { ...s, wiz: { ...s.wiz, step: (s.wiz.step - 1) as Wiz['step'] } }, fx };
      // The Studio is only ever opened from the wizard's photo step, so its
      // back returns there — never to the tab, which would strand everything
      // he typed (LISTER-VRAI-1, F-47: « Changer les photos » reopens it).
      if (s.view?.s === 'studio') return { s: { ...s, view: { s: 'add' } }, fx };
      return { s: { ...s, view: null }, fx };
    }
    case 'WIZ_SET': {
      // RAYONS-1 (extends CAPTURE-PAR-CATEGORIE-1): a category change swaps
      // UNTOUCHED defaults for the new category's own fields; text he typed
      // outranks every default WHILE the categories ask the SAME QUESTIONS
      // (the legacy eight are all one free-variants field, so his text
      // survives those moves exactly as before; Poussette → Chaise haute
      // both ask Marque puis Couleurs, so answers ride). Different questions
      // — even at the same count (verifier BLOCKER: Poussette → Couffin) —
      // swap to the new defaults: old answers under new labels would publish
      // false records.
      if (typeof a.patch.cat === 'string' && a.patch.cat !== s.wiz.cat && a.patch.details === undefined) {
        const anciens = detailsParDefaut(s.wiz.cat);
        const intacts = s.wiz.details.length === anciens.length && s.wiz.details.every((v, i) => v === anciens[i]);
        const details = intacts || !memesQuestions(s.wiz.cat, a.patch.cat) ? detailsParDefaut(a.patch.cat) : s.wiz.details;
        return { s: { ...s, wiz: { ...s.wiz, ...a.patch, details } }, fx };
      }
      return { s: { ...s, wiz: { ...s.wiz, ...a.patch } }, fx };
    }
    case 'WIZ_NEXT': {
      if (s.wiz.step < ETAPE.verification) {
        if (disabled.wizContinue(s)) return { s, fx }; // §4.4
        const suivante = (s.wiz.step + 1) as Wiz['step'];
        return { s: { ...s, wiz: { ...s.wiz, step: suivante, retour: s.wiz.retour !== null && s.wiz.retour > suivante ? s.wiz.retour : null } }, fx };
      }
      // T19 — publish
      const id = `np${s.pseq}`;
      // §9.5 FROZEN: empty name → « Robe brodée bogolan » · §9.6: stock fallback as-is
      const name = s.wiz.name.trim() === '' ? 'Robe brodée bogolan' : s.wiz.name;
      const note = composeVariantes(s.wiz.cat, s.wiz.details);
      const p: Product = {
        // `?? 0` only for the demo record's type: « Offre » never passes without a quantity.
        id, name, cat: s.wiz.cat, B: s.wiz.B, C: s.wiz.C, stock: s.wiz.stock ?? 0,
        sizes: note === '' ? null : note,
        glyph: NEW_GLYPH, bg: TILE_GRADIENT.nouveau, paused: false, mod: true,
      };
      let ns: S = {
        ...s,
        products: { ...s.products, [id]: p },
        porder: [...s.porder, id],
        pseq: s.pseq + 1,
        view: null,
        tab: 'produits',
      };
      fx.push({ kind: 'timer', afterMs: MS.moderation, action: { t: 'MOD_APPROVED', id } });
      ns = toast(ns, 'Envoyé en modération — catégorie, allégations, photos', fx);
      return { s: ns, fx };
    }
    case 'MOD_APPROVED': {
      const p = s.products[a.id];
      if (!p) return { s, fx };
      const ns = { ...s, products: { ...s.products, [a.id]: { ...p, mod: false } } };
      return { s: toast(ns, 'Modération : approuvé — en ligne chez les revendeuses', fx), fx };
    }
    case 'OPEN_STUDIO':
      return { s: { ...s, view: { s: 'studio' } }, fx };
    case 'STUDIO_APPROVE':
      // No toast (LISTER-VRAI-1, F-46): « sans prix, sans contact » was a claim
      // nothing checked. HE confirms it himself on the verify step.
      return { s: { ...s, wiz: { ...s.wiz, photos: true, step: ETAPE.medias }, view: { s: 'add' } }, fx };
    case 'TOAST_EXPIRE':
      return { s: { ...s, toasts: s.toasts.filter((t) => t.id !== a.id) }, fx };
  }
}

/** §4.3 T01 — the boot effect (750ms skeleton). */
export const bootEffect: Effect = { kind: 'timer', afterMs: MS.boot, action: { t: 'BOOT_DONE' } };
