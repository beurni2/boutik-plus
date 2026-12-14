/**
 * BOUTIK-R2 phase 4c — the ONE file both of the console's Shop+ desks come
 * in: « Revendeuses » and « Paramètres ». Paramètres draws the live codes and
 * key C's door with Revendeuses' own parts; loaded as two files, those shared
 * parts would be moved by the web build into the console's FIRST load
 * (measured: +3 981 B, 11 B under the signed limit). Loaded as one, they come
 * only when he opens either room.
 */
export { ZoneRevendeuses } from './revendeuses';
export { ZoneParametres } from './parametres';
