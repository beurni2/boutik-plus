import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ONE « PRÊT » STAND-IN FOR EVERY OFFER TEST.
 *
 * Séra's answer to `POST /intake/readiness` is composed in one place,
 * `sera-pret.ts`, from the Séra stand-in that is certified against the forms
 * Séra recorded. A test written with its own success answer can say what the
 * real door never says (no `orderId`, a fact applied that the door would
 * refuse), and nothing would notice. So no test file writes the words only
 * that door answers with — `applied`, `older_fact_ignored`,
 * `as_of_in_future` — outside comments; it takes the answer from the shared
 * door and scripts only an outage, a held answer, or a wrong key or address.
 *
 * PAS_ENCORE names the files that still answer every Séra door but their own
 * with a plain success (the readiness door among them). Each is listed with
 * its reason, and the list cannot go stale: a file that no longer writes the
 * words must leave it.
 */

const ICI = import.meta.dirname;
const PARTAGE = 'sera-pret.ts';
const CE_FICHIER = 'pret-substitut-partage.test.ts';

const PAS_ENCORE = new Map<string, string>(
  [
    'annuler-colis-pret.e2e.test.ts',
    'colis.e2e.test.ts',
    'coursier-absent.e2e.test.ts',
    'plafond-portes.e2e.test.ts',
    'ramassage-verify.e2e.test.ts',
    'rayon-en-cours.e2e.test.ts',
    'retour-nomme.e2e.test.ts',
    'retour-rayon.e2e.test.ts',
    'retour-verify.e2e.test.ts',
    'stock-journal.e2e.test.ts',
  ].map((f) => [f, 'answers every Séra door but its code check with a plain success, the readiness door among them; not yet on the shared stand-in']),
);

/** The files moved onto the shared door: each imports it and calls it. */
const SUR_LE_PARTAGE = [
  'annuler-rembourser.e2e.test.ts',
  'colis-perdu-carnet.e2e.test.ts',
  'fils-messages.e2e.test.ts',
  'messages-partages.e2e.test.ts',
  'numero-donne.e2e.test.ts',
  'readiness-regle.e2e.test.ts',
  'rearme-pendant-envoi.e2e.test.ts',
  'retrait-paye.e2e.test.ts',
  'reveil-pendant-tournee.e2e.test.ts',
  'sera-readiness.e2e.test.ts',
];

/** Comments are prose about a stand-in, not the stand-in's answer. */
const sansCommentaires = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/gm, '$1');

const MOTS_DE_LA_PORTE = /\bapplied\s*:|older_fact_ignored|as_of_in_future/;

const tests = readdirSync(ICI).filter((f) => /\.ts$/.test(f) && f !== PARTAGE && f !== CE_FICHIER);
const lire = (f: string): string => sansCommentaires(readFileSync(join(ICI, f), 'utf8'));

describe('one « prêt » stand-in for every offer test', () => {
  it('reads the test folder (a scan of nothing proves nothing)', () => {
    expect(tests.length).toBeGreaterThan(SUR_LE_PARTAGE.length);
  });

  it('no test writes the readiness door\'s answer itself, outside the files named as not yet moved', () => {
    const fautifs = tests.filter((f) => !PAS_ENCORE.has(f) && MOTS_DE_LA_PORTE.test(lire(f)));
    expect(fautifs, 'take the answer from sera-pret.ts (portePret / refusPret) and script only outages').toEqual([]);
  });

  it('the not-yet list stays true: each file exists and still writes the words, with its reason', () => {
    for (const [f, raison] of PAS_ENCORE) {
      expect(tests, `${f} is gone — take it off the list`).toContain(f);
      expect(MOTS_DE_LA_PORTE.test(lire(f)), `${f} no longer writes the door's words — take it off the list`).toBe(true);
      expect(raison.trim().length).toBeGreaterThan(0);
    }
  });

  it('each moved test imports the shared door and calls it', () => {
    for (const f of SUR_LE_PARTAGE) {
      const src = lire(f);
      expect(src, `${f} does not import the shared door`).toMatch(/import \{[^}]*\bportePret\b[^}]*\} from '\.\/sera-pret\.js';/);
      // Named `porte`, not `pret`: several of these files have their own `pret` (the press of « prêt »).
      expect(src, `${f} never makes its door`).toMatch(/\bconst porte = portePret\(\);/);
      expect(src.match(/\bporte\(/g)?.length ?? 0, `${f} never asks its door`).toBeGreaterThan(0);
    }
  });

  it('the shared door is the certified Séra stand-in, asked for every answer', () => {
    const src = sansCommentaires(readFileSync(join(ICI, PARTAGE), 'utf8'));
    expect(src).toMatch(/from '\.\.\/\.\.\/fulfillment-service\/mocks\/sera-pickup-consumer-mock\.js'/);
    expect(src).toMatch(/new SeraPickupConsumerMock\(\)/);
    expect(src.match(/\.consumePickupSignal\(/g)?.length).toBe(2);
    expect(src).not.toMatch(MOTS_DE_LA_PORTE);
  });
});
