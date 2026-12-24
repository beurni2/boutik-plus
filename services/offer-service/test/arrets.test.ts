import { describe, expect, it } from 'vitest';
import { CATEGORIE_MAX, lireActe } from '../src/arrets.js';
import { OfferDO } from '../worker/offer-do.js';
import { etatCompteur } from './doubles/stockage-compteur.js';

/**
 * WHAT IS KEPT OF EACH STOP — the real object that holds the stop list, over
 * the counting storage. Master Reference, the ops desk: « Append-only. Every
 * ops action: who, what, why, when ». Only his key reaches it, so « who » is
 * him: each act that changes something leaves one line, never rewritten.
 */
const poser = async (o: OfferDO, category: string, stopped: boolean): Promise<{ category: string; since: string }[]> => {
  const res = await o.fetch(new Request('https://do/arrets', { method: 'POST', body: JSON.stringify({ category, stopped }) }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { categories: { category: string; since: string }[] }).categories;
};

describe('the object that holds the stop list', () => {
  it('writes one line per act that changed something, in order, and none for an act already done', async () => {
    const etat = etatCompteur();
    const o = new OfferDO(etat as unknown as DurableObjectState, {});
    const [un] = await poser(o, 'Chaussures', true);
    const rien = etat.storage.rowsWritten;
    expect(await poser(o, 'Chaussures', true)).toEqual([un]);
    expect(await poser(o, 'Sacs', false)).toEqual([un]);
    expect(etat.storage.rowsWritten, 'an act that changed nothing wrote something').toBe(rien);
    const [, deux] = await poser(o, 'Sacs', true);
    expect(await poser(o, 'Chaussures', false)).toEqual([deux]);
    const lignes = [...(await etat.storage.list<{ at: string }>({ prefix: 'arret-' })).values()];
    expect(lignes.map(({ at: _at, ...l }) => l)).toEqual([
      { seq: 1, category: 'Chaussures', stopped: true },
      { seq: 2, category: 'Sacs', stopped: true },
      { seq: 3, category: 'Chaussures', stopped: false },
    ]);
    expect(lignes[0]!.at).toBe(un!.since);
    expect(lignes[1]!.at).toBe(deux!.since);
  });

  it('a second act never touches the line of the first', async () => {
    const etat = etatCompteur();
    const o = new OfferDO(etat as unknown as DurableObjectState, {});
    await poser(o, 'Vase', true);
    const premiere = structuredClone(etat.storage.data.get('arret-000001'));
    await poser(o, 'Vase', false);
    await poser(o, 'Vase', true);
    expect(etat.storage.data.get('arret-000001')).toEqual(premiere);
    expect([...etat.storage.data.keys()].sort()).toEqual(['arret-000001', 'arret-000002', 'arret-000003', 'arrets']);
  });
});

describe('his act, as the door reads it', () => {
  it('the longest label is taken, one letter more is not; the label is kept as typed', () => {
    expect(lireActe({ category: 'x'.repeat(CATEGORIE_MAX), stopped: true })).not.toBeNull();
    expect(lireActe({ category: 'x'.repeat(CATEGORIE_MAX + 1), stopped: true })).toBeNull();
    expect(lireActe({ stopped: false, category: "Jeux d'extérieur" })).toEqual({ category: "Jeux d'extérieur", stopped: false });
  });
});
