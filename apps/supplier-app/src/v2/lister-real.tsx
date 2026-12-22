/**
 * COMBINED SLICE — « Lister un produit », REAL, through HIS flow (founder
 * ruling: "the five-step wizard is his designed flow … the real writes run
 * THROUGH IT rather than through a new screen"; since BOUTIK-R2 phase 2b the
 * same fields sit in the pack's four sections, founder card 2026-12-14).
 *
 * WHAT THIS IS: a WRAPPER, not a screen. `S20Wizard` renders untouched; this
 * component owns the impure substance around it — the resolved services, the
 * captures the Studio handed up, the publish orchestration, and the outcome
 * pane — and hands the wizard an INTERCEPTED dispatcher:
 *
 *   · `WIZ_SET {name}` while the code is untouched → augmented with the derived
 *     product code, so the field fills visibly as he types (founder option (a))
 *     and stops the moment he edits it.
 *   · `WIZ_NEXT` on « Vérification » → THE REAL PUBLISH, and the action never reaches the
 *     machine — which is what keeps the §9.5 frozen fallback and the demo
 *     board-write unreachable on the real path without editing either
 *     (the founder's technique: make the path not reach it).
 *   · everything else passes through verbatim; §4 is untouched.
 *
 * UPLOADS AT PUBLISH, four derivatives, all bounded (≤1280px, ~0.8 JPEG):
 * heroSquare · heroVertical (the two crops) · proof · detail. THE MASTER IS
 * DELIBERATELY NOT UPLOADED: the media read route is OPEN (anyone holding a key
 * reads the object), so uploading the private original would contradict
 * B+I-08's « master private » — instead it is HASHED on-device and recorded as
 * `private/device/{sha256}` (the fixtures' own private namespace), a true
 * statement about where the original actually is.
 *
 * PARTIAL UPLOADS (founder ruling: "the product saves with what got through"):
 * assembly follows the longest-complete-prefix rule; a missing required role
 * means the offer publishes with NO assets, and the outcome pane carries
 * « Ajouter les photos » — re-uploading only what failed, then attaching via
 * the completion path (`attachAssets`), no republish, same offer.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Field, Meta, Notice, Panel } from '../ui/r2/kit';
import { t } from '../i18n';
import { formatF } from './money';
import { S20Wizard } from './screens2';
import { PageRetour } from './formulaire-r2';
import { mintCommandId } from '../offline/commandId';
import { offerBaseConfigured, resolveSupplyService, SUPPLIER_ID, SUPPLIER_ZONE, type SupplyServicePort } from '../supply/service';
import { effacerPhotosAppareilDabord, resolveMediaService } from '../supply/media';
import { assembleAssets, type AssemblyInput, type ProductAssetsInput } from '../supply/assets';
import {
  netLineRefusal,
  offerWindow,
  publish,
  retainIdentity,
  type AuthoringContext,
  type AuthoringForm,
  type FieldError,
  type OfferIdentity,
  type PublishState,
} from '../supply/authoring';
import { randomSuffixBytes, suggestProductCode } from '../supply/product-code';
import { previewSellerNet, type SellerNetLine } from '../supply/preview';
import { cleDesPhotos, joindrePhotos, reessayerPhotos, televerserPhotos, type PendingPhotos } from '../supply/joindre-photos';
import { defaultRoles, publishOrder, roleChipKey, swapToNext, type PhotoRole } from '../studio/roles';
import type { CaptureSet } from './studio-real';
import { ETAPE, categorieEffaceReponses, formulaireVierge, reduce, type A, type S } from './machine';
import { composeVariantes } from './categorie-details';
import { cleEchecHttp, cleRefus, supplierPourPublication } from './lister-pour';
import { chipsFournisseurs, lireFournisseurs, lireNoms, type ListeFournisseurs } from './lister-pour-choix';
import { avecVideo, decideVideoChoisie, videoEchecKey, videoRefusKey } from '../supply/video';
import { pickVideo } from '../studio/pick-video';
import type { VideoEtat } from './screens2';
import { readStoredOpsKey, resolveOperationsService, storeOpsKey } from '../operations/service';
import { useCouche } from '../ui/retour-web';


/** Set at authoring — the founder is the only supplier. HARD GATE in authoring.ts. */
const MODERATION_STATE = 'approved';

/** Typed refusal → catalog string — exhaustive over FieldError. */
const ERROR_KEY: Record<FieldError, string> = {
  name_required: 'publier.err_nom',
  product_code_required: 'publier.err_code',
  category_required: 'publier.err_categorie',
  zone_required: 'publier.err_zone',
  base_price_invalid: 'publier.err_prix',
  base_price_below_floor: 'publier.err_prix_plancher',
  commission_invalid: 'publier.err_commission',
  commission_leaves_no_net: 'publier.err_commission_net',
  available_invalid: 'publier.err_stock',
};

/** The wizard's field values mapped onto the authoring form — one source, no drift. */
function formFromWiz(wiz: S['wiz']): AuthoringForm {
  return {
    name: wiz.name,
    productCode: wiz.code,
    category: wiz.cat,
    zone: SUPPLIER_ZONE, // his BOUTIQUE's zone — no longer asked per listing
    // F-98: an untyped box is an empty field — the core refuses it by name.
    basePrice: wiz.B === null ? '' : String(wiz.B),
    resellerCommission: wiz.C === null ? '' : String(wiz.C),
    // F-09: an untyped quantity is an empty field too — never the text « null ».
    available: wiz.stock === null ? '' : String(wiz.stock),
    // RAYONS-1: the category's structured answers become the ONE canon note —
    // single-field categories byte-identical to what always published.
    variantsNote: composeVariantes(wiz.cat, wiz.details),
  };
}

/**
 * The shell-held listing session — code-suggestion state that must SURVIVE the
 * studio round-trip (SListerReal unmounts when the studio view opens; refs held
 * here would reset, and the suggestion would silently overwrite a code he had
 * edited — the exact founder-ruling violation the verifier caught). Reset by
 * the shell on OPEN_WIZ.
 */
export interface ListingSession {
  codeTouched: boolean;
  suffixBytes: Uint8Array | null;
  /** LISTER-POUR-1b — whom this publication is FOR. Shell-owned like the two
   *  above (SListerReal unmounts on the studio round-trip); '' means himself. */
  pourFournisseur: string;
  /** LISTER-POUR-VOUS — the list he chose from, with its names: after the
   *  studio he finds it as he left it while it is read again, and still has it
   *  if that read is lost. Absent until a read succeeds. */
  fournisseurs?: ListeFournisseurs;
  /** VIDEO-PRODUIT-1c — the picked ≤ 6 s clip, ALREADY judged by
   *  `decideVideoChoisie` (only an accepted clip is ever stored here).
   *  Shell-owned for the same reason as the rest: it must survive the studio
   *  round-trip. `durationSec` is the device's ceiling — the service re-measures
   *  at upload and canon re-refuses at parse. */
  video: { bytes: Uint8Array; durationSec: number } | null;
  /** The photo roles he chose on the verify step, keyed to the set they were
   *  chosen for. Shell-owned since LISTER-VRAI-1 (F-47): « Changer les photos »
   *  makes the studio round-trip reachable AFTER he chose, and a trip that
   *  changes no photograph must not quietly reset his choice. */
  roles: { set: CaptureSet; roles: readonly PhotoRole[] } | null;
  /** The product's ids, minted at the first « Publier » of this listing.
   *  Shell-owned so a trip to the Studio after a lost answer publishes the
   *  SAME product again, never a second one. Absent until then; a new
   *  listing (OPEN_WIZ) starts without it. */
  identity?: OfferIdentity;
  /** This listing's uploads for the set and roles they were made from: a
   *  « Réessayer » on the same photographs re-sends only what failed, never
   *  a second copy of what already arrived. */
  envoi?: { set: CaptureSet; ordre: string; photos: PendingPhotos };
  /** Every photograph and clip this listing put on the media service. Once
   *  the product service says what the product shows, the rest go. */
  televersees?: readonly string[];
}

/** The media refs a set of uploads holds — only what arrived. */
const refsEnvoyees = (u: AssemblyInput): string[] =>
  [u.heroSquare, u.heroVertical, u.proof, ...u.detail].flatMap((r) => (r.ok && r.ref.ref.startsWith('media/') ? [r.ref.ref] : []));

export function SListerReal({ st, d, captures, session, onKeySaved }: {
  st: S;
  d: (a: A) => void;
  /** CLE-FONDATEUR-1 — a key re-typed on the refused-key pane reaches the
   *  shell too, so the other tabs and the Opérations door use it at once. */
  onKeySaved?: (key: string) => void;
  /** Owned by the SHELL: studio and wizard are sibling views, so the approved
   * set must survive the view switch. Written by S26StudioReal's onApproved. */
  captures: { current: CaptureSet | null };
  /** Owned by the SHELL for the same reason — see ListingSession. */
  session: { current: ListingSession };
}) {
  // STATE, not a memo (CLE-FONDATEUR-1, verifier MINOR): a key re-typed after a
  // refusal must reach the client without leaving the wizard — leaving costs
  // him the whole form (a new wizard starts blank).
  const [offerService, setOfferService] = useState<SupplyServicePort | null>(() => resolveSupplyService());
  const [cleDraft, setCleDraft] = useState('');
  const mediaService = useMemo(() => resolveMediaService(), []);
  const [pub, setPub] = useState<PublishState | null>(null);
  const [pending, setPending] = useState<PendingPhotos | null>(null);
  /** LISTER-POUR-2 — the ACTIVE-supplier roster for the picker. CONSOLE-3's
   * code inventory read with the founder's ops key from HIS browser
   * (`boutik.operateur.cle`) — an active code is what makes a supplier active,
   * so the inventory IS the list he asked for. No key stored here (any other
   * device) ⇒ `sans_cle`, and the recap keeps the 1b typed field instead.
   * Refetched per mount; the studio round-trip remounts this wrapper, which is
   * one extra GET and an always-fresh list. */
  const [fournisseurs, setFournisseurs] = useState<ListeFournisseurs>(session.current.fournisseurs ?? { read: { kind: 'chargement' }, noms: {} });
  /** Bumped by « Réessayer » — a named failure he can ACT on (verifier: the
   *  echec state used to be terminal for the whole mount). */
  const [relire, setRelire] = useState(0);
  /**
   * WHOM THIS PUBLICATION IS FOR — ONE COPY, held here and mirrored into the
   * shell session so it survives the studio round-trip (SListerReal unmounts).
   *
   * IT IS STATE, NOT A BARE REF (verifier BLOCKER 2026-08-02): the marking used
   * to be a `useState` seeded once inside the wizard while the publish read the
   * session ref, so an id typed while the roster was still loading published to
   * that supplier under a « Vous » chip. State here re-renders the wizard on
   * every write — typed OR tapped — so the chip he sees marked is computed from
   * the very value that publishes.
   */
  const [pour, setPour] = useState(session.current.pourFournisseur);
  const choisirPour = (v: string): void => {
    session.current.pourFournisseur = v; // the shell's copy — survives the studio
    setPour(v);
  };
  /** VIDEO-PRODUIT-1c — the screen state DERIVES from the shell session at
   *  mount (a clip picked before the studio round-trip is still « choisie »);
   *  a refusal is transient screen state, never stored. */
  const [videoEtat, setVideoEtat] = useState<VideoEtat>(
    session.current.video !== null ? { kind: 'choisie', durationSec: session.current.video.durationSec } : { kind: 'aucune' },
  );
  /** The honest sentence when the product published but the clip did not ride. */
  const [videoNote, setVideoNote] = useState<string | null>(null);
  const onPickVideo = async (): Promise<void> => {
    const out = await pickVideo();
    if (!out.ok) {
      // A dismissed sheet changes nothing; a platform without the picker says
      // so; an oversized file is refused by its SIZE, before a byte buffers.
      if (out.reason === 'indisponible') setVideoEtat({ kind: 'refusee', key: 'publier.video_indisponible' });
      if (out.reason === 'trop_lourde') setVideoEtat({ kind: 'refusee', key: videoRefusKey('trop_lourde') });
      return;
    }
    const choix = decideVideoChoisie(out.video.durationSeconds, out.video.bytes.length);
    if (!choix.ok) {
      session.current.video = null;
      setVideoEtat({ kind: 'refusee', key: videoRefusKey(choix.reason) });
      return;
    }
    session.current.video = { bytes: out.video.bytes, durationSec: choix.durationSec };
    setVideoEtat({ kind: 'choisie', durationSec: choix.durationSec });
  };
  const onRetirerVideo = (): void => {
    session.current.video = null;
    setVideoEtat({ kind: 'aucune' });
  };
  useEffect(() => {
    let alive = true;
    const opsKey = readStoredOpsKey();
    const ops = resolveOperationsService();
    if (opsKey === null || ops === null) {
      setFournisseurs({ read: { kind: 'sans_cle' }, noms: {} });
      return undefined;
    }
    const tenue = session.current.fournisseurs;
    if (tenue === undefined) setFournisseurs({ read: { kind: 'chargement' }, noms: {} });
    // The bounded read lives in `lister-pour-choix.ts` where it is TESTED —
    // 12 s ceiling, refusals and throws alike landing on the named `echec`
    // (`bad_key` and `unreachable` both: either way the list cannot be shown,
    // and the hint + « Réessayer » say exactly that).
    // The names come with it: chips that changed from a number to a name
    // under his thumb could send his tap to the chip beside.
    void Promise.all([lireFournisseurs(ops, opsKey), lireNoms(ops, opsKey)]).then(([read, noms]) => {
      if (!alive) return;
      if (read.kind === 'liste') {
        const lue = { read, noms: noms ?? tenue?.noms ?? {} };
        session.current.fournisseurs = lue;
        setFournisseurs(lue);
      } else if (tenue === undefined) {
        setFournisseurs({ read, noms: {} });
      }
    });
    return () => {
      alive = false;
    };
  }, [relire]);
  const [attachNote, setAttachNote] = useState<'sending' | 'done' | string | null>(null);
  /** PHOTO-PORTE-2 — « Envoyer les photos » stopped on his operator key: the key is asked on this pane. */
  const [photosCle, setPhotosCle] = useState(false);
  const inFlight = useRef(false);
  /** THE ROLE ASSIGNMENT (STUDIO-BATCH-1) — index-aligned with the capture
   * set's photos, chosen by the chips on the verify step. KEYED TO THE SET
   * ITSELF: a fresh studio round-trip hands up a new object, so a stale
   * assignment can never map onto new photographs — it silently falls back to
   * the default (pick order). */
  const [roleChoice, setRoleChoice] = useState<{ set: CaptureSet; roles: readonly PhotoRole[] } | null>(session.current.roles);
  const rolesFor = (set: CaptureSet): readonly PhotoRole[] =>
    roleChoice !== null && roleChoice.set === set && roleChoice.roles.length === set.photos.length
      ? roleChoice.roles
      : defaultRoles(set.photos.length);
  const setRoles = (next: readonly PhotoRole[]): void => {
    if (captures.current === null) return;
    const choix = { set: captures.current, roles: next };
    session.current.roles = choix; // the shell's copy — survives the studio
    setRoleChoice(choix);
  };
  /** HIS CONFIRMATION that the photographs carry no price, number or shop
   *  sign (F-46). Local on purpose: the studio round-trip remounts this
   *  wrapper, so new photographs are always confirmed afresh. */
  const [photosConfirmees, setPhotosConfirmees] = useState(false);
  /** Détails that did not upload on a publish that went out with the rest
   *  (F-45c). Said, never dropped in silence — the completion path cannot add
   *  photographs to a product that has some (offer-core, no edit path). */
  const [detailsPerdus, setDetailsPerdus] = useState(0);
  // The suffix is drawn ONCE PER LISTING (not per mount): held in the shell
  // session so the suggested code for an unchanged name is stable across a
  // studio round-trip. No CSPRNG → stays null → no suggestion, never weak.
  if (session.current.suffixBytes === null && !session.current.codeTouched) {
    try {
      session.current.suffixBytes = randomSuffixBytes();
    } catch {
      /* stays null */
    }
  }

  /**
   * ONE TAP LEAVES THE OUTCOME PANE (verifier finding, HIGH). A raw BACK from
   * here would hit the machine's section step-back three times invisibly (view
   * is still 'add', still on « Vérification » — the real publish never advanced
   * the machine) and only the fourth tap would exit: the success screen's
   * single exit would look broken three times, then destroy the pane. TAB produits is the demo
   * flow's own landing spot after publish — one tap, same destination.
   */
  const exitToProduits = (): void => d({ t: 'TAB', tab: 'produits' });
  /**
   * Back from the outcome pane. Only a PUBLISHED product leaves for Produits;
   * any other outcome (failed, refused, invalid, not configured) returns to
   * his wizard exactly as « Corriger » does — leaving there would cost him
   * the name, figures and photographs he typed (verifier MAJOR, LISTER-VRAI-1).
   */
  const quitterResultat = (): void => {
    if (pub?.kind === 'published') exitToProduits();
    else setPub(null);
  };
  // F-57: the result pane is its own layer — the phone's Back does what the
  // header's back does (never three invisible section steps). While the send is
  // in flight, Back is absorbed: leaving cannot cancel a send.
  useCouche(pub === null ? null : pub.kind === 'sending' ? 'envoi' : `resultat:${pub.kind}`, () => {
    // A send in flight (the product, or its photos) cannot be cancelled by
    // leaving: Back is absorbed until it answers.
    if (pub?.kind !== 'sending' && attachNote !== 'sending') quitterResultat();
  });

  /**
   * F-17 — LEAVING ASKS FIRST once he has typed or chosen anything: « Retour »
   * on the first section (and the phone's Back there) would close the form
   * and lose it. The machine's own BACK decides whether it would leave, so a
   * « Retour » that only steps back to a section he came from never asks.
   */
  const [questionQuitter, setQuestionQuitter] = useState(false);
  const quitterPerdrait =
    offerService !== null && pub === null && reduce(st, { t: 'BACK' }).s.view === null &&
    !(formulaireVierge(st.wiz) && pour === '' && captures.current === null && videoEtat.kind === 'aucune');
  // The question has its own entry above the form's: the phone's Back opens
  // it, and Back on it closes it — leaving is only ever « Oui, quitter ».
  // ABOVE, never under: when Back steps him onto the first section, the shell
  // re-pushes the form's entry in that same commit, and a child's effect runs
  // before its parent's — so this guard is armed one render later, on top.
  const [gardeArmee, setGardeArmee] = useState(false);
  useEffect(() => setGardeArmee(quitterPerdrait), [quitterPerdrait]);
  useCouche(gardeArmee && quitterPerdrait ? (questionQuitter ? 'quitter:question' : 'quitter:garde') : null, () => setQuestionQuitter((q) => !q));
  /** T05 — the category he tapped, held while he is asked whether to lose his answers. */
  const [categorieEnAttente, setCategorieEnAttente] = useState<string | null>(null);

  /** The interceptor — see the module header. Everything else passes through. */
  const dd = (a: A): void => {
    if (a.t === 'BACK' && quitterPerdrait) {
      setQuestionQuitter(true);
      return;
    }
    if (a.t === 'WIZ_SET' && typeof a.patch.cat === 'string' && a.patch.details === undefined && categorieEffaceReponses(st, a.patch.cat)) {
      setCategorieEnAttente(a.patch.cat);
      return;
    }
    if (a.t === 'WIZ_SET' && 'code' in a.patch) {
      session.current.codeTouched = true;
      d(a);
      return;
    }
    if (a.t === 'WIZ_SET' && typeof a.patch.name === 'string' && !session.current.codeTouched && session.current.suffixBytes !== null) {
      const name = a.patch.name;
      d({ t: 'WIZ_SET', patch: { ...a.patch, code: name.trim().length === 0 ? '' : suggestProductCode(name, session.current.suffixBytes) } });
      return;
    }
    if (a.t === 'WIZ_NEXT' && st.wiz.step === ETAPE.verification) {
      void onPublish(); // the REAL write — the machine's demo publish branch is never reached
      return;
    }
    d(a);
  };

  const onPublish = async (service: SupplyServicePort | null = offerService): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPub({ kind: 'sending' });
    setVideoNote(null); // a retry re-earns its own note
    setDetailsPerdus(0);
    try {
      // In the SHELL's session: it outlives the Studio, so the same product is
      // asked for again after a lost answer, whatever he did in between.
      const identity = retainIdentity(session.current.identity ?? null, mintCommandId);
      session.current.identity = identity;
      const now = new Date().toISOString();
      const win = offerWindow(now);
      const ctx: AuthoringContext = {
        // LISTER-POUR-1b: his own id unless the recap field names another —
        // and a wrong one refuses server-side (unknown_supplier), never lands.
        supplierId: supplierPourPublication(session.current.pourFournisseur, SUPPLIER_ID),
        ...identity,
        now,
        effective: win.effective,
        expiry: win.expiry,
        moderationState: MODERATION_STATE,
      };

      // ── photographs: crop the ASSIGNED hero, hash its master, upload ──────
      // The role assignment comes from the verify step (STUDIO-BATCH-1 —
      // founder 2026-07-27: roles are chosen on 5/5, not by pick order), and
      // the hero's two crops render HERE, once, because only now is the hero
      // finally known. `publishOrder` refusing means a non-permutation
      // assignment — unreachable through the chip UI, refused rather than
      // trusted (a two-hero upload would be the quiet corruption).
      let assets: ProductAssetsInput | undefined;
      let leftover: PendingPhotos | null = null;
      /** This attempt's uploads — kept in case the service answers that an
       *  EARLIER attempt is the one on record (F-45b). */
      let tentative: PendingPhotos | null = null;
      let perdus = 0;
      const order = captures.current === null ? null : publishOrder(rolesFor(captures.current));
      if (captures.current !== null && order === null) {
        // Unreachable through the chip UI — and REFUSED LOUDLY if ever reached
        // (verifier finding 2026-07-27: the silent alternative published the
        // product with no photos and no sentence saying why).
        setPub({ kind: 'failed', cause: 'device', reason: 'attribution des rôles invalide' });
        return;
      }
      if (captures.current !== null && mediaService !== null && order !== null) {
        const set = captures.current;
        const ordre = JSON.stringify(order);
        const deja = session.current.envoi;
        // The same photographs in the same roles: only what failed goes again.
        const { uploads, bytes } =
          deja !== undefined && deja.set === set && deja.ordre === ordre
            ? { uploads: await reessayerPhotos(mediaService, deja.photos), bytes: deja.photos.bytes }
            : await televerserPhotos(mediaService, set, order);
        session.current.envoi = { set, ordre, photos: { uploads, bytes } };
        session.current.televersees = [...new Set([...(session.current.televersees ?? []), ...refsEnvoyees(uploads)])];
        const assembled = assembleAssets(uploads);
        tentative = { uploads, bytes };
        if (assembled.ok) {
          assets = assembled.assets;
          perdus = uploads.detail.length - assembled.assets.detail.length;
          // VIDEO-PRODUIT-1c — the clip rides ON the assembled photo assets
          // (canon requires the photo roles, so a video cannot exist without
          // them). Upload now, weld on success; a failed upload NEVER blocks
          // the publish — the product goes out and the pane says the video
          // did not ride, in its own sentence.
          if (session.current.video !== null) {
            const up = await mediaService.uploadVideo(session.current.video.bytes);
            if (up.ok) {
              session.current.televersees = [...(session.current.televersees ?? []), up.value.ref];
              assets = avecVideo(assets, up.value);
            }
            // The service's typed 400 reason surfaces in its OWN sentence —
            // « trop longue » must never read as a network failure.
            else setVideoNote(up.cause === 'http' ? videoEchecKey(up.reason) : 'publier.video_echec_envoi');
          }
        } else {
          leftover = { uploads, bytes }; // publish without photos; complete after
        }
      }
      // A clip with NO photographs has nowhere to live (canon's photo roles
      // are required) — said plainly rather than silently dropped. ONLY when
      // no photos were captured at all: on the leftover branch the completion
      // path carries the clip with the retried photos, so this sentence there
      // would be a false alarm (verifier finding 2026-08-03).
      if (captures.current === null && session.current.video !== null) {
        setVideoNote('publier.video_sans_photos');
      }

      const outcome = await publish(service, formFromWiz(st.wiz), ctx, assets);
      // F-45b: « already registered » means the FIRST attempt is what is live.
      // If that one went without photographs, this attempt's must not be
      // dropped: they stay pending and « Envoyer les photos » attaches them.
      // When the answer does not say, they stay pending too — the attach
      // answers « déjà là » if they were, and that is taken as done.
      const photosPerdues =
        outcome.kind === 'published' && outcome.alreadyRegistered && assets !== undefined && outcome.photosEnLigne !== true;
      const restent = outcome.kind === 'published' ? (leftover ?? (photosPerdues ? tentative : null)) : null;
      setPending(restent);
      /**
       * NO PHOTOGRAPH LEFT THAT NO PRODUCT SHOWS. Once the product service
       * names what the product shows, every upload of this listing it does
       * not show — an earlier set after a trip to the Studio, a detail cut by
       * the order rule — goes, unless « Envoyer les photos » still needs it.
       * Device first, so a page closed now still finishes it from Opérations.
       * Only when the answer names them: an answer that does not say erases
       * nothing.
       */
      if (outcome.kind === 'published' && outcome.refsEnLigne !== undefined) {
        const gardees = new Set([...outcome.refsEnLigne, ...(restent === null ? [] : refsEnvoyees(restent.uploads))]);
        const sansProduit = (session.current.televersees ?? []).filter((r) => !gardees.has(r));
        session.current.televersees = (session.current.televersees ?? []).filter((r) => gardees.has(r));
        if (sansProduit.length > 0) void effacerPhotosAppareilDabord(sansProduit);
      }
      setDetailsPerdus(outcome.kind === 'published' && !outcome.alreadyRegistered ? perdus : 0);
      setPub(outcome);
    } catch (err) {
      setPub({ kind: 'failed', cause: 'device', reason: String((err as Error)?.message ?? err) });
    } finally {
      inFlight.current = false;
    }
  };

  /** THE COMPLETION PATH — re-upload only what failed, then attach. No republish. */
  const onCompletePhotos = async (service: SupplyServicePort | null = offerService): Promise<void> => {
    if (inFlight.current || pending === null || mediaService === null || service === null) return;
    const identity = session.current.identity;
    if (identity === undefined) return;
    inFlight.current = true;
    setAttachNote('sending');
    setPhotosCle(false);
    try {
      const uploads = await reessayerPhotos(mediaService, pending);
      const assembled = assembleAssets(uploads);
      if (!assembled.ok) {
        setPending({ uploads, bytes: pending.bytes }); // keep the successes for the next retry
        // PHOTO-PORTE-2 — his key refused or gone: a retry on it can only fail again.
        const cle = cleDesPhotos(uploads);
        setPhotosCle(cle !== null);
        setAttachNote(t(cle === null ? 'publier.photos_encore' : cle === 'refusee' ? 'publier.photos_cle_refusee' : 'publier.photos_sans_cle'));
        return;
      }
      // VIDEO-PRODUIT-1c — the completion path carries the clip too: if the
      // photos failed at publish, the video never rode (canon requires the
      // photo roles), so it uploads HERE with them. Same law as publish: a
      // failed video upload never blocks the photos' attach.
      let assetsToAttach = assembled.assets;
      if (session.current.video !== null) {
        const up = await mediaService.uploadVideo(session.current.video.bytes);
        if (up.ok) assetsToAttach = avecVideo(assetsToAttach, up.value);
        else setVideoNote(up.cause === 'http' ? videoEchecKey(up.reason) : 'publier.video_echec_envoi');
      }
      const res = await joindrePhotos(service, {
        commandId: `${identity.commandId}-assets`, // stable per attempt → the attach is idempotent too
        offerId: identity.offerId,
        assets: assetsToAttach,
      });
      if (res.kind === 'jointes') {
        setPending(null);
        setAttachNote('done');
      } else if (res.kind === 'reseau') {
        // The answer did not arrive; the attach may have landed (F-45a).
        setAttachNote(t('publier.photos_echec_reseau'));
      } else if (res.kind === 'cle') {
        setPhotosCle(true);
        setAttachNote(t('publier.photos_cle_refusee'));
      } else {
        // the diagnostic NEVER stands alone — framed by the catalog sentence,
        // exactly as every other failure surface in this file (verifier finding)
        setAttachNote(`${t('publier.echec')}\n${res.detail}`);
      }
    } finally {
      inFlight.current = false;
    }
  };

  /** The key screen is one tap away, from every state that needs it. */
  const versOperations = (): void => d({ t: 'TAB', tab: 'operations' });

  /** The refused-key pane's one act: keep the new key, publish the SAME
   *  product again (same identity, so a replay can never publish it twice). */
  const reprendreAvecCle = (): void => {
    const v = cleDraft.trim();
    if (v === '') return;
    storeOpsKey(v);
    onKeySaved?.(v);
    const service = resolveSupplyService();
    setOfferService(service);
    setCleDraft('');
    void onPublish(service);
  };

  /** The same act for « Envoyer les photos »: keep the new key, send what is missing on it. */
  const reprendrePhotosAvecCle = (): void => {
    const v = cleDraft.trim();
    if (v === '') return;
    storeOpsKey(v);
    onKeySaved?.(v);
    const service = resolveSupplyService();
    setOfferService(service);
    setCleDraft('');
    void onCompletePhotos(service);
  };

  // ── NON CONFIGURÉ / SANS CLÉ — a condition, stated BEFORE he types ──────────
  // CLE-FONDATEUR-1: a wired build with no key typed on this device is not
  // « pas encore relié » — it is one step from working, and says which step.
  if (offerService === null) {
    const sansCle = offerBaseConfigured();
    return (
      <PageRetour titre={t('publier.titre')} onRetour={() => d({ t: 'BACK' })}>
        <Notice tone="info">{t(sansCle ? 'publier.sans_cle' : 'publier.non_configure')}</Notice>
        {sansCle && <Btn label={t('console.ouvrir_operations')} onPress={versOperations} />}
        <Btn kind={sansCle ? 'secondary' : 'primary'} label={t('publier.retour')} onPress={() => d({ t: 'BACK' })} />
      </PageRetour>
    );
  }

  // ── the outcome pane (pack F-14: the result stays in the form's page) ───────
  if (pub !== null && pub.kind !== 'sending') {
    const cleEchec = pub.kind === 'failed' && pub.cause === 'http' ? cleEchecHttp(pub.reason, SUPPLIER_ID) : 'publier.echec_illisible';
    const cleRefusee = cleEchec === 'publier.cle_refusee';
    return (
      <PageRetour titre={t('publier.titre')} onRetour={attachNote === 'sending' ? undefined : quitterResultat}>
        {pub.kind === 'published' && (
          <>
            {pub.alreadyRegistered ? (
              <Notice tone="info">{t('publier.deja_enregistre')}</Notice>
            ) : (
              <Notice tone="success" check>{t('publier.publie')}</Notice>
            )}
            <Panel style={{ gap: SP.x3 }}>
              <View style={{ gap: SP.x1 }}>
                <Meta>{t('publier.reference')}</Meta>
                <Text style={ty(TY.bodyStrong, R.ink)} selectable>{pub.offerId}</Text>
              </View>
              {pub.sellerNetFcfa !== undefined && (
                <View style={{ gap: SP.x1 }}>
                  <Meta>{t('publier.net')}</Meta>
                  <Text style={ty(TY.stat, R.ink)} numberOfLines={1}>{formatF(pub.sellerNetFcfa)}</Text>
                </View>
              )}
            </Panel>
            {pending !== null ? (
              <>
                <Notice tone="warning">{t('publier.photos_manquantes')}</Notice>
                {typeof attachNote === 'string' && attachNote !== 'sending' && attachNote !== 'done' && <Meta>{attachNote}</Meta>}
                {photosCle && attachNote !== 'sending' ? (
                  // A retry on the refused key can only fail again: the key is typed HERE.
                  <>
                    <Field label={t('operations.cle_libelle')} value={cleDraft} onChangeText={setCleDraft} secret />
                    <Btn label={t('publier.cle_enregistrer_envoyer')} icon="check" onPress={reprendrePhotosAvecCle} />
                  </>
                ) : (
                  <Btn
                    label={attachNote === 'sending' ? t('publier.envoi') : t('publier.photos_action')}
                    icon="retry"
                    disabled={attachNote === 'sending'}
                    onPress={() => { void onCompletePhotos(); }}
                  />
                )}
              </>
            ) : attachNote === 'done' ? (
              <Notice tone="success" check>{t('publier.photos_jointes')}</Notice>
            ) : captures.current === null ? (
              // F-14: with no photo the offer service does not show it — it is
              // not on sale, which he must not read as a quiet aside.
              <Notice tone="warning">{t('publier.sans_photo')}</Notice>
            ) : mediaService === null ? (
              // He SHOT photos and the media seam is unconfigured: silence here
              // would render success over missing photographs (verifier finding).
              <Notice tone="warning">{t('publier.photos_non_config')}</Notice>
            ) : null}
            {detailsPerdus > 0 && (
              <Notice tone="warning">
                {detailsPerdus === 1 ? t('publier.details_perdus_un') : t('publier.details_perdus_n').replace('{n}', String(detailsPerdus))}
              </Notice>
            )}
            {videoNote !== null && <Notice tone="warning">{t(videoNote)}</Notice>}
            <Meta>{t('publier.validite')}</Meta>
            {/* One primary act per page: while photos are missing, adding them is it. */}
            {attachNote !== 'sending' && (
              <Btn kind={pending !== null ? 'secondary' : 'primary'} label={t('publier.retour')} onPress={exitToProduits} />
            )}
          </>
        )}

        {pub.kind === 'invalid' && (
          <>
            <Notice tone="warning">{pub.errors.map((e) => t(ERROR_KEY[e])).join('\n')}</Notice>
            <Btn label={t('publier.corriger')} onPress={() => setPub(null)} />
          </>
        )}

        {pub.kind === 'refused' && (
          <>
            <Notice tone="warning">
              {cleRefus(pub.reason) !== null ? t(cleRefus(pub.reason)!) : `${t('publier.refuse')}\n${pub.reason}`}
            </Notice>
            <Btn label={t('publier.corriger')} onPress={() => setPub(null)} />
          </>
        )}

        {pub.kind === 'failed' && (
          <>
            {pub.cause === 'network' ? (
              <Notice tone="warning">{t('publier.echec_reseau')}</Notice>
            ) : pub.cause === 'device' ? (
              <Notice tone="warning">{t('publier.echec_appareil')}</Notice>
            ) : cleRefusee ? (
              <Notice tone="warning">{t('publier.cle_refusee')}</Notice>
            ) : (
              // The service's raw answer only under the sentence that announces
              // it: a refusal he can act on is said in his words, no number.
              <Notice tone="danger">
                {cleEchec === 'publier.echec' || cleEchec === 'publier.echec_illisible' ? `${t(cleEchec)}\n${pub.reason}` : t(cleEchec)}
              </Notice>
            )}
            {cleRefusee ? (
              // A retry on the refused key can only fail again, and leaving
              // for the key screen would cost him the form — so the key is
              // re-typed HERE, and the same product goes out on it.
              <>
                <Field label={t('operations.cle_libelle')} value={cleDraft} onChangeText={setCleDraft} secret />
                <Btn label={t('publier.cle_enregistrer_publier')} icon="check" onPress={reprendreAvecCle} />
              </>
            ) : (
              <Btn label={t('publier.reessayer')} icon="retry" onPress={() => { void onPublish(); }} />
            )}
          </>
        )}

        {pub.kind === 'not_configured' && (
          <>
            <Notice tone="info">{t('publier.non_configure')}</Notice>
            <Btn label={t('publier.retour')} onPress={exitToProduits} />
          </>
        )}
      </PageRetour>
    );
  }

  // ── envoi — his form goes quiet under one honest line ───────────────────────
  if (pub?.kind === 'sending') {
    // No back control AT ALL while in flight — a live-looking button that does
    // nothing is the dead-input family (verifier finding). Backing out mid-send
    // cannot cancel the send anyway (journaled limitation), so nothing is lost.
    return (
      <PageRetour titre={t('publier.titre')}>
        <Notice tone="info">{t('publier.envoi')}</Notice>
      </PageRetour>
    );
  }

  // ── HIS WIZARD, untouched, over the intercepted dispatcher ──────────────────
  // The « Vérification » aperçu shows the REAL heroSquare when the Studio produced one —
  // frozen demo chrome must not claim « photo premium » over a glyph tile on a
  // listing that has real photographs (verifier finding).
  //
  // The seller-net figures come from the CANON waterfall (founder rounding
  // ruling 2026-07-25), computed HERE — on the real flow — and handed down. The
  // wizard does no money arithmetic; `v2/money.ts` §3.4 stays frozen and unused
  // by this path.
  //
  // WHEN NO NET MAY BE STATED, THE REASON TRAVELS WITH THE REFUSAL (founder
  // rulings 2026-07-25, both axes). `netLineRefusal` is the single predicate:
  // below the publish floor, or a commission that leaves a NON-POSITIVE net.
  // The same function backs the core's own refusal in `buildCreateOffer`, so
  // the screen and the publish can never disagree about a given pair.
  //
  // The reason is mapped through the EXISTING `ERROR_KEY` table — the same
  // typed vocabulary the publish failures already use, so this adds no second
  // mapping and no invented shape.
  // F-98: until he has typed BOTH, there is nothing to state and nothing
  // wrong — `vide`, which the wizard shows as a calm line, never a warning.
  const { B, C } = st.wiz;
  const refusal = B === null || C === null ? null : netLineRefusal(B, C);
  const money: SellerNetLine =
    B === null || C === null
      ? { kind: 'vide' }
      : refusal === null
        ? { kind: 'figure', net: previewSellerNet(B, C) }
        : { kind: 'refused', reasonKey: ERROR_KEY[refusal] };
  // ALL THREE PHOTOGRAPHS for « Vérification » — the SHIPPED bytes, in his
  // shot order. `undefined` when the Studio has not run, which is the honest
  // absence the card keys off rather than three grey squares.
  // Each photo carries its ASSIGNED role as a tappable chip (STUDIO-BATCH-1,
  // founder 2026-07-27: *"choose the hero photo, the preuve and the detail
  // from this screen"*). A tap swaps roles — see studio/roles.ts. The aperçu
  // tile shows the assigned hero's WHOLE derivative: the square crop does not
  // exist yet (it renders at publish, from whichever photo ends up hero).
  const set = captures.current;
  const assigned = set === null ? null : rolesFor(set);
  const photos =
    set === null || assigned === null
      ? undefined
      : set.photos.map((p, i) => ({
          label: t(roleChipKey(assigned[i]!)),
          uri: p.derivative.uri,
          onRole: () => setRoles(swapToNext(assigned, i)),
        }));
  const heroIdx = assigned === null ? null : publishOrder(assigned)?.hero ?? null;
  const heroUri = set === null || heroIdx === null ? undefined : set.photos[heroIdx]?.derivative.uri;
  return (
    <S20Wizard
      st={st}
      d={dd}
      money={money}
      heroUri={heroUri}
      photos={photos}
      photosHint={t('publier.roles_hint')}
      fournisseur={{
        value: pour,
        onChange: choisirPour,
        read: fournisseurs.read,
        onRetry: () => setRelire((n) => n + 1),
        sienId: SUPPLIER_ID,
        // The CURRENT selection is folded into the roster before chipping, so
        // an id typed under a fallback state always HAS a chip once the list
        // arrives — and since the marking is computed from that same value
        // (`chipChoisi`), the marked chip is by construction the id that
        // publishes. `chipsFournisseurs` dedupes, folds his own id into
        // « Vous », filters '', sorts the rest.
        chips: chipsFournisseurs([...(fournisseurs.read.kind === 'liste' ? fournisseurs.read.ids : []), pour], SUPPLIER_ID, fournisseurs.noms),
      }}
      video={{
        etat: videoEtat,
        onPick: () => { void onPickVideo(); },
        onRetirer: onRetirerVideo,
      }}
      photosConfirmees={{ faite: photosConfirmees, basculer: () => setPhotosConfirmees((v) => !v) }}
      quitter={questionQuitter && quitterPerdrait ? { onOui: () => d({ t: 'BACK' }), onNon: () => setQuestionQuitter(false) } : null}
      categorie={
        categorieEnAttente === null
          ? null
          : {
              onOui: () => {
                d({ t: 'WIZ_SET', patch: { cat: categorieEnAttente } });
                setCategorieEnAttente(null);
              },
              onNon: () => setCategorieEnAttente(null),
            }
      }
    />
  );
}

export { type CaptureSet };
