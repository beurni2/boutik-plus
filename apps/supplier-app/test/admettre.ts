import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { serialize } from 'node:v8';

/**
 * The founder admits a supplier by the name he types, and Boutik+ gives the
 * number — on the real offer Worker of a seam. Every seam that needs a
 * supplier with a code goes through here and uses the number the book
 * returns, never a number it made up.
 *
 * A suite that names the number in its own constants (F-0001 for the first
 * admission on an empty book, F-0002 for the next…) asserts that the book
 * returned exactly that number before it uses it.
 */

type Porte = { dispatchFetch(url: string, init?: unknown): Promise<Response> };

export async function admettre(offre: Porte, base: string, cleOps: string, nom: string): Promise<{ supplierId: string; code: string }> {
  const res = await offre.dispatchFetch(`${base}/fulfillment/supplier-code`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cleOps}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nom }),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`admettre « ${nom} »: ${res.status} ${text}`);
  const json = JSON.parse(text) as { supplierId?: unknown; code?: unknown };
  if (typeof json.supplierId !== 'string' || typeof json.code !== 'string') throw new Error(`admettre « ${nom} »: ${text}`);
  return { supplierId: json.supplierId, code: json.code };
}

/** Every stored object file under a Worker's persist folder. */
function magasins(dir: string): string[] {
  const trouves: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else if (p.endsWith('.sqlite') && !p.includes('metadata')) trouves.push(p);
    }
  };
  marcher(dir);
  return trouves;
}

function tient(fichier: string, cle: string): boolean {
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) return false;
    return db.prepare('select 1 from _cf_KV where key = ?').get(cle) !== undefined;
  } finally {
    db.close();
  }
}

/**
 * A supplier the book knew BEFORE Boutik+ gave numbers — the app's own
 * built-in founder id is one. The book refuses a typed number now, so his row
 * can only be the one the previous release left: written into the book's own
 * store while its Worker is stopped, cut (`revokedAt`), so his way back is
 * the founder's « Redonner un code » — the re-code the seam then makes.
 * `demarrer` starts the offer Worker on `persist`, the same way both times.
 */
export async function avecLigneDAvant<M extends Porte & { dispose(): Promise<void> }>(
  demarrer: () => M,
  persist: string,
  base: string,
  cleOps: string,
  supplierId: string,
): Promise<M> {
  const avant = demarrer();
  // The book writes its store on its first write: the founder's switch, set as it ships (off).
  const res = await avant.dispatchFetch(`${base}/fulfillment/limite-provisoire`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cleOps}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ actif: false }),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`ligne d'avant « ${supplierId} »: ${res.status} ${text}`);
  await avant.dispose();
  const livres = magasins(persist).filter((f) => tient(f, 'limiteprovisoire'));
  if (livres.length !== 1) throw new Error(`ligne d'avant « ${supplierId} »: ${livres.length} stored books, not one`);
  const db = new DatabaseSync(livres[0]!);
  try {
    db.prepare('insert into _cf_KV (key, value) values (?, ?)').run(
      `suppliercode:${supplierId}`,
      serialize({ mintedAt: '2026-08-02T08:00:00.000Z', revokedAt: '2026-09-01T08:00:00.000Z' }),
    );
  } finally {
    db.close();
  }
  return demarrer();
}
