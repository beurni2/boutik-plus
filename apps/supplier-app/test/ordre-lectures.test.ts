import { describe, expect, it } from 'vitest';
import { ordreLectures } from '../src/ui/ordre-lectures';

/** ACTUALISER-VRAI-1 — which answer may write a list read again and again: the rule every room follows. */
describe('which answer writes the list', () => {
  it('the first reading: shown when it comes, a failure when it does not, and nothing to keep', () => {
    const o = ordreLectures();
    expect(o.tient()).toBe(false);
    expect(o.arrive(o.demander(), false)).toBe('echouer');
    expect(o.arrive(o.demander(), true)).toBe('ecrire');
    expect(o.tient()).toBe(true);
  });

  it('a later reading that gives nothing keeps what he reads', () => {
    const o = ordreLectures();
    o.arrive(o.demander(), true);
    expect(o.arrive(o.demander(), false)).toBe('garder');
    expect(o.arrive(o.demander(), true)).toBe('ecrire');
  });

  it('an answer older than the list on screen changes nothing, good or not', () => {
    for (const ok of [true, false]) {
      const o = ordreLectures();
      const lente = o.demander();
      expect(o.arrive(o.demander(), true)).toBe('ecrire');
      expect(o.arrive(lente, ok)).toBe('ignorer');
      expect(o.tient()).toBe(true);
    }
  });

  it('a good answer is shown while a newer one is on its way; a failure waits for the newer one', () => {
    const o = ordreLectures();
    o.arrive(o.demander(), true);
    const [une, deux, trois] = [o.demander(), o.demander(), o.demander()];
    expect(o.arrive(une, false)).toBe('ignorer');
    expect(o.arrive(deux, true)).toBe('ecrire');
    expect(o.arrive(trois, false)).toBe('garder');
  });

  it('nothing asked before his act counts, whatever it says', () => {
    for (const ok of [true, false]) {
      const o = ordreLectures();
      o.arrive(o.demander(), true);
      const avant = o.demander();
      o.acte();
      expect(o.tient(), 'the list on screen is from before it').toBe(false);
      const apres = o.demander();
      expect(o.arrive(avant, ok)).toBe('ignorer');
      expect(o.arrive(apres, false), 'and it is not kept').toBe('echouer');
      expect(o.arrive(avant, ok)).toBe('ignorer');
      expect(o.arrive(o.demander(), true)).toBe('ecrire');
      expect(o.tient()).toBe(true);
    }
  });

  it('the reading after his act stays when the minute that crossed it gives nothing', () => {
    const o = ordreLectures();
    o.arrive(o.demander(), true);
    o.acte();
    const [apres, minute] = [o.demander(), o.demander()];
    expect(o.arrive(apres, true)).toBe('ecrire');
    expect(o.arrive(minute, false)).toBe('garder');
  });

  it('each list has its own order', () => {
    const [a, b] = [ordreLectures(), ordreLectures()];
    a.arrive(a.demander(), true);
    expect(b.tient()).toBe(false);
    expect(b.demander()).toBe(1);
  });
});
