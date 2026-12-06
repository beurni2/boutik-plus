import { Image, Pressable, Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { GEO } from '../ui/v2/tokens';
import { C21, role } from '../ui/v2/styles';
import { t as tr } from '../i18n';
import { Card, Icon, Overline } from './components';

/**
 * CONSOLE-ONLY, on purpose: the supplier page imports `components.tsx`, and
 * Metro ships every line of a file it imports. Kept here, the card and the
 * tick cost the supplier page nothing.
 */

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
