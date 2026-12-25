import React from 'react';
import type { ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { mountEcran } from './rendu';
import { Btn, Field, Notice } from '../src/ui/r2/kit';
import { SP } from '../src/ui/r2/tokens';

/**
 * CLE-SECRETE-1 + ANNONCE-1 + ECRAN-ARRETE-1 — three promises of the shared building blocks.
 *
 * A key box takes the key exactly as typed: no capital put on its first
 * letter, no spelling fixed, nothing kept in the browser's form memory. And a
 * notice tells a screen reader it appeared: a warning cuts in, the rest waits
 * its turn (the console's small toasts already did; the notices did not). And a
 * button is never wider than the row it stands in: « Appeler » and a long name
 * ran 230 px off a card on a 320 px phone (measured in Chromium).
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

describe('a button stays inside its row', () => {
  it('each kind asks for its row’s width at most, so a long name folds instead of running off the card', async () => {
    const screen = await mountEcran(
      <>
        {(['primary', 'secondary', 'quiet', 'danger'] as const).map((kind) => (
          <Btn key={kind} kind={kind} label="Appeler Coopérative des tisserandes de Ziniaré et environs" onPress={() => {}} />
        ))}
      </>,
    );
    const styles = hote(screen.tree.root, 'Pressable').map((n) => {
      const style: unknown = n.props['style'];
      return (typeof style === 'function' ? style({ pressed: false }) : style) as { maxWidth?: unknown; paddingVertical?: unknown };
    });
    const pliable = { maxWidth: '100%', paddingVertical: SP.x2 };
    expect(styles.map(({ maxWidth, paddingVertical }) => ({ maxWidth, paddingVertical }))).toEqual([pliable, pliable, pliable, pliable]);
    screen.unmount();
  });
});
