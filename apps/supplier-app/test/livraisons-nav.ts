import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 3b (pack F-48 to F-61) — the riders desk opens on its first
 * tab, « À régler ». A walk that tests a course or a rider first goes where the
 * founder goes: the tab, then the row. These are his own taps, pressed through
 * the harness like every other — no state is set behind the screen.
 */
export async function ongletCourses(screen: Screen): Promise<void> {
  await screen.press('Courses');
}

export async function pageCourse(screen: Screen, orderId: string): Promise<void> {
  await screen.press('Courses');
  await screen.press(orderId);
}

export async function pageCoursier(screen: Screen, nom: string): Promise<void> {
  await screen.press('Coursiers');
  await screen.press(nom);
}

export async function ongletRestrictions(screen: Screen): Promise<void> {
  await screen.press('Restrictions');
}
