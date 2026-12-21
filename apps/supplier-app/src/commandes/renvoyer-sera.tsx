import { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { t } from '../i18n';
import { Btn, Notice } from '../ui/r2/kit';
import { mintCommandId } from '../offline/commandId';
import { resolveRefusService } from '../operations/dispatch-service';

/**
 * RESTAURATION-TRACE-3 — « Renvoyer à Séra », on an order's opened card.
 *
 * When Séra's file for an order was brought back to an earlier moment, Séra
 * no longer holds what Shop+ sent it for that order. The founder asks Shop+ to
 * send it again; Shop+ decides what goes and answers. It moves no money, so it
 * is one tap, with no question first.
 *
 * ONE commandId PER ASK. It is minted at the tap and kept until Shop+ answers
 * in its own words: « Réessayer » after no answer sends the SAME id, and Shop+
 * keeps the first answer under it, so the order can never go twice. Any answer
 * of Shop+'s own ends that id; a new tap mints a new one.
 */
export function RenvoyerSera({
  orderId,
  cleC,
  onCleCRefusee,
}: {
  orderId: string;
  cleC: string | null;
  /** A refused key C goes back to its door, like every key on this console —
   *  named, so a key typed meanwhile is never the one forgotten. */
  onCleCRefusee: (refusee: string) => void;
}) {
  const [etat, setEtat] = useState<'repos' | 'envoi' | 'fait' | 'deja' | 'rien' | 'finie' | 'inconnue' | 'echec'>('repos');
  const service = useMemo(() => resolveRefusService(), []);
  const commandId = useRef<string | null>(null);
  // State lands on the next render; two taps in the same moment both see « repos ».
  const enCours = useRef(false);

  if (cleC === null || service === null) return null;

  const envoyer = () => {
    if (enCours.current) return;
    enCours.current = true;
    commandId.current ??= mintCommandId();
    setEtat('envoi');
    void service.renvoyerASera(cleC, orderId, commandId.current).then((res) => {
      enCours.current = false;
      if (res.ok) {
        commandId.current = null;
        setEtat('fait');
        return;
      }
      if (res.reason === 'unreachable') {
        setEtat('echec');
        return;
      }
      commandId.current = null;
      if (res.reason === 'bad_key') {
        // Offered again: under a key typed meanwhile the card stays (CLE-UNE-SEULE).
        setEtat('repos');
        onCleCRefusee(cleC);
        return;
      }
      setEtat(
        res.reason === 'deja_en_route' ? 'deja' : res.reason === 'rien_a_renvoyer' ? 'rien' : res.reason === 'livraison_finie' ? 'finie' : 'inconnue',
      );
    });
  };

  if (etat === 'fait') {
    return <Notice tone="success" check>{t('commandes.renvoyer_sera_fait')}</Notice>;
  }

  const dit = { deja: 'commandes.renvoyer_sera_deja', rien: 'commandes.renvoyer_sera_rien', finie: 'commandes.renvoyer_sera_finie', inconnue: 'commandes.renvoyer_sera_inconnue' } as const;

  return (
    <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
      {etat === 'envoi' && <Text style={ty(TY.meta, R.muted)}>{t('commandes.renvoyer_sera_envoi')}</Text>}
      {(etat === 'deja' || etat === 'rien' || etat === 'finie' || etat === 'inconnue') && <Notice tone="info">{t(dit[etat])}</Notice>}
      {etat === 'echec' && (
        <>
          <Notice tone="warning">{t('commandes.renvoyer_sera_echec')}</Notice>
          <Btn kind="secondary" label={t('commandes.reessayer')} icon="retry" onPress={envoyer} />
        </>
      )}
      {/* Shop+ has sent nothing to Séra yet: asking again later is his to do. */}
      {(etat === 'repos' || etat === 'rien') && (
        <Btn kind="secondary" label={t('commandes.renvoyer_sera')} icon="retry" onPress={envoyer} />
      )}
    </View>
  );
}
