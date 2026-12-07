import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { BtnGhost } from '../v2/components';
import { mintCommandId } from '../offline/commandId';
import { readStoredOpsKey, resolveOperationsService } from '../operations/service';
import { resolveCoursiersService } from './service';

const CORPS = role({ f: 'IS', w: 400, s: 13 }, P.sub);
const PETIT = role({ f: 'IS', w: 400, s: 12 }, P.sub);

/**
 * « LE COURSIER NE REVIENT PAS » — the founder's way out when the first rider
 * checked the parcel at the stall and never came back.
 *
 * Two doors, in order, and « C'est fait » only after both answered: Séra
 * annuls the stall check and takes the course back (the next rider gets a
 * new pickup code), then HIS order book clears the handover the supplier's
 * confirmed code wrote, so the supplier's card takes that new code. When the
 * book's half fails after Séra said yes, only that half is offered again.
 *
 * Séra's half keeps ONE command id until a definite answer: after a lost
 * answer, the same id again is Séra's duplicate, never a second act whose
 * « nothing was checked » would hide the book's half.
 *
 * Shared by the riders desk and Confier; each says what follows in its place.
 */
type Etat = 'pret' | 'confirmer' | 'encours' | 'echec' | 'livre_echec' | 'scelle';

/**
 * THE BOOK'S HALF STILL TO DO, remembered by the DEVICE, not by a screen.
 *
 * Once Séra said yes, the stall check is annulled and only his book's half is
 * left. That half must outlive the row or the fold that started it, so the
 * order is kept in his browser storage (a page-lifetime copy where the browser
 * refuses storage), the way the photos still to destroy are, and the riders
 * desk offers it until his book answers for good: cleared, or a refusal by
 * name. Each read-modify-write runs with no await inside it.
 */
const LIVRES_STORAGE = 'boutik.coursiers.livres_en_attente';
let livresSecours: readonly string[] = [];

function lireLivres(): readonly string[] {
  try {
    if (typeof localStorage === 'undefined') return livresSecours;
    const brut = localStorage.getItem(LIVRES_STORAGE);
    if (brut === null) return [];
    const lu: unknown = JSON.parse(brut);
    return Array.isArray(lu) ? lu.filter((o): o is string => typeof o === 'string' && o !== '') : [];
  } catch {
    return livresSecours;
  }
}

function ecrireLivres(liste: readonly string[]): readonly string[] {
  livresSecours = liste;
  try {
    if (typeof localStorage !== 'undefined') {
      if (liste.length === 0) localStorage.removeItem(LIVRES_STORAGE);
      else localStorage.setItem(LIVRES_STORAGE, JSON.stringify(liste));
    }
  } catch {
    // storage refused — the page-lifetime copy above still holds them
  }
  return liste;
}

/** The orders whose book half this device still has to finish. */
export function livresEnAttente(): readonly string[] {
  return lireLivres();
}

/** Séra said yes for this order: its book half is now owed. */
export function noterLivre(orderId: string): readonly string[] {
  const tenus = lireLivres();
  return tenus.includes(orderId) ? tenus : ecrireLivres([...tenus, orderId]);
}

/** His book answered for good: nothing is owed for this order. */
export function oublierLivre(orderId: string): readonly string[] {
  return ecrireLivres(lireLivres().filter((o) => o !== orderId));
}

/** Séra's answers that settle the act: anything else may not have reached it. */
const DEFINITIVES = new Set(['pickup_not_verified', 'custody_begun', 'custody_refused', 'malformed']);

export function CoursierAbsent({
  cle,
  orderId,
  onFait,
  onRien,
  onChangee,
  onCleRefusee,
}: {
  cle: string;
  orderId: string;
  onFait: () => void;
  onRien: () => void;
  /** His book refused by name: the order had moved on, nothing is left to clear. */
  onChangee: () => void;
  onCleRefusee: () => void;
}) {
  // An order whose book half is still owed opens on that half alone.
  const [etat, setEtat] = useState<Etat>(() => (livresEnAttente().includes(orderId) ? 'livre_echec' : 'pret'));
  const commande = useRef<string | null>(null);

  const livre = async (): Promise<void> => {
    setEtat('encours');
    const ops = resolveOperationsService();
    const cleOps = readStoredOpsKey();
    const r = ops !== null && cleOps !== null ? await ops.annulerRemise(cleOps, orderId) : null;
    if (r === null || (!r.ok && (r.reason === 'unreachable' || r.reason === 'bad_key'))) {
      setEtat('livre_echec');
      return;
    }
    oublierLivre(orderId);
    if (r.ok) onFait();
    else onChangee();
  };

  const confirmer = async (): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null) {
      setEtat('echec');
      return;
    }
    const id = commande.current ?? mintCommandId();
    commande.current = id;
    setEtat('encours');
    const a = await service.coursierAbsent(orderId, id);
    if (a.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    if (a.kind === 'ok' || (a.kind === 'refused' && DEFINITIVES.has(a.reason))) commande.current = null;
    if (a.kind === 'ok') {
      noterLivre(orderId);
      await livre();
    }
    else if (a.kind === 'refused' && a.reason === 'pickup_not_verified') onRien();
    // Sealed meanwhile: the parcel is his rider's now; the « déjà vérifié » line above stays alone.
    else if (a.kind === 'refused' && a.reason === 'custody_begun') setEtat('scelle');
    else setEtat('echec');
  };

  if (etat === 'scelle') return null;
  return (
    <View style={{ gap: 8 }}>
      {/* After Séra's yes the check is annulled already: only the book's half is left to offer. */}
      {etat === 'livre_echec' ? null : <Text style={PETIT}>{t('coursiers.absent_pointeur')}</Text>}
      {etat === 'echec' || etat === 'livre_echec' ? <Text style={PETIT}>{t('coursiers.acte_echoue')}</Text> : null}
      {etat === 'confirmer' || etat === 'encours' ? <Text style={CORPS}>{t('coursiers.absent_confirmer')}</Text> : null}
      {etat === 'encours' ? null : etat === 'livre_echec' ? (
        <BtnGhost label={t('coursiers.reessayer')} onPress={() => void livre()} />
      ) : etat === 'confirmer' ? (
        <>
          <BtnGhost label={t('coursiers.absent_bouton')} onPress={() => void confirmer()} />
          <BtnGhost label={t('nav.retour')} onPress={() => setEtat('pret')} />
        </>
      ) : (
        <BtnGhost label={t('coursiers.absent_bouton')} onPress={() => setEtat('confirmer')} />
      )}
    </View>
  );
}
