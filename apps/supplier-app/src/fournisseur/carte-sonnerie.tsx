import { useState } from 'react';
import { Text, View } from 'react-native';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { useGardeTape } from '../ui/r2/garde-tape';
import { t } from '../i18n';
import { estInstallee, estIphone, type EtatSonnerie, type Sonnerie } from './sonnerie';

/** What Accueil leaves to Aide, unless she has just asked for it there. */
const SE_TAIT: readonly EtatSonnerie[] = ['allumee', 'refusee', 'impossible', 'reste'];

/**
 * SONNERIE-1 — « Savoir dès qu'une commande arrive »: one card, on Accueil under
 * her parcels while there is something to do about it, and in Aide always, where
 * it is also turned off. It says what this phone does today, never what it should.
 */
export function CarteSonnerie({ sonnerie, accueil = false }: { sonnerie: Sonnerie; accueil?: boolean }) {
  const { etat, allumer, eteindre } = sonnerie;
  /** She tapped here: however it ends, it is said here. */
  const [demandee, setDemandee] = useState(false);
  // SECOND-TAP-1 — « Ne plus me prévenir ici » takes the place of « Me prévenir », and back.
  const vientDArriver = useGardeTape(etat);
  if (etat === null || (accueil && !demandee && SE_TAIT.includes(etat))) return null;
  const bouton = (label: string, onPress: () => void) => (
    <View pointerEvents={vientDArriver ? 'none' : 'auto'}>
      <Btn kind="secondary" label={t(label)} onPress={onPress} />
    </View>
  );
  const demander = (label: string) => bouton(label, () => { setDemandee(true); allumer(); });
  return (
    <Panel style={{ gap: SP.x3 }}>
      <SectionTitle>{t('sonnerie.titre')}</SectionTitle>
      {(etat === 'eteinte' || etat === 'iphone') && <Text style={ty(TY.body, R.ink)}>{t('sonnerie.promesse')}</Text>}
      {etat === 'eteinte' && demander('sonnerie.allumer')}
      {etat === 'question' && (
        <>
          <Notice tone="info">{t('sonnerie.question')}</Notice>
          {demander('sonnerie.allumer')}
        </>
      )}
      {etat === 'en_cours' && <Meta>{t('fournisseur.chargement')}</Meta>}
      {etat === 'allumee' && <Notice tone="success" check>{t('sonnerie.allumee')}</Notice>}
      {etat === 'allumee' && !accueil && (
        <>
          <Text style={ty(TY.body, R.ink)}>{t('sonnerie.eteint')}</Text>
          {bouton('sonnerie.eteindre', eteindre)}
        </>
      )}
      {etat === 'reste' && (
        <>
          <Notice tone="warning">{t('sonnerie.echec')}</Notice>
          {bouton('sonnerie.eteindre', eteindre)}
        </>
      )}
      {(etat === 'refusee' || etat === 'coupee') && (
        <>
          <Notice tone={etat === 'coupee' ? 'warning' : 'info'}>{t(estInstallee() ? 'sonnerie.refusee_installee' : 'sonnerie.refusee')}</Notice>
          {demander('fournisseur.reessayer')}
        </>
      )}
      {(etat === 'pleine' || etat === 'echec') && (
        <>
          <Notice tone="warning">{t(etat === 'pleine' ? 'sonnerie.pleine' : 'sonnerie.echec')}</Notice>
          {demander('fournisseur.reessayer')}
        </>
      )}
      {etat === 'code' && <Notice tone="warning">{t('fournisseur.code_refuse')}</Notice>}
      {etat === 'impossible' && <Text style={ty(TY.body, R.ink)}>{t(estIphone() ? 'sonnerie.impossible_iphone' : 'sonnerie.impossible')}</Text>}
      {etat === 'iphone' && (
        <>
          <Text style={ty(TY.body, R.ink)}>{t('sonnerie.iphone')}</Text>
          {(['sonnerie.iphone_1', 'sonnerie.iphone_2', 'sonnerie.iphone_3'] as const).map((k, i) => (
            <View key={k} style={{ flexDirection: 'row', gap: SP.x3 }}>
              <Text style={ty(TY.bodyStrong, R.brand)}>{`${i + 1}.`}</Text>
              <Text style={[ty(TY.body, R.ink), { flex: 1 }]}>{t(k)}</Text>
            </View>
          ))}
        </>
      )}
    </Panel>
  );
}
