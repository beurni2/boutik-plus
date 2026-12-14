import { Image, Pressable, Text, View } from 'react-native';
import { t as tr } from '../i18n';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Meta, Panel, SectionTitle } from '../ui/r2/kit';
import { Icon } from './components';

/**
 * CONSOLE-ONLY, on purpose: the supplier page imports the shared kit, and
 * Metro ships every line of a file it imports. Kept here, the card and the
 * tick cost the supplier page nothing.
 *
 * BOUTIK-R2 phase 2b: drawn with the pack's tokens; what it shows and does is
 * unchanged.
 */

// ── « Vos photos » + his photo confirmation ───────────────────────────────────
// The SAME card and the SAME tick on the form's last section and on the
// console fiche of a product with no photo, before it sends.
type PhotoRoleTile = { readonly label: string; readonly uri: string; readonly onRole?: (() => void) | undefined };

export function CartePhotos({ photos, photosHint, setViewing }: {
  photos: readonly PhotoRoleTile[];
  photosHint?: string | undefined;
  setViewing: (photo: { uri: string; label: string }) => void;
}) {
  return (
    <Panel style={{ gap: SP.x3 }}>
      <SectionTitle>{tr('publier.vos_photos')}</SectionTitle>
      {photosHint !== undefined && <Meta>{photosHint}</Meta>}
      <View style={{ flexDirection: 'row', gap: SP.x3 }}>
        {/* TAPPABLE (founder device ruling 2026-07-26): a thumbnail cannot be
            judged; the tap opens the full-screen viewer over the SAME shipped
            bytes. */}
        {photos.map((p, i) => (
          <View key={`${i}-${p.uri.slice(-24)}`} style={{ flex: 1, gap: SP.x2 }}>
            <Pressable onPress={() => setViewing({ uri: p.uri, label: p.label })} accessibilityRole="button" accessibilityLabel={tr('produits.voir_photo').replace('{nom}', p.label)}>
              <Image source={{ uri: p.uri }} style={{ width: '100%', aspectRatio: 1, borderRadius: RAD.control, backgroundColor: R.canvas }} resizeMode="cover" />
            </Pressable>
            {/* THE ROLE (STUDIO-BATCH-1, founder 2026-07-27: « choose the hero
                photo, the preuve and the detail from this screen »). A tap
                gives this photo the next role and the photo that held it takes
                this one's — a swap, so the set always has one of each. */}
            {p.onRole !== undefined ? (
              <Pressable
                onPress={p.onRole}
                accessibilityRole="button"
                style={{ minHeight: LAYOUT.minTarget, alignItems: 'center', justifyContent: 'center', borderRadius: RAD.control, borderWidth: 1, borderColor: R.controlBorder, backgroundColor: R.surface, paddingHorizontal: SP.x2 }}
              >
                <Text style={[ty(TY.metaStrong, R.ink), { textAlign: 'center' }]}>{p.label}</Text>
              </Pressable>
            ) : (
              <Text style={[ty(TY.meta, R.muted), { textAlign: 'center' }]}>{p.label}</Text>
            )}
          </View>
        ))}
      </View>
    </Panel>
  );
}

export function CochePhotos({ photosConfirmees }: { photosConfirmees: { readonly faite: boolean; readonly basculer: () => void } }) {
  const actif = photosConfirmees.faite;
  return (
    <Pressable
      onPress={photosConfirmees.basculer}
      accessibilityRole="checkbox"
      aria-checked={actif}
      style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x3, borderRadius: RAD.control, borderWidth: 1, borderColor: actif ? R.brand : R.controlBorder, backgroundColor: actif ? R.brandSoft : R.surface, padding: SP.x3 }}
    >
      <View style={{ width: SP.x6, height: SP.x6, borderRadius: RAD.status, borderWidth: 1, borderColor: actif ? R.brand : R.controlBorder, backgroundColor: actif ? R.brand : R.surface, alignItems: 'center', justifyContent: 'center' }}>
        {actif && <Icon name="check" size={SP.x4} stroke={R.surface} strokeWidth={2.4} />}
      </View>
      <Text style={[ty(TY.bodyStrong, R.ink), { flex: 1 }]}>{tr('publier.photos_confirmation')}</Text>
    </Pressable>
  );
}
