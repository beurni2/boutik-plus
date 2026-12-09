import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BEARER_HEADER,
  BEARER_PREFIX,
  FOUNDER_KEY_MIN_LENGTH,
  WRITE_KEY_HEADER,
  founderKey,
  rejectUnauthorizedBearer,
  rejectUnauthorizedWriteAgainst,
} from '../src/index.js';

/**
 * A FOUNDER KEY HAS A FLOOR OF 32 CHARACTERS.
 *
 * The founder's own keys open every order and every photograph. A configured
 * value shorter than the floor counts as no key at all: the door answers
 * exactly as it does when the key is not set — and the floor is applied BEFORE
 * any compare, so a short value never meets what a caller presents.
 *
 * Locked here through both shared gates, because the offer service's desks use
 * the Bearer one and the photo removal door the X-Write-Key one.
 */

const COURTE = 'k'.repeat(FOUNDER_KEY_MIN_LENGTH - 1);
const JUSTE = 'j'.repeat(FOUNDER_KEY_MIN_LENGTH);
const LONGUE = 'l'.repeat(FOUNDER_KEY_MIN_LENGTH * 2);

type Rejet = (request: Request, secret: string | undefined, next: string | undefined) => Promise<Response | null>;
interface Porte {
  readonly nom: string;
  readonly avec: (valeur: string) => Request;
  readonly rejette: Rejet;
}
const PORTES: readonly Porte[] = [
  {
    nom: 'the Bearer gate',
    avec: (v) => new Request('https://svc.test/x', { headers: { [BEARER_HEADER]: `${BEARER_PREFIX}${v}` } }),
    rejette: rejectUnauthorizedBearer,
  },
  {
    nom: 'the X-Write-Key gate',
    avec: (v) => new Request('https://svc.test/x', { method: 'POST', body: 'x', headers: { [WRITE_KEY_HEADER]: v } }),
    rejette: rejectUnauthorizedWriteAgainst,
  },
];

/** The gate as the services call it: the floor on both configured values, then the shared compare. */
const derriereLePlancher = (porte: Porte, presente: string, x: string | undefined, suivante: string | undefined) =>
  porte.rejette(porte.avec(presente), founderKey(x), founderKey(suivante));

/** Every byte string the platform's HMAC was asked to sign, as text. */
function signes(): { lus: () => string[] } {
  const sign = vi.spyOn(crypto.subtle, 'sign');
  return { lus: () => sign.mock.calls.map((c) => new TextDecoder().decode(c[2] as Uint8Array)) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('founderKey — the floor itself', () => {
  it('is 32 characters', () => {
    expect(FOUNDER_KEY_MIN_LENGTH).toBe(32);
  });

  it('keeps a value of 32 characters or more, as it is', () => {
    expect(founderKey(JUSTE)).toBe(JUSTE);
    expect(founderKey(LONGUE)).toBe(LONGUE);
  });

  it('turns a shorter value, an empty one and an unset one into no key at all', () => {
    expect(founderKey(COURTE)).toBeUndefined();
    expect(founderKey('k')).toBeUndefined();
    expect(founderKey('')).toBeUndefined();
    expect(founderKey(undefined)).toBeUndefined();
  });
});

for (const porte of PORTES) {
  describe(`${porte.nom} behind the floor`, () => {
    it('a key of 31 characters opens nothing — not even to a caller who presents exactly it — and the answer is byte-identical to an unset key', async () => {
      const courte = await derriereLePlancher(porte, COURTE, COURTE, undefined);
      const courteSuivante = await derriereLePlancher(porte, COURTE, undefined, COURTE);
      const lesDeux = await derriereLePlancher(porte, COURTE, COURTE, COURTE);
      const nonPosee = await derriereLePlancher(porte, COURTE, undefined, undefined);
      const reponses = [courte, courteSuivante, lesDeux, nonPosee];
      expect(reponses.map((r) => r?.status)).toEqual([401, 401, 401, 401]);
      const corps = await Promise.all(reponses.map((r) => r!.text()));
      expect(new Set(corps).size).toBe(1);
      expect(corps[0]).toBe(JSON.stringify({ error: 'unauthorized' }));
    });

    it('a key of exactly 32 characters opens, as the key or as its next value', async () => {
      expect(await derriereLePlancher(porte, JUSTE, JUSTE, undefined)).toBeNull();
      expect(await derriereLePlancher(porte, JUSTE, undefined, JUSTE)).toBeNull();
    });

    it('a short key beside a long next value: the long one opens, the short one still opens nothing', async () => {
      expect(await derriereLePlancher(porte, LONGUE, COURTE, LONGUE)).toBeNull();
      expect((await derriereLePlancher(porte, COURTE, COURTE, LONGUE))?.status).toBe(401);
    });

    it('the floor runs before any compare: a short key never reaches the HMAC, and the work done is the work an unset key gets', async () => {
      const court = signes();
      await derriereLePlancher(porte, COURTE, COURTE, COURTE);
      const lusCourt = court.lus();
      vi.restoreAllMocks();
      const vide = signes();
      await derriereLePlancher(porte, COURTE, undefined, undefined);
      const lusVide = vide.lus();

      // What was compared: what the caller presented, and the empty value — never the short key on the service's side.
      expect(lusCourt).toEqual(lusVide);
      expect(lusCourt.filter((s) => s === COURTE)).toHaveLength(2); // the presented value, once per compare
      expect(lusCourt).toHaveLength(4);
      // Control: a key at the floor IS compared — the HMAC sees it on the service's side.
      vi.restoreAllMocks();
      const juste = signes();
      await derriereLePlancher(porte, COURTE, JUSTE, undefined);
      expect(juste.lus()).toContain(JUSTE);
    });
  });
}
