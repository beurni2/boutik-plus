import { Text, View } from 'react-native';
import { R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { t as tr } from '../i18n';

/**
 * VIDEO-PARTOUT — the clip on HIS OWN product page, NATIVE half (see
 * `fiche-video.web.tsx` for the real one: the listing surface is a webapp by
 * founder ruling, exactly like `studio/pick-video`).
 *
 * Native has no `<video>`, and this app carries no media module — so this half
 * states the TRUTH it can state: the product HAS a clip. That is the answer to
 * « did my clip ride? », which is the whole reason this surface exists; a
 * silent nothing here would recreate the gap. Metro resolves per platform;
 * tsc and vitest resolve this file.
 */
export function FicheVideo({
  src,
}: {
  readonly src?: string | undefined;
  /** Accepted so BOTH halves share one contract (tsc resolves this file);
   *  unused here — there is no element to poster. */
  readonly poster?: string | undefined;
}): React.ReactElement | null {
  if (src === undefined || src === '') return null;
  return (
    <View style={{ marginTop: SP.x3, flexDirection: 'row', alignItems: 'center', gap: SP.x2, borderRadius: RAD.control, padding: SP.x3, backgroundColor: R.successBg }}>
      <Text style={[ty(TY.dense, R.successText), { flex: 1 }]}>
        {tr('produits.video_presente')}
      </Text>
    </View>
  );
}
