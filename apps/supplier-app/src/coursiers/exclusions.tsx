import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, BtnSoft, ChipCategory } from '../v2/components';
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
 * Loaded with its code only when he opens the section (zone.tsx), so neither
 * its reads nor its weight reach the desk before then.
 */

const CORPS = role({ f: 'IS', w: 400, s: 13 }, P.sub);
const LIGNE = role({ f: 'IS', w: 700, s: 14 }, P.ink);

type ListeRead = { readonly kind: 'chargement' } | { readonly kind: 'echec' } | { readonly kind: 'ok'; readonly rows: readonly ExclusionRow[] };

export function NePorteJamais({ cle, coursiers, onCleRefusee }: {
  cle: string;
  /** The desk's roster, as Séra last gave it: whom he can choose, and their names. */
  coursiers: readonly CoursierRow[];
  onCleRefusee: () => void;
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

  return (
    <View style={{ marginTop: 12, gap: 10 }}>
      {avis !== null ? (
        <Banner tone={avis === 'echec' ? 'warn' : 'success'}>
          {t(avis === 'ajoute' ? 'coursiers.exclu_ajoute' : avis === 'retire' ? 'coursiers.exclu_retire' : 'coursiers.acte_echoue')}
        </Banner>
      ) : null}

      {liste.kind === 'chargement' ? (
        <Text style={CORPS}>{t('coursiers.chargement')}</Text>
      ) : liste.kind === 'echec' ? (
        <View style={{ gap: 8 }}>
          <Text style={CORPS}>{t('coursiers.echec')}</Text>
          <BtnGhost label={t('coursiers.reessayer')} onPress={() => void lireListe()} />
        </View>
      ) : liste.rows.length === 0 ? (
        <Text style={CORPS}>{t('coursiers.exclu_vide')}</Text>
      ) : (
        liste.rows.map((r) => (
          <View key={`${r.riderId}|${r.supplierId}`} style={{ gap: 6 }}>
            <Text style={LIGNE}>
              {t('coursiers.exclu_ligne').replace('{coursier}', nomCoursier(r.riderId)).replace('{fournisseur}', nomFournisseur(r.supplierId))}
            </Text>
            <BtnGhost label={t('coursiers.exclu_retirer')} onPress={() => void agir(r.riderId, r.supplierId, false)} />
          </View>
        ))
      )}

      {coursiers.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 6 }}>
          {coursiers.map((c) => (
            <ChipCategory key={c.riderId} label={c.displayName} active={coursier === c.riderId} onPress={() => setCoursier(c.riderId)} />
          ))}
        </View>
      ) : null}

      {fournisseurs.kind === 'chargement' ? (
        <Text style={CORPS}>{t('publier.pour_chargement_hint')}</Text>
      ) : fournisseurs.kind === 'sans_cle' ? (
        <Text style={CORPS}>{t('coursiers.exclu_sans_liste')}</Text>
      ) : fournisseurs.kind === 'echec' ? (
        <View style={{ gap: 8 }}>
          <Text style={CORPS}>{t('coursiers.exclu_liste_echec')}</Text>
          <BtnGhost label={t('publier.pour_reessayer')} onPress={() => void lireRoster()} />
        </View>
      ) : ids.length === 0 ? (
        <Text style={CORPS}>{t('publier.pour_liste_vide_hint')}</Text>
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
            {ids.map((id) => (
              <ChipCategory key={id} label={nomFournisseur(id)} active={fournisseur === id} onPress={() => setFournisseur(id)} />
            ))}
          </View>
          {coursier !== null && fournisseur !== null ? (
            <BtnSoft label={t('coursiers.exclu_ajouter')} onPress={() => void agir(coursier, fournisseur, true)} />
          ) : null}
        </>
      )}
    </View>
  );
}
