import { Modal, Text, View } from 'react-native';
import { R, RAD, SP, TY, ty } from '../ui/r2/tokens';
import { Btn } from '../ui/r2/kit';
import { t } from '../i18n';

/**
 * BOUTIK-R2 (pack S-30, founder « agree » 2026-12-14) — « Me déconnecter »
 * asks once, in a dialog, and says what leaving does on THIS phone: her code
 * leaves it, and the order list kept here for reading without a network is
 * forgotten; and, where it rang for her orders (`sonne`), it stops. It claims
 * nothing on the service's side — the code stays valid there, and what she
 * already sent stays sent. « Annuler », the phone's Back and Escape close it
 * and change nothing.
 */
export function QuestionDeconnexion({ visible, sonne, onOui, onNon }: { visible: boolean; sonne: boolean; onOui: () => void; onNon: () => void }) {
  return (
    // The web Modal is itself the dialog (role and aria-modal); it takes its name from the question.
    <Modal visible={visible} transparent animationType="none" onRequestClose={onNon} aria-label={t('fournisseur.deconnexion_titre')}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: SP.x4 }}>
        {/* The page stays behind, dimmed with the ink: nothing there can be pressed. */}
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: R.ink, opacity: 0.5 }} />
        <View style={{ width: '100%', maxWidth: 560, backgroundColor: R.surface, borderRadius: RAD.dialog, padding: SP.x6, gap: SP.x3 }}>
          <Text accessibilityRole="header" style={ty(TY.section, R.ink)}>{t('fournisseur.deconnexion_titre')}</Text>
          <Text style={ty(TY.body, R.ink)}>{t('fournisseur.deconnexion_efface')}</Text>
          {sonne && <Text style={ty(TY.body, R.ink)}>{t('sonnerie.deconnexion')}</Text>}
          <Text style={ty(TY.body, R.muted)}>{t('fournisseur.deconnexion_garde')}</Text>
          <View style={{ gap: SP.x2, marginTop: SP.x2 }}>
            <Btn label={t('fournisseur.deconnexion_oui')} onPress={onOui} />
            <Btn kind="secondary" label={t('fournisseur.deconnexion_annuler')} onPress={onNon} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
