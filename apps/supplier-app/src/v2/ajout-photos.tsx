import { useRef, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { SCROLL } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, C07BtnPrimary, HeaderStacked, PhotoViewer } from './components';
import { CartePhotos, CochePhotos } from './carte-photos';
import { S26StudioReal, type CaptureSet } from './studio-real';
import type { A } from './machine';
import { mintCommandId } from '../offline/commandId';
import { assembleAssets } from '../supply/assets';
import type { MediaServicePort } from '../supply/media';
import type { SupplierOfferRow, SupplyServicePort } from '../supply/service';
import { joindrePhotos, reessayerPhotos, televerserPhotos, type PendingPhotos } from '../supply/joindre-photos';
import { defaultRoles, publishOrder, roleChipKey, swapToNext, type PhotoRole } from '../studio/roles';
import { useCouche } from '../ui/retour-web';

/**
 * AJOUT-PHOTOS — « pas de photo, pas en vente » (founder ruling): a product
 * with no photo is off sale until one is added, and its console fiche is
 * where he adds it. Before this, the only way to the attach was the wizard's
 * own pane right after a publish whose uploads failed; a product that went
 * out with no photo at all could never get one.
 *
 * THE SAME WAY AS A NEW LISTING, piece for piece: his Studio, the « Vos
 * photos » card with the role chips, his tick, « Envoyer les photos ». The
 * uploads and the attach run through `supply/joindre-photos.ts`, the very code
 * the wizard runs, so the two can never disagree about what is sent.
 *
 * THE STUDIO OPENS IN A MODAL because this screen lives inside the Produits
 * tab, where the dock lies over the bottom of the page: the Studio's own
 * buttons sit at the bottom, and under the dock they could not be pressed.
 *
 * ONE COMMAND ID PER SET, kept until the photos are on the product: a retry
 * after a lost answer is the same attach, so the server joins them once.
 */
type Note = 'envoi' | 'jointes' | { readonly cle: string; readonly detail?: string };

export function SAjoutPhotos({ row, offerService, mediaService, onJointes, onRetour }: {
  row: SupplierOfferRow;
  offerService: SupplyServicePort;
  mediaService: MediaServicePort;
  /** The photos are on the product: the parent re-reads its list. */
  onJointes: () => void;
  /** Back to the fiche. */
  onRetour: () => void;
}) {
  const [studio, setStudio] = useState(true);
  const [set, setSet] = useState<CaptureSet | null>(null);
  const [roles, setRoles] = useState<readonly PhotoRole[] | null>(null);
  const [confirmee, setConfirmee] = useState(false);
  const [pending, setPending] = useState<PendingPhotos | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [viewing, setViewing] = useState<{ uri: string; label: string } | null>(null);
  const inFlight = useRef(false);
  const commande = useRef<string | null>(null);
  // One layer over the fiche; leaving cannot cancel a send, so Back waits it out.
  useCouche(`ajout:${row.offerId}`, () => {
    if (note !== 'envoi') onRetour();
  });

  /** The Studio speaks the wizard's two actions; here they mean « use these » and « leave ». */
  const dStudio = (a: A): void => {
    if (a.t === 'STUDIO_APPROVE') setStudio(false);
    else if (a.t === 'BACK') onRetour();
  };

  const assigned = set === null ? null : roles !== null && roles.length === set.photos.length ? roles : defaultRoles(set.photos.length);

  const envoyer = async (): Promise<void> => {
    if (inFlight.current || set === null || assigned === null || !confirmee) return;
    const order = publishOrder(assigned);
    if (order === null) {
      setNote({ cle: 'publier.echec_appareil' });
      return;
    }
    inFlight.current = true;
    setNote('envoi');
    try {
      const essai: PendingPhotos =
        pending === null
          ? await televerserPhotos(mediaService, set, order)
          : { uploads: await reessayerPhotos(mediaService, pending), bytes: pending.bytes };
      // Kept either way: a retry re-sends only what failed — or nothing, when only the answer was lost.
      setPending(essai);
      const assembled = assembleAssets(essai.uploads);
      if (!assembled.ok) {
        setNote({ cle: 'publier.photos_encore' });
        return;
      }
      if (commande.current === null) commande.current = mintCommandId();
      const res = await joindrePhotos(offerService, { commandId: commande.current, offerId: row.offerId, assets: assembled.assets });
      if (res.kind === 'jointes') {
        commande.current = null;
        setNote('jointes');
        onJointes();
      } else if (res.kind === 'reseau') {
        setNote({ cle: 'publier.photos_echec_reseau' });
      } else {
        setNote({ cle: 'publier.echec', detail: res.detail });
      }
    } catch {
      setNote({ cle: 'publier.echec_appareil' });
    } finally {
      inFlight.current = false;
    }
  };

  if (studio) {
    return (
      <Modal visible animationType="none" onRequestClose={onRetour}>
        <View style={{ flex: 1, backgroundColor: P.bg }}>
          <S26StudioReal
            d={dStudio}
            onApproved={(nouveau) => {
              setSet(nouveau);
              setRoles(null);
              setPending(null);
              setNote(null);
              commande.current = null;
            }}
          />
        </View>
      </Modal>
    );
  }

  // Once a send has begun, the uploads are tied to these roles: the chips become plain labels.
  const fige = pending !== null || note === 'envoi';
  const tuiles =
    set === null || assigned === null
      ? []
      : set.photos.map((p, i) => ({
          label: t(roleChipKey(assigned[i]!)),
          uri: p.derivative.uri,
          ...(fige ? {} : { onRole: () => setRoles(swapToNext(assigned, i)) }),
        }));
  return (
    <ScrollView contentContainerStyle={SCROLL.tabs} showsVerticalScrollIndicator={false}>
      <HeaderStacked title={row.name} onBack={() => { if (note !== 'envoi') onRetour(); }} />
      {note === 'jointes' ? (
        <>
          <View style={{ marginTop: 12 }}>
            <Banner tone="success" check>{t('publier.photos_jointes')}</Banner>
          </View>
          <View style={{ marginTop: 22 }}>
            <BtnGhost label={t('publier.retour')} onPress={onRetour} />
          </View>
        </>
      ) : (
        <>
          {tuiles.length > 0 && <CartePhotos photos={tuiles} photosHint={fige ? undefined : t('publier.roles_hint')} setViewing={setViewing} />}
          <CochePhotos photosConfirmees={{ faite: confirmee, basculer: () => setConfirmee((v) => !v) }} />
          {note !== null && typeof note === 'object' && (
            <View style={{ marginTop: 12 }}>
              <Banner tone="warn">{note.detail === undefined ? t(note.cle) : `${t(note.cle)}\n${note.detail}`}</Banner>
            </View>
          )}
          <View style={{ marginTop: 16 }}>
            <C07BtnPrimary
              label={note === 'envoi' ? t('publier.envoi') : t('publier.photos_action')}
              disabled={!confirmee || note === 'envoi'}
              onPress={() => { void envoyer(); }}
            />
          </View>
        </>
      )}
      <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />
    </ScrollView>
  );
}
