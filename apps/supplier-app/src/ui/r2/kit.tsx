/**
 * BOUTIK-R2 — the redesign's building blocks (pack R2, chapter 4 « component
 * contracts »): one primary button per action area, quiet secondaries, status
 * chips that always carry words, notices in four tones, fields with their
 * label above, cards with a hairline. Pure presentation: no reads, no writes.
 * Every touch target is at least 48 high (pack `minTarget`).
 */
import type { ReactNode } from 'react';
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon, type IconName } from '../../v2/components';
import { LAYOUT, R, RAD, SP, TONE, TY, ty, type Tone } from './tokens';

export function Btn({ label, onPress, kind = 'primary', icon, disabled, a11y }: {
  label: string;
  /** What a screen reader says when the visible word alone would not tell
   *  this button from its neighbours (« Ouvrir » on each row). */
  a11y?: string;
  onPress: () => void;
  /** `danger`: the second, deliberate tap of a destruction — never the first. */
  kind?: 'primary' | 'secondary' | 'quiet' | 'danger';
  icon?: IconName;
  disabled?: boolean;
}) {
  const fg = kind === 'primary' ? R.surface : kind === 'danger' ? R.dangerText : R.brand;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={({ pressed }) => ({
        minHeight: LAYOUT.minTarget,
        // A long name folds: in a row, the button would run off the card.
        maxWidth: '100%',
        borderRadius: RAD.control,
        paddingVertical: SP.x2,
        paddingHorizontal: kind === 'quiet' ? SP.x2 : SP.x5,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: kind === 'quiet' ? 'flex-start' : 'center',
        gap: SP.x2,
        backgroundColor: kind === 'primary' ? (pressed ? R.brandHover : R.brand) : kind === 'quiet' ? 'transparent' : pressed ? (kind === 'danger' ? R.dangerBg : R.brandSoft) : R.surface,
        borderWidth: kind === 'secondary' || kind === 'danger' ? 1 : 0,
        borderColor: R.controlBorder,
        opacity: disabled === true ? 0.5 : 1,
      })}
    >
      {icon !== undefined && <Icon name={icon} size={18} stroke={fg} strokeWidth={2} />}
      <Text style={ty(TY.bodyStrong, fg)}>{label}</Text>
    </Pressable>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ backgroundColor: R.surface, borderRadius: RAD.card, borderWidth: 1, borderColor: R.border, padding: SP.x4 }, style]}>
      {children}
    </View>
  );
}

export function Chip({ tone, label }: { tone: Tone; label: string }) {
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: TONE[tone].bg, borderRadius: RAD.status, paddingHorizontal: SP.x2, paddingVertical: SP.x1 / 2 }}>
      <Text style={ty(TY.metaStrong, TONE[tone].fg)}>{label}</Text>
    </View>
  );
}

export function Notice({ tone, children, check }: { tone: Tone; children: ReactNode; check?: boolean }) {
  // ANNONCE-1: a screen reader is told a notice appeared, as the toasts already
  // were. A warning cuts in (« Ne remettez pas le colis »); the rest waits its turn.
  const urgent = tone === 'warning' || tone === 'danger';
  return (
    <View
      role={urgent ? 'alert' : 'status'}
      aria-live={urgent ? 'assertive' : 'polite'}
      style={{ backgroundColor: TONE[tone].bg, borderRadius: RAD.control, padding: SP.x3, flexDirection: 'row', gap: SP.x2 }}
    >
      {check === true && <Icon name="check" size={18} stroke={TONE[tone].fg} strokeWidth={2.2} />}
      <Text style={[ty(TY.dense, TONE[tone].fg), { flex: 1 }]}>{children}</Text>
    </View>
  );
}

export function PageHead({ title, sub, wide }: { title: string; sub?: string; wide: boolean }) {
  return (
    <View style={{ gap: SP.x1 }}>
      <Text accessibilityRole="header" style={ty(wide ? TY.pageDesktop : TY.pagePhone, R.ink)}>{title}</Text>
      {sub !== undefined && <Text style={ty(TY.body, R.muted)}>{sub}</Text>}
    </View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  return <Text accessibilityRole="header" style={ty(TY.section, R.ink)}>{children}</Text>;
}

/** Muted helper or meta line. */
export function Meta({ children, strong, color }: { children: ReactNode; strong?: boolean; color?: string }) {
  return <Text style={ty(strong === true ? TY.metaStrong : TY.meta, color ?? R.muted)}>{children}</Text>;
}

export function Field({ label, hint, value, defaultValue, onChangeText, code, secret, chiffres, disabled }: {
  label: string;
  hint?: string;
  value?: string;
  /** Uncontrolled: seeds the box once and reports every keystroke up. */
  defaultValue?: string;
  onChangeText: (v: string) => void;
  /** A code: capitals, no correction — a phone's autocorrect turns a right code into a refused one. */
  code?: boolean;
  /** CLE-SECRETE-1 — a key: kept exactly as typed (no capital, no correction) and
   *  never offered back by the browser's form memory. */
  secret?: boolean;
  /** A count: the phone opens its number pad. */
  chiffres?: boolean;
  /** Closed to typing for a while: its `hint` says why. */
  disabled?: boolean;
}) {
  return (
    <View style={{ gap: SP.x1 }}>
      <Text style={ty(TY.denseStrong, R.ink)}>{label}</Text>
      {hint !== undefined && <Text style={ty(TY.meta, R.muted)}>{hint}</Text>}
      <TextInput
        accessibilityLabel={label}
        value={value}
        defaultValue={defaultValue}
        onChangeText={onChangeText}
        editable={disabled !== true}
        autoCapitalize={code === true ? 'characters' : secret === true ? 'none' : undefined}
        autoCorrect={code === true || secret === true ? false : undefined}
        spellCheck={code === true || secret === true ? false : undefined}
        autoComplete={secret === true ? 'off' : undefined}
        keyboardType={chiffres === true ? 'number-pad' : undefined}
        style={{
          ...ty(TY.body, R.ink),
          minHeight: LAYOUT.minTarget,
          borderWidth: 1,
          borderColor: R.controlBorder,
          borderRadius: RAD.control,
          paddingHorizontal: SP.x3,
          backgroundColor: R.surface,
          opacity: disabled === true ? 0.5 : 1,
        }}
      />
    </View>
  );
}

/** One fact of a statement: its label, and what he typed, chose or earns, in full. */
export function Ligne({ label, valeur, fort }: { label: string; valeur: string; fort?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SP.x3, paddingVertical: SP.x1 }}>
      <Text style={ty(TY.dense, R.muted)}>{label}</Text>
      <Text style={[ty(fort === true ? TY.bodyStrong : TY.denseStrong, fort === true ? R.brand : R.ink), { flexShrink: 1, textAlign: 'right' }]}>{valeur}</Text>
    </View>
  );
}

export function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <Panel style={{ flexGrow: 1, flexBasis: 140, gap: SP.x1 }}>
      <Text style={ty(TY.dense, R.muted)}>{label}</Text>
      <Text style={ty(TY.stat, R.brand)}>{String(value)}</Text>
    </Panel>
  );
}
