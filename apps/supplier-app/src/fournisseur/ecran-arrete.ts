import { readStoredCode, resolveFournisseurService, type ArretEcran } from './service';

/**
 * ECRAN-ARRETE-1 — THE PAGE STOPPED: IT TELLS BOUTIK+.
 *
 * A supplier whose page shows « L'écran s'est arrêté » may reload it and go
 * on, or give up and say nothing. The page says it itself, under their code,
 * and the founder's console shows whom to call.
 *
 * What leaves is the error's NAME and where in the page's own files it came
 * from. Never its words: they can hold what was on the screen, a buyer's name
 * among it.
 *
 * It asks nothing newer of the browser than the page's own files do: a phone
 * that lacks something is one whose page stops.
 */

/** The page's own files, in any browser's list of places: `index-<hash of the build>.js:12:3456`. */
const PLACE = /[\w-]{1,51}-[0-9a-f]{8,64}\.js:\d{1,7}:\d{1,7}/g;
const PLACES_MAX = 5;

function lire(erreur: unknown): ArretEcran {
  const { name, stack } = erreur instanceof Error ? erreur : { name: 'Error', stack: undefined };
  return {
    erreur: /^\w{1,40}$/.test(name) ? name : 'Error',
    // Eight letters of the hash name the build; the rest is length on his screen.
    ou: (stack?.match(PLACE) ?? []).slice(0, PLACES_MAX).map((p) => p.replace(/([0-9a-f]{8})[0-9a-f]*\.js/, '$1')),
  };
}

/** True once Boutik+ has it: the screen says so only then. */
export async function direEcranArrete(erreur: unknown): Promise<boolean> {
  const code = readStoredCode();
  const service = resolveFournisseurService();
  return code !== null && service !== null && (await service.direArret(code, lire(erreur)));
}
