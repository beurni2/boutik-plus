import { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Field, Meta, Notice } from '../ui/r2/kit';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { CartePin } from './carte-pin';
import { sansMarques, telephonePourCourse } from './telephone';
import type { AdresseTache, Ramassage } from './sera-service';
import type { OperationsServicePort, SupplierContact } from '../operations/service';

/**
 * LIEU-BOUTIQUE-1 (founder, 2026-12-24, « Yes, before the first customer ») —
 * WHERE THE RIDER COLLECTS. The founder writes each shop's place once: its
 * quartier, a landmark, and a map point when he has one. It stays on that
 * supplier's card; every course composed after that carries a copy, and the
 * rider reads it, with the card's number, once he has accepted.
 *
 * Written from two places, one form: the supplier's own page, and the course
 * he is about to create when its shop has none yet.
 *
 * A NEW ACT, NEVER A FIELD OF THE CARD'S SAVE: this form can sit open while he
 * changes the number elsewhere, and must not write the old one back.
 */

const TITRE = ty(TY.section, R.ink);
const ROLE = ty(TY.denseStrong, R.ink);
const CORPS = ty(TY.dense, R.ink);
const ALERTE = ty(TY.denseStrong, R.warningText);

/* ─────────────────────────────── the map point ─────────────────────────────── */

type Point = NonNullable<AdresseTache['pin']>;
export type PointRefuse = 'lien' | 'illisible' | 'hors_pays';

/** Burkina Faso, a little wide: what it catches is two numbers written the
 *  wrong way round, and a point that is not the shop's at all. */
const PAYS = { sud: 9.3, nord: 15.2, ouest: -5.6, est: 2.5 };

/** One city for now (`avecLaVille`, confier.tsx). Further than some forty
 *  kilometres from it, a point is most often one whose minus sign was
 *  forgotten, still inside the country: said under its map, never refused. */
const loinDeLaVille = ({ lat, lng }: Point): boolean => Math.abs(lat - 12.37) > 0.4 || Math.abs(lng + 1.52) > 0.4;

const ANGLE = String.raw`(\d+(?:[.,]\d+)?)°\s*(?:(\d+(?:[.,]\d+)?)['′’]\s*)?(?:(\d+(?:[.,]\d+)?)["″”]\s*)?`;
/** What his phone copies that NAMES a point, the surest first: a shop's own in
 *  its Google page, a marker or a destination in a link, a dropped pin, then
 *  the two numbers alone. Never the middle of the screen (Google's « @ » and
 *  « ll », Plans' « center »): it looks like the shop and is kilometres away. */
const PAIRES = [
  /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
  /[?&](?:q|query|coordinate|destination|daddr)=(?:loc:)?(-?\d+\.\d+), *(-?\d+\.\d+)/i,
  /\/maps\/(?:search|place)\/(-?\d+\.\d+), *(-?\d+\.\d+)/i,
  // Plans alone writes a dropped pin in « ll », and then its name in « q ».
  /maps\.apple\.com\/\?(?=\S*\bq=)\S*?\bll=(-?\d+\.\d+), *(-?\d+\.\d+)/i,
  /^\(?(-?\d+\.\d+)[\s,;]+(-?\d+\.\d+)\)?$/,
];
/** Plans copies « 12.3714° N, 1.5197° W », and O for west on a French phone. */
const DEGRES = new RegExp(`${ANGLE}([NS])[\\s,;]*${ANGLE}([EWO])`, 'i');

const angle = (d = '0', m = '0', s = '0'): number =>
  [d, m, s].map((v) => Number(v.replace(',', '.'))).reduce((somme, v, i) => somme + v / 60 ** i, 0);

/** The point in what he pasted, or why there is none. Six decimals: a hand's width. */
export function lirePoint(brut: string): Point | PointRefuse {
  const texte = sansMarques(brut).replace(/%2C/gi, ',').replace(/%20|\+/g, ' ').trim();
  const degres = DEGRES.exec(texte);
  const paire = PAIRES.map((forme) => forme.exec(texte)).find((lu) => lu !== null);
  const [lat, lng] =
    degres !== null
      ? [
          angle(degres[1], degres[2], degres[3]) * (/S/i.test(degres[4]!) ? -1 : 1),
          angle(degres[5], degres[6], degres[7]) * (/E/i.test(degres[8]!) ? 1 : -1),
        ]
      : [Number(paire?.[1]), Number(paire?.[2])];
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return /https?:/i.test(texte) ? 'lien' : 'illisible';
  if (lat! < PAYS.sud || lat! > PAYS.nord || lng! < PAYS.ouest || lng! > PAYS.est) return 'hors_pays';
  return { lat: Number(lat!.toFixed(6)), lng: Number(lng!.toFixed(6)) };
}

/* ───────────────────────────────── the form ───────────────────────────────── */

const memeLieu = (a: AdresseTache | undefined, b: AdresseTache): boolean =>
  a !== undefined && a.zone === b.zone && a.landmark === b.landmark && a.pin?.lat === b.pin?.lat && a.pin?.lng === b.pin?.lng;

type Etat = null | 'manque' | 'envoi' | 'relecture' | 'ok' | 'refuse' | 'absent' | 'passe' | 'rien' | 'inconnu';
const PHRASE: Partial<Record<NonNullable<Etat>, string>> = {
  manque: 'lieu.manque',
  refuse: 'lieu.refuse',
  absent: 'fournisseurs.introuvable',
  rien: 'reponse.rien',
  inconnu: 'lieu.inconnu',
};

export function LieuBoutique({ ops, cle, carte, onEnregistre, onCleRefusee, onFermer }: {
  ops: OperationsServicePort;
  cle: string;
  /** His card for this supplier: the place is kept on it, so there is no form without one. */
  carte: SupplierContact;
  /** The book holds this place now: the card with it. */
  onEnregistre: (carte: SupplierContact) => void;
  onCleRefusee: () => void;
  /** On a course he is about to create, the form stands alone: saving is then
   *  the page's one main act, and this is the way out. */
  onFermer?: () => void;
}) {
  const connu = carte.lieu;
  const telephone = telephonePourCourse(carte.phone);
  const [zone, setZone] = useState(connu?.zone ?? '');
  const [repere, setRepere] = useState(connu?.landmark ?? '');
  const [point, setPoint] = useState(connu?.pin === undefined ? '' : `${connu.pin.lat}, ${connu.pin.lng}`);
  const [etat, setEtat] = useState<Etat>(null);
  const lu = point.trim() === '' ? null : lirePoint(point);
  const ecrire = (poser: (v: string) => void) => (v: string): void => {
    poser(v);
    setEtat(null);
  };

  const enregistrer = async (): Promise<void> => {
    if (typeof lu === 'string') return; // said under its box; the button is closed meanwhile
    const lieu: AdresseTache = {
      ...(lu !== null ? { pin: lu } : {}),
      zone: zone.trim(),
      landmark: repere.trim(),
      directions: '',
      maskedRelay: '',
    };
    if (lieu.zone === '' || lieu.landmark === '') return setEtat('manque');
    setEtat('envoi');
    const r = await ops.saveSupplierLieu(cle, carte.supplierId, lieu);
    if (r.ok) {
      setEtat('ok');
      return onEnregistre({ ...carte, lieu });
    }
    if (r.reason === 'bad_key') {
      setEtat(null);
      return onCleRefusee();
    }
    if (r.reason !== 'unreachable') return setEtat(r.reason === 'malformed' ? 'refuse' : 'absent');
    // REPONSE-PERDUE — no answer is not « not saved »: the cards, read again, hold exactly this place or not.
    setEtat('relecture');
    const cartes = await ops.listSupplierContacts(cle);
    if (!cartes.ok) return setEtat('inconnu');
    if (!memeLieu(cartes.contacts.find((c) => c.supplierId === carte.supplierId)?.lieu, lieu)) return setEtat('rien');
    setEtat('passe');
    onEnregistre({ ...carte, lieu });
  };

  return (
    <View style={{ gap: SP.x3 }}>
      {/* A course with no place carries no number either: until then, only a missing number is said. */}
      {(connu !== undefined || telephone === '') && <Numero telephone={telephone} />}
      <Field label={t('lieu.quartier')} value={zone} onChangeText={ecrire(setZone)} />
      <Field label={t('lieu.repere')} hint={t('lieu.repere_aide')} value={repere} onChangeText={ecrire(setRepere)} />
      <Field label={t('lieu.point')} hint={t('lieu.point_aide')} value={point} onChangeText={ecrire(setPoint)} />
      {typeof lu === 'string' ? (
        <Text style={ALERTE}>{t(`lieu.point_${lu}`)}</Text>
      ) : lu !== null ? (
        // Seen before it is saved.
        <>
          <Carte point={lu} />
          {loinDeLaVille(lu) && <Text style={ALERTE}>{t('lieu.point_loin')}</Text>}
        </>
      ) : null}
      {etat === 'envoi' || etat === 'relecture' ? (
        // Nothing to press meanwhile, « Fermer » neither: the answer is said here.
        <Meta>{t(etat === 'relecture' ? 'reponse.relecture' : 'operations.produits_finir_encours')}</Meta>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
          <Btn kind={onFermer === undefined ? 'secondary' : 'primary'} label={t('lieu.enregistrer')} disabled={typeof lu === 'string'} onPress={() => void enregistrer()} />
          {/* Never « Annuler » here: the order's own page holds « Annuler et rembourser ». */}
          {onFermer !== undefined && <Btn kind="quiet" label={t('perdu.fermer')} onPress={onFermer} />}
        </View>
      )}
      {etat === 'ok' ? (
        <Notice tone="success" check>{t('lieu.ok')}</Notice>
      ) : etat === 'passe' ? (
        <Notice tone="success" check>{t('reponse.passe')}</Notice>
      ) : etat !== null && PHRASE[etat] !== undefined ? (
        <Text style={ALERTE}>{t(PHRASE[etat]!)}</Text>
      ) : null}
    </View>
  );
}

/** The card keeps its own view, so another point starts another map. */
function Carte({ point }: { point: Point }) {
  return <CartePin key={`${point.lat},${point.lng}`} lat={point.lat} lng={point.lng} />;
}

/** What the rider will be able to call: said where the place is written, and where it leaves. */
function Numero({ telephone }: { telephone: string }) {
  return <Meta>{telephone === '' ? t('lieu.sans_numero') : t('lieu.numero').replace('{n}', telephone)}</Meta>;
}

/* ───────────────────────── the place, on a course to create ───────────────────────── */

/** His order book, for the shop's place on the course he is about to create. */
export interface BoutiqueDeLaCourse {
  readonly ops: OperationsServicePort;
  /** The key of his order book, never Séra's. */
  readonly cle: string;
  readonly carte: SupplierContact | null;
  /** The cards were read: only then is a missing place a fact. */
  readonly lues: boolean;
  /** Reads the page again, the cards with it. */
  readonly onRelire: () => void;
  /** Saved here: the page's own list of cards takes it at once, for this order and the supplier's others. */
  readonly onEnregistre: (carte: SupplierContact) => void;
  readonly onCleRefusee: () => void;
}

/**
 * Said before he creates the course: where the rider will collect, exactly as
 * it leaves; or that he will not know, with the way to write it right here.
 */
export function LieuDeLaCourse({ boutique, ramassage, principal, onEcrire }: {
  boutique: BoutiqueDeLaCourse;
  /** What the course would carry, or undefined: no place known. */
  ramassage: Ramassage | undefined;
  /** Getting a missing place is the page's one main act. */
  principal: boolean;
  onEcrire: () => void;
}) {
  const genre = ramassage !== undefined ? 'quiet' : principal ? 'primary' : 'secondary';
  return (
    <View style={{ gap: SP.x2 }}>
      <Text style={ROLE}>{t('lieu.titre')}</Text>
      {ramassage !== undefined ? (
        <>
          <Text style={TITRE}>{ramassage.location.zone}</Text>
          <Text style={CORPS}>{ramassage.location.landmark}</Text>
          {ramassage.location.pin !== undefined && <Carte point={ramassage.location.pin} />}
          <Numero telephone={ramassage.telephone} />
        </>
      ) : (
        <Notice tone="warning">{t(boutique.lues ? 'lieu.absent' : 'lieu.pas_lu')}</Notice>
      )}
      {!boutique.lues && ramassage === undefined ? (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind={genre} icon="retry" label={t('commandes.reessayer')} onPress={boutique.onRelire} />
        </View>
      ) : boutique.carte === null ? (
        <Text style={CORPS}>{t('lieu.sans_fiche')}</Text>
      ) : (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind={genre} label={t(ramassage === undefined ? 'lieu.ecrire' : 'lieu.corriger')} onPress={onEcrire} />
        </View>
      )}
    </View>
  );
}
