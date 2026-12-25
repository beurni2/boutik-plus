/**
 * WO-FP-PIXEL §5 — the skeleton (S01), Produits (S03/S04) and the real offer's
 * fiche. Composition only; every style from styles.ts.
 *
 * LISTER-VRAI-1 (founder 2026-09-30, « make room »): the demo Accueil,
 * Commandes, Fiche produit and Détail commande are gone — the console's real
 * home and real paid-order book replaced them and nothing routed to them.
 */
import { useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Field, Ligne, Meta, Notice, PageHead, Panel } from '../ui/r2/kit';
import { formatF } from './money';
import type { A } from './machine';
import type { SupplierOfferRow } from '../supply/service';
import { t as tr } from '../i18n';
import { FicheVideo } from './fiche-video';
import { dateCourte, fenetreVente, finApresProlonger, galleryPhotos, lireQuantite, phraseCachee, photoSlot, stockEtat, type GalleryPhoto, type HiddenReason } from '../supply/produits-view';
import { PhotoViewer, SkeletonBoot } from './components';
import { PageRetour } from './formulaire-r2';
import { cadreDePage } from '../ui/haut-de-page';

type D = (a: A) => void;

// ── S01 ───────────────────────────────────────────────────────────────────────
export const S01 = SkeletonBoot;

// ── S03/S04 Produits ──────────────────────────────────────────────────────────
/**
 * PRODUITS — REAL OFFERS ONLY (founder rulings 2026-07-25).
 *
 * IT NO LONGER READS `st.products` / `st.porder`. Those held the demo board's
 * fixture (deleted, LISTER-VRAI-1) and this screen has NO BINDING to them — option (b),
 * and it is what makes a mock unable to reach a row. The rows are handed down
 * by `SProduitsReal`, which owns the read.
 *
 * WHAT THE ROW LEAVES OUT, and why — every one had NO REAL SOURCE:
 *   · `glyph` / `bg` — demo decoration. A decorative glyph sitting where
 *     evidence belongs is the same lie as a fake count, so a photograph-less
 *     offer says « Sans photo » instead.
 *   · `paused` — `catalog-service/src/moderation.ts` records the field as
 *     "deliberately NOT modelled". A pause control would change nothing on the
 *     wire: a dead switch that lies.
 *   · `mod` — `moderationState` exists but authoring self-approves, so the badge
 *     would always be absent. It returns when moderation is real.
 * The variants line renders `variantsNote` VERBATIM — his typed words, never
 * reformatted into the board's « S · M · L » style.
 *
 * BOUTIK-R2 phase 2b (pack F-06): one ROW per product, in the pack's reading
 * order — photo, name, supplier, category, base price and commission, stock,
 * then whether Shop+ shows it. The big photo and the clip live on the
 * product's own page, one tap away.
 */
/** Accent and case fold for the search — the NFD discipline `quartiers-ouagadougou.ts` uses. */
const plier = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function S03Produits({ rows, mediaBase, d, header, onOpen, filtre, attribution, recherche, montres, onVoirSuite }: {
  rows: readonly SupplierOfferRow[];
  mediaBase: string | null;
  d: D;
  header?: boolean;
  /** Opens the offer's fiche (founder device ruling 2026-07-26). */
  onOpen?: ((r: SupplierOfferRow) => void) | undefined;
  /** PRODUITS-PAR-FOURNISSEUR — the supplier choice row, composed by the wrapper
   *  (it owns the roster and the ops key). Absent ⇒ nothing renders. */
  filtre?: React.ReactNode;
  /**
   * WHOSE product each row is, positionally aligned with `rows`. Present ONLY
   * when more than one supplier is on screen (`montreAttribution`) — a label
   * repeating the same id on every row of a single-supplier list teaches
   * nothing. Absent ⇒ no line, exactly as before.
   */
  attribution?: readonly string[];
  /**
   * AUDIT A1 (F-07) — the search text: only the rows whose name holds it are
   * listed. The rows carry no product code, so only the name can match. The
   * « en ligne » count stays the whole list's: a search hides rows, it does
   * not take them off sale.
   */
  recherche?: string;
  /**
   * CROISSANCE-2 — how many of the listed rows are drawn. His inventory can be
   * 1 000 products, and drawing them all at once freezes a modest phone; the
   * rest is one « Voir la suite » away.
   */
  montres: number;
  onVoirSuite: () => void;
}) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  const live = rows.filter((r) => r.hiddenReason === undefined).length;
  const cherche = plier((recherche ?? '').trim());
  const visibles = rows.map((r, i) => ({ r, i })).filter(({ r }) => cherche === '' || plier(r.name).includes(cherche));
  const body = (
    <View style={{ gap: SP.x3 }}>
      {visibles.length === 0 && rows.length > 0 ? <Meta>{tr('produits.recherche_vide')}</Meta> : null}
      {visibles.slice(0, montres).map(({ r, i }) => (
        <RangeeProduit
          key={r.offerId}
          row={r}
          mediaBase={mediaBase}
          fournisseur={attribution?.[i]}
          {...(onOpen === undefined ? {} : { onPress: () => onOpen(r) })}
        />
      ))}
      {visibles.length > montres && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={tr('listes.voir_suite')} kind="secondary" onPress={onVoirSuite} />
        </View>
      )}
    </View>
  );
  if (header !== true) return body;
  return (
    <ScrollView ref={cadreDePage} style={{ flex: 1 }} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, gap: SP.x4 }} showsVerticalScrollIndicator={false}>
      {/* F-46 family: « photos sans prix incrusté » was a claim nothing checked. */}
      <PageHead title={tr('nav.tab_produits')} sub={tr('produits.en_ligne_n').replace('{n}', String(live))} wide={large} />
      {filtre}
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label={tr('produits.lister')} icon="plus" onPress={() => d({ t: 'OPEN_WIZ' })} />
      </View>
      {body}
    </ScrollView>
  );
}

/** The row's photo, at the pack's list size (docs/03: thumbnails 56 or 64). */
const VIGNETTE = SP.x16;

/**
 * ONE REAL OFFER, as a row (PRODUITS-READ-1, redrawn for pack F-06).
 *
 * THE PHOTOGRAPH: `assetRefs[0]` is the heroSquare by construction (wire order,
 * master excluded), decided by `photoSlot` — a photograph, an honest absence,
 * or « we cannot fetch it ». A ref that 404s lands on the SAME designed state
 * as one we cannot fetch at all: « Photo indisponible », never « Sans photo »,
 * because he DID upload one.
 *
 * THE CLIP (VIDEO-PARTOUT, founder 2026-08-03: he must see at a glance which
 * products carry one): a « Vidéo » tag, read through the SAME media base as
 * the photograph — no base, no tag, exactly as no base gives no clip address.
 */
function RangeeProduit({ row, mediaBase, fournisseur, onPress }: {
  row: SupplierOfferRow;
  mediaBase: string | null;
  fournisseur?: string | undefined;
  onPress?: (() => void) | undefined;
}) {
  const [broken, setBroken] = useState(false);
  const photo = photoSlot(row.assetRefs, mediaBase);
  const aUneVideo = !(row.videoRef === undefined || row.videoRef === '' || mediaBase === null);
  // Present ⇒ Shop+ is not showing this offer, and this is the sentence for why.
  const cachee = row.hiddenReason === undefined ? undefined : phraseEnClair(phraseCachee({ ...row, hiddenReason: row.hiddenReason as HiddenReason }, Date.now()));
  const peuDeStock = row.available <= 4;
  const contenu = (
    <>
      {photo.kind === 'photo' && !broken ? (
        <Image
          source={{ uri: photo.uri }}
          style={{ width: VIGNETTE, height: VIGNETTE, borderRadius: RAD.control, backgroundColor: R.canvas }}
          // The WHOLE product, never cropped (pack doc 03: list thumbnails
          // « contain »; founder 2026-07-27: « the frame is not making the
          // product show entirely »), on the canvas when the shape differs.
          resizeMode="contain"
          onError={() => setBroken(true)}
        />
      ) : (
        <View style={{ width: VIGNETTE, height: VIGNETTE, borderRadius: RAD.control, borderWidth: 1, borderColor: R.border, backgroundColor: R.canvas, alignItems: 'center', justifyContent: 'center', padding: SP.x1 }}>
          <Text style={[ty(TY.meta, R.muted), { textAlign: 'center' }]} numberOfLines={3}>
            {tr(photo.kind === 'photo' ? 'produits.photo_non_configure' : photo.message)}
          </Text>
        </View>
      )}
      <View style={{ flex: 1, gap: SP.x1 }}>
        <Text style={ty(TY.bodyStrong, R.ink)} numberOfLines={2}>{row.name}</Text>
        {fournisseur !== undefined && <Meta strong>{fournisseur}</Meta>}
        <Meta>{row.variantsNote === undefined ? row.category : `${row.category} · ${row.variantsNote}`}</Meta>
        <Text style={ty(TY.denseStrong, R.ink)}>
          {`${formatF(row.basePrice)} · ${tr('publier.ligne_commission')} ${formatF(row.resellerCommission)}`}
        </Text>
        <Text style={ty(peuDeStock ? TY.metaStrong : TY.meta, peuDeStock ? R.warningText : R.muted)} numberOfLines={1}>
          {tr('produits.stock_n').replace('{n}', String(row.available))}
        </Text>
        {(cachee === undefined || aUneVideo) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
            {cachee === undefined && <Chip tone="success" label={tr('produits.tag_en_ligne')} />}
            {aUneVideo && <Chip tone="neutral" label={tr('produits.tag_video')} />}
          </View>
        )}
        {cachee !== undefined && <Text style={ty(TY.dense, R.warningText)}>{cachee}</Text>}
      </View>
    </>
  );
  const cadre = { flexDirection: 'row' as const, gap: SP.x3, alignItems: 'flex-start' as const };
  if (onPress === undefined) return <Panel style={cadre}>{contenu}</Panel>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      {({ pressed }) => <Panel style={[cadre, pressed ? { backgroundColor: R.brandSoft } : null]}>{contenu}</Panel>}
    </Pressable>
  );
}

/**
 * THE FICHE OF A REAL OFFER (founder device ruling 2026-07-26: « tap each
 * product to see all the photo of the product and the details »).
 *
 * READS THE ROW HE TAPPED, nothing else — no service call, no machine state:
 * the list already holds every field the supplier list serves, so the fiche
 * cannot disagree with the row that opened it. Photographs are the SHIPPED
 * refs in wire order, labelled by position (`galleryPhotos`, pure); tapping one
 * opens the full-screen viewer. A hidden offer states the ladder's own reason
 * here too — same sentence as the row, same source.
 *
 * BOUTIK-R2 phase 2b (pack F-08): the page one step down from Produits, with
 * « Retour », the photos, the facts, then each act under its own name.
 */
/** The photo column's cap, shared by the fiche gallery AND its clip
 * (`fiche-video.web.tsx`). Ruled upward twice by the founder's eye
 * (2026-07-27): 430 « too small » → 560 → « a little more bigger again » →
 * 680. One word changes it. */
const PHOTO_COLUMN_MAX = 680;

/** A catalog sentence with its date filled in (STOCK-VRAI-1 — the sale window). */
const phraseEnClair = (p: { readonly key: string; readonly date: string }): string => tr(p.key).replace('{date}', p.date);

/** STOCK-VRAI-1 (F-03) — what the count act answered: the counter it set, and the
 *  two numbers behind it (`null` when the service did not say). */
export interface StockConfirme {
  readonly available: number;
  readonly compte: number | null;
  readonly enAttente: number | null;
}

/** REPONSE-PERDUE — the act's answer was lost on the way back and the console
 *  read the product again: done, unchanged, or that read failed too and
 *  nobody can say. */
export interface Relu {
  readonly relu: 'passe' | 'rien' | 'inconnu';
}

export function SOffreFiche({ row, mediaBase, onBack, onDelete, suppressionSansClePhotos, onConfirmStock, onAttente, onProlonger, onAjouterPhotos, relit }: {
  row: SupplierOfferRow;
  mediaBase: string | null;
  onBack: () => void;
  /** OFFER-DELETE-1 (founder 2026-07-27). Resolves true when the offer is gone
   * (the parent closes this fiche); false surfaces the designed failure here.
   * Absent (service unconfigured) ⇒ no delete UI at all. A lost answer is read
   * again (REPONSE-PERDUE): gone closes the fiche like an answer; otherwise
   * `relu` says what that read found. */
  onDelete?: (() => Promise<boolean | 'reservee' | 'ouverte' | { readonly relu: 'rien' | 'inconnu' }>) | undefined;
  /** CLE-FONDATEUR-1 — the delete is not offered because this product has photos
   * and the photo key is not on this device: the fiche SAYS so where the
   * delete would be, instead of a silently missing action. */
  suppressionSansClePhotos?: boolean | undefined;
  /** STOCK-JOURNAL-1 (B5.2) — « Confirmer le stock »: the count he typed.
   * Resolves true when the service journaled it (the parent re-reads and this
   * fiche's row refreshes); false surfaces the designed failure here, with the
   * act still reachable. Absent (no ops key on this device) ⇒ the state line
   * only — the act is the founder's, never a supplier's (LISTER-POUR). */
  onConfirmStock?: ((available: number) => Promise<StockConfirme | false | Relu>) | undefined;
  /** STOCK-VRAI-1 (F-03) — the sold parcels still waiting for the rider, read
   *  when he opens the count so the question can name them; `null` when the
   *  read failed (the count still subtracts them on the server). */
  onAttente?: (() => Promise<number | null>) | undefined;
  /** STOCK-VRAI-1 (F-12) — « Prolonger d'un an ». Resolves to the server's new
   *  end date when it extended (the parent also re-reads); false shows the
   *  designed failure with the act still reachable. HIS act alone. */
  onProlonger?: (() => Promise<string | false | Relu>) | undefined;
  /** A product with NO photo is not on sale: this opens the Studio for it.
   *  Absent (offer or media service not wired) ⇒ no button, like the delete. */
  onAjouterPhotos?: (() => void) | undefined;
  /** REPONSE-PERDUE — the act whose answer was lost, while the console reads
   *  this product again: said in place of the act until that read lands. */
  relit?: 'suppression' | 'stock' | 'prolongation' | null | undefined;
}) {
  const [viewing, setViewing] = useState<GalleryPhoto | null>(null);
  // The delete walk: idle → confirm (the warning states what happens, in
  // words) → pending → failed (retryable). NEVER a one-tap destruction.
  const [del, setDel] = useState<'idle' | 'confirm' | 'pending' | 'failed' | 'reservee' | 'ouverte' | 'rien' | 'inconnu'>('idle');
  // ONE TAP, ONE SEND (pack C15 « double tap submits once »): each state guard
  // below reads the last render, so two taps in one frame would both pass it;
  // these are set at once, and each button is disabled while its send runs.
  const enVol = useRef({ del: false, stock: false, prolonger: false });
  const runDelete = async () => {
    if (onDelete === undefined || del === 'pending') return;
    if (enVol.current.del) return;
    enVol.current.del = true;
    setDel('pending');
    const gone = await onDelete().finally(() => { enVol.current.del = false; });
    if (gone === 'reservee') setDel('reservee');
    else if (gone === 'ouverte') setDel('ouverte');
    else if (typeof gone === 'object') setDel(gone.relu);
    else if (!gone) setDel('failed');
    // on success the parent unmounts this fiche — no state to set here.
  };
  // The confirm walk: idle → saisie (he TYPES the count — the challenge
  // capture, never a one-tap « c'est bon ») → pending → failed (retryable) or
  // back to idle on success, where the refreshed row says the new date.
  const [stock, setStock] = useState<'idle' | 'saisie' | 'pending' | 'failed' | 'passe' | 'rien' | 'inconnu'>('idle');
  const [saisie, setSaisie] = useState('');
  const [saisieInvalide, setSaisieInvalide] = useState(false);
  /** STOCK-VRAI-1 (F-03) — the parcels waiting for the rider, as read when he opened the count. */
  const [attente, setAttente] = useState<number | null>(null);
  const [resultat, setResultat] = useState<StockConfirme | null>(null);
  const ouvrirSaisie = () => {
    setSaisieInvalide(false);
    setResultat(null);
    setAttente(null);
    setStock('saisie');
    if (onAttente !== undefined) void onAttente().then(setAttente);
  };
  const runConfirm = async () => {
    if (onConfirmStock === undefined || stock === 'pending') return;
    const n = lireQuantite(saisie);
    if (n === null) {
      setSaisieInvalide(true);
      return;
    }
    if (enVol.current.stock) return;
    enVol.current.stock = true;
    setSaisieInvalide(false);
    setStock('pending');
    const res = await onConfirmStock(n).finally(() => { enVol.current.stock = false; });
    if (res === false) {
      setStock('failed');
      return;
    }
    if ('relu' in res) {
      // Done: his count is written, the field is spent. Otherwise it stays typed.
      if (res.relu === 'passe') setSaisie('');
      setStock(res.relu);
      return;
    }
    setStock('idle');
    setSaisie('');
    setResultat(res);
  };
  // STOCK-VRAI-1 (F-12) — « Prolonger d'un an »: idle → pending → failed (retryable)
  // or back to idle, saying the end the SERVER answered (verifier MAJOR: a row
  // not yet re-read still said « finie » and invited a second year).
  const [prolonger, setProlonger] = useState<'idle' | 'pending' | 'failed' | 'passe' | 'rien' | 'inconnu'>('idle');
  const [prolongeJusqu, setProlongeJusqu] = useState<string | null>(null);
  // AUDIT A1 (F-17) — a year is added for real: the first tap asks, the second sends.
  const [questionProlonger, setQuestionProlonger] = useState(false);
  const finProlongee = questionProlonger ? finApresProlonger(row.expiry, Date.now()) : null;
  const runProlonger = async () => {
    if (onProlonger === undefined || prolonger === 'pending') return;
    if (enVol.current.prolonger) return;
    enVol.current.prolonger = true;
    setProlonger('pending');
    setProlongeJusqu(null);
    const fin = await onProlonger().finally(() => { enVol.current.prolonger = false; });
    if (fin === false) {
      setProlonger('failed');
      return;
    }
    if (typeof fin === 'object') {
      setProlonger(fin.relu);
      return;
    }
    setProlongeJusqu(fin);
    setProlonger('idle');
  };
  /** The renewal answered a later end than this row knows: the row is stale. */
  const rangeeEnRetard = prolongeJusqu !== null && !(Date.parse(row.expiry ?? '') >= Date.parse(prolongeJusqu));
  const fenetre = fenetreVente(row, Date.now());
  const etat = stockEtat(row);
  const photos = galleryPhotos(row.assetRefs, mediaBase);
  // VIDEO-PARTOUT — his clip, on his own product page (founder order
  // 2026-08-03). Absolutized through the SAME media base as the photographs.
  // F-52: no media base, no clip address — never « null/… ».
  const clipUri = row.videoRef === undefined || row.videoRef === '' || mediaBase === null ? undefined : `${mediaBase}/${row.videoRef}`;
  // F-52: photographs he HAS but this build cannot fetch are « indisponible »,
  // never « Sans photo » — the tile's own decision (`photoSlot`), reused.
  const sansGalerie = photoSlot(row.assetRefs, mediaBase);
  // The page's one principal act (pack F-08 « Confirmer le stock »), unless
  // the product has no photo: then it is not on sale, and the Studio comes first.
  const studioIci = photos.length === 0 && sansGalerie.kind === 'none' && onAjouterPhotos !== undefined;
  return (
    <PageRetour titre={row.name} onRetour={onBack}>
      {row.hiddenReason !== undefined && !(rangeeEnRetard && row.hiddenReason === 'offer_not_effective') && (
        <Notice tone="warning">{phraseEnClair(phraseCachee({ ...row, hiddenReason: row.hiddenReason as HiddenReason }, Date.now()))}</Notice>
      )}
      <FicheVideo src={clipUri} poster={photos[0]?.uri} />
      {photos.length === 0 ? (
        <View style={{ gap: SP.x3 }}>
          <Text style={ty(TY.body, R.muted)}>
            {tr(sansGalerie.kind === 'unavailable' ? sansGalerie.message : 'produits.sans_photo')}
          </Text>
          {/* Only a TRUE absence offers the Studio: photographs he has but this
              build cannot fetch are not missing, and adding a second set would
              be refused by the attach anyway. */}
          {studioIci && onAjouterPhotos !== undefined && (
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn label={tr('publier.ouvrir_studio')} icon="camera" onPress={onAjouterPhotos} />
            </View>
          )}
        </View>
      ) : (
        photos.map((ph) => (
          <Pressable key={ph.uri} onPress={() => setViewing(ph)} accessibilityRole="button" style={{ gap: SP.x1 }}>
            {/* THE PHOTO CAP (founder rulings 2026-07-27): the app stays full
                width and the PHOTO alone is capped, centred, at a size above
                the 430 he judged too small. On a phone the cap is inert — the
                screen is narrower than it. */}
            <Image
              source={{ uri: ph.uri }}
              style={{ width: '100%', maxWidth: PHOTO_COLUMN_MAX, alignSelf: 'center', aspectRatio: 1, borderRadius: RAD.card }}
              resizeMode="cover"
            />
            <Text style={[ty(TY.meta, R.muted), { textAlign: 'center' }]}>{ph.label}</Text>
          </Pressable>
        ))
      )}
      <Panel>
        <Ligne label={tr('publier.champ_categorie')} valeur={row.category} />
        <Ligne label={tr('publier.variantes_generique')} valeur={row.variantsNote ?? '—'} />
        <Ligne label={tr('publier.ligne_stock')} valeur={`${row.available}`} />
        <Ligne label={tr('publier.champ_prix')} valeur={formatF(row.basePrice)} />
        <Ligne label={tr('publier.ligne_commission')} valeur={formatF(row.resellerCommission)} />
        <View style={{ marginTop: SP.x2, gap: SP.x1 }}>
          {/* STOCK-JOURNAL-1 — when the count was last vouched for. A pre-slice
              offer says « jamais confirmé » honestly; it is shown, not frozen. */}
          <Meta>{etat.kind === 'jamais' ? tr(etat.message) : `${tr(etat.message)} ${etat.date}`}</Meta>
          {/* STOCK-VRAI-1 (F-12) — the end of its year, said while it is live. */}
          {fenetre?.kind === 'en_ligne' && (
            <Meta>{tr('produits.en_ligne_jusqu').replace('{date}', fenetre.date)}</Meta>
          )}
        </View>
      </Panel>
      {/* STOCK-JOURNAL-1 — « Confirmer le stock », the challenge capture: he
          types what he has, the service journals it and restarts the clock.
          A failed send keeps the act reachable — never a dead end. */}
      {onConfirmStock !== undefined && (
        <View style={{ gap: SP.x3 }}>
          {/* The WAY BACK is said only where the act exists (verifier MAJOR):
              a supplier reads the cause above and no instruction he cannot
              follow — the button is the founder's, so is this sentence. */}
          {etat.kind === 'gele' && stock !== 'pending' && (
            <Text style={ty(TY.dense, R.ink)}>{tr('produits.stock_gele_action')}</Text>
          )}
          {stock === 'failed' && <Notice tone="warning">{tr('produits.stock_echec')}</Notice>}
          {stock === 'passe' && <Notice tone="success" check>{tr('reponse.passe')}</Notice>}
          {(stock === 'rien' || stock === 'inconnu') && <Notice tone="warning">{tr(stock === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Notice>}
          {/* STOCK-VRAI-1 (F-03) — what the count did with the parcels waiting
              for the rider, said once after it, in his numbers. */}
          {stock === 'idle' && resultat !== null && resultat.compte !== null && resultat.enAttente !== null && resultat.enAttente > 0 && (
            <Text style={ty(TY.dense, R.ink)}>
              {tr(resultat.enAttente === 1 ? 'produits.stock_resultat_un' : 'produits.stock_resultat_n')
                .replace('{compte}', String(resultat.compte))
                .replace('{n}', String(resultat.enAttente))
                .replace('{available}', String(resultat.available))}
            </Text>
          )}
          {/* Verifier MINOR (STOCK-VRAI-1): fewer in hand than parcels already
              paid floors the counter at 0 — and the paid parcels with no item
              are said, with the road that exists for them. */}
          {stock === 'idle' && resultat !== null && resultat.compte !== null && resultat.enAttente !== null && resultat.compte < resultat.enAttente && (
            <Notice tone="warning">
              {resultat.enAttente - resultat.compte === 1
                ? tr('produits.stock_manque_un')
                : tr('produits.stock_manque_n').replace('{m}', String(resultat.enAttente - resultat.compte))}
            </Notice>
          )}
          {stock === 'idle' || stock === 'failed' || stock === 'passe' || stock === 'rien' || stock === 'inconnu' ? (
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn label={tr('produits.stock_confirmer')} kind={studioIci ? 'secondary' : 'primary'} onPress={ouvrirSaisie} />
            </View>
          ) : relit === 'stock' ? (
            <Notice tone="info">{tr('reponse.relecture')}</Notice>
          ) : (
            <Panel style={{ gap: SP.x3 }}>
              {/* STOCK-VRAI-1 (F-03) — the parcels already sold are on his
                  shelf; the question says to count them, and takes them off. */}
              {attente !== null && (
                <Text style={ty(TY.dense, R.ink)}>
                  {attente === 0
                    ? tr('produits.stock_attente_zero')
                    : tr(attente === 1 ? 'produits.stock_attente_un' : 'produits.stock_attente_n').replace('{n}', String(attente))}
                </Text>
              )}
              {/* No placeholder: a challenge that displays its own answer is a
                  soft challenge (verifier note). The facts above say the
                  current count; the field asks what he actually has. */}
              <Field label={tr('produits.stock_combien')} value={saisie} onChangeText={setSaisie} chiffres />
              {saisieInvalide && <Notice tone="warning">{tr('produits.stock_invalide')}</Notice>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x3 }}>
                <Btn
                  label={tr(stock === 'pending' ? 'produits.stock_envoi' : 'produits.stock_envoyer')}
                  kind={studioIci ? 'secondary' : 'primary'}
                  disabled={stock === 'pending'}
                  onPress={() => { void runConfirm(); }}
                />
                {stock !== 'pending' && (
                  <Btn label={tr('produits.stock_annuler')} kind="quiet" onPress={() => { setSaisieInvalide(false); setStock('idle'); }} />
                )}
              </View>
            </Panel>
          )}
        </View>
      )}
      {/* STOCK-VRAI-1 (F-12) — « Prolonger d'un an », his key alone. Where the
          year is over, the way back is said beside the act that takes it. */}
      {onProlonger !== undefined && (
        <View style={{ gap: SP.x3 }}>
          {fenetre?.kind === 'finie' && prolonger !== 'pending' && !rangeeEnRetard && (
            <Text style={ty(TY.dense, R.ink)}>{tr('produits.prolonger_action')}</Text>
          )}
          {prolonger === 'idle' && prolongeJusqu !== null && (
            <Notice tone="success" check>{tr('produits.prolonger_fait').replace('{date}', dateCourte(prolongeJusqu))}</Notice>
          )}
          {prolonger === 'failed' && <Notice tone="warning">{tr('produits.prolonger_echec')}</Notice>}
          {prolonger === 'passe' && <Notice tone="success" check>{tr('reponse.passe')}</Notice>}
          {(prolonger === 'rien' || prolonger === 'inconnu') && <Notice tone="warning">{tr(prolonger === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Notice>}
          {questionProlonger && prolonger !== 'pending' ? (
            <Panel style={{ gap: SP.x3 }}>
              <Text style={ty(TY.denseStrong, R.ink)}>{tr('produits.prolonger_question')}</Text>
              {/* The current end only while it is still ahead; then the end a « Oui » would give. */}
              {row.expiry !== undefined && Date.parse(row.expiry) > Date.now() && (
                <Meta>{tr('produits.prolonger_actuelle').replace('{date}', dateCourte(row.expiry))}</Meta>
              )}
              {finProlongee !== null && <Meta>{tr('produits.prolonger_nouvelle').replace('{date}', dateCourte(finProlongee))}</Meta>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x3 }}>
                {/* The send is the same as before; `enVol` makes a double tap one send. */}
                <Btn
                  label={tr('produits.prolonger_oui')}
                  kind="secondary"
                  onPress={() => { setQuestionProlonger(false); void runProlonger(); }}
                />
                <Btn label={tr('produits.prolonger_non')} kind="quiet" onPress={() => setQuestionProlonger(false)} />
              </View>
            </Panel>
          ) : relit === 'prolongation' ? (
            <Notice tone="info">{tr('reponse.relecture')}</Notice>
          ) : (
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn
                label={tr(prolonger === 'pending' ? 'produits.prolonger_envoi' : 'produits.prolonger')}
                kind="secondary"
                disabled={prolonger === 'pending'}
                onPress={() => setQuestionProlonger(true)}
              />
            </View>
          )}
        </View>
      )}
      {/* OFFER-DELETE-1 — the refusal path as dignified as the purchase path:
          the action whispers below the facts, the warning says exactly what
          happens and where, and confirming takes a second deliberate tap. */}
      {onDelete !== undefined && (
        <View style={{ gap: SP.x3, marginTop: SP.x2 }}>
          {del === 'failed' && <Notice tone="warning">{tr('produits.supprimer_echec')}</Notice>}
          {del === 'reservee' && <Notice tone="info">{tr('produits.supprimer_reservee')}</Notice>}
          {del === 'ouverte' && <Notice tone="info">{tr('produits.supprimer_commande_ouverte')}</Notice>}
          {(del === 'rien' || del === 'inconnu') && <Notice tone="warning">{tr(del === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Notice>}
          {del === 'idle' || del === 'failed' || del === 'reservee' || del === 'ouverte' || del === 'rien' || del === 'inconnu' ? (
            <Btn label={tr('produits.supprimer')} kind="quiet" onPress={() => setDel('confirm')} />
          ) : relit === 'suppression' ? (
            <Notice tone="info">{tr('reponse.relecture')}</Notice>
          ) : (
            <Panel style={{ gap: SP.x3 }}>
              <Notice tone="warning">{tr('produits.supprimer_avert')}</Notice>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x3 }}>
                {del !== 'pending' && (
                  <Btn label={tr('produits.supprimer_non')} kind="secondary" onPress={() => setDel('idle')} />
                )}
                <Btn
                  label={tr(del === 'pending' ? 'produits.supprimer_encours' : 'produits.supprimer_oui')}
                  kind="danger"
                  disabled={del === 'pending'}
                  onPress={() => { void runDelete(); }}
                />
              </View>
            </Panel>
          )}
        </View>
      )}
      {onDelete === undefined && suppressionSansClePhotos === true && (
        <Meta>{tr('produits.supprimer_cle_photos')}</Meta>
      )}
      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
    </PageRetour>
  );
}
