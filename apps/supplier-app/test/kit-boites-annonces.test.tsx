import React from 'react';
import type { ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { mountEcran } from './rendu';
import { Field, Notice } from '../src/ui/r2/kit';

/**
 * CLE-SECRETE-1 + ANNONCE-1 — two promises of the shared building blocks.
 *
 * A key box takes the key exactly as typed: no capital put on its first
 * letter, no spelling fixed, nothing kept in the browser's form memory. And a
 * notice tells a screen reader it appeared: a warning cuts in, the rest waits
 * its turn (the console's small toasts already did; the notices did not).
 *
 * Bound: these read what the app ASKS of the host — never how anything looks.
 */

const hote = (racine: ReactTestInstance, type: string): ReactTestInstance[] =>
  racine.findAll((n) => n.type === type);

describe('a key box keeps the key exactly as typed', () => {
  it('« secret »: no capital, no correction, no spelling, no form memory', async () => {
    const screen = await mountEcran(<Field label="Votre clé" value="" onChangeText={() => {}} secret />);
    const [boite] = hote(screen.tree.root, 'TextInput');
    expect(boite!.props['autoCapitalize']).toBe('none');
    expect(boite!.props['autoCorrect']).toBe(false);
    expect(boite!.props['spellCheck']).toBe(false);
    expect(boite!.props['autoComplete']).toBe('off');
    screen.unmount();
  });

  it('a plain box asks nothing of the host, and a code box still writes capitals', async () => {
    const screen = await mountEcran(
      <>
        <Field label="Nom" value="" onChangeText={() => {}} />
        <Field label="Code" value="" onChangeText={() => {}} code />
      </>,
    );
    const [simple, code] = hote(screen.tree.root, 'TextInput');
    expect(simple!.props['autoComplete']).toBeUndefined();
    expect(simple!.props['autoCapitalize']).toBeUndefined();
    expect(code!.props['autoCapitalize']).toBe('characters');
    expect(code!.props['autoCorrect']).toBe(false);
    screen.unmount();
  });
});

describe('a notice tells a screen reader that it appeared', () => {
  it('a warning or a danger cuts in; information and success wait their turn', async () => {
    const screen = await mountEcran(
      <>
        <Notice tone="warning">a</Notice>
        <Notice tone="danger">b</Notice>
        <Notice tone="info">c</Notice>
        <Notice tone="success" check>d</Notice>
      </>,
    );
    const annonces = hote(screen.tree.root, 'View').filter((n) => n.props['aria-live'] !== undefined);
    expect(annonces.map((n) => [n.props['role'], n.props['aria-live']])).toEqual([
      ['alert', 'assertive'],
      ['alert', 'assertive'],
      ['status', 'polite'],
      ['status', 'polite'],
    ]);
    screen.unmount();
  });
});
