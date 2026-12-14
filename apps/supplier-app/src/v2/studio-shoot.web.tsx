import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions, type HostInstance } from 'react-native';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Meta, Notice, SectionTitle } from '../ui/r2/kit';
import { t } from '../i18n';
import { EnteteRetour } from './formulaire-r2';
import { decodeRefusalSentence, noPhotoSentenceKey } from '../studio/pick';
import type { StudioShootProps } from './studio-shoot';

/**
 * BOUTIK-WEB-W2/W3 — THE WEB SHOOTING SCREEN: upload-first, camera-free
 * (W-D1 founder-ruled 2026-07-26: *« allow uploads for proof too, i will only
 * be using photo upload on this webapp and never camera capture »*), and the
 * pane is the DROP CONTAINER (W3).
 *
 * Metro resolves `./studio-shoot` HERE in a web bundle. Consequences:
 *   · **`expo-camera` never enters the web import graph** (gate-enforced).
 *   · **No camera-only proof refusal on this surface** — W-D1 makes upload the
 *     path for ALL THREE roles here; the sentence would claim a rule that no
 *     longer governs this surface. Native keeps it.
 *
 * THE DROP CONTAINER (W3): pointer devices only, BY NATURE not by sniffing —
 * drag events simply never fire on touch. The hint sentence alone is gated on
 * `(hover: hover)` — a pointer that hovers is a pointer that drags — because
 * inviting a drag on a phone would be an instruction the device cannot
 * follow. (The B+I-12 vocabulary gate bans the CSS pointer-precision
 * keyword's English homograph, so the hover query carries this role.) Dropping is an ADDITIONAL entry on the
 * SAME seam: the file goes up through `onDropAsset` into the one shared funnel
 * (`shotFromAsset` — decode → strip → assert); there is no drop-only path and
 * never a laxer one. `dragover.preventDefault()` is what makes the element a
 * drop target at all, and `drop.preventDefault()` is what stops the BROWSER
 * navigating away to render the image — each is load-bearing, neither is
 * ceremony. EVERY dropped file is taken (STUDIO-BATCH-1 — multi-selection
 * parity with the picker's `allowsMultipleSelection: true`); the funnel
 * re-bounds the batch to the room that remains, never this screen.
 *
 * THE OBJECT URL IS DELIBERATELY NEVER REVOKED: it is the shot's `masterUri`,
 * and the publish path reads the master's own bytes back through `fetch(uri)`
 * for the REAL master hash — revoking early would break that read into a false
 * record. Three page-lifetime object URLs per listing is the accepted cost,
 * stated here rather than discovered later.
 *
 * `onShot`/`onFailed` are part of the shared props but never called here: the
 * two intakes are the pick funnel and the drop, and both surface faults
 * through the funnel's own typed outcomes.
 */
/**
 * THE MINIMAL DOM SURFACE, declared locally on purpose: this project's
 * tsconfig has no `dom` lib — the RIGHT setting for a native codebase, where a
 * leaked `window` in shared code is a runtime crash. Only this web-resolved
 * file touches the DOM, so only this file declares exactly what it touches.
 */
interface DomFile { readonly type: string; readonly name: string }
interface DomDragEvent {
  preventDefault(): void;
  readonly dataTransfer: { readonly files?: ArrayLike<DomFile | undefined> } | null;
}
interface DomEventTarget {
  addEventListener(type: string, handler: (e: DomDragEvent) => void): void;
  removeEventListener(type: string, handler: (e: DomDragEvent) => void): void;
}
declare const window: { matchMedia?: (query: string) => { matches: boolean } } | undefined;
declare const URL: { createObjectURL(file: DomFile): string };

export function StudioShoot({ banner, subtitle, onPick, onDropAssets, onBack, children, assezDePhotos }: StudioShootProps) {
  const paneRef = useRef<HostInstance | null>(null);
  // `actif`: a file is held over the pane — it answers before the drop.
  const [actif, setActif] = useState(false);
  const { width } = useWindowDimensions();
  const marge = width >= LAYOUT.breakpointDesktop ? SP.x8 : SP.x4;

  // The hint invites a DRAG, so it shows only where the pointer can hover.
  const pointerHovers =
    typeof window !== 'undefined' &&
    typeof window?.matchMedia === 'function' &&
    window.matchMedia('(hover: hover)').matches;

  useEffect(() => {
    // react-native-web backs a View with a real DOM element; the ref IS that
    // element on web. Guarded so a non-DOM environment simply has no drop.
    const node = paneRef.current as unknown as (DomEventTarget & { addEventListener?: unknown }) | null;
    if (node === null || typeof node.addEventListener !== 'function') return;
    const over = (e: DomDragEvent) => {
      e.preventDefault(); // this is what makes the pane a drop target
      setActif(true);
    };
    const leave = () => setActif(false);
    const drop = (e: DomDragEvent) => {
      e.preventDefault(); // without this the browser navigates to the image
      setActif(false);
      const files = e.dataTransfer?.files;
      if (files === undefined || files === null) return; // a text/link drag — nothing to take
      const assets = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (file !== undefined) assets.push({ uri: URL.createObjectURL(file), mimeType: file.type, fileName: file.name });
      }
      if (assets.length > 0) onDropAssets(assets);
    };
    node.addEventListener('dragover', over);
    node.addEventListener('dragleave', leave);
    node.addEventListener('drop', drop);
    return () => {
      node.removeEventListener('dragover', over);
      node.removeEventListener('dragleave', leave);
      node.removeEventListener('drop', drop);
    };
  }, [onDropAssets]);

  return (
    <View style={{ flex: 1, backgroundColor: R.canvas }}>
      <EnteteRetour titre={t('studio.titre')} sous={t('studio.honnete_ia')} onRetour={onBack} />
      {/* The page scrolls: on a small phone the pane keeps its least height
          and « Continuer avec ces photos » stays reachable below it. With
          room to spare, the pane takes what is left, as before. */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, padding: marge, gap: SP.x3 }}>
        <View style={{ gap: SP.x1 }}>
          <SectionTitle>{t('studio.vos_photos')}</SectionTitle>
          {subtitle !== '' && <Meta>{subtitle}</Meta>}
        </View>

        {/* the pane: the room left over, as on the phone's viewfinder.
            Pressing it does exactly what the button does — one ACTION, two
            targets. The dashed frame shows on the white surface; with a file
            held over it, it answers in the brand green. */}
        <Pressable
          ref={paneRef}
          onPress={onPick}
          accessibilityRole="button"
          // On a touch screen the pane shows no words: the name is the act it shares with the button.
          accessibilityLabel={pointerHovers ? t('studio.glisser_ici') : t('studio.depuis_telephone')}
          style={{
            flex: 1,
            minHeight: LAYOUT.minTarget * 3,
            borderRadius: RAD.card,
            overflow: 'hidden',
            backgroundColor: actif ? R.brandSoft : R.surface,
            borderWidth: 1.5,
            borderStyle: actif ? 'solid' : 'dashed',
            borderColor: actif ? R.brand : R.controlBorder,
            alignItems: 'center',
            justifyContent: 'center',
            padding: SP.x4,
          }}
        >
          {pointerHovers && (
            <Text style={ty(TY.denseStrong, actif ? R.brand : R.muted)}>
              {t('studio.glisser_ici')}
            </Text>
          )}
        </Pressable>

        {banner !== null && (
          <Notice tone={banner.kind === 'decode' ? 'warning' : 'info'}>
            {banner.kind === 'decode'
              ? decodeRefusalSentence(banner.refusal)
              : t(banner.kind === 'limite' ? 'studio.limite' : noPhotoSentenceKey())}
          </Notice>
        )}
        {/* F-51: one primary action per screen — once « Continuer avec ces
            photos » appears below, picking more steps back. */}
        <Btn kind={assezDePhotos ? 'secondary' : 'primary'} label={t('studio.depuis_telephone')} onPress={onPick} />
        {/* the COLLECTION — thumbnails, remove, and « Continuer » — rendered by
            studio-real (platform-free); this screen only gives it the floor. */}
        {children}
      </ScrollView>
    </View>
  );
}
