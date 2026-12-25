import { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { Appeler, appelerQui } from '../commandes/appeler';
import { numeroAAppeler } from '../commandes/telephone';
import { readStoredOpsKey, resolveOperationsService, type EcranArrete } from '../operations/service';
import { quandOuaga } from '../sos/view';
import { SUPPLIER_ID } from '../supply/service';

/**
 * ECRAN-ARRETE-1 — the suppliers whose page stopped (« L'écran s'est arrêté »),
 * the last one first: who to call, when and how many times, and what to hand
 * to whoever repairs Boutik+. « J'ai vu » is for the stop he read: the book
 * keeps one that came after it, and its card says so.
 */

const CORPS = ty(TY.dense, R.ink);
const NOM = ty(TY.bodyStrong, R.ink);

type Etat = 'envoi' | 'echec' | 'encore' | undefined;

export function SEcransArretes({ ecrans, onRelire }: { ecrans: readonly EcranArrete[]; onRelire: () => Promise<void> }) {
  const [etats, setEtats] = useState<Readonly<Record<string, Etat>>>({});
  if (ecrans.length === 0) return null;
  const maintenant = new Date();

  const marquerVu = async ({ supplierId, dernier }: EcranArrete): Promise<void> => {
    const poser = (etat: Etat): void => setEtats((e) => ({ ...e, [supplierId]: etat }));
    const cle = readStoredOpsKey();
    const ops = resolveOperationsService();
    poser('envoi');
    const r = cle === null || ops === null ? 'echec' : await ops.marquerEcranVu(cle, supplierId, dernier);
    // The card stays, still sending, until the book is read again without it.
    if (r !== 'echec') await onRelire();
    poser(r === 'ok' ? undefined : r === 'echec' ? 'echec' : 'encore');
  };

  return (
    <View style={{ marginTop: SP.x6, gap: SP.x3 }}>
      <SectionTitle>{t('incidents.ecrans_titre')}</SectionTitle>
      <Meta>{t('incidents.ecrans_sous')}</Meta>
      {ecrans.map((e) => {
        // His own page, without a card, is « Vous »: the word he lists under.
        const nom = e.nom || (e.supplierId === SUPPLIER_ID ? t('publier.pour_chips_vous') : e.supplierId);
        const etat = etats[e.supplierId];
        return (
          <Panel key={e.supplierId} style={{ gap: SP.x2 }}>
            <Text style={NOM}>{nom}</Text>
            <Text style={CORPS}>
              {t(e.fois === 1 ? 'incidents.ecran_un' : 'incidents.ecran_n').replace('{n}', String(e.fois)).replace('{quand}', quandOuaga(e.dernier, maintenant))}
            </Text>
            <Meta>{t('incidents.ecran_quoi').replace('{quoi}', [e.erreur, ...e.ou].join(' · '))}</Meta>
            {numeroAAppeler(e.telephone) === '' && <Meta>{t('incidents.ecran_sans_numero')}</Meta>}
            {etat === 'encore' && <Notice tone="warning">{t('incidents.ecran_encore')}</Notice>}
            {etat === 'echec' && <Notice tone="warning">{t('coursiers.acte_echoue')}</Notice>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
              <Appeler label={appelerQui(nom)} telephone={e.telephone} />
              <Btn
                kind="secondary"
                label={etat === 'envoi' ? t('sos.envoi') : t('alertes.vu')}
                a11y={`${etat === 'envoi' ? t('sos.envoi') : t('alertes.vu')} — ${nom}`}
                disabled={etat === 'envoi'}
                onPress={() => { void marquerVu(e); }}
              />
            </View>
          </Panel>
        );
      })}
    </View>
  );
}
