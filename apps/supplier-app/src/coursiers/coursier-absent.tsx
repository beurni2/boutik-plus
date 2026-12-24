import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Meta } from '../ui/r2/kit';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { mintCommandId } from '../offline/commandId';
import { readStoredOpsKey, resolveOperationsService, type RemiseAnnuleeResult, type RemiseRefusNomme } from '../operations/service';
import { resolveCoursiersService } from './service';
import { rangeeRelue, reponsePerdue } from './view';

const CORPS = ty(TY.dense, R.ink);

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
 * Shared by the riders desk, Confier and an order « En route » that Séra has no
 * rider for (`sansCourse`); each says what follows in its place.
 */
type Etat = 'pret' | 'confirmer' | 'encours' | 'livre_encours' | 'echec' | 'livre_echec' | 'scelle' | 'relecture' | 'rien' | 'inconnu';

/**
 * THE BOOK'S HALF STILL TO DO, remembered by the DEVICE, not by a screen.
 *
 * Once Séra said yes (the stall check annulled, or the course taken back with
 * « Reprendre »), only his book's half is left. That half must outlive the row
 * or the fold that started it, so the order is kept in his browser storage (a
 * page-lifetime copy where the browser refuses storage), the way the photos
 * still to destroy are, and the riders desk offers it until his book answers
 * for good: cleared, or a refusal by name. Each read-modify-write runs with no
 * await inside it.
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

/** « Course reprise », with the orders that are « Prêt à livrer » again named. */
export function phraseReprise(orderIds: readonly string[]): string {
  return t('coursiers.course_reprise').replace('{id}', orderIds.join(' · '));
}

/** « C'est fait », with the orders Séra handed back named. */
export function phraseAbsentFait(orderIds: readonly string[]): string {
  const fait = t('coursiers.absent_fait');
  return orderIds.length === 0 ? fait : `${fait} ${t('coursiers.absent_commandes').replace('{ids}', orderIds.join(' · '))}`;
}

/**
 * His book's refusal, said by its own name: why it had nothing to clear. Séra
 * already took the course back by then, so the orders it handed back are named
 * as after « C'est fait ».
 */
export function phraseRefusRemise(raison: RemiseRefusNomme, orderIds: readonly string[]): string {
  const refus = t(
    raison === 'unknown_order' ? 'coursiers.absent_refus_inconnue' : raison === 'commande_finie' ? 'coursiers.absent_refus_finie' : 'coursiers.absent_refus_parti',
  );
  return orderIds.length === 0 ? refus : `${refus} ${t('coursiers.absent_commandes').replace('{ids}', orderIds.join(' · '))}`;
}

/** The orders Séra handed back, kept for this page's life until the book's half answers. */
const rendusParSera = new Map<string, readonly string[]>();

/** Séra's answers that settle the act: anything else may not have reached it. */
const DEFINITIVES = new Set(['pickup_not_verified', 'custody_begun', 'custody_refused', 'malformed']);

/**
 * WHERE THE ACT STANDS, remembered by the page, not by a screen.
 *
 * The riders desk shows this act on a course's page and under a tab; he can
 * leave either while Séra's half is on the wire or unanswered. Its command id
 * must outlive that screen: a fresh id after a lost answer is a second act,
 * whose « nothing was checked » would hide the book's half. So, per order,
 * only what is still pending: a call on the wire, or Séra's half unanswered
 * with the id its retry must carry. A screen that opens again reads it, and
 * every screen showing the order hears each answer.
 */
type SurLeFil = { readonly id: string | null; readonly etat: 'encours' | 'livre_encours' | 'echec' | 'relecture' | 'rien' | 'inconnu' };
const fils = new Map<string, SurLeFil>();
const ecoutes = new Set<(orderId: string, etat: Etat | null) => void>();

/** Keep (or end) what is pending for this order, and tell every screen on it what to show: `dit`, or where it now stands. */
function poser(orderId: string, f: SurLeFil | null, dit?: Etat): void {
  if (f === null) fils.delete(orderId);
  else fils.set(orderId, f);
  const etat = dit ?? surLaPage(orderId);
  for (const ecoute of [...ecoutes]) ecoute(orderId, etat);
}

/** What a screen opening on this order shows first, or null when nothing of the act is pending. */
function surLaPage(orderId: string): Etat | null {
  return fils.get(orderId)?.etat ?? (livresEnAttente().includes(orderId) ? 'livre_echec' : null);
}

/**
 * HIS BOOK'S HALF for one order Séra gave back, whichever act Séra answered:
 * the book lets go of the handover the supplier's confirmed code wrote, so the
 * order is « Prêt à livrer » again and the supplier's card takes the next
 * rider's code. Gives his book's answer, or null while it is still owed.
 */
export async function effacerRemise(orderId: string): Promise<RemiseAnnuleeResult | null> {
  noterLivre(orderId);
  poser(orderId, { id: null, etat: 'livre_encours' });
  const ops = resolveOperationsService();
  const cleOps = readStoredOpsKey();
  const r = ops !== null && cleOps !== null ? await ops.annulerRemise(cleOps, orderId) : null;
  const du = r === null || (!r.ok && (r.reason === 'unreachable' || r.reason === 'bad_key'));
  if (!du) oublierLivre(orderId);
  // Still owed: every screen on this order offers the book's half again.
  poser(orderId, null);
  return du ? null : r;
}

export function CoursierAbsent({
  cle,
  orderId,
  sansCourse = false,
  onFait,
  onRien,
  onChangee,
  onCleRefusee,
}: {
  cle: string;
  orderId: string;
  /** Séra's board has no rider for this order: the board is read again before anything is sent. */
  sansCourse?: boolean;
  /** Both halves answered: the orders Séra handed back (the book's own list when Séra's is not known here).
   *  `sansReponse`: Séra's answer was lost and its board, read again, said yes. */
  onFait: (orderIds: readonly string[], sansReponse?: boolean) => void;
  onRien: () => void;
  /** His book refused by name after Séra's yes: the book had nothing to clear; the orders Séra handed back when known here. */
  onChangee: (raison: RemiseRefusNomme, orderIds: readonly string[]) => void;
  onCleRefusee: () => void;
}) {
  // An order whose act is on the wire, unanswered or owed by his book opens where it stands; a question he armed does not wait for him.
  const [etat, setEtat] = useState<Etat>(() => surLaPage(orderId) ?? 'pret');
  useEffect(() => {
    const ecoute = (o: string, e: Etat | null): void => {
      if (o === orderId && e !== null) setEtat(e);
    };
    ecoutes.add(ecoute);
    return () => {
      ecoutes.delete(ecoute);
    };
  }, [orderId]);

  const livre = async (sansReponse = false): Promise<void> => {
    const r = await effacerRemise(orderId);
    if (r === null) return;
    const rendus = rendusParSera.get(orderId);
    rendusParSera.delete(orderId);
    if (r.ok) onFait(rendus ?? r.orderIds, sansReponse);
    // The two unnamed reasons are « still owed »; what is left is the book's refusal by name.
    else onChangee(r.reason as RemiseRefusNomme, rendus ?? []);
  };

  const confirmer = async (): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null) {
      setEtat('echec');
      return;
    }
    const id = fils.get(orderId)?.id ?? mintCommandId();
    poser(orderId, { id, etat: 'encours' });
    /** Refused at the door: Séra did nothing with this id. */
    const refusee = (): void => {
      poser(orderId, null, 'pret');
      onCleRefusee();
    };
    if (sansCourse) {
      // The page may be a minute old: a rider who got this order since keeps his check and his handover.
      const board = await service.tableau();
      if (board.kind === 'bad_key') return refusee();
      const rangee = board.kind === 'ok' ? rangeeRelue(board.value, orderId) : null;
      if (rangee === null) return poser(orderId, { id, etat: 'echec' });
      if (rangee?.confiee === true) {
        poser(orderId, null, 'pret');
        onRien();
        return;
      }
    }
    const a = await service.coursierAbsent(orderId, id);
    if (a.kind === 'bad_key') return refusee();
    // No rider had it before the act, so the board cannot say whether it went through; the same act again does.
    if (sansCourse && reponsePerdue(a)) return poser(orderId, { id, etat: 'echec' });
    // REPONSE-PERDUE — no answer is not a failure: Séra's board, read again,
    // says whether the course left its rider. The id is kept whatever it says,
    // so a retry stays the same act.
    if (reponsePerdue(a)) {
      poser(orderId, { id, etat: 'relecture' });
      const board = await service.tableau();
      if (board.kind === 'bad_key') {
        poser(orderId, { id, etat: 'inconnu' });
        onCleRefusee();
        return;
      }
      const rangee = board.kind === 'ok' ? rangeeRelue(board.value, orderId) : null;
      if (rangee === null) poser(orderId, { id, etat: 'inconnu' });
      else if (rangee?.confiee === true) poser(orderId, { id, etat: 'rien' });
      // Off the rider: Séra's half is done, so his book's half is owed now.
      else await livre(true);
      return;
    }
    if (a.kind === 'ok') {
      rendusParSera.set(orderId, a.value.orderIds);
      await livre();
    } else if (a.kind === 'refused' && a.reason === 'pickup_not_verified') {
      // No rider and nothing checked: only his book still holds the parcel as handed over.
      if (sansCourse) return livre();
      poser(orderId, null);
      onRien();
    }
    // Sealed meanwhile: the parcel is his rider's now; the « déjà vérifié » line above stays alone.
    else if (a.kind === 'refused' && a.reason === 'custody_begun') poser(orderId, null, 'scelle');
    // A definite refusal starts afresh next time; an unanswered call keeps its id for the retry.
    else if (a.kind === 'refused' && DEFINITIVES.has(a.reason)) poser(orderId, null, 'echec');
    else poser(orderId, { id, etat: 'echec' });
  };

  if (etat === 'scelle') return sansCourse ? <Text style={CORPS}>{t('coursiers.course_reprise_chez_lui')}</Text> : null;
  if (etat === 'livre_encours') return <Meta>{t('coursiers.course_reprise_encours')}</Meta>;
  return (
    <View style={{ gap: SP.x2 }}>
      {/* After Séra's yes only the book's half is left: said for what it is. */}
      {etat === 'livre_echec' || sansCourse ? (
        <Text style={CORPS}>{t(etat === 'livre_echec' ? 'coursiers.livre_reste' : 'coursiers.sans_coursier')}</Text>
      ) : (
        <Meta>{t('coursiers.absent_pointeur')}</Meta>
      )}
      {etat === 'echec' || etat === 'livre_echec' ? <Meta>{t('coursiers.acte_echoue')}</Meta> : null}
      {etat === 'relecture' || etat === 'rien' || etat === 'inconnu' ? (
        <Meta>{t(etat === 'relecture' ? 'reponse.relecture' : etat === 'rien' ? 'reponse.rien' : 'reponse.inconnu')}</Meta>
      ) : null}
      {etat === 'confirmer' || etat === 'encours' ? <Text style={CORPS}>{t('coursiers.absent_confirmer')}</Text> : null}
      {etat === 'encours' || etat === 'relecture' ? null : etat === 'livre_echec' ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={() => void livre()} />
        </View>
      ) : etat === 'confirmer' ? (
        // Pack F-53: its own named confirmation, then « Annuler », which sends nothing.
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
          <Btn kind="danger" label={t('coursiers.absent_bouton')} onPress={() => void confirmer()} />
          <Btn kind="quiet" label={t('coursiers.retrait_annuler')} onPress={() => setEtat('pret')} />
        </View>
      ) : (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="secondary" label={t('coursiers.absent_bouton')} onPress={() => setEtat('confirmer')} />
        </View>
      )}
    </View>
  );
}
