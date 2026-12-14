import { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Meta, Notice } from '../ui/r2/kit';
import { mintCommandId } from '../offline/commandId';
import { readStoredCleCoursiers, resolveCoursiersService } from '../coursiers/service';
import {
  LEVIERS_IDLE,
  annuler,
  commencer,
  demander,
  echoue,
  refusRenvoiKey,
  renvoiArticles,
  reussi,
  type Acte,
  type LeviersUi,
} from '../coursiers/leviers-vue';

/**
 * ═══ RENVOYER AU VENDEUR — from the alert of a cancelled order whose sealed parcel a rider holds ═══
 *
 * Such a parcel is on no desk of missed deliveries, so its way home is offered
 * on Séra's alert. Séra's answer on this road names no outcome
 * (`outcome: null`), so only the decision is said — never a refusal, never a
 * fee. It is the riders
 * desk's own act (`leviers-vue`): asked first with what it means for the
 * money, one command reused on every retry, Séra's refusals in the desk's
 * words. Loaded on his first press of « Renvoyer au vendeur », so the
 * console's first load carries only that button.
 */

const CORPS = ty(TY.dense, R.ink);
const PETIT = ty(TY.meta, R.muted);

/**
 * Séra's refusal in the desk's words, but one: course_non_reprogrammee. On
 * the desk it means a missed delivery Séra has not heard of yet; here the
 * parcel is on no such desk (Séra refuses this road while the package still
 * holds an order that is not cancelled), so that sentence would be untrue.
 */
const refusAlerte = (reason: string): string => (reason === 'course_non_reprogrammee' ? 'reprog.refus_autre' : refusRenvoiKey(reason));

export function RenvoiAnnulee({ orderId, onCleRefusee }: { orderId: string; onCleRefusee: (cle: string) => void }) {
  const acte: Acte = `renvoi:${orderId}`;
  // Loaded by his press of « Renvoyer au vendeur »: the question is already asked.
  const [ui, setUi] = useState<LeviersUi>(() => demander(LEVIERS_IDLE, acte));
  const [sansCle, setSansCle] = useState(false);

  const renvoyer = async (): Promise<void> => {
    const k = readStoredCleCoursiers();
    if (k === null) {
      // No key to send it with: said here, and nothing is sent.
      setSansCle(true);
      setUi((prev) => annuler(prev));
      return;
    }
    const service = resolveCoursiersService(k);
    if (service === null) return;
    const started = commencer(ui, acte, mintCommandId);
    if (started === null) return;
    setSansCle(false);
    setUi(started.ui);
    const answer = await service.renvoyer(orderId, started.commandId);
    if (answer.kind === 'bad_key') {
      // Séra never read it: the same command rides the next try, once the key is typed again.
      setUi((prev) => ({ ...prev, enVol: null }));
      setSansCle(true);
      onCleRefusee(k);
      return;
    }
    if (answer.kind !== 'ok') {
      setUi((prev) => echoue(prev, acte, answer.kind === 'refused' ? refusAlerte(answer.reason) : 'reprog.injoignable'));
      return;
    }
    setUi((prev) => reussi(prev, acte, { kind: 'renvoi', orderId, colis: answer.value.colis ?? null }));
  };

  const fait = ui.faits.find((f) => f.kind === 'renvoi');
  if (fait !== undefined && fait.kind === 'renvoi') {
    return (
      <View style={{ gap: SP.x1 }}>
        <Notice tone="success" check>{`${fait.orderId} — ${t(fait.colis === null ? 'reprog.renvoi_fait' : 'reprog.renvoi_fait_colis')}`}</Notice>
        {(fait.colis === null ? [] : renvoiArticles(fait.colis)).map((a) => (
          <Text key={`${a.orderId}-${a.key}`} style={PETIT}>{`${a.orderId} — ${t(a.key)}`}</Text>
        ))}
      </View>
    );
  }
  if (ui.enVol === acte) return <Meta>{t('reprog.en_cours')}</Meta>;
  if (ui.demande === acte) {
    return (
      <View style={{ gap: SP.x2 }}>
        <Text style={ty(TY.bodyStrong, R.ink)}>{t('reprog.renvoi_titre')}</Text>
        <Text style={PETIT}>{orderId}</Text>
        {/* The money sentence is what the decision means, read before every act. */}
        <Text style={CORPS}>{t('reprog.renvoi_confirm')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
          <Btn label={t('reprog.renvoi_confirmer')} icon="check" onPress={() => void renvoyer()} />
          <Btn kind="quiet" label={t('coursiers.course_annuler')} onPress={() => setUi((prev) => annuler(prev))} />
        </View>
      </View>
    );
  }
  const echec = ui.echecs[acte];
  return (
    <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
      <Btn
        kind="secondary"
        label={t('reprog.renvoyer')}
        onPress={() => {
          setSansCle(false);
          setUi((prev) => demander(prev, acte));
        }}
      />
      {echec !== undefined ? <Notice tone="warning">{t(echec)}</Notice> : null}
      {sansCle ? <Notice tone="warning">{t('alertes.sans_cle')}</Notice> : null}
    </View>
  );
}
