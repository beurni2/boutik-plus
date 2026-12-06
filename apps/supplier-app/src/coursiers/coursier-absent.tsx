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

/** Séra's answers that settle the act: anything else may not have reached it. */
const DEFINITIVES = new Set(['pickup_not_verified', 'custody_begun', 'custody_refused', 'malformed']);

export function CoursierAbsent({
  cle,
  orderId,
  onFait,
  onRien,
  onCleRefusee,
}: {
  cle: string;
  orderId: string;
  onFait: () => void;
  onRien: () => void;
  onCleRefusee: () => void;
}) {
  const [etat, setEtat] = useState<Etat>('pret');
  const commande = useRef<string | null>(null);

  const livre = async (): Promise<void> => {
    setEtat('encours');
    const ops = resolveOperationsService();
    const cleOps = readStoredOpsKey();
    const r = ops !== null && cleOps !== null ? await ops.annulerRemise(cleOps, orderId) : null;
    if (r?.ok === true) onFait();
    else setEtat('livre_echec');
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
    if (a.kind === 'ok') await livre();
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
