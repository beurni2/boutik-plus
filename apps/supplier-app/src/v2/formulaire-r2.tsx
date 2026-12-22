import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { PageHead } from '../ui/r2/kit';
import { Icon } from './components';

/**
 * BOUTIK-R2 phase 2b — the catalogue's own pieces (the product form, the
 * product's page), on the pack's tokens.
 * CONSOLE-ONLY, on purpose: the supplier page imports the shared kit, and
 * Metro ships every line of a file it imports; kept here, these cost the
 * supplier page nothing.
 */

/**
 * A page one step down from a list: « Retour » when there is a way back, the
 * title, then the work in one reading column. The product form, its publish
 * result, the product's page and its photos use it, so the frame never jumps
 * between a step and its outcome (pack F-08, F-13 to F-15).
 */
export function PageRetour({ titre, sous, onRetour, entete, pied, children }: {
  titre: string;
  sous?: string | undefined;
  /** No way back while a send is in flight: leaving cannot cancel it. */
  onRetour?: (() => void) | undefined;
  entete?: ReactNode;
  pied?: ReactNode;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <View style={{ flex: 1, backgroundColor: R.canvas }}>
      <EnteteRetour titre={titre} sous={sous} onRetour={onRetour} entete={entete} />
      <ScrollView contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, gap: SP.x4, maxWidth: LAYOUT.maxReading, width: '100%', alignSelf: 'center' }} showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
      {pied}
    </View>
  );
}

/** The head of a page one step down: « Retour », the title, then what the
 *  page puts under it. The photo Studio uses it alone, because its work fills
 *  the room left rather than scrolling. */
export function EnteteRetour({ titre, sous, onRetour, entete }: {
  titre: string;
  sous?: string | undefined;
  onRetour?: (() => void) | undefined;
  entete?: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <View style={{ paddingHorizontal: large ? SP.x8 : SP.x4, paddingTop: SP.x3, paddingBottom: entete === undefined ? SP.x3 : 0, gap: SP.x3, backgroundColor: R.surface, borderBottomWidth: 1, borderBottomColor: R.border }}>
      {onRetour !== undefined && (
        <Pressable onPress={onRetour} accessibilityRole="button" accessibilityLabel={t('nav.retour')} style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x1, alignSelf: 'flex-start' }}>
          <Icon name="chevronLeft" size={SP.x5} stroke={R.brand} />
          <Text style={ty(TY.bodyStrong, R.brand)}>{t('nav.retour')}</Text>
        </Pressable>
      )}
      <PageHead title={titre} {...(sous !== undefined ? { sub: sous } : {})} wide={large} />
      {entete}
    </View>
  );
}

/** One choice among several (a category, a supplier): the chosen one is stated.
 *  A supplier's name can be longer than a phone is wide: it goes to a second
 *  line inside its own box, never past the edge of the screen. */
export function Choix({ label, actif, onPress }: { label: string; actif: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      aria-checked={actif}
      style={{ minHeight: LAYOUT.minTarget, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: SP.x4, paddingVertical: SP.x2, borderRadius: RAD.control, borderWidth: 1, borderColor: actif ? R.brand : R.controlBorder, backgroundColor: actif ? R.brandSoft : R.surface }}
    >
      <Text style={ty(actif ? TY.bodyStrong : TY.body, actif ? R.ink : R.muted)}>{label}</Text>
    </Pressable>
  );
}

/** A row of choices that wraps on a narrow phone. */
export function ChoixListe({ children }: { children: ReactNode }) {
  return <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>{children}</View>;
}

/**
 * A number with « − » and « + » beside it. The field's label names the box AND
 * both buttons, so a screen reader never says only « 10000 » (F-50). With
 * `onChangeText` the number is typed; without it, it is only stepped.
 */
export function Compteur({ label, value, onMinus, onPlus, onChangeText }: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  onChangeText?: (v: string) => void;
}) {
  const bouton = (nom: 'minus' | 'plus', onPress: () => void) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} — ${t(nom === 'minus' ? 'nav.moins' : 'nav.plus')}`}
      style={{ width: LAYOUT.minTarget, minHeight: LAYOUT.minTarget, alignItems: 'center', justifyContent: 'center', borderRadius: RAD.control, borderWidth: 1, borderColor: R.controlBorder, backgroundColor: R.surface }}
    >
      <Icon name={nom} size={SP.x5} stroke={R.ink} />
    </Pressable>
  );
  return (
    <View style={{ gap: SP.x1 }}>
      <Text style={ty(TY.denseStrong, R.ink)}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x2 }}>
        {bouton('minus', onMinus)}
        {onChangeText === undefined ? (
          <Text style={[ty(TY.bodyStrong, R.ink), { flex: 1, textAlign: 'center' }]} numberOfLines={1}>{value}</Text>
        ) : (
          <TextInput
            accessibilityLabel={label}
            value={value}
            onChangeText={onChangeText}
            keyboardType="number-pad"
            selectTextOnFocus
            style={{ ...ty(TY.bodyStrong, R.ink), flex: 1, minHeight: LAYOUT.minTarget, textAlign: 'center', borderWidth: 1, borderColor: R.controlBorder, borderRadius: RAD.control, backgroundColor: R.surface }}
          />
        )}
        {bouton('plus', onPlus)}
      </View>
    </View>
  );
}

/** One fact of the full statement: its label, and what he typed or chose, in full. */
export function Ligne({ label, valeur, fort }: { label: string; valeur: string; fort?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SP.x3, paddingVertical: SP.x1 }}>
      <Text style={ty(TY.dense, R.muted)}>{label}</Text>
      <Text style={[ty(fort === true ? TY.bodyStrong : TY.denseStrong, fort === true ? R.brand : R.ink), { flexShrink: 1, textAlign: 'right' }]}>{valeur}</Text>
    </View>
  );
}

/**
 * A row of tabs over one list (pack C05, phase 3a « Commandes »): the open one
 * stated, each with the count of what it holds when the count is known. It
 * scrolls sideways on a phone rather than wrap, so the list never jumps down.
 * Label and count are two words, so « Incidents » reads alone.
 */
export function Onglets({ items }: {
  items: readonly { cle: string; label: string; n?: number | undefined; actif: boolean; onPress: () => void }[];
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SP.x1 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: SP.x1, borderBottomWidth: 1, borderBottomColor: R.border }}>
        {items.map((c) => (
          <Pressable
            key={c.cle}
            onPress={c.onPress}
            accessibilityRole="tab"
            // « Tous, 3 » — the word and its count heard apart, never « Tous3 ».
            accessibilityLabel={c.n === undefined ? c.label : `${c.label}, ${String(c.n)}`}
            aria-selected={c.actif}
            style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x1, paddingHorizontal: SP.x3, borderBottomWidth: SP.x1, borderBottomColor: c.actif ? R.brand : 'transparent' }}
          >
            <Text style={ty(c.actif ? TY.bodyStrong : TY.body, c.actif ? R.ink : R.muted)}>{c.label}</Text>
            {c.n !== undefined && <Text style={ty(TY.metaStrong, c.actif ? R.brand : R.muted)}>{String(c.n)}</Text>}
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}
