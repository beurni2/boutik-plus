/**
 * The parts the console and the supplier page share from the first redesign:
 * the outline icons, the full-screen photograph, the small photograph on an
 * order row, the short confirmations and the start-up placeholder.
 *
 * BOUTIK-R2 (last phase) — every one of them draws with the pack's tokens now
 * (`src/ui/r2/tokens.ts`), held there by `test/r2-jetons.test.ts`. The old
 * kit's other parts (buttons, banners, headers, cards, fields, the photo
 * tile) left with their last users; the R2 kit (`src/ui/r2/kit.tsx`) and the
 * product form's pieces (`formulaire-r2.tsx`) took their place.
 */
import { useState } from 'react';
import { Image, Modal, Pressable, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { useCouche } from '../ui/retour-web';

// ── C42 IconSet ───────────────────────────────────────────────────────────────
export type IconName = 'check' | 'plus' | 'minus' | 'chevronLeft' | 'camera' | 'retry' | 'alertTriangle' | 'tab.home' | 'tab.tag' | 'tab.box' | 'tab.franc' | 'tab.clock' | 'tab.users' | 'tab.truck' | 'menu' | 'close' | 'key';
export function Icon({ name, size, stroke, strokeWidth = 1.9 }: { name: IconName; size: number; stroke: string; strokeWidth?: number }) {
  const p = { fill: 'none' as const, stroke, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'check' && <Path d="M5 12.5l4.5 4.5L19 7.5" {...p} />}
      {name === 'plus' && (<><Path d="M12 5v14" {...p} /><Path d="M5 12h14" {...p} /></>)}
      {name === 'minus' && <Path d="M5 12h14" {...p} />}
      {name === 'chevronLeft' && <Path d="M14.5 6l-6 6 6 6" {...p} />}
      {name === 'camera' && (<><Path d="M4 8h3l2-2.5h6L17 8h3v11H4V8z" {...p} /><Circle cx={12} cy={13} r={3.2} {...p} /></>)}
      {name === 'retry' && (<><Path d="M4 10a8 8 0 1 1 2 5.3" {...p} /><Path d="M4 5.5V10h4.5" {...p} /></>)}
      {name === 'alertTriangle' && (<><Path d="M12 4L21 19.5H3L12 4z" {...p} /><Path d="M12 10v4" {...p} /><Circle cx={12} cy={16.8} r={1.2} fill={stroke} stroke="none" /></>)}
      {name === 'tab.users' && (<><Circle cx={9} cy={8.5} r={3.2} {...p} /><Path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" {...p} /><Path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 14.3c1.6.6 2.7 2.2 3 4.7" {...p} /></>)}
      {name === 'tab.truck' && (<><Path d="M3 6.5h11v9.5H3z" {...p} /><Path d="M14 10h3.6l2.9 3.2V16H14" {...p} /><Circle cx={7} cy={17.5} r={1.8} {...p} /><Circle cx={17} cy={17.5} r={1.8} {...p} /></>)}
      {name === 'menu' && (<><Path d="M4 7h16" {...p} /><Path d="M4 12h16" {...p} /><Path d="M4 17h16" {...p} /></>)}
      {name === 'close' && (<><Path d="M6 6l12 12" {...p} /><Path d="M18 6L6 18" {...p} /></>)}
      {name === 'key' && (<><Circle cx={8} cy={15.5} r={4} {...p} /><Path d="M11 12.5L19.5 4M16.5 7l2.5 2.5M14 9.5l2 2" {...p} /></>)}
      {name === 'tab.home' && (<><Path d="M4 11l8-7 8 7" {...p} /><Path d="M6 9.5V20h12V9.5" {...p} /><Path d="M10 20v-6h4v6" {...p} /></>)}
      {name === 'tab.tag' && (<><Path d="M4 4h6.8l9.2 9.2-6.8 6.8L4 10.8V4z" {...p} /><Circle cx={8.6} cy={8.6} r={1.5} {...p} /></>)}
      {name === 'tab.box' && (<><Path d="M12 3l7.5 4.2v9.6L12 21l-7.5-4.2V7.2L12 3z" {...p} /><Path d="M4.5 7.2L12 11.5l7.5-4.3" {...p} /><Path d="M12 11.5V21" {...p} /></>)}
      {name === 'tab.clock' && (<><Circle cx={12} cy={12} r={8.5} {...p} /><Path d="M12 7.5V12l3 2" {...p} /></>)}
      {name === 'tab.franc' && (<><Circle cx={12} cy={12} r={8.5} {...p} /><Path d="M10 16V8.5h4.5" {...p} /><Path d="M10 12.2h3.5" {...p} /></>)}
    </Svg>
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
      {/* The darkest ink, so the photograph is the only light on screen. */}
      <Pressable
        style={{ flex: 1, backgroundColor: R.ink, alignItems: 'center', justifyContent: 'center', padding: SP.x4 }}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={photo?.label ?? ''}
      >
        {photo !== null && (
          <>
            <Image source={{ uri: photo.uri }} style={{ width: '100%', height: '80%' }} resizeMode="contain" />
            <Text style={[ty(TY.denseStrong, R.surface), { marginTop: SP.x3 }]}>{photo.label}</Text>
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
 * has its designed home on the Produits row and the product's page, where
 * there is room to say it.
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
    <View style={{ width: VIGNETTE, height: VIGNETTE, borderRadius: RAD.control, overflow: 'hidden', borderWidth: 1, borderColor: R.border, backgroundColor: R.canvas }}>
      <Image
        source={{ uri }}
        style={{ width: '100%', height: '100%' }}
        // A thumbnail is a glance, not an inspection — the frame is filled.
        resizeMode="cover"
        onError={() => setBrokenUri(uri)}
      />
    </View>
  );
}
/** The pack's product photograph on a list row, desktop size (pack chapter 6). */
const VIGNETTE = 56;

/** A short confirmation over the page — a word of what just happened, never
 *  the only place a result is told (pack C18: a toast is supplemental). */
export const ToastStack = ({ toasts }: { toasts: { id: number; m: string }[] }) => (
  <View style={{ position: 'absolute', top: LAYOUT.headerDesktop, left: 0, right: 0, zIndex: 80, alignItems: 'center', gap: SP.x2 }} pointerEvents="none" aria-live="polite">
    {toasts.map((t) => (
      <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x2, backgroundColor: R.ink, paddingVertical: SP.x3, paddingHorizontal: SP.x4, borderRadius: RAD.card, maxWidth: '86%' }}>
        <Icon name="check" size={SP.x4} stroke={R.surface} strokeWidth={2.4} />
        <Text style={ty(TY.denseStrong, R.surface)} numberOfLines={2}>{t.m}</Text>
      </View>
    ))}
  </View>
);

/** While the console starts: blocks where the overview will be, holding no
 *  figure and no word (pack C19 — no action, amount or count). */
export function SkeletonBoot() {
  const { width } = useWindowDimensions();
  const marge = width >= LAYOUT.breakpointDesktop ? SP.x8 : SP.x4;
  const bloc = { backgroundColor: R.brandSoft, borderRadius: RAD.card } as const;
  return (
    <View style={{ flex: 1, padding: marge, gap: SP.x4, backgroundColor: R.canvas }} aria-busy>
      <View style={[bloc, { height: SP.x8, width: 220, borderRadius: RAD.control }]} />
      <View style={[bloc, { height: SP.x5, width: 160, borderRadius: RAD.control }]} />
      <View style={{ flexDirection: 'row', gap: SP.x3 }}>
        <View style={[bloc, { flex: 1, height: 88 }]} />
        <View style={[bloc, { flex: 1, height: 88 }]} />
      </View>
      <View style={[bloc, { height: 120 }]} />
      <View style={[bloc, { height: 120 }]} />
    </View>
  );
}
