import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { t } from '../i18n';
import { Btn, Notice, Panel } from '../ui/r2/kit';
import {
  MOTIFS_REFUS,
  PREMIER_GRAVE,
  libelleMotif,
  resolveRefusService,
  type MotifRefus,
} from '../operations/dispatch-service';

/**
 * SP6.3 — ONE DOORSTEP REFUSAL, RECORDED (§6.4).
 *
 * REMBOURSABLE-1 (AUDIT-B+2 F-10) — MOUNTED AGAIN, on the Commandes tab's
 * Incidents card. RB-1 retired the Livraisons list that was its only mount, so
 * since 2026-08-08 nothing wrote the §6.4 ladder and « payer à la livraison »
 * stayed open to every buyer whatever she did. It lives where a refused course
 * lands: Incidents — never on Terminées, where she accepted her parcel and a
 * « Signaler » would invite a false fault.
 *
 * ═══ WHAT THIS COSTS A BUYER, WHICH IS WHY IT IS BUILT THE WAY IT IS ═══
 *
 * Tapping one of these moves a real woman's standing: two ordinary faults and
 * « payer à la livraison » closes for her for a month. So the affordance is
 * deliberately quiet, deliberately two taps, and deliberately says what each
 * reason means in her words rather than the system's.
 *
 * THE GRAVE TWO SIT APART. « Abus répété » and « Fraude » end her access to the
 * door entirely and cannot be walked back by the ladder itself; they are last,
 * after a divider, so a tired thumb does not land on them.
 *
 * « L'article n'était pas le bon » IS ON THE LIST AND CARRIES A SENTENCE
 * SAYING IT NEVER COUNTS AGAINST HER. Without it, an honest operator facing a
 * genuine wrong-item refusal has no true option and picks « elle a changé
 * d'avis » — and a buyer is punished for our mistake. The reassurance is not
 * decoration; it is what makes choosing the true reason the easy thing to do.
 */
export function SignalerRefus({
  orderId,
  cleC,
  aUnNumero,
  signalement,
  onCleCRefusee,
}: {
  orderId: string;
  cleC: string | null;
  aUnNumero: boolean;
  /** Founder choice 14 — the fault Shop+ already holds for this order's bag
   *  (one doorstep, one fault), and the article it sits on. */
  signalement: { readonly orderId: string; readonly reason: string } | null;
  /** A refused key C goes back to its door, like every key on this console —
   *  never « pas de réponse » about a call the server answered. Named, so a
   *  key typed meanwhile is never the one forgotten. */
  onCleCRefusee: (refusee: string) => void;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [etat, setEtat] = useState<'repos' | 'envoi' | 'fait' | 'echec' | 'sans_contact' | 'deja' | 'deja_sac' | 'pas_refus'>('repos');
  const [annulation, setAnnulation] = useState<'repos' | 'envoi' | 'faite' | 'echec'>('repos');
  const service = useMemo(() => resolveRefusService(), []);

  if (cleC === null || service === null) return null;

  /**
   * Founder choice 16 — A FAULT RECORDED BY MISTAKE IS TAKEN BACK IN ONE TAP.
   * No confirm step: signalling again undoes it. The cancel goes to the
   * article that carries the fault; its reason is the row's own, never a
   * figure the answer repeats.
   */
  if (signalement !== null) {
    if (annulation === 'faite') {
      return <Notice tone="success" check>{t('refus.annule')}</Notice>;
    }
    const motif = (MOTIFS_REFUS as readonly string[]).includes(signalement.reason)
      ? t('refus.note_colis').replace('{motif}', t(libelleMotif(signalement.reason as MotifRefus)))
      : t('refus.deja_colis');
    const annuler = () => {
      if (annulation === 'envoi') return;
      setAnnulation('envoi');
      void service.annulerSignalement(cleC, signalement.orderId).then((res) => {
        if (res.ok) {
          setAnnulation('faite');
          return;
        }
        if (res.reason === 'bad_key') {
          setAnnulation('repos');
          onCleCRefusee(cleC);
          return;
        }
        setAnnulation('echec');
      });
    };
    return (
      <Panel style={{ gap: SP.x2, alignItems: 'flex-start' }}>
        <Text style={ty(TY.denseStrong, R.ink)}>{motif}</Text>
        {annulation === 'echec' && <Notice tone="warning">{t('refus.annuler_echec')}</Notice>}
        <Btn kind="secondary" label={t('refus.annuler')} icon="close" onPress={annuler} />
      </Panel>
    );
  }

  // NO NUMBER, NO LADDER — and the row says so instead of offering an action
  // that could only fail. The order is still dispatchable by other means; it is
  // only the refusal record that has nothing to attach to.
  if (!aUnNumero) return null;

  if (etat === 'fait') {
    return <Notice tone="success" check>{t('refus.enregistre')}</Notice>;
  }

  if (!ouvert) {
    return (
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn kind="secondary" label={t('refus.ouvrir')} icon="alertTriangle" onPress={() => setOuvert(true)} />
      </View>
    );
  }

  const choisir = (motif: MotifRefus) => {
    setEtat('envoi');
    void service.signalerRefus(cleC, orderId, motif).then((res) => {
      if (res.ok) {
        setEtat('fait');
        return;
      }
      if (res.reason === 'bad_key') {
        // Offered again: under a key typed meanwhile the card stays (CLE-UNE-SEULE).
        setEtat('repos');
        onCleCRefusee(cleC);
        return;
      }
      if (res.reason === 'sans_contact') {
        setEtat('sans_contact');
        return;
      }
      if (res.reason === 'deja_sac' || res.reason === 'pas_refus_acheteuse') {
        setEtat(res.reason === 'deja_sac' ? 'deja_sac' : 'pas_refus');
        return;
      }
      // REFUS-IDEMPOTENCE-1 — « already noted » is neither a success nor a
      // network fault, so it gets its own sentence rather than being folded
      // into one of the two things it is not.
      setEtat(res.reason === 'deja_note' ? 'deja' : 'echec');
    });
  };

  return (
    <Panel style={{ gap: SP.x2 }}>
      <Text style={ty(TY.bodyStrong, R.ink)}>{t('refus.titre')}</Text>
      <Text style={ty(TY.meta, R.muted)}>{t('refus.aide')}</Text>

      {etat === 'envoi' && <Text style={ty(TY.meta, R.muted)}>{t('refus.envoi')}</Text>}
      {etat === 'echec' && <Notice tone="warning">{t('refus.echec')}</Notice>}
      {etat === 'sans_contact' && <Notice tone="info">{t('refus.sans_contact')}</Notice>}
      {etat === 'deja' && <Notice tone="info">{t('refus.deja')}</Notice>}
      {etat === 'deja_sac' && <Notice tone="info">{t('refus.deja_colis')}</Notice>}
      {etat === 'pas_refus' && <Notice tone="info">{t('refus.pas_refus_acheteuse')}</Notice>}

      {/*
        THE LIST DISAPPEARS THE MOMENT AN ATTEMPT ENDS BADLY, and it STAYS that
        way after REFUS-IDEMPOTENCE-1 — for a smaller reason, honestly stated.
        The route now derives an idempotency key from the order, so re-tapping
        the SAME reason after a lost response is harmless and the sentence says
        so. What a blind re-tap can still get wrong is the reason itself: a
        different one is refused (409, « déjà une note ») rather than applied,
        and a tired thumb landing on « Fraude » instead of « Elle a changé
        d'avis » deserves the pause either way. Two ordinary faults close her
        door for a month; deliberate reopening costs one tap and is worth it.
      */}
      {etat === 'repos' &&
        MOTIFS_REFUS.map((motif) => (
          <View
            key={motif}
            // THE DIVIDER BEFORE THE GRAVE TWO. `repeated_abuse` opens the pair
            // that ends her access to the door; the wider gap is the pause.
            style={{ marginTop: motif === PREMIER_GRAVE ? SP.x4 : 0, gap: SP.x1, alignItems: 'flex-start' }}
          >
            <Btn kind="secondary" label={t(libelleMotif(motif))} icon="check" onPress={() => choisir(motif)} />
            {motif === 'conformity_mismatch' && (
              <Text style={ty(TY.meta, R.muted)}>{t('refus.note_conformite')}</Text>
            )}
          </View>
        ))}

      <View style={{ marginTop: SP.x2, alignSelf: 'flex-start' }}>
        <Btn kind="quiet" label={t('refus.fermer')} icon="close" onPress={() => { setOuvert(false); setEtat('repos'); }} />
      </View>
    </Panel>
  );
}
