import { describe, expect, it } from 'vitest';
import { httpSosService } from '../src/sos/service';
import { titreSos } from '../src/sos/view';

/**
 * ═══ SOS-SANS-NOM — an SOS raised on a phone where nobody was signed in ═══
 *
 * A rider in danger does not have to sign in first, so Séra's book can hold an
 * open alert with no rider: `riderId: null` and `unnamed: true`, no phone id,
 * and `onShift: false` / `activeCourseId: null` meaning « the phone did not
 * say », never « not on a course ». The console's port must read such an alert
 * as open — an alert in the book and on no screen reads as « no alert » — and
 * must never look a rider up for it: there is nobody to look up.
 *
 * A row with no rider that Séra did NOT mark unnamed is not that alert, and
 * stays unread exactly as before.
 *
 * The rows below are Séra's `/ops/sos` rows as its read gives them: the ruled
 * fields, plus the `ackSeconds` the read adds to every row. The same rows are
 * raised and read on the REAL Séra worker in `sos-sans-nom.e2e.test.ts`.
 */

const BASE = 'http://sera.test';
const T1 = '2026-11-30T16:40:00.000Z';
const T2 = '2026-11-30T16:45:00.000Z';

const sansNom = (commandId: string, receivedAt: string) => ({
  commandId,
  riderId: null,
  unnamed: true,
  hours: 'in_hours',
  onShift: false,
  activeCourseId: null,
  raisedAt: receivedAt,
  receivedAt,
  state: 'open',
  acknowledgedAt: null,
  acknowledgedBy: null,
  ackSeconds: null,
});

const nomme = (commandId: string, riderId: string, receivedAt: string, activeCourseId: string | null) => ({
  commandId,
  riderId,
  hours: 'in_hours',
  onShift: true,
  activeCourseId,
  raisedAt: receivedAt,
  receivedAt,
  state: 'open',
  acknowledgedAt: null,
  acknowledgedBy: null,
  ackSeconds: null,
});

const fiche = (riderId: string, displayName: string, phoneAlias: string) => ({
  riderId,
  displayName,
  phoneAlias,
  certified: true,
  assignable: true,
  shift: { status: 'on_shift', startedAt: T1, confirmedBy: 'server' },
  privacyAck: { ackAt: T1, noticeVersion: 'v1' },
});

/** Séra's two ops reads, and every request the port made. */
function sera(incidents: readonly unknown[], riders: readonly unknown[] = []) {
  const appels: string[] = [];
  const fetchFn = async (input: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(input).pathname;
    appels.push(`${init?.method ?? 'GET'} ${path}`);
    if (path === '/ops/sos') return Response.json({ ok: true, incidents });
    if (path === '/ops/riders') return Response.json({ ok: true, riders });
    return Response.json({ ok: false, reason: 'not_found' }, { status: 404 });
  };
  return { appels, port: httpSosService(BASE, 'cle-ops-fondateur', fetchFn) };
}

describe('the SOS port reads an alert raised where no rider was signed in', () => {
  it('as open, with no name, no number and no course said — and asks no roster for it', async () => {
    const { appels, port } = sera([sansNom('sos-inconnu-1', T1)]);
    const lu = await port.lire();
    expect(lu, JSON.stringify(lu)).toEqual({
      kind: 'ok',
      ouverts: [{ commandId: 'sos-inconnu-1', riderId: null, nom: null, telephone: null, enCourse: null, recuA: T1 }],
    });
    expect(appels, 'nobody to look up: the SOS list only').toEqual(['GET /ops/sos']);
  });

  it('beside a named alert: newest first, the roster asked once, and only the named one carries a name and a course', async () => {
    const { appels, port } = sera(
      [nomme('sos-nomme-1', 'rider-1', T1, 'course-7'), sansNom('sos-inconnu-2', T2)],
      [fiche('rider-1', 'Awa Sos', '70 11 22 33')],
    );
    const lu = await port.lire();
    expect(lu, JSON.stringify(lu)).toEqual({
      kind: 'ok',
      ouverts: [
        { commandId: 'sos-inconnu-2', riderId: null, nom: null, telephone: null, enCourse: null, recuA: T2 },
        { commandId: 'sos-nomme-1', riderId: 'rider-1', nom: 'Awa Sos', telephone: '70 11 22 33', enCourse: true, recuA: T1 },
      ],
    });
    expect(appels, 'the SOS list, then the roster once for the named alert').toEqual(['GET /ops/sos', 'GET /ops/riders']);
  });

  it('a row with no rider that Séra did not mark unnamed stays unread, as before', async () => {
    const sansMarque = { ...sansNom('sos-sans-marque', T1) } as Record<string, unknown>;
    delete sansMarque['unnamed'];
    const marqueFausse = { ...sansNom('sos-marque-fausse', T1), unnamed: false };
    const marqueTexte = { ...sansNom('sos-marque-texte', T1), unnamed: 'true' };
    const sansCle = { ...sansNom('sos-sans-cle', T1) } as Record<string, unknown>;
    delete sansCle['riderId'];
    const { appels, port } = sera([sansMarque, marqueFausse, marqueTexte, sansCle]);
    expect(await port.lire()).toEqual({ kind: 'ok', ouverts: [] });
    expect(appels).toEqual(['GET /ops/sos']);
  });

  it('an answered alert with no rider is not open', async () => {
    const { port } = sera([{ ...sansNom('sos-inconnu-3', T1), state: 'acknowledged', acknowledgedAt: T2, acknowledgedBy: 'founder', ackSeconds: 300 }]);
    expect(await port.lire()).toEqual({ kind: 'ok', ouverts: [] });
  });
});

describe('titreSos — an alert with no rider is said as from an unknown rider', () => {
  it('never a rider id, never a guessed name', () => {
    expect(titreSos({ riderId: null, nom: null, telephone: null })).toBe("SOS d'un coursier inconnu");
  });
});
