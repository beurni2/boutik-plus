/**
 * BOUTIK-R2 phase 2b — the product form in FOUR sections (founder card
 * 2026-12-14, « Yes, four sections as in the pack »; pack F-09 to F-12):
 * Informations · Offre · Médias · Vérification. It replaces his five-step
 * wizard with the SAME fields, the SAME publish and the SAME checks; only the
 * grouping and the look change. Composition only, machine-driven;
 * `SListerReal` wraps it with the real writes.
 *
 * LISTER-VRAI-1 (founder 2026-09-30, « make room »): the demo sheets, the demo
 * Studio, Argent, the trust screen, the sign-up walkthrough and the célébration
 * are gone; nothing untrue is shown.
 */
import { useState, type ReactNode } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Field, Ligne, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { formatF, montantSaisi } from './money';
import { RAYONS, detailChamps } from './categorie-details';
import { chipChoisi, pourFournisseurHintKey, type ChoixFournisseur, type FournisseursRead } from './lister-pour-choix';
import type { SellerNetLine } from '../supply/preview';
import { ETAPE, champsAReprendre, disabled, type A, type ChampAReprendre, type S, type Wiz } from './machine';
import { t as tr } from '../i18n';
import { looksLikeContactNumber } from '@platform/contracts/dist/contact-number.js';
import { PhotoViewer } from './components';
import { CartePhotos, CochePhotos } from './carte-photos';
import { Choix, ChoixListe, Compteur, PageRetour } from './formulaire-r2';

type D = (a: A) => void;

/** VIDEO-PRODUIT-1c — the picked clip's three honest states, decided by the
 *  wrapper (`supply/video.ts`); this screen renders what it is handed. */
export type VideoEtat =
  | { readonly kind: 'aucune' }
  | { readonly kind: 'choisie'; readonly durationSec: number }
  | { readonly kind: 'refusee'; readonly key: string };

/** T04 — each field « Continuer » may name, by the label he reads above its box. */
const LIBELLE_CHAMP: Record<ChampAReprendre, string> = {
  nom: 'publier.champ_nom',
  prix: 'publier.champ_prix',
  commission: 'publier.ligne_commission',
  stock: 'publier.ligne_stock',
};

/** A question asked in the page itself before an act that would lose his work. */
export interface QuestionForm {
  readonly onOui: () => void;
  readonly onNon: () => void;
}

function Question({ texte, oui, non, q }: { texte: string; oui: string; non: string; q: QuestionForm }) {
  return (
    <Panel style={{ gap: SP.x3 }}>
      <Notice tone="warning">{tr(texte)}</Notice>
      {/* « Oui » is the second, deliberate tap of losing what he typed —
          and « Continuer » stays the screen's one primary action. */}
      <Btn kind="danger" label={tr(oui)} onPress={q.onOui} />
      <Btn kind="quiet" label={tr(non)} onPress={q.onNon} />
    </Panel>
  );
}

const SECTIONS: readonly { readonly etape: Wiz['step']; readonly cle: string }[] = [
  { etape: ETAPE.informations, cle: 'publier.section_informations' },
  { etape: ETAPE.offre, cle: 'publier.section_offre' },
  { etape: ETAPE.medias, cle: 'publier.section_medias' },
  { etape: ETAPE.verification, cle: 'publier.section_verification' },
];

// `money` IS REQUIRED, NOT OPTIONAL (founder rounding ruling 2026-07-25). The
// figures are the seller's own net on a listing he is about to publish for
// real, so they come from the CANON waterfall (`supply/preview.ts`), computed
// by the caller; a caller that forgets it fails to compile instead of falling
// back to non-canon rounding.
//
// It carries EITHER a figure OR a named refusal (founder rulings 2026-07-25):
// below the publish floor, or a commission that leaves a net of zero or less,
// no net is stated — the reason is shown and « Continuer » waits. F-98: until
// he has typed both, `vide` is a calm line, never a warning.
//
// `photosConfirmees` — HIS CONFIRMATION (LISTER-VRAI-1, F-46; founder
// 2026-09-30, « Add the line »): nothing on this path checks a photograph, so
// HE states it; « Publier » waits for it.
//
// `fournisseur` — WHOM THIS PUBLICATION IS FOR (LISTER-POUR-1b/2, founder
// 2026-08-02). With the four sections it sits in « Informations », in the
// pack's reading order (F-09), and the full statement on « Vérification »
// restates it with a way back to change it. When the roster read succeeded the
// choice is one tap per supplier, « Vous » first; every other read state falls
// back to the typed field under an honestly named hint, never an empty picker.
// The typed field stays UNCONTROLLED (`defaultValue`), and the marking is
// COMPUTED from that same value (`chipChoisi`), never from a second copy.
//
// `quitter` / `categorie` — F-17 and T05: the wrapper decides WHEN leaving or a
// category change would lose what he typed, and holds the act; this screen
// asks the question in the page while one is open.
export function S20Wizard({ st, d, money, heroUri, photos, photosHint, fournisseur, video, photosConfirmees, quitter, categorie }: { st: S; d: D; money: SellerNetLine; heroUri?: string | undefined; photos?: readonly { readonly label: string; readonly uri: string; readonly onRole?: (() => void) | undefined }[] | undefined; photosHint?: string | undefined; fournisseur?: { readonly value: string; readonly onChange: (v: string) => void; readonly read: FournisseursRead; readonly chips: readonly ChoixFournisseur[]; readonly onRetry: () => void; readonly sienId: string } | undefined; video?: { readonly etat: VideoEtat; readonly onPick: () => void; readonly onRetirer: () => void } | undefined; photosConfirmees?: { readonly faite: boolean; readonly basculer: () => void } | undefined; quitter?: QuestionForm | null | undefined; categorie?: QuestionForm | null | undefined }) {
  const w = st.wiz;
  /** T04 — the section where he pressed « Continuer » with a check unmet:
   *  the fields to fix are named there, from the live checks, until he leaves it. */
  const [essai, setEssai] = useState<Wiz['step'] | null>(null);
  const aReprendre = champsAReprendre(st);
  const noNet = money.kind !== 'figure';
  /** An amount he typed, or « — » for a box he has not filled (F-98). */
  const montant = (v: number | null): string => (v === null ? '—' : formatF(v));
  /** The full-screen photo inspection (founder ruling 2026-07-26). */
  const [viewing, setViewing] = useState<{ uri: string; label: string } | null>(null);
  /** The section's own checks, as its « Continuer » holds them. */
  const tenue = !(disabled.wizContinue(st) || (w.step === ETAPE.offre && noNet));
  /** The furthest section he left to come back here (« Modifier », a tab). */
  const loin = Math.max(w.retour ?? w.step, w.step) as Wiz['step'];
  // Back to fix something: « Retour » brings him to where he was (machine).
  // Forward again, to a section he had reached: only through this section's
  // checks, and the sections between keep what they held.
  const aller = (etape: Wiz['step']): void =>
    d({ t: 'WIZ_SET', patch: { step: etape, retour: etape < loin ? loin : null } });
  const derniere = w.step === ETAPE.verification;
  const footerLabel = tr(derniere ? 'publier.bouton_publier' : w.step === ETAPE.medias && !w.photos ? 'publier.photos_requises' : 'publier.continuer');
  const nomPour = fournisseur === undefined
    ? null
    : ((c) => (c === undefined ? (fournisseur.value.trim() === '' ? tr('publier.pour_chips_vous') : fournisseur.value.trim()) : c.labelKey !== null ? tr(c.labelKey) : c.nom))(
        fournisseur.chips.find((c) => c.id === chipChoisi(fournisseur.value, fournisseur.sienId)),
      );
  /** A section's name with its way back to it (pack F-12 « Modifier »). */
  const enTete = (etape: Wiz['step'], cle: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SP.x2 }}>
      <SectionTitle>{tr(cle)}</SectionTitle>
      <Btn kind="quiet" label={tr('publier.modifier')} a11y={`${tr('publier.modifier')} — ${tr(cle)}`} onPress={() => aller(etape)} />
    </View>
  );
  /** A group of the full statement, with its way back to the section that holds it. */
  const groupe = (etape: Wiz['step'], cle: string, lignes: ReactNode) => (
    <Panel style={{ gap: SP.x2 }}>
      {enTete(etape, cle)}
      {lignes}
    </Panel>
  );
  const pied = (
    <>
      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
      <View style={{ padding: SP.x4, gap: SP.x3, backgroundColor: R.surface, borderTopWidth: 1, borderTopColor: R.border }}>
        {/* The questions and « what to fix » sit here, by the button his thumb
            is on and always in view: drawn at the top of a long, scrolled form
            they opened out of sight, and Back or a category tap seemed to do
            nothing. */}
        {quitter != null && <Question texte="publier.quitter_question" oui="publier.quitter_oui" non="publier.quitter_non" q={quitter} />}
        {categorie != null && <Question texte="publier.cat_question" oui="publier.cat_oui" non="publier.cat_non" q={categorie} />}
        {essai === w.step && aReprendre.length > 0 && (
          <Notice tone="warning">{[tr('publier.a_corriger'), ...aReprendre.map((c) => tr(LIBELLE_CHAMP[c]))].join('\n')}</Notice>
        )}
        {/* THE BLOCK LIVES HERE, NOT IN THE REDUCER: this footer is the only
            dispatcher of WIZ_NEXT, and it dispatches only when the section
            holds (`tenue` — the same predicate the button's `disabled` used to
            carry), so the next section stays unreachable below the floor — and
            the core refuses it independently anyway (`base_price_below_floor`).
            The reason is stated in full above; a long sentence in a button
            would truncate on a small phone.
            T04: « Continuer » stays pressable; with a check unmet it stays on
            the section and names each field to fix. « Médias » without photos
            and « Publier » before his confirmation say on the button itself
            what they wait for. */}
        <Btn
          label={footerLabel}
          disabled={(w.step === ETAPE.medias && disabled.wizContinue(st)) || (derniere && photosConfirmees !== undefined && !photosConfirmees.faite)}
          onPress={() => (tenue ? d({ t: 'WIZ_NEXT' }) : setEssai(w.step))}
        />
      </View>
    </>
  );
  return (
    <PageRetour
      titre={tr('publier.titre')}
      sous={tr('publier.etape_sur').replace('{n}', String(w.step + 1)).replace('{total}', String(SECTIONS.length))}
      etape={w.step}
      onRetour={() => d({ t: 'BACK' })}
      // The four sections, the open one stated. A section already passed
      // opens again in one tap; one ahead opens only if he had reached it and
      // this section holds its checks, otherwise it waits for « Continuer ».
      entete={
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x1 }}>
          {SECTIONS.map((s) => {
            const actif = s.etape === w.step;
            const passee = s.etape < w.step || (s.etape <= loin && s.etape > w.step && tenue);
            return (
              <Pressable
                key={s.cle}
                onPress={passee ? () => aller(s.etape) : undefined}
                disabled={!passee}
                accessibilityRole="tab"
                aria-selected={actif}
                aria-disabled={!passee && !actif}
                style={{ minHeight: LAYOUT.minTarget, justifyContent: 'center', paddingHorizontal: SP.x3, borderBottomWidth: SP.x1, borderBottomColor: actif ? R.brand : 'transparent' }}
              >
                <Text style={ty(actif ? TY.bodyStrong : TY.body, actif ? R.ink : passee ? R.brand : R.muted)}>{tr(s.cle)}</Text>
              </Pressable>
            );
          })}
        </View>
      }
      pied={pied}
    >
      {w.step === ETAPE.informations && (
        <>
          <Field label={tr('publier.champ_nom')} value={w.name} onChangeText={(v) => d({ t: 'WIZ_SET', patch: { name: v } })} />
          {/* A warning only: the product can still be published; Shop+ leaves it out of the shops. */}
          {looksLikeContactNumber(w.name) && <Notice tone="warning">{tr('publier.nom_numero')}</Notice>}
          {/* COMBINED SLICE — the product code, DERIVED from the name and
              EDITABLE (founder option (a)): the wrapper fills it as he types
              the name and stops the moment he edits it. */}
          <Field label={tr('publier.champ_code')} hint={tr('publier.champ_code_aide')} value={w.code} onChangeText={(v) => d({ t: 'WIZ_SET', patch: { code: v } })} />
          {/* RAYONS-1 (founder order 2026-08-23): one shelf per rayon. The
              rayon is GROUPING only; what publishes is the category string. */}
          <SectionTitle>{tr('publier.champ_categorie')}</SectionTitle>
          {RAYONS.map((r) => (
            <View key={r.titre} style={{ gap: SP.x2 }}>
              <Meta strong>{r.titre}</Meta>
              <ChoixListe>
                {r.categories.map((c) => (
                  <Choix key={c} label={c} actif={w.cat === c} onPress={() => d({ t: 'WIZ_SET', patch: { cat: c } })} />
                ))}
              </ChoixListe>
            </View>
          ))}
          {/* RAYONS-1 — the CATEGORY'S OWN QUESTIONS, free text, composed
              into the ONE canon `variantsNote`. The chosen category is
              restated: the questions change with it. */}
          <Meta strong>{w.cat}</Meta>
          {detailChamps(w.cat).map((c, i) => (
            <Field
              key={`${c.labelKey}-${i}`}
              label={tr(c.labelKey)}
              hint={tr(c.exempleKey)}
              value={w.details[i] ?? ''}
              onChangeText={(v) => d({ t: 'WIZ_SET', patch: { details: detailChamps(w.cat).map((_, j) => (j === i ? v : w.details[j] ?? '')) } })}
            />
          ))}
          {fournisseur !== undefined && (
            <Panel style={{ gap: SP.x2 }}>
              {fournisseur.read.kind === 'liste' ? (
                <>
                  <Text style={ty(TY.denseStrong, R.ink)}>{tr('publier.pour_fournisseur_label')}</Text>
                  <ChoixListe>
                    {fournisseur.chips.map((c) => (
                      <Choix
                        key={c.id === '' ? '(vous)' : c.id}
                        label={c.labelKey !== null ? tr(c.labelKey) : c.nom}
                        actif={chipChoisi(fournisseur.value, fournisseur.sienId) === c.id}
                        onPress={() => fournisseur.onChange(c.id)}
                      />
                    ))}
                  </ChoixListe>
                </>
              ) : (
                <Field label={tr('publier.pour_fournisseur_label')} defaultValue={fournisseur.value} onChangeText={fournisseur.onChange} />
              )}
              <Meta>{tr(pourFournisseurHintKey(fournisseur.read, fournisseur.chips.length - 1, fournisseur.value, fournisseur.sienId))}</Meta>
              {fournisseur.read.kind === 'echec' && <Btn kind="secondary" icon="retry" label={tr('publier.pour_reessayer')} onPress={fournisseur.onRetry} />}
            </Panel>
          )}
        </>
      )}
      {w.step === ETAPE.offre && (
        <>
          {/* F-48: « − » clamps at 0; F-98: an empty box stays empty. */}
          <Compteur
            label={tr('publier.champ_prix')}
            value={w.B === null ? '' : String(w.B)}
            onChangeText={(v) => d({ t: 'WIZ_SET', patch: { B: montantSaisi(v) } })}
            onMinus={() => !disabled.wizB(w) && d({ t: 'WIZ_SET', patch: { B: Math.max(0, (w.B ?? 0) - 500) } })}
            onPlus={() => d({ t: 'WIZ_SET', patch: { B: (w.B ?? 0) + 500 } })}
          />
          <Meta>{tr('publier.champ_prix_aide')}</Meta>
          <Compteur
            label={tr('publier.ligne_commission')}
            value={w.C === null ? '' : String(w.C)}
            onChangeText={(v) => d({ t: 'WIZ_SET', patch: { C: montantSaisi(v) } })}
            onMinus={() => !disabled.wizC(w) && d({ t: 'WIZ_SET', patch: { C: Math.max(0, (w.C ?? 0) - 100) } })}
            onPlus={() => d({ t: 'WIZ_SET', patch: { C: (w.C ?? 0) + 100 } })}
          />
          <Meta>{tr('publier.champ_commission_aide')}</Meta>
          {money.kind === 'refused' ? (
            // The refusal takes the figures' place: B and C with no net would
            // be a half-statement about an offer that cannot exist.
            <Notice tone="warning">{tr(money.reasonKey)}</Notice>
          ) : money.kind === 'vide' ? (
            <Meta>{tr('publier.prix_a_saisir')}</Meta>
          ) : (
            <Panel style={{ gap: SP.x1 }}>
              {/* « − »: what comes off his price. */}
              <Ligne label={tr('publier.champ_prix')} valeur={montant(w.B)} />
              <Ligne label={tr('publier.ligne_commission')} valeur={`−${montant(w.C)}`} />
              {/* The canon's fee, said whenever its rate is not zero. */}
              {money.net.sellerPlatformFeeFcfa !== 0 && <Ligne label={tr('gains.frais_fournisseur')} valeur={`−${formatF(money.net.sellerPlatformFeeFcfa)}`} />}
              <Ligne label={tr('publier.recoit_vente')} valeur={formatF(money.net.sellerNetFcfa)} fort />
            </Panel>
          )}
          <Meta>{tr('fp.cliente_paie_explication')}</Meta>
          {/* F-09: the quantity is typed like the price, and opens empty. */}
          <Compteur
            label={tr('publier.ligne_stock')}
            value={w.stock === null ? '' : String(w.stock)}
            onChangeText={(v) => d({ t: 'WIZ_SET', patch: { stock: montantSaisi(v) } })}
            onMinus={() => w.stock !== null && !disabled.wizStock(w) && d({ t: 'WIZ_SET', patch: { stock: w.stock - 1 } })}
            onPlus={() => d({ t: 'WIZ_SET', patch: { stock: (w.stock ?? 0) + 1 } })}
          />
          {(w.stock === null || w.stock < 1) && <Meta>{tr('publier.err_stock_vide')}</Meta>}
        </>
      )}
      {w.step === ETAPE.medias && (
        <>
          <SectionTitle>{tr('publier.etape_photos')}</SectionTitle>
          {w.photos ? (
            <>
              <Notice tone="success" check>{tr('publier.photos_validees')}</Notice>
              {/* F-47: a wrong photo no longer means starting over — the same
                  Studio, and its back returns here. */}
              <Btn kind="secondary" icon="camera" label={tr('publier.photos_changer')} onPress={() => d({ t: 'OPEN_STUDIO' })} />
            </>
          ) : (
            <Btn icon="camera" label={tr('publier.ouvrir_studio')} onPress={() => d({ t: 'OPEN_STUDIO' })} />
          )}
          {/* VIDEO-PRODUIT-1c (founder order 2026-08-02) — the OPTIONAL clip,
              beside the photos. Three honest states: none yet, ready (no
              number: the stored duration is canon's ceiling), refused (its
              own sentence and the way to try another). */}
          {video !== undefined && (
            <Panel style={{ gap: SP.x3 }}>
              <SectionTitle>{tr('publier.video_titre')}</SectionTitle>
              {video.etat.kind === 'choisie' ? (
                <>
                  <Notice tone="success" check>{tr('publier.video_prete')}</Notice>
                  <Btn kind="secondary" label={tr('publier.video_retirer')} onPress={video.onRetirer} />
                </>
              ) : (
                <>
                  {video.etat.kind === 'refusee' && <Notice tone="warning">{tr(video.etat.key)}</Notice>}
                  <Btn kind="secondary" label={tr('publier.video_ajouter')} onPress={video.onPick} />
                  <Meta>{tr('publier.video_hint')}</Meta>
                </>
              )}
            </Panel>
          )}
        </>
      )}
      {w.step === ETAPE.verification && (
        <>
          {/* EVERYTHING WELL DETAILED (founder device ruling 2026-07-26):
              every value he typed on its own row, grouped by the section
              that holds it, each with its way back (pack F-12). */}
          <SectionTitle>{tr('publier.etape_verifier')}</SectionTitle>
          {groupe(ETAPE.informations, 'publier.section_informations', (
            <>
              <Ligne label={tr('publier.champ_nom')} valeur={w.name.trim() === '' ? '—' : w.name} />
              <Ligne label={tr('publier.champ_code')} valeur={w.code.trim() === '' ? '—' : w.code} />
              <Ligne label={tr('publier.champ_categorie')} valeur={w.cat} />
              {detailChamps(w.cat).map((c, i) => (
                <Ligne key={`${c.labelKey}-${i}`} label={tr(c.labelKey)} valeur={(w.details[i] ?? '').trim() === '' ? '—' : (w.details[i] ?? '').trim()} />
              ))}
              {nomPour !== null && <Ligne label={tr('publier.pour_fournisseur_label')} valeur={nomPour} />}
            </>
          ))}
          {groupe(ETAPE.offre, 'publier.section_offre', (
            <>
              <Ligne label={tr('publier.champ_prix')} valeur={montant(w.B)} />
              <Ligne label={tr('publier.ligne_commission')} valeur={montant(w.C)} />
              {money.kind === 'figure' && money.net.sellerPlatformFeeFcfa !== 0 && <Ligne label={tr('gains.frais_fournisseur')} valeur={formatF(money.net.sellerPlatformFeeFcfa)} />}
              {/* Unreachable with no net — « Continuer » waits on « Offre » —
                  but the type makes the case explicit. */}
              {money.kind === 'figure' ? (
                <Ligne label={tr('publier.recoit_vente')} valeur={formatF(money.net.sellerNetFcfa)} fort />
              ) : (
                <Notice tone="warning">{tr(money.kind === 'refused' ? money.reasonKey : 'publier.prix_a_saisir')}</Notice>
              )}
              <Ligne label={tr('publier.ligne_stock')} valeur={w.stock === null ? '—' : `${w.stock}`} />
            </>
          ))}
          {/* ALL THREE PHOTOGRAPHS (founder device ruling 2026-07-26) — the
              SHIPPED bytes, each with its role chosen here; « Modifier »
              reopens « Médias » (the Studio, the clip). */}
          {enTete(ETAPE.medias, 'publier.section_medias')}
          {photos !== undefined && photos.length > 0 && <CartePhotos photos={photos} photosHint={photosHint} setViewing={setViewing} />}
          {video?.etat.kind === 'choisie' && <Notice tone="success" check>{tr('publier.video_prete')}</Notice>}
          <Panel style={{ gap: SP.x3 }}>
            <SectionTitle>{tr('publier.apercu')}</SectionTitle>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x3 }}>
              {heroUri !== undefined ? (
                <Image source={{ uri: heroUri }} style={{ width: SP.x16, height: SP.x16, borderRadius: RAD.control }} resizeMode="cover" />
              ) : (
                <View style={{ width: SP.x16, height: SP.x16, borderRadius: RAD.control, backgroundColor: R.canvas, borderWidth: 1, borderColor: R.border }} />
              )}
              <View style={{ flex: 1, minWidth: 0, gap: SP.x1 }}>
                <Text style={ty(TY.bodyStrong, R.ink)}>{w.name.trim() === '' ? '—' : w.name}</Text>
                <Meta>{w.cat}</Meta>
                <Meta strong color={R.brand}>{tr('publier.commission_montant').replace('{montant}', montant(w.C))}</Meta>
              </View>
            </View>
          </Panel>
          {/* F-46: authoring self-approves, so no moderation note — HIS
              confirmation, pressed before « Publier ». */}
          {photosConfirmees !== undefined && <CochePhotos photosConfirmees={photosConfirmees} />}
        </>
      )}
    </PageRetour>
  );
}
