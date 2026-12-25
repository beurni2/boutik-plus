/**
 * SUIVI-VRAI-1 — the name an order carries in the console's sentences: the
 * last six letters and digits of its number, in capitals. Written here apart
 * from the app's own rule, so a walk never agrees with a broken one.
 */
export const court = (orderId: string): string => orderId.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
