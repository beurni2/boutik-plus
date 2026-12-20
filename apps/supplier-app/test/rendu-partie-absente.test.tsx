import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountEcran } from './rendu';
import { PartieAbsente } from '../src/ui/r2/partie-absente';

/**
 * RECHARGER-1 — what a part of the page says when its file did not come, and
 * the two ways out it offers. The browser's own reload is a host boundary: it
 * is the only thing stood in for here.
 *
 * Bound: nothing about how it looks.
 */

const lieuAvant = (globalThis as { location?: unknown }).location;
afterEach(() => {
  (globalThis as { location?: unknown }).location = lieuAvant;
});

describe('a part of the page that did not come', () => {
  it('says so, and « Recharger la page » reloads the page; « Réessayer » asks for the file again', async () => {
    const reload = vi.fn();
    (globalThis as { location?: unknown }).location = { reload };
    const reessayer = vi.fn();
    const screen = await mountEcran(<PartieAbsente titre="Incidents" onReessayer={reessayer} />);
    expect(screen.shows('Incidents')).toBe(true);
    expect(screen.shows("Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.")).toBe(true);
    await screen.press('Recharger la page');
    expect(reload).toHaveBeenCalledTimes(1);
    await screen.press('Réessayer');
    expect(reessayer).toHaveBeenCalledTimes(1);
    screen.unmount();
  });

  it('where the host has no page to reload, only « Réessayer » is offered — never a dead button', async () => {
    (globalThis as { location?: unknown }).location = undefined;
    const reessayer = vi.fn();
    const screen = await mountEcran(<PartieAbsente onReessayer={reessayer} />);
    expect(screen.canPress('Recharger la page')).toBe(false);
    await screen.press('Réessayer');
    expect(reessayer).toHaveBeenCalledTimes(1);
    screen.unmount();
  });
});
