import { describe, expect, it } from 'vitest';
import { CLE_SANS_ADRESSE, PREFIXE_FONDATEUR, RETRY_AFTER_S, admisFondateur, cleAdresse, cleAppelant, refusLimite, type Limiteur } from '../worker/limite.js';

/**
 * PLAFONDS-PORTES-1 — the pure rules of the founder's door's ceiling: who the
 * caller is, what « open » means when no ceiling can be asked, and what a
 * refusal says. The real binding, counting real asks on the real bundle, is
 * `plafond-televersement.e2e.test.ts`; that the public address counts nothing
 * since its upload door closed is there too, and in
 * `porte-publique-fermee.e2e.test.ts`.
 */

function limiteur(reponses: boolean[]): Limiteur & { cles: string[] } {
  const cles: string[] = [];
  return {
    cles,
    async limit({ key }) {
      cles.push(key);
      const success = reponses.shift();
      if (success === undefined) throw new Error('scripted limiter exhausted');
      return { success };
    },
  };
}

const requete = (ip?: string): Request =>
  new Request('https://media/media', ip === undefined ? { method: 'POST' } : { method: 'POST', headers: { 'CF-Connecting-IP': ip } });

describe('the caller is the address the edge stamped', () => {
  it('keys on CF-Connecting-IP, and on one fixed word when the edge stamped none', () => {
    expect(cleAppelant(requete('203.0.113.9'))).toBe('203.0.113.9');
    expect(cleAppelant(requete())).toBe(CLE_SANS_ADRESSE);
  });

  it('keys an IPv6 caller on its /48 — one site, however many /64s it hands out — and leaves IPv4 whole', () => {
    expect(cleAdresse('203.0.113.9')).toBe('203.0.113.9');
    expect(cleAdresse('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1::/48');
    expect(cleAdresse('2001:DB8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:db8:1::/48');
    // Two /64s of one /48 are one caller; the next /48 is another.
    expect(cleAdresse('2001:db8:1:3::1')).toBe('2001:db8:1::/48');
    expect(cleAdresse('2001:db8:1:ffff::1')).toBe('2001:db8:1::/48');
    expect(cleAdresse('2001:db8:2:2::1')).toBe('2001:db8:2::/48');
    expect(cleAdresse('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(cleAdresse('::1')).toBe('0:0:0::/48');
    expect(cleAdresse('fe80::')).toBe('fe80:0:0::/48');
    expect(cleAdresse('2001:0db8:0001:0002::5')).toBe('2001:db8:1::/48');
    // An IPv4-mapped form is an IPv4 caller and stays whole.
    expect(cleAdresse('::ffff:203.0.113.9')).toBe('::ffff:203.0.113.9');
    expect(cleAppelant(requete('2001:db8:1:2:3:4:5:6'))).toBe('2001:db8:1::/48');
  });
});

describe('admisFondateur — the founder’s doors keep a count', () => {
  it('asks the binding under his own name for the caller’s address, and answers its word', async () => {
    const l = limiteur([true, false]);
    expect(await admisFondateur(l, requete('2001:db8:1:2::9'))).toBe(true);
    expect(await admisFondateur(l, requete('2001:db8:1:2::9'))).toBe(false);
    expect(PREFIXE_FONDATEUR).toBe('fondateur:');
    expect(l.cles).toEqual(['fondateur:2001:db8:1::/48', 'fondateur:2001:db8:1::/48']);
  });

  it('FAIL OPEN: no binding, or a binding that throws, leaves his doors open — a platform hiccup is not a refusal', async () => {
    const casse: Limiteur = {
      async limit() {
        throw new Error('binding unavailable');
      },
    };
    expect(await admisFondateur(undefined, requete('203.0.113.9'))).toBe(true);
    expect(await admisFondateur(casse, requete('203.0.113.9'))).toBe(true);
  });
});

describe('the refusal', () => {
  it('is 429 by name, in the media doors’ own { error } shape, with a Retry-After of one minute', async () => {
    const res = refusLimite();
    expect(res.status).toBe(429);
    expect(RETRY_AFTER_S).toBe(60);
    expect(res.headers.get('Retry-After')).toBe('60');
    expect(await res.json()).toEqual({ error: 'too_many_requests' });
  });
});
