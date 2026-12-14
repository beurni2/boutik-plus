import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Meta, Notice, Panel } from '../ui/r2/kit';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Choix, ChoixListe } from '../v2/formulaire-r2';
import { lireFournisseurs, type FournisseursRead } from '../v2/lister-pour-choix';
import { readStoredOpsKey, resolveOperationsService } from '../operations/service';
import { resolveCoursiersService, type CoursierRow, type ExclusionRow } from './service';

/**
 * Founder choice 10 — « ce coursier ne porte jamais pour ce fournisseur ».
 *
 * Séra holds the list and decides every course from it; this section only
 * reads it, adds a pair and takes one away, and the list on screen is always
 * the one Séra answered last, never the screen's memory of a tap.
 *
 * Nothing is typed: the rider is chosen by his name from the desk's own
 * roster, the supplier from the same active-code roster the publish picker
 * reads with his ops key (`lireFournisseurs`), each chip named by his contact
 * card where one exists. No ops key on this device, or a roster that did not
 * come, is said in its own words, and « Ajouter » shows only over a list.
 *
 * Loaded with its code only when he opens « Restrictions » (zone.tsx), so
 * neither its reads nor its weight reach the desk before then.
 *
 * BOUTIK-R2 phase 3b (pack F-57): each pair Séra holds on its own row with its
 * one act, then the rider and the supplier to choose, each under its name.
 */

const LIGNE = ty(TY.bodyStrong, R.ink);
const ETIQUETTE = ty(TY.denseStrong, R.ink);

type ListeRead = { readonly kind: 'chargement' } | { readonly kind: 'echec' } | { readonly kind: 'ok'; readonly rows: readonly ExclusionRow[] };

export function NePorteJamais({ cle, coursiers, onCleRefusee, visible = true }: {
  cle: string;
  /** The desk's roster, as Séra last gave it: whom he can choose, and their names. */
  coursiers: readonly CoursierRow[];
  onCleRefusee: () => void;
  /** Another tab is showing: it draws nothing and keeps what he chose and what is on the wire. */
  visible?: boolean;
}) {
  const [liste, setListe] = useState<ListeRead>({ kind: 'chargement' });
  const [fournisseurs, setFournisseurs] = useState<FournisseursRead>({ kind: 'chargement' });
  const [noms, setNoms] = useState<ReadonlyMap<string, string>>(new Map());
  const [coursier, setCoursier] = useState<string | null>(null);
  const [fournisseur, setFournisseur] = useState<string | null>(null);
  const [avis, setAvis] = useState<'ajoute' | 'retire' | 'echec' | null>(null);
  const [enCours, setEnCours] = useState(false);

  const lireListe = useCallback(async (): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null) {
      setListe({ kind: 'echec' });
      return;
    }
    const a = await service.exclusions();
    if (a.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    setListe(a.kind === 'ok' ? { kind: 'ok', rows: a.value } : { kind: 'echec' });
  }, [cle, onCleRefusee]);

  const lireRoster = useCallback(async (): Promise<void> => {
    const opsKey = readStoredOpsKey();
    if (opsKey === null) {
      setFournisseurs({ kind: 'sans_cle' });
      return;
    }
    const ops = resolveOperationsService();
    if (ops === null) {
      setFournisseurs({ kind: 'echec' });
      return;
    }
    setFournisseurs({ kind: 'chargement' });
    const [roster, cartes] = await Promise.all([
      lireFournisseurs(ops, opsKey),
      ops.listSupplierContacts(opsKey).catch(() => null),
    ]);
    // A card that did not come leaves the number as the chip's name: true, never invented.
    if (cartes !== null && cartes.ok) setNoms(new Map(cartes.contacts.map((c) => [c.supplierId, c.name])));
    setFournisseurs(roster);
  }, []);

  useEffect(() => {
    void lireListe();
    void lireRoster();
  }, [lireListe, lireRoster]);

  const agir = async (riderId: string, supplierId: string, exclu: boolean): Promise<void> => {
    if (enCours) return;
    const service = resolveCoursiersService(cle);
    if (service === null) return;
    setEnCours(true);
    setAvis(null);
    const a = await service.exclure(riderId, supplierId, exclu);
    setEnCours(false);
    if (a.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    if (a.kind !== 'ok') {
      // What he chose stays chosen, so the same tap tries again.
      setAvis('echec');
      return;
    }
    setAvis(exclu ? 'ajoute' : 'retire');
    if (exclu) setFournisseur(null);
    await lireListe();
  };

  const nomCoursier = (riderId: string): string => coursiers.find((c) => c.riderId === riderId)?.displayName ?? riderId;
  const nomFournisseur = (supplierId: string): string => noms.get(supplierId) ?? supplierId;
  const ids = fournisseurs.kind === 'liste' ? [...new Set(fournisseurs.ids)].sort((a, b) => a.localeCompare(b, 'fr')) : [];

  if (!visible) return null;
  return (
    <View style={{ gap: SP.x3 }}>
      {avis !== null ? (
        <Notice tone={avis === 'echec' ? 'warning' : 'success'} check={avis !== 'echec'}>
          {t(avis === 'ajoute' ? 'coursiers.exclu_ajoute' : avis === 'retire' ? 'coursiers.exclu_retire' : 'coursiers.acte_echoue')}
        </Notice>
      ) : null}

      {liste.kind === 'chargement' ? (
        <Meta>{t('coursiers.chargement')}</Meta>
      ) : liste.kind === 'echec' ? (
        <View style={{ gap: SP.x2 }}>
          <Notice tone="warning">{t('coursiers.echec')}</Notice>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn kind="secondary" icon="retry" label={t('coursiers.reessayer')} onPress={() => void lireListe()} />
          </View>
        </View>
      ) : liste.rows.length === 0 ? (
        <Meta>{t('coursiers.exclu_vide')}</Meta>
      ) : (
        liste.rows.map((r) => (
          <Panel key={`${r.riderId}|${r.supplierId}`} style={{ gap: SP.x2 }}>
            <Text style={LIGNE}>
              {t('coursiers.exclu_ligne').replace('{coursier}', nomCoursier(r.riderId)).replace('{fournisseur}', nomFournisseur(r.supplierId))}
            </Text>
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn kind="secondary" label={t('coursiers.exclu_retirer')} onPress={() => void agir(r.riderId, r.supplierId, false)} />
            </View>
          </Panel>
        ))
      )}

      {coursiers.length > 0 ? (
        <View style={{ gap: SP.x2, marginTop: SP.x2 }}>
          <Text style={ETIQUETTE}>{t('coursiers.exclu_quel_coursier')}</Text>
          <ChoixListe>
            {coursiers.map((c) => (
              <Choix key={c.riderId} label={c.displayName} actif={coursier === c.riderId} onPress={() => setCoursier(c.riderId)} />
            ))}
          </ChoixListe>
        </View>
      ) : null}

      <View style={{ gap: SP.x2 }}>
        <Text style={ETIQUETTE}>{t('coursiers.exclu_quel_fournisseur')}</Text>
        {fournisseurs.kind === 'chargement' ? (
          <Meta>{t('publier.pour_chargement_hint')}</Meta>
        ) : fournisseurs.kind === 'sans_cle' ? (
          <Meta>{t('coursiers.exclu_sans_liste')}</Meta>
        ) : fournisseurs.kind === 'echec' ? (
          <View style={{ gap: SP.x2 }}>
            <Notice tone="warning">{t('coursiers.exclu_liste_echec')}</Notice>
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn kind="secondary" icon="retry" label={t('publier.pour_reessayer')} onPress={() => void lireRoster()} />
            </View>
          </View>
        ) : ids.length === 0 ? (
          <Meta>{t('publier.pour_liste_vide_hint')}</Meta>
        ) : (
          <>
            <ChoixListe>
              {ids.map((id) => (
                <Choix key={id} label={nomFournisseur(id)} actif={fournisseur === id} onPress={() => setFournisseur(id)} />
              ))}
            </ChoixListe>
            {coursier !== null && fournisseur !== null ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Btn label={t('coursiers.exclu_ajouter')} icon="plus" onPress={() => void agir(coursier, fournisseur, true)} />
              </View>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
