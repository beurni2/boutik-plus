import { expect } from 'vitest';
import type { CadreDefilant } from './doubles/react-native';
import type { Screen } from './rendu';

/**
 * ═══ HOW FAR DOWN HIS PAGE IS ═══
 *
 * The one scroller of the page in front of him: a walk scrolls it as his thumb
 * does, and reads where the app put it. What this number is worth, and what it
 * is not, stands at `ScrollView` in `test/doubles/react-native.tsx`: it never
 * says what is in sight.
 */
function cadre(s: Screen): CadreDefilant {
  const debout = s.tree.root.findAll((n) => (n.type as unknown) === 'ScrollView' && n.props['horizontal'] !== true);
  expect(debout, `one page, one scroller. On screen: ${JSON.stringify(s.texts().slice(0, 12))}`).toHaveLength(1);
  return debout[0]!.props['cadre'] as CadreDefilant;
}

export const hauteur = (s: Screen): number => cadre(s).scrollTop;

/** His thumb: the page goes to `y`, and the app hears nothing of it. */
export function descendre(s: Screen, y: number): void {
  cadre(s).scrollTop = y;
}

/** The app moved this page at once each time: a list that glides past under his eyes is not « where he left it ». */
export function sansGlisser(s: Screen): void {
  expect(cadre(s).demandes.filter((d) => d.animated !== false)).toEqual([]);
}
