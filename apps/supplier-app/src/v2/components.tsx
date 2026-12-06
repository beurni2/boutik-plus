/**
 * WO-FP-PIXEL §2 — the C01–C48 RENDERERS: thin TSX over the style DATA in
 * src/ui/v2/styles.ts (the value-gate's single source). No styling decisions
 * live here — only composition. Textures/gradients per §1.5 via react-native-svg
 * (the RN mapping §1.8). Motion (§7) is wired in a later slice — value match
 * first (founder order 2026-07-17).
 */
import { useState, type ReactNode } from 'react';
import { FicheVideo } from './fiche-video';
import { Image, Modal, Pressable, Text, TextInput, View, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Line, Path, Rect, Stop, Circle } from 'react-native-svg';
import { P, TILE_GRADIENT } from '../ui/v2/palette';
import { GEO, GLYPH_SHADOW, PRESSED, TEXTURE } from '../ui/v2/tokens';
import {
  C03, C04, C05, C08, C09, C11, C12, C13, C15, C16, C17, C19, C21,
  C26, C27, C30, C32, C33, C34, C37, C43,
  C47, C48, C49, TNUM, role,
} from '../ui/v2/styles';
import { t as tr } from '../i18n';
import { useCouche } from '../ui/retour-web';
import type { PhotoSlot } from '../supply/produits-view';
import { C02StripeTissee } from '../ui/v2/components/C02StripeTissee';
import { C07BtnPrimary } from '../ui/v2/components/C07BtnPrimary';

export { C02StripeTissee, C07BtnPrimary };

const press = (scale: number, base: StyleProp<ViewStyle>) =>
  ({ pressed }: { pressed: boolean }) => [base, pressed && { transform: [{ scale }] }];

// ── C42 IconSet ───────────────────────────────────────────────────────────────
export type IconName = 'check' | 'plus' | 'chevronLeft' | 'camera' | 'retry' | 'alertTriangle' | 'tab.home' | 'tab.tag' | 'tab.box' | 'tab.franc';
export function Icon({ name, size, stroke, strokeWidth = 1.9 }: { name: IconName; size: number; stroke: string; strokeWidth?: number }) {
  const p = { fill: 'none' as const, stroke, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'check' && <Path d="M5 12.5l4.5 4.5L19 7.5" {...p} />}
      {name === 'plus' && (<><Path d="M12 5v14" {...p} /><Path d="M5 12h14" {...p} /></>)}
      {name === 'chevronLeft' && <Path d="M14.5 6l-6 6 6 6" {...p} />}
      {name === 'camera' && (<><Path d="M4 8h3l2-2.5h6L17 8h3v11H4V8z" {...p} /><Circle cx={12} cy={13} r={3.2} {...p} /></>)}
      {name === 'retry' && (<><Path d="M4 10a8 8 0 1 1 2 5.3" {...p} /><Path d="M4 5.5V10h4.5" {...p} /></>)}
      {name === 'alertTriangle' && (<><Path d="M12 4L21 19.5H3L12 4z" {...p} /><Path d="M12 10v4" {...p} /><Circle cx={12} cy={16.8} r={1.2} fill={stroke} stroke="none" /></>)}
      {name === 'tab.home' && (<><Path d="M4 11l8-7 8 7" {...p} /><Path d="M6 9.5V20h12V9.5" {...p} /><Path d="M10 20v-6h4v6" {...p} /></>)}
      {name === 'tab.tag' && (<><Path d="M4 4h6.8l9.2 9.2-6.8 6.8L4 10.8V4z" {...p} /><Circle cx={8.6} cy={8.6} r={1.5} {...p} /></>)}
      {name === 'tab.box' && (<><Path d="M12 3l7.5 4.2v9.6L12 21l-7.5-4.2V7.2L12 3z" {...p} /><Path d="M4.5 7.2L12 11.5l7.5-4.3" {...p} /><Path d="M12 11.5V21" {...p} /></>)}
      {name === 'tab.franc' && (<><Circle cx={12} cy={12} r={8.5} {...p} /><Path d="M10 16V8.5h4.5" {...p} /><Path d="M10 12.2h3.5" {...p} /></>)}
    </Svg>
  );
}

// ── §1.5 weave texture (SVG diagonal stripes, exact periods) ─────────────────
export function Weave({ on, a, b, opacity = 1 }: { on: string; a: number; b: number; opacity?: number }) {
  // 135° repeating stripes: draw diagonal lines across a generous span
  const span = 600;
  const lines = [];
  for (let i = -span; i < span * 2; i += a + (b - a)) {
    lines.push(<Line key={i} x1={i} y1={-20} x2={i - span} y2={span - 20} stroke={on} strokeWidth={a} opacity={opacity} />);
  }
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      {lines}
    </Svg>
  );
}

/** C21 IconTile — product gradient (140deg) + weave S/M + centred glyph. */
export function IconTile({
  bg, glyph, size, height, radius, glyphSize, weave = 'S', style,
}: {
  bg: readonly [string, string];
  glyph: string;
  size?: number;
  height?: number;
  radius: number;
  glyphSize: number;
  weave?: 'S' | 'M';
  style?: StyleProp<ViewStyle>;
}) {
  const tex = weave === 'S' ? TEXTURE.weaveS : TEXTURE.weaveM;
  const sh = glyphSize >= 60 ? GLYPH_SHADOW.lg : glyphSize >= 38 ? GLYPH_SHADOW.md : GLYPH_SHADOW.sm;
  return (
    <View style={[{ width: size, height: height ?? size, borderRadius: radius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="g" x1="0" y1="0" x2="0.77" y2="0.64">
            <Stop offset="0" stopColor={bg[0]} />
            <Stop offset="1" stopColor={bg[1]} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#g)" />
      </Svg>
      <Weave on={tex.on} a={tex.a} b={tex.b} />
      <Text style={{ fontSize: glyphSize, textShadowColor: sh.color, textShadowOffset: { width: 0, height: sh.y }, textShadowRadius: sh.blur }}>{glyph}</Text>
    </View>
  );
}

// ── chrome ────────────────────────────────────────────────────────────────────
export function StatusZone() {
  return <View style={{ height: GEO.statusZone, backgroundColor: P.bg }} />;
}

type DockTab = 'home' | 'produits' | 'commandes' | 'argent' | 'operations';
export function Dock({ tab, onTab, operateur }: { tab: DockTab; onTab: (t: DockTab) => void; operateur?: boolean }) {
  const TABS = [
    { k: 'home' as const, label: tr('nav.tab_accueil'), icon: 'tab.home' as const },
    { k: 'produits' as const, label: tr('nav.tab_produits'), icon: 'tab.tag' as const },
    { k: 'commandes' as const, label: tr('nav.tab_commandes'), icon: 'tab.box' as const },
    // RB-4 (founder order 2026-08-08: « for the chip Argent suggest a good
    // [name] and apply it ») — « Gains »: his own word for the tab, and the
    // screen's title. The machine's tab id stays 'argent' (an identifier,
    // not a user-facing string).
    { k: 'argent' as const, label: tr('nav.tab_gains'), icon: 'tab.franc' as const },
    // CONSOLE-1 — the founder's surface, present ONLY when his key is on this
    // device (the shell decides; see AppV2). Everyone else's Dock is unchanged.
    ...(operateur === true ? [{ k: 'operations' as const, label: tr('nav.tab_operations'), icon: 'tab.box' as const }] : []),
  ];
  return (
    <View style={s.dockBar} accessibilityRole="tablist">
      {TABS.map((t) => {
        const active = tab === t.k;
        return (
          <Pressable key={t.k} onPress={() => onTab(t.k)} style={press(PRESSED.dockItem, [s.dockItem, active && s.dockItemActive])} accessibilityRole="tab" aria-selected={active}>
            <Icon name={t.icon} size={24} stroke={active ? P.greenDeep : P.faint} />
            <Text style={[s.dockLabel, active && s.dockLabelActive]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const PageTitle = ({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) => (
  <Text style={[s.pageTitle, style]}>{children}</Text>
);
export const Overline = ({ children, level = 'screen', style }: { children: ReactNode; level?: 'screen' | 'card'; style?: StyleProp<TextStyle> }) => (
  <Text style={[level === 'screen' ? s.overlineScreen : s.overlineCard, style]}>{children}</Text>
);

// ── buttons ───────────────────────────────────────────────────────────────────
export const BtnSoft = ({ label, onPress, icon, style, labelStyle }: { label: string; onPress: () => void; icon?: IconName; style?: StyleProp<ViewStyle>; labelStyle?: StyleProp<TextStyle> }) => (
  <Pressable onPress={onPress} style={press(PRESSED.tileHalfBtn, [s.btnSoft, style])} accessibilityRole="button">
    {icon !== undefined && <Icon name={icon} size={17} stroke={P.greenDeep} strokeWidth={1.9} />}
    <Text style={[s.btnSoftLabel, labelStyle]}>{label}</Text>
  </Pressable>
);
export const BtnGhost = ({ label, onPress, style }: { label: string; onPress: () => void; style?: StyleProp<ViewStyle> }) => (
  <Pressable onPress={onPress} style={press(PRESSED.tileHalfBtn, [s.btnGhost, style])} accessibilityRole="button">
    <Text style={s.btnGhostLabel}>{label}</Text>
  </Pressable>
);
/**
 * LISTER-VRAI-1 (AUDIT-B+2 F-50) — the in-app back is the F18 box: a 44 px
 * touch area around C11's painted 40 px circle (the pixel diff pins the circle
 * at 40). The −2 margin lays the box out as 40, so the header does not move.
 */
export const BackBtn = ({ onPress }: { onPress: () => void }) => (
  <Pressable onPress={onPress} style={press(PRESSED.back, s.backHit)} accessibilityRole="button" accessibilityLabel={tr('nav.retour')}>
    <View style={s.backBtn}>
      <Icon name="chevronLeft" size={C11.chevron.size} stroke={C11.chevron.stroke} strokeWidth={C11.chevron.strokeWidth} />
    </View>
  </Pressable>
);

// ── chips ─────────────────────────────────────────────────────────────────────
export const ChipSegment = ({ label, count, active, onPress }: { label: string; count: number; active: boolean; onPress: () => void }) => (
  <Pressable onPress={onPress} style={press(PRESSED.chipSegment, [s.chipSeg, active ? s.chipSegActive : s.chipSegInactive])} accessibilityRole="button">
    <Text style={[s.chipSegTxt, active && s.chipSegTxtActive]}>{label}</Text>
    <Text style={[s.chipSegCount, active && s.chipSegTxtActive, TNUM]}>{count}</Text>
  </Pressable>
);
/**
 * ⚠ THE 44 px TOUCH BOX AROUND THE 42 px PAINTED PILL (verifier, 2026-08-10)
 * — the F18 pattern, second application. `C13.chip` paints at 42, under the
 * §5 doctrine minimum, and these chips are now the WHOLE navigation of the
 * fournisseur surface. The painted geometry is a design token and stays
 * exactly as designed; only the box a thumb must hit grows.
 *
 * `aria-selected` for the same reason the fill and the border exist: the
 * active tab is STATED, and a screen reader is owed the same statement as an
 * eye. (LISTER-VRAI-1, F-50: it was `accessibilityState`, which
 * react-native-web 0.21 drops without a word — the page never said it. The
 * control in `tap-targets-44` pins that. And the role is « tab »: a screen
 * reader announces « selected » on a tab, not on a plain button — verifier
 * MINOR.)
 */
export const ChipCategory = ({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) => (
  <Pressable
    onPress={onPress}
    style={press(PRESSED.chipCategory, s.chipCatHit)}
    accessibilityRole="tab"
    aria-selected={active}
  >
    <View style={[s.chipCat, active ? s.chipCatActive : s.chipCatInactive]}>
      <Text style={[s.chipCatTxt, active && s.chipCatTxtActive]}>{label}</Text>
    </View>
  </Pressable>
);
// ── stepper + input ───────────────────────────────────────────────────────────
/**
 * C15 Stepper. `onChangeText` is OPTIONAL and ADDITIVE (founder device ruling
 * 2026-07-26: *"I want to be able to edit it inside of the box instead of just
 * the - +"*).
 *
 * Without it the box is the frozen read-only text and the demo board is
 * byte-identical. With it the SAME box becomes a numeric field — same style
 * object, same height, same alignment — so a seller who knows his price types
 * it instead of tapping + eighteen times.
 */
export function Stepper({ label, value, onMinus, onPlus, onChangeText }: { label: string; value: string; onMinus: () => void; onPlus: () => void; onChangeText?: (t: string) => void }) {
  // F-50: a screen reader said « 10000 », not « Prix de base » — the field's
  // label names the box and both buttons.
  return (
    <View style={s.stepperRow}>
      <Pressable onPress={onMinus} style={press(PRESSED.stepper, s.stepperBtn)} accessibilityRole="button" accessibilityLabel={`${label} — ${tr('nav.moins')}`}>
        <Text style={s.stepperGlyph}>{C15.minus}</Text>
      </Pressable>
      {onChangeText === undefined ? (
        <Text style={[s.stepperValue, TNUM]} numberOfLines={1}>{value}</Text>
      ) : (
        <TextInput
          style={[s.stepperValue, TNUM]}
          value={value}
          onChangeText={onChangeText}
          keyboardType="number-pad"
          selectTextOnFocus
          accessibilityLabel={label}
        />
      )}
      <Pressable onPress={onPlus} style={press(PRESSED.stepper, s.stepperBtn)} accessibilityRole="button" accessibilityLabel={`${label} — ${tr('nav.plus')}`}>
        <Text style={s.stepperGlyph}>{C15.plus}</Text>
      </Pressable>
    </View>
  );
}
/**
 * C16 Input. `keyboardType` is OPTIONAL and defaults to the existing behaviour —
 * no style changes, so the §2 property-diff table is untouched. It exists because
 * a FCFA field that opens the alphabetic keyboard on a 1GB Android is a failed
 * screen (SUPPLIER-AUTHORING-1).
 */
export function Input({ label, value, onChangeText, defaultValue, keyboardType, placeholder, autoCapitalize, autoCorrect, spellCheck }: {
  label: string; value?: string; onChangeText?: (t: string) => void; defaultValue?: string; keyboardType?: 'default' | 'number-pad'; placeholder?: string;
  /** FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-06) — optional keyboard hints, unset by
   *  default so every other field keeps the phone's normal typing. A CODE field
   *  asks for capitals and no correction: a phone's sentence case and
   *  autocorrect were turning a right code into a refused one. */
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters'; autoCorrect?: boolean; spellCheck?: boolean;
}) {
  return (
    <View>
      <Overline>{label}</Overline>
      <TextInput style={[s.input, { marginTop: C16.labelGap }]} accessibilityLabel={label} value={value} defaultValue={defaultValue} onChangeText={onChangeText} keyboardType={keyboardType} placeholder={placeholder} placeholderTextColor={P.sub} autoCapitalize={autoCapitalize} autoCorrect={autoCorrect} spellCheck={spellCheck} />
    </View>
  );
}

// ── cards ─────────────────────────────────────────────────────────────────────
export const Card = ({ children, variant = 'L', style }: { children: ReactNode; variant?: 'L' | 'Llg' | 'Llist' | 'row'; style?: StyleProp<ViewStyle> }) => (
  <View style={[variant === 'row' ? s.cardRow : s.cardL, variant === 'Llg' && s.cardLlg, variant === 'Llist' && s.cardLlist, style]}>{children}</View>
);

// FRAIS-ZERO (founder 2026-08-25): the fee line is gone — rate 0, and a
// « −0 F » row would name a charge that does not exist. net = B − C.
export function MoneyBreakdown({ B, C, netV, netSize = 'L', note, overline }: { B: string; C: string; netV: string; netSize?: 'L' | 'XL'; note?: string; overline?: string }) {
  const lines: [string, string, boolean][] = [
    // Law 6 (F-91): the three labels read from the catalog; C19.ORDER stays in
    // styles.ts as the board's measured values the pixel gate compares.
    [tr('publier.champ_prix'), B, false],
    [tr('publier.ligne_commission'), `${C19.minus}${C}`, true],
  ];
  return (
    <Card>
      {overline !== undefined && <Overline level="card">{overline}</Overline>}
      {lines.map(([l, v, sub]) => (
        <View key={l} style={s.moneyLine}>
          <Text style={[s.moneyLineTxt, sub && s.moneyLineSub]}>{l}</Text>
          <Text style={[s.moneyLineVal, sub && s.moneyLineSub, TNUM]}>{v}</Text>
        </View>
      ))}
      <View style={s.moneyTotal}>
        <Text style={s.moneyTotalLabel}>{tr('publier.net')}</Text>
        <Text style={[netSize === 'XL' ? s.moneyTotalXL : s.moneyTotalL, TNUM]}>{netV}</Text>
      </View>
      {note !== undefined && <Text style={s.moneyNote}>{note}</Text>}
    </Card>
  );
}

/**
 * FULL-SCREEN PHOTO VIEWER (founder device ruling 2026-07-26: tap a photo, see
 * it). Core RN `Modal` — no new dependency. The image is CONTAINED, never
 * cropped: this is the inspection view, so every pixel of the shipped bytes is
 * on screen. One tap anywhere closes — the 5-second rule for an overlay is
 * that leaving it must need no instructions.
 */
export function PhotoViewer({ photo, onClose }: { photo: { uri: string; label: string } | null; onClose: () => void }) {
  // F-57: the open photograph is the top layer — Back closes it, nothing more.
  useCouche(photo === null ? null : `photo:${photo.uri.slice(-24)}`, onClose);
  return (
    <Modal visible={photo !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={s.viewerFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={photo?.label ?? ''}>
        {photo !== null && (
          <>
            <Image source={{ uri: photo.uri }} style={s.viewerImg} resizeMode="contain" />
            <Text style={s.viewerLabel}>{photo.label}</Text>
          </>
        )}
      </Pressable>
    </Modal>
  );
}

/**
 * PHOTO-À-TRAITER (founder, 2026-08-10: « on my ops console when a bought
 * product comes on à traiter show the product photo to it as well »).
 *
 * THE SMALL SQUARE PHOTOGRAPH ON AN ORDER ROW — built once here and themed by
 * C49, because it now rides two screens (the Accueil « À traiter » head of
 * queue and every Commandes card) and a second copy would be a snowflake.
 *
 * IT RENDERS NOTHING WHEN THERE IS NOTHING TO RENDER. No ref, no configured
 * media base, or a ref that 404s ⇒ `null`, and the row is exactly the row he
 * has today: a name and a waiting time. That is deliberate and it is the
 * honest choice at this size — 54px cannot carry the sentence « Photo
 * indisponible », and an empty grey square that explains nothing is worse
 * than no square at all. The full explanation of a missing photograph already
 * has its designed home on the product tile (`OfferTile`), where there is room
 * to say it.
 *
 * ⚠ THE FAILURE IS REMEMBERED PER-URL, NOT PER-COMPONENT (verifier MAJOR). The
 * first cut held a bare `broken` boolean, and the board keys its rows by
 * `orderId` — so the component INSTANCE survives every `charger()` refresh. One
 * blip on a patchy connection therefore hid that row's photograph for the rest
 * of the session, and worse, the SAME instance would go on hiding the next
 * product's photograph after the row's data changed. Keying the memory to the
 * url that actually failed fixes both: a new url is always tried.
 *
 * ⚠ WHAT REMAINS, JOURNALLED: the SAME url is not re-attempted while the
 * instance lives. That is deliberate — re-attempting on every render would put
 * a genuinely dead ref into a request loop on the very network this design
 * exists to respect. Switching tab or segment remounts and tries again.
 */
export function VignetteProduit({ uri }: { uri: string | null }) {
  const [brokenUri, setBrokenUri] = useState<string | null>(null);
  if (uri === null || uri === '' || brokenUri === uri) return null;
  return (
    <View style={s.vignette}>
      <Image
        source={{ uri }}
        style={s.vignetteImg}
        // A thumbnail is a glance, not an inspection — the frame is filled.
        resizeMode="cover"
        onError={() => setBrokenUri(uri)}
      />
    </View>
  );
}

/**
 * ONE REAL OFFER (PRODUITS-READ-1). Deliberately NOT the demo board's tile,
 * which took a gradient, a glyph and a pause flag — three fields with no real
 * source. That tile had no caller and was deleted with the demo board
 * (LISTER-VRAI-1, founder « make room », 2026-09-30).
 *
 * THE PHOTOGRAPH: `assetRefs[0]` is the heroSquare by construction (wire order,
 * master excluded). Media reads are UNAUTHENTICATED — the media Worker's write
 * gate short-circuits GETs — so `${base}/${ref}` renders with no credential. No
 * refs, or no configured base, gives « Sans photo »: an honest absence, never
 * the demo glyph standing in for evidence.
 *
 * NOT PRESSABLE: there is no fiche for a real offer yet, and `st.products` holds
 * no entry for one, so a tap would land on the id-miss guard. A dead tap is
 * worse than no tap.
 */
/** Full-width card image height (founder: « more bigger so I can see clearly »). App-local geometry. */
const OFFER_IMG_LARGE = 210;

export function OfferTile({ name, priceF, stock, variants, photo, clipUri, hiddenNote, style, onPress, large }: {
  name: string;
  priceF: string;
  stock: number;
  variants?: string | undefined;
  /** THREE facts, not two — a photograph, an honest absence, or « we cannot
   * fetch it ». Decided purely in `supply/produits-view.ts`. */
  photo: PhotoSlot;
  /**
   * VIDEO-PARTOUT — the ≤ 6 s clip's absolute url when this product has one.
   * It plays IN PLACE OF the photograph (the photo stays its poster), so the
   * founder sees at a glance which products carry a clip without tapping into
   * each fiche. Absent ⇒ the photograph alone, exactly as before.
   */
  clipUri?: string | undefined;
  /** Present ⇒ Shop+ is not showing this offer, and this is the sentence for why. */
  hiddenNote?: string | undefined;
  style?: StyleProp<ViewStyle>;
  /** The fiche exists now (2026-07-26) — a tap with a real destination. Absent = not pressable, as before. */
  onPress?: (() => void) | undefined;
  /** Founder device ruling 2026-07-26: full-width card, photograph tall enough to judge. */
  large?: boolean | undefined;
}) {
  const [broken, setBroken] = useState(false);
  const imgH = large === true ? OFFER_IMG_LARGE : C21.produitImg.h;
  const Wrap = onPress === undefined ? View : Pressable;
  return (
    <Wrap style={[s.tile, style]} {...(onPress === undefined ? {} : { onPress, accessibilityRole: 'button' as const })}>
      {photo.kind === 'photo' && !broken && clipUri !== undefined && clipUri !== '' ? (
        <FicheVideo src={clipUri} poster={photo.uri} />
      ) : photo.kind === 'photo' && !broken ? (
        <Image
          source={{ uri: photo.uri }}
          // LARGE CARDS SHOW THE WHOLE PHOTOGRAPH (founder live report
          // 2026-07-27: « the frame is not making the product show entirely »
          // — his duffel was cropped top and bottom). A fixed 210 band with
          // `cover` trims whatever does not fit; the large card now gives the
          // image a square frame and CONTAINS it — every pixel visible,
          // letterboxed on warm paper when the aspect differs. Small tiles
          // keep the covered band (a browse thumbnail, not an inspection).
          style={large === true
            ? { width: '100%', aspectRatio: 1, backgroundColor: P.bg }
            : { width: '100%', height: imgH }}
          resizeMode={large === true ? 'contain' : 'cover'}
          // A ref that 404s (wrong base, purged object) must land on the SAME
          // designed state as an unfetchable one — never an empty box.
          onError={() => setBroken(true)}
        />
      ) : (
        <View style={[s.tileNoPhoto, { height: imgH }]}>
          {/* A ref that was fetchable in principle but 404'd lands HERE, on the
              same designed state as one we cannot fetch at all — « Photo
              indisponible », never « Sans photo », because he DID upload one. */}
          <Text style={s.tileNoPhotoTxt}>
            {tr(photo.kind === 'photo' ? 'produits.photo_non_configure' : photo.message)}
          </Text>
        </View>
      )}
      <View style={s.tileBody}>
        <Text style={s.tileName} numberOfLines={2}>{name}</Text>
        <View style={s.tilePriceRow}>
          <Text style={[s.tilePrice, TNUM]}>{priceF}</Text>
          <Text style={[s.tileStock, stock <= 4 && s.tileStockLow, TNUM]} numberOfLines={1}>{tr('produits.stock_n').replace('{n}', String(stock))}</Text>
        </View>
        {variants !== undefined && <Text style={s.tileVariants} numberOfLines={1}>{variants}</Text>}
        {hiddenNote !== undefined && <Text style={s.tileHidden}>{hiddenNote}</Text>}
      </View>
    </Wrap>
  );
}

// ── banners ──────────────────────────────────────────────────────────────────
export function Banner({ tone, children, check, style }: { tone: 'info' | 'warn' | 'danger' | 'success'; children: ReactNode; check?: boolean; style?: StyleProp<ViewStyle> }) {
  const t = C27[tone];
  return (
    <View style={[s.banner, { backgroundColor: t.bg }, check === true && s.bannerRow, style]}>
      {check === true && <Icon name="check" size={17} stroke={t.fg} strokeWidth={2.2} />}
      <Text style={[s.bannerTxt, { color: t.fg }, check === true && { flex: 1 }]}>{children}</Text>
    </View>
  );
}
// ── toast stack + dots + footer ───────────────────────────────────────────────
export const ToastStack = ({ toasts }: { toasts: { id: number; m: string }[] }) => (
  <View style={s.toastStack} pointerEvents="none" aria-live="polite">
    {toasts.map((t) => (
      <View key={t.id} style={s.toast}>
        <Icon name="check" size={C30.check.size} stroke={C30.check.stroke} strokeWidth={C30.check.strokeWidth} />
        <Text style={s.toastTxt} numberOfLines={2}>{t.m}</Text>
      </View>
    ))}
  </View>
);

export const ProgressDots = ({ total, step }: { total: number; step: number }) => (
  <View style={s.dotsRow}>
    {Array.from({ length: total }, (_, i) => (
      <View key={i} style={[s.dotSeg, i <= step && s.dotSegDone]} />
    ))}
  </View>
);
export const WizardFooter = ({ children }: { children: ReactNode }) => <View style={s.wizFooter}>{children}</View>;

// ── skeleton (S01 blocks) ─────────────────────────────────────────────────────
export function SkeletonBoot() {
  return (
    <View style={C34.wrap}>
      <View style={[s.skel, { height: 18, width: 150, borderRadius: 9 }]} />
      <View style={[s.skel, { height: 34, width: 230, borderRadius: 12 }]} />
      <View style={[s.skel, { height: 86, borderRadius: 20 }]} />
      <View style={[s.skel, { height: 86, borderRadius: 20 }]} />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={[s.skel, { flex: 1, height: 104, borderRadius: 20 }]} />
        <View style={[s.skel, { flex: 1, height: 104, borderRadius: 20 }]} />
      </View>
      <View style={[s.skel, { height: 54, borderRadius: 16 }]} />
    </View>
  );
}

// ── meters ──────────────────────────────────────────────────────────────────
export const MetersList = ({ rows }: { rows: { label: string; ok: boolean }[] }) => (
  <View style={[s.cardL, s.cardLlist]}>
    {rows.map((r) => (
      <View key={r.label} style={s.meterRow}>
        <Text style={s.meterLabel}>{r.label}</Text>
        <View style={[s.meterPill, { backgroundColor: r.ok ? C37.ok.bg : C37.fix.bg }]}>
          <Text style={[s.meterPillTxt, { color: r.ok ? C37.ok.fg : C37.fix.fg }]}>{r.ok ? C37.ok.label : C37.fix.label}</Text>
        </View>
      </View>
    ))}
  </View>
);
// ── headers + misc ────────────────────────────────────────────────────────────
export const HeaderStacked = ({ title, onBack, right, wizardCounter }: { title: string; onBack: () => void; right?: ReactNode; wizardCounter?: string }) => (
  <View style={s.headerRow}>
    <BackBtn onPress={onBack} />
    {wizardCounter !== undefined ? (
      <Text style={s.headerTitleWizard} numberOfLines={1}>
        {title} <Text style={s.headerCounter}>{wizardCounter}</Text>
      </Text>
    ) : (
      <Text style={s.headerTitle} numberOfLines={1}>{title}</Text>
    )}
    {right}
  </View>
);
const s = StyleSheet.create({
  dockBar: C03.bar, dockItem: C03.item, dockItemActive: C03.itemActive, dockLabel: C03.label, dockLabelActive: C03.labelActive,
  pageTitle: C04.title, overlineScreen: C05.screen, overlineCard: C05.card,
  btnSoft: C08.btn, btnSoftLabel: C08.label,
  btnGhost: C09.btn, btnGhostLabel: C09.label,
  backBtn: C11.btn,
  /** The F18 44 px touch box around C11's 40 px circle (F-50). */
  backHit: { minWidth: 44, minHeight: 44, margin: -2, alignItems: 'center' as const, justifyContent: 'center' as const },
  chipSeg: C12.chip, chipSegActive: C12.active, chipSegInactive: C12.inactive, chipSegTxt: C12.txt, chipSegTxtActive: C12.txtActive, chipSegCount: C12.count,
  chipCat: C13.chip, chipCatActive: C13.active, chipCatInactive: C13.inactive, chipCatTxt: C13.txt, chipCatTxtActive: C13.txtActive,
  /** The F18 44 px touch box, around C13's 42 px pill (verifier 2026-08-10). */
  chipCatHit: { minHeight: 44, justifyContent: 'center' as const },
  stepperRow: C15.row, stepperBtn: C15.btn, stepperGlyph: C15.glyph, stepperValue: C15.value,
  input: C16.input,
  cardL: C17.L, cardLlg: C17.Llg, cardLlist: C17.Llist, cardRow: C17.row,
  moneyLine: C19.line, moneyLineTxt: C19.lineTxt, moneyLineSub: C19.lineTxtSub, moneyLineVal: C19.lineVal,
  moneyTotal: C19.total, moneyTotalLabel: C19.totalLabel, moneyTotalL: C19.totalValL, moneyTotalXL: C19.totalValXL, moneyNote: C19.note,
  tile: C26.tile, tileBody: C26.body, tileName: C26.name, tilePriceRow: C26.priceRow, tilePrice: C26.price, tileStock: C26.stock, tileStockLow: C26.stockLow,
  tileNoPhoto: C26.noPhoto, tileNoPhotoTxt: C26.noPhotoTxt, tileVariants: C26.variants, tileHidden: C26.hidden,
  vignette: C49.box, vignetteImg: C49.img,
  // PhotoViewer — an inspection overlay; near-black so the photograph is the
  // only light on screen. The palette's ink (AUDIT-B+2 F-59): the old 96 %
  // rgba was a tone the handoff never names, and the docket admits none else.
  viewerFill: { flex: 1, backgroundColor: P.ink, alignItems: 'center' as const, justifyContent: 'center' as const },
  viewerImg: { width: '100%' as const, height: '80%' as const },
  viewerLabel: { ...role({ f: 'IS', w: 700, s: 13 }, P.cream), marginTop: 14 },
  banner: C27.banner, bannerTxt: C27.txt, bannerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  toastStack: C30.stack, toast: C30.toast, toastTxt: C30.txt,
  dotsRow: C32.row, dotSeg: C32.seg, dotSegDone: C32.segDone,
  wizFooter: C33.footer,
  skel: { backgroundColor: P.skeleton },
  meterRow: C37.row, meterLabel: C37.label, meterPill: C37.pill, meterPillTxt: C37.pillTxt,
  headerRow: C43.row, headerTitle: C43.title, headerTitleWizard: C43.titleWizard, headerCounter: C43.counter,
});

// ── « Vos photos » + his photo confirmation ───────────────────────────────────
// Moved from S20Wizard's verify step with no change, so the console fiche of a
// product with no photo shows the SAME card and the SAME tick before it sends.
type PhotoRoleTile = { readonly label: string; readonly uri: string; readonly onRole?: (() => void) | undefined };

export function CartePhotos({ photos, photosHint, setViewing }: {
  photos: readonly PhotoRoleTile[];
  photosHint?: string | undefined;
  setViewing: (photo: { uri: string; label: string }) => void;
}) {
  return (
    <Card style={{ marginTop: 12, padding: 16 }}>
      <Overline level="card">{tr('publier.vos_photos')}</Overline>
      {photosHint !== undefined && (
        <Text style={[role({ f: 'IS', w: 400, s: 12, lh: 1.5 }, P.sub), { marginTop: 6 }]}>{photosHint}</Text>
      )}
      <View style={{ marginTop: 11, flexDirection: 'row', gap: 10 }}>
        {/* TAPPABLE (founder device ruling 2026-07-26): a 100-point
            thumbnail cannot be judged; the tap opens the full-screen
            viewer over the SAME shipped bytes. */}
        {photos.map((p, i) => (
          <View key={`${i}-${p.uri.slice(-24)}`} style={{ flex: 1 }}>
            <Pressable onPress={() => setViewing({ uri: p.uri, label: p.label })} accessibilityRole="button" accessibilityLabel={tr('produits.voir_photo').replace('{nom}', p.label)}>
              <Image source={{ uri: p.uri }} style={{ width: '100%', aspectRatio: 1, borderRadius: C21.preview.r }} resizeMode="cover" />
            </Pressable>
            {/* THE ROLE CHIP (STUDIO-BATCH-1, founder 2026-07-27:
                "choose the hero photo, the preuve and the detail
                from this screen"). Tapping it advances this photo to
                the next role; the photo that held it takes this
                one's — a swap, so the set always has exactly one of
                each. Plain label when the flow has no role choice. */}
            {p.onRole !== undefined ? (
              // F-50: the painted chip is unchanged; the box a thumb hits is 44 px
              // (hitSlop does nothing on the web page — tap-targets-44).
              <Pressable onPress={p.onRole} accessibilityRole="button" style={{ marginTop: 6, alignSelf: 'center', minHeight: 44, justifyContent: 'center' }}>
                <View style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: GEO.r.pill, borderWidth: 1, borderColor: P.borderCtl, backgroundColor: P.surface }}>
                  <Text style={role({ f: 'IS', w: 600, s: 11.5 }, P.ink)}>{p.label}</Text>
                </View>
              </Pressable>
            ) : (
              <Text style={[role({ f: 'IS', w: 400, s: 11.5, lh: 1.4 }, P.sub), { marginTop: 6, textAlign: 'center' }]}>{p.label}</Text>
            )}
          </View>
        ))}
      </View>
    </Card>
  );
}

export function CochePhotos({ photosConfirmees }: { photosConfirmees: { readonly faite: boolean; readonly basculer: () => void } }) {
  return (
    <Pressable
      onPress={photosConfirmees.basculer}
      accessibilityRole="checkbox"
      aria-checked={photosConfirmees.faite}
      style={{ marginTop: 14, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: GEO.r.banner, borderWidth: 1, borderColor: photosConfirmees.faite ? P.green : P.borderCtl, backgroundColor: photosConfirmees.faite ? P.greenSoft : P.surface, paddingVertical: 12, paddingHorizontal: 14 }}
    >
      <View style={{ width: 24, height: 24, borderRadius: GEO.r.echTime / 2, borderWidth: 1.5, borderColor: photosConfirmees.faite ? P.green : P.borderCtl, backgroundColor: photosConfirmees.faite ? P.green : P.surface, alignItems: 'center', justifyContent: 'center' }}>
        {photosConfirmees.faite && <Icon name="check" size={15} stroke={P.surface} strokeWidth={2.4} />}
      </View>
      <Text style={[role({ f: 'IS', w: 600, s: 14, lh: 1.45 }, P.ink), { flex: 1 }]}>{tr('publier.photos_confirmation')}</Text>
    </Pressable>
  );
}
