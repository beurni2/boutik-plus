import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { LAYOUT, R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Icon, type IconName } from './components';
import { useCouche } from '../ui/retour-web';
import type { Tab } from './machine';
import type { ZoneConsole } from '../operations/screen';

/**
 * BOUTIK-R2 phase 2 — the console's frame (the founder's design pack R2, his
 * « go » on the redesign 2026-12-13). The pack groups the console in three:
 * Commerce (Vue d'ensemble, Commandes, Catalogue), Réseau (Fournisseurs,
 * Revendeuses, Livraisons) and Gestion (Finances, Incidents, Paramètres).
 *
 * Réseau, Incidents and Paramètres open the operator's desk, so they show
 * only once its door is open — the rule the old « Opérations » tab followed.
 *
 * A laptop (1200 px and more) gets the side menu; a tablet (768 to 1199) a
 * narrow rail, each icon still with its word; a phone a header with « Menu ».
 */

/**
 * On a phone app the system's status bar sits over the top of the screen. The
 * old frame kept 54 px clear for it on every platform; a browser has no such
 * bar, so the web page now starts at the top and the app keeps the same room.
 * A measure of the phone, not of the look: no design token stands for it.
 */
const BARRE_SYSTEME = Platform.OS === 'web' ? 0 : 54;

export type Destination =
  | 'ensemble' | 'commandes' | 'catalogue'
  | 'fournisseurs' | 'revendeuses' | 'livraisons'
  | 'finances' | 'incidents' | 'parametres';

/**
 * The menu speaks in destinations; the app underneath still runs on its five
 * tabs and the operator desk's zones. These two functions are the only place
 * the two meet, so a destination can never open one room and light another.
 */
export function destinationDe(tab: Tab, zone: ZoneConsole): Destination {
  if (tab === 'home') return 'ensemble';
  if (tab === 'produits') return 'catalogue';
  if (tab === 'commandes') return 'commandes';
  if (tab === 'argent') return 'finances';
  return zone === 'coursiers' ? 'livraisons' : zone === 'fonds' ? 'finances' : zone;
}

export function cheminDe(dest: Destination): { readonly tab: Tab; readonly zone?: ZoneConsole } {
  switch (dest) {
    case 'ensemble': return { tab: 'home' };
    case 'catalogue': return { tab: 'produits' };
    case 'commandes': return { tab: 'commandes' };
    case 'finances': return { tab: 'argent' };
    case 'livraisons': return { tab: 'operations', zone: 'coursiers' };
    default: return { tab: 'operations', zone: dest };
  }
}

interface Lien { readonly cle: Destination; readonly label: string; readonly icon: IconName }
interface Groupe { readonly titre: string; readonly liens: readonly Lien[] }

export function groupesConsole(operateur: boolean): readonly Groupe[] {
  const commerce: Groupe = {
    titre: t('console.groupe_commerce'),
    liens: [
      { cle: 'ensemble', label: t('console.nav_ensemble'), icon: 'tab.home' },
      { cle: 'commandes', label: t('nav.tab_commandes'), icon: 'tab.box' },
      { cle: 'catalogue', label: t('console.nav_catalogue'), icon: 'tab.tag' },
    ],
  };
  const reseau: Groupe = {
    titre: t('console.groupe_reseau'),
    liens: [
      { cle: 'fournisseurs', label: t('console.zone_fournisseurs'), icon: 'tab.users' },
      { cle: 'revendeuses', label: t('console.zone_revendeuses'), icon: 'tab.users' },
      { cle: 'livraisons', label: t('console.zone_livraisons'), icon: 'tab.truck' },
    ],
  };
  const gestion: Groupe = {
    titre: t('console.groupe_gestion'),
    liens: [
      { cle: 'finances', label: t('console.nav_finances'), icon: 'tab.franc' },
      ...(operateur
        ? [
            { cle: 'incidents' as const, label: t('console.nav_incidents'), icon: 'alertTriangle' as const },
            { cle: 'parametres' as const, label: t('console.nav_parametres'), icon: 'key' as const },
          ]
        : []),
    ],
  };
  return operateur ? [commerce, reseau, gestion] : [commerce, gestion];
}

export function CadreConsole({ ou, onAller, operateur, plein, haut, children }: {
  ou: Destination;
  onAller: (d: Destination) => void;
  operateur: boolean;
  /** A layer that owns the whole screen (the product form, the Studio): no menu. */
  plein: boolean;
  /** What stays above the work on every destination (an open SOS). */
  haut?: ReactNode;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const [ouvert, setOuvert] = useState(false);
  const grs = groupesConsole(operateur);
  const aller = (d: Destination): void => {
    setOuvert(false);
    onAller(d);
  };
  const forme = width >= LAYOUT.breakpointDesktop ? 'cote' : width >= LAYOUT.breakpointTablet ? 'rail' : 'telephone';
  const menuOuvert = ouvert && !plein && forme === 'telephone';
  // A wider window has no phone menu: it does not wait to reopen over the
  // page when the window narrows again.
  useEffect(() => {
    if (forme !== 'telephone') setOuvert(false);
  }, [forme]);
  // The browser's Back closes the open menu first (pack: Back closes a local
  // layer before it leaves the page).
  useCouche(menuOuvert ? 'menu' : null, () => setOuvert(false));
  const liens = (f: 'ligne' | 'rail') => (g: Groupe) => g.liens.map((l) => <LienCadre key={l.cle} lien={l} actif={ou === l.cle} onPress={() => aller(l.cle)} forme={f} />);
  const groupes = grs.map((g) => (
    <View key={g.titre} accessibilityRole="tablist" style={{ gap: SP.x1, marginTop: SP.x3 }}>
      <Text style={[ty(TY.metaStrong, R.muted), { paddingHorizontal: SP.x3 }]}>{g.titre}</Text>
      {liens('ligne')(g)}
    </View>
  ));

  let nav: ReactNode = null;
  if (plein) {
    nav = null;
  } else if (forme === 'cote') {
    nav = (
      <ScrollView
        style={{ width: LAYOUT.founderSidebar, flexGrow: 0, backgroundColor: R.surface, borderRightWidth: 1, borderRightColor: R.border }}
        contentContainerStyle={{ padding: SP.x3, gap: SP.x1 }}
      >
        <Text style={[ty(TY.section, R.brand), { paddingHorizontal: SP.x3, paddingVertical: SP.x4 }]}>{t('console.marque')}</Text>
        {groupes}
      </ScrollView>
    );
  } else if (forme === 'rail') {
    nav = (
      <ScrollView
        style={{ width: LAYOUT.rail, flexGrow: 0, backgroundColor: R.surface, borderRightWidth: 1, borderRightColor: R.border }}
        contentContainerStyle={{ paddingVertical: SP.x3, gap: SP.x1 }}
      >
        <View accessibilityRole="tablist" style={{ gap: SP.x1 }}>{grs.flatMap(liens('rail'))}</View>
      </ScrollView>
    );
  } else {
    const courant = grs.flatMap((g) => g.liens).find((l) => l.cle === ou);
    nav = (
      <View style={{ minHeight: LAYOUT.headerPhone, flexDirection: 'row', alignItems: 'center', gap: SP.x2, paddingHorizontal: SP.x2, borderBottomWidth: 1, borderBottomColor: R.border, backgroundColor: R.surface }}>
        <Pressable
          onPress={() => setOuvert(true)}
          accessibilityRole="button"
          aria-expanded={menuOuvert}
          style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x2, paddingHorizontal: SP.x2 }}
        >
          <Icon name="menu" size={SP.x5} stroke={R.ink} />
          <Text style={ty(TY.bodyStrong, R.ink)}>{t('console.menu')}</Text>
        </Pressable>
        {courant !== undefined && <Text style={ty(TY.section, R.brand)} numberOfLines={1}>{courant.label}</Text>}
      </View>
    );
  }

  // The phone's open menu lies OVER the work rather than replacing it: the
  // page underneath keeps its place, its scroll and what he typed, so closing
  // the menu returns to it exactly as it was.
  const menu = menuOuvert ? (
    <ScrollView
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: R.surface }}
      contentContainerStyle={{ padding: SP.x3, gap: SP.x1 }}
    >
      <Pressable
        onPress={() => setOuvert(false)}
        accessibilityRole="button"
        style={{ minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x2, paddingHorizontal: SP.x2, alignSelf: 'flex-start' }}
      >
        <Icon name="close" size={SP.x5} stroke={R.ink} />
        <Text style={ty(TY.bodyStrong, R.ink)}>{t('console.menu_fermer')}</Text>
      </Pressable>
      {groupes}
    </ScrollView>
  ) : null;

  // ONE SHAPE FOR EVERY WIDTH AND EVERY LAYER: the menu is the first child and
  // the work always the second, so turning the phone, widening the browser,
  // opening the product form or the menu never unmounts the work — nor the SOS
  // strip above it, nor anything he was typing.
  return (
    <View style={{ flex: 1, flexDirection: forme === 'telephone' || plein ? 'column' : 'row', paddingTop: BARRE_SYSTEME, backgroundColor: R.surface }}>
      {nav}
      <View style={{ flex: 1, backgroundColor: R.canvas }}>
        {/* Out of reach and silent while the phone menu covers it: nothing
            behind the menu can be pressed by a stray tap or read aloud. */}
        <View style={{ flex: 1 }} pointerEvents={menuOuvert ? 'none' : 'auto'} aria-hidden={menuOuvert}>
          {haut}
          <View style={{ flex: 1 }}>{children}</View>
        </View>
        {menu}
      </View>
    </View>
  );
}

/** One destination: the icon always with its word; the open one is STATED
 *  (selected), with a light green surface and a short marker — never green
 *  icons everywhere. */
function LienCadre({ lien, actif, onPress, forme }: { lien: Lien; actif: boolean; onPress: () => void; forme: 'ligne' | 'rail' }) {
  const fg = actif ? R.ink : R.muted;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      aria-selected={actif}
      style={forme === 'ligne'
        ? { minHeight: LAYOUT.minTarget, flexDirection: 'row', alignItems: 'center', gap: SP.x3, paddingHorizontal: SP.x3, borderLeftWidth: SP.x1, borderLeftColor: actif ? R.brand : R.surface, backgroundColor: actif ? R.brandSoft : R.surface }
        : { minHeight: LAYOUT.rail, alignItems: 'center', justifyContent: 'center', gap: SP.x1, paddingHorizontal: SP.x1, backgroundColor: actif ? R.brandSoft : R.surface }}
    >
      <Icon name={lien.icon} size={SP.x5} stroke={fg} />
      <Text style={[ty(actif ? (forme === 'ligne' ? TY.bodyStrong : TY.metaStrong) : (forme === 'ligne' ? TY.body : TY.meta), actif ? R.ink : R.muted), forme === 'rail' ? { textAlign: 'center' } : null]}>{lien.label}</Text>
    </Pressable>
  );
}

/**
 * Finances holds the paid sales (each order's locked split), the refunds
 * Shop+ is carrying and, once the operator door is open, the Protection Fund.
 * One choice at the top, the open one stated; no record moves.
 */
export function SegmentFinances({ ouvert, onChoisir, fonds }: {
  ouvert: 'ventes' | 'remboursements' | 'fonds';
  onChoisir: (choix: 'ventes' | 'remboursements' | 'fonds') => void;
  /** The fund is a room of the operator desk: offered only once its door is open. */
  fonds: boolean;
}) {
  const choix = [
    { cle: 'ventes', label: t('accueil.ventes_payees') },
    { cle: 'remboursements', label: t('finances.remboursements') },
    ...(fonds ? [{ cle: 'fonds', label: t('console.zone_fonds') }] : []),
  ].map((c) => ({ ...c, actif: c.cle === ouvert, onPress: () => onChoisir(c.cle as 'ventes' | 'remboursements' | 'fonds') }));
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2, paddingHorizontal: SP.x4, paddingTop: SP.x3 }}>
      {choix.map((c) => (
        <Pressable
          key={c.label}
          onPress={c.onPress}
          accessibilityRole="tab"
          aria-selected={c.actif}
          style={{ minHeight: LAYOUT.minTarget, justifyContent: 'center', paddingHorizontal: SP.x4, borderRadius: RAD.control, borderWidth: 1, borderColor: c.actif ? R.brand : R.controlBorder, backgroundColor: c.actif ? R.brandSoft : R.surface }}
        >
          <Text style={ty(c.actif ? TY.bodyStrong : TY.body, c.actif ? R.ink : R.muted)}>{c.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
