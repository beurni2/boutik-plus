import { useEffect, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Chip, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { Onglets } from '../v2/formulaire-r2';
import { usePlace } from '../ui/haut-de-page';
import { clearStoredCleCoursiers, readStoredCleCoursiers, resolveCoursiersService } from '../coursiers/service';
import { clearStoredCleFonds, readStoredCleFonds, resolveFondsService } from '../fonds/service';
import type { ComptesServicePort } from './dispatch-service';
import type { OperationsServicePort } from './service';
import { ArretCategories, ArretCommandes } from './arrets';
import { CartesCodes, Question, porteShop, attenteOubliC, type RecupUi } from './revendeuses';
import type { ComptesRead, ComptesUi } from './view';

/**
 * BOUTIK-R2 phase 4c — « Paramètres » (pack F-79 to F-82), on the pack's
 * tokens, loaded only when he opens the room. Five tabs:
 *   · « Accès et sécurité » — his five keys in the pack's order, each SEPARATE:
 *     whether this device keeps it, where it is typed when it does not, the
 *     one act that forgets it alone, and « Vérifier cet accès », which asks
 *     the read that service already answers. A key is never shown, never
 *     combined with another. The photo key is typed here now (it used to sit
 *     under the suppliers' list); it cannot be checked from here, because the
 *     photo service's only door erases.
 *   · « Arrêter les ventes » — for a bad day: he stops every new order at
 *     Shop+, or one product category, and starts it again (`arrets.tsx`). Two
 *     services, two keys: each part stands without the other. Second in the
 *     row, so that a narrow phone shows it without sliding the tabs.
 *   · « Aider une cliente » — a Shop+ buyer's one-time way back, moved here
 *     from Revendeuses, now asked once before the code is made.
 *   · « Limite provisoire » — his switch, moved here from under the suppliers'
 *     list, now asked once before it turns.
 *   · « État des services » — the last answer each service gave this device,
 *     with its time: nothing guessed, no new door, no raw answer.
 *
 * PURE PRESENTATION for everything that must survive a room change: key C,
 * the two live codes, the buyer's number being typed, the tab and each
 * service's last read live in `SLivraisons` (`operations/screen.tsx`); the
 * photo key and the operator key in the board above it. What lives here dies
 * with the room on purpose: an open question, a photo key half typed.
 */

export type OngletParametres = 'acces' | 'arret' | 'clientes' | 'limite' | 'services';

/** The services a read can reach from this device. The photo service has no
 *  door that reads, so it never appears here. */
export type ServiceLu = 'boutik' | 'shop' | 'sera' | 'fonds';

/** What a read says about a key: accepted, refused, or no answer. */
export type Verdict = 'ok' | 'cle' | 'rien';

/** One service's last read, with the key it was read with: a verdict is said
 *  only while that same key is still on the device. */
export type Lecture =
  | { readonly kind: 'encours'; readonly cle: string }
  | { readonly kind: Verdict; readonly cle: string; readonly at: number };

export type Lectures = Readonly<Partial<Record<ServiceLu, Lecture>>>;

export interface ZoneParametresProps {
  onglet: OngletParametres;
  onOnglet: (o: OngletParametres) => void;
  /** Boutik+ — the board's own service and his operator key. */
  service: OperationsServicePort | null;
  opsKey: string;
  /** A refused operator key escalates the whole board, as every read on it does. */
  onOpsRefusee: () => void;
  onOublierOps: () => void;
  /** The photo key, held by the board: a supplier's erase arms on it. */
  clePhotos: string | null;
  onClePhotos: (cle: string | null) => void;
  /** Shop+ — key C, its door and a buyer's way back. */
  comptes: ComptesServicePort | null;
  cleC: string | null;
  cleRefusee: boolean;
  /** Key C refused, for the key it was read with: a newer key is not blamed, it is taken. */
  onCleRefusee: (cle: string) => void;
  cleDraft: string;
  onCleDraft: (v: string) => void;
  onCle: (cle: string) => void;
  onOublierCle: () => void;
  /** After a refusal: forgets key C only if it is still the refused one. */
  onRessaisirCle: () => void;
  comptesRead: ComptesRead;
  comptesUi: ComptesUi;
  onVu: () => void;
  recupUi: RecupUi;
  recupDraft: string;
  onRecupDraft: (v: string) => void;
  onCreerRecup: () => void;
  onRecupVu: () => void;
  lectures: Lectures;
  onLire: (s: ServiceLu, cle: string, lecteur: () => Promise<Verdict>) => void;
}

const NOM = ty(TY.bodyStrong, R.ink);
const ALERTE = ty(TY.denseStrong, R.warningText);
const ACTES = { flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 } as const;
const COLONNE = { gap: SP.x3, maxWidth: LAYOUT.maxReading } as const;

/** Séra is wired when this build names its address; the key is his to type. */
const seraRelie = (): boolean => {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  return typeof base === 'string' && base.trim() !== '';
};

/**
 * The read each service ALREADY answers, reduced to its word on the key. No
 * new door: Boutik+ reads his switch, Shop+ the accounts book, Séra the riders
 * list, the fund its register — exactly what each room reads when it opens.
 * Null when this build is not wired to that service.
 */
function lecteur(s: ServiceLu, p: ZoneParametresProps): ((cle: string) => Promise<Verdict>) | null {
  if (s === 'boutik') {
    const service = p.service;
    if (service === null) return null;
    return async (cle) => {
      const r = await service.lireLimiteProvisoire(cle);
      if (!r.ok && r.reason === 'bad_key') p.onOpsRefusee();
      return r.ok ? 'ok' : r.reason === 'bad_key' ? 'cle' : 'rien';
    };
  }
  if (s === 'shop') {
    const comptes = p.comptes;
    if (comptes === null) return null;
    return async (cle) => {
      const r = await comptes.listComptes(cle);
      if (!r.ok && r.reason === 'bad_key') p.onCleRefusee(cle);
      return r.ok ? 'ok' : r.reason === 'bad_key' ? 'cle' : 'rien';
    };
  }
  if (s === 'sera') {
    if (!seraRelie()) return null;
    return async (cle) => {
      const r = await resolveCoursiersService(cle)?.liste();
      // The law of every Séra read on this console: a refused key is forgotten
      // (if it is still the one kept), and its door says where to type it again.
      if (r?.kind === 'bad_key' && readStoredCleCoursiers() === cle) clearStoredCleCoursiers();
      // Séra recorded only « ok » and « wrong key » for these reads: anything
      // else (an outage of its own) says nothing about the key.
      return r?.kind === 'ok' ? 'ok' : r?.kind === 'bad_key' ? 'cle' : 'rien';
    };
  }
  const fonds = resolveFondsService();
  if (fonds === null) return null;
  return async (cle) => {
    const r = await fonds.lire(cle);
    // The fund room's own law: a refused key is forgotten, its door comes back.
    if (!r.ok && r.reason === 'bad_key' && readStoredCleFonds() === cle) clearStoredCleFonds();
    return r.ok ? 'ok' : r.reason === 'bad_key' ? 'cle' : 'rien';
  };
}

/** « 15 h 42 », on this device's own clock: the read happened here. */
function heure(at: number): string {
  const d = new Date(at);
  return t('sos.heure').replace('{h}', String(d.getHours())).replace('{mm}', String(d.getMinutes()).padStart(2, '0'));
}

export function ZoneParametres(p: ZoneParametresProps) {
  usePlace(null, p.comptesUi.nouveau !== null || p.recupUi.nouveau !== null);
  // The Séra and fund keys are typed in their own rooms and read from the
  // device at EVERY drawing: their rooms, the SOS strip and the lost-parcel
  // section forget a refused key on their own, and the board's minute tick
  // draws this room again — a row never says « Gardée » of a key now gone.
  const [, redessiner] = useState(0);
  const cleSera = readStoredCleCoursiers();
  const cleFonds = readStoredCleFonds();
  const cles: Readonly<Record<ServiceLu, string | null>> = { boutik: p.opsKey, shop: p.cleC, sera: cleSera, fonds: cleFonds };

  /** One read of one service on its key — never twice at once on the same key. */
  const lire = (s: ServiceLu): void => {
    const cle = cles[s];
    const l = p.lectures[s];
    const lecture = lecteur(s, p);
    if (cle === null || lecture === null || (l?.kind === 'encours' && l.cle === cle)) return;
    p.onLire(s, cle, () => lecture(cle));
  };
  /** What this device last heard from a service, on the key it holds now —
   *  or, when it holds none, the refusal that made it forget the last one. */
  const vue = (s: ServiceLu): Lecture | undefined => {
    const l = p.lectures[s];
    if (l === undefined) return undefined;
    if (l.cle === cles[s]) return l;
    return cles[s] === null && l.kind === 'cle' ? l : undefined;
  };
  const relie = (s: ServiceLu): boolean => lecteur(s, p) !== null;

  let corps: ReactNode;
  if (p.onglet === 'arret') {
    const { comptes, cleC, service } = p;
    // Each stop on its own key: a new key is a new page, read again from the start.
    corps = (
      <>
        <SectionTitle>{t('arret.tout_titre')}</SectionTitle>
        {comptes === null
          ? <Notice tone="info">{t('parametres.pas_relie')}</Notice>
          : porteShop(p) ?? (cleC !== null && <ArretCommandes key={cleC} comptes={comptes} cleC={cleC} onCleRefusee={() => p.onCleRefusee(cleC)} />)}
        <SectionTitle>{t('arret.categorie_titre')}</SectionTitle>
        {service === null
          ? <Notice tone="info">{t('parametres.pas_relie')}</Notice>
          : <ArretCategories key={p.opsKey} service={service} opsKey={p.opsKey} onCleRefusee={p.onOpsRefusee} />}
      </>
    );
  } else if (p.onglet === 'clientes') {
    corps = porteShop(p) ?? <AiderCliente {...p} />;
  } else if (p.onglet === 'limite') {
    corps = p.service === null
      ? <Notice tone="info">{t('parametres.pas_relie')}</Notice>
      : <LimiteProvisoire service={p.service} opsKey={p.opsKey} onCleRefusee={p.onOpsRefusee} />;
  } else if (p.onglet === 'services') {
    const rangee = (s: ServiceLu, nom: string, nomCle: string, ou?: string) => (
      <Panel key={s} style={COLONNE}>
        <Text style={NOM}>{nom}</Text>
        {!relie(s) ? (
          <Meta>{t('parametres.pas_relie')}</Meta>
        ) : cles[s] === null ? (
          <>
            {vue(s) !== undefined && <LigneLecture l={vue(s)} />}
            <Meta>{`${nomCle} · ${t('parametres.absente')}`}</Meta>
            {ou !== undefined && <Meta>{t('parametres.ou').replace('{lieu}', ou)}</Meta>}
          </>
        ) : (
          <LigneLecture l={vue(s)} refusee={s === 'shop' && p.cleRefusee} />
        )}
      </Panel>
    );
    corps = (
      <>
        <Meta>{t('parametres.services_sens')}</Meta>
        <View style={{ alignItems: 'flex-start' }}>
          <Btn label={t('parametres.actualiser')} icon="retry" onPress={() => { (['boutik', 'shop', 'sera', 'fonds'] as const).forEach(lire); }} />
        </View>
        {/* The pack's order: Boutik+, Shop+, Séra, Médias, Fonds. */}
        <View style={{ gap: SP.x2 }}>
          {rangee('boutik', t('console.marque'), t('operations.cle_libelle'))}
          {rangee('shop', t('parametres.shop'), t('livraisons.cle_libelle'), t('console.zone_revendeuses'))}
          {rangee('sera', t('parametres.sera'), t('coursiers.cle_titre'), t('console.zone_livraisons'))}
          <Panel style={COLONNE}>
            <Text style={NOM}>{t('publier.section_medias')}</Text>
            <Meta>{t('parametres.photos_sans_lecture')}</Meta>
          </Panel>
          {rangee('fonds', t('console.zone_fonds'), t('fonds.cle_libelle'), t('parametres.lieu_fonds'))}
        </View>
      </>
    );
  } else {
    // Forgetting key C would hide a live code or an act on its way: said, never a dead tap.
    const attente = attenteOubliC(p);
    corps = (
      <>
        <Meta>{t('parametres.acces_sens')}</Meta>
        {/* The pack's order: Boutik+ opérations, Shop+ clé C, Séra, Fonds, Médias. */}
        <View style={{ gap: SP.x2 }}>
          <RangeeAcces
            nom={t('operations.cle_libelle')}
            sens={t('operations.cle_reste_ici')}
            cle={p.opsKey}
            relie={relie('boutik')}
            l={vue('boutik')}
            onVerifier={() => lire('boutik')}
            onOublier={p.onOublierOps}
          />
          <RangeeAcces
            nom={t('livraisons.cle_libelle')}
            cle={p.cleC}
            ou={t('console.zone_revendeuses')}
            relie={relie('shop')}
            l={vue('shop')}
            refusee={p.cleRefusee}
            attente={attente}
            onVerifier={() => lire('shop')}
            onOublier={p.onOublierCle}
          />
          <RangeeAcces
            nom={t('coursiers.cle_titre')}
            cle={cleSera}
            ou={t('console.zone_livraisons')}
            relie={relie('sera')}
            l={vue('sera')}
            onVerifier={() => lire('sera')}
            onOublier={() => { clearStoredCleCoursiers(); redessiner((n) => n + 1); }}
          />
          <RangeeAcces
            nom={t('fonds.cle_libelle')}
            cle={cleFonds}
            ou={t('parametres.lieu_fonds')}
            relie={relie('fonds')}
            l={vue('fonds')}
            onVerifier={() => lire('fonds')}
            onOublier={() => { clearStoredCleFonds(); redessiner((n) => n + 1); }}
          />
          <ClePhotos cle={p.clePhotos} onClePhotos={p.onClePhotos} />
        </View>
      </>
    );
  }

  const onglet = (cle: OngletParametres, label: string) => ({ cle, label, actif: p.onglet === cle, onPress: () => p.onOnglet(cle) });
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <CartesCodes {...p} />
      <Onglets
        items={[
          onglet('acces', t('parametres.onglet_acces')),
          onglet('arret', t('arret.onglet')),
          onglet('clientes', t('revendeuses.onglet_clientes')),
          onglet('limite', t('parametres.onglet_limite')),
          onglet('services', t('parametres.onglet_services')),
        ]}
      />
      {corps}
    </View>
  );
}

/** A service's last word on the key this device holds: its time, never its body. */
function LigneLecture({ l, refusee }: { l: Lecture | undefined; refusee?: boolean | undefined }) {
  // One key, one sentence: key C refused anywhere is said here too.
  if (refusee === true) return <Text style={ALERTE}>{t('livraisons.cle_refusee')}</Text>;
  if (l === undefined) return <Meta>{t('parametres.pas_lu')}</Meta>;
  if (l.kind === 'encours') return <Meta>{t('coursiers.chargement')}</Meta>;
  const h = heure(l.at);
  if (l.kind === 'ok') return <Meta>{t('parametres.lu_ok').replace('{h}', h)}</Meta>;
  return <Text style={ALERTE}>{t(l.kind === 'cle' ? 'parametres.lu_cle' : 'parametres.lu_rien').replace('{h}', h)}</Text>;
}

/* ─────────────────────────────── F-79 — one key ─────────────────────────────── */

function RangeeAcces({ nom, sens, cle, ou, relie, l, refusee, attente, onVerifier, onOublier }: {
  nom: string;
  /** Where the key goes, when the row says it (the operator key's old foot). */
  sens?: string;
  cle: string | null;
  /** Where it is typed, said when the device does not keep it. */
  ou?: string;
  relie: boolean;
  l: Lecture | undefined;
  refusee?: boolean;
  /** Why « Oublier » waits, when it must. */
  attente?: string | null;
  onVerifier: () => void;
  onOublier: () => void;
}) {
  return (
    <Panel style={COLONNE}>
      <Text style={NOM}>{nom}</Text>
      <Chip tone={cle === null ? 'neutral' : 'info'} label={t(cle === null ? 'parametres.absente' : 'parametres.gardee')} />
      {sens !== undefined && <Meta>{sens}</Meta>}
      {cle === null ? (
        // A service this build is not wired to has no room to type its key in.
        !relie ? (
          <Meta>{t('parametres.pas_relie')}</Meta>
        ) : (
          <>
            {/* Forgotten because the service refused it: said, then where it goes. */}
            {l !== undefined && <LigneLecture l={l} />}
            {ou !== undefined && <Meta>{t('parametres.ou').replace('{lieu}', ou)}</Meta>}
          </>
        )
      ) : (
        <>
          {relie ? <LigneLecture l={l} refusee={refusee} /> : <Meta>{t('parametres.pas_relie')}</Meta>}
          {/* Only the forget waits (and says why); a check never forgets anything. */}
          {attente !== undefined && attente !== null && <Meta>{attente}</Meta>}
          <View style={ACTES}>
            {relie && l?.kind !== 'encours' && <Btn kind="secondary" label={t('parametres.verifier')} onPress={onVerifier} />}
            {(attente === undefined || attente === null) && <Btn kind="quiet" label={t('console.oublier_cle')} onPress={onOublier} />}
          </View>
        </>
      )}
    </Panel>
  );
}

/**
 * CLE-FONDATEUR-1 — « Clé des photos »: the photo service's erase credential,
 * typed once on this device (it is no longer built into the page). What it is
 * for, where it is kept, one act — and once kept, the way to forget it.
 */
function ClePhotos({ cle, onClePhotos }: { cle: string | null; onClePhotos: (cle: string | null) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <Panel style={COLONNE}>
      <Text style={NOM}>{t('operations.photos_titre')}</Text>
      <Chip tone={cle === null ? 'neutral' : 'info'} label={t(cle === null ? 'parametres.absente' : 'parametres.gardee')} />
      <Meta>{t('operations.photos_sens')}</Meta>
      {cle === null ? (
        <>
          <Field label={t('operations.photos_titre')} value={draft} onChangeText={setDraft} secret />
          <View style={{ alignItems: 'flex-start' }}>
            <Btn
              kind="secondary"
              label={t('operations.photos_enregistrer')}
              icon="check"
              onPress={() => {
                const v = draft.trim();
                if (v === '') return;
                setDraft('');
                onClePhotos(v);
              }}
            />
          </View>
        </>
      ) : (
        <>
          <Meta>{t('parametres.photos_sans_lecture')}</Meta>
          <View style={{ alignItems: 'flex-start' }}>
            <Btn kind="quiet" label={t('console.oublier_cle')} onPress={() => onClePhotos(null)} />
          </View>
        </>
      )}
    </Panel>
  );
}

/* ──────────────── F-80 — COMPTE-CLIENTE-2 « Aider une cliente » ──────────────── */

/**
 * A Shop+ buyer forgot her password, or someone else signed up with her
 * number: he types the NUMBER, says yes once to the number he typed, the
 * service mints a one-time code for the account on it, and he gives it by
 * calling THAT number. Nothing about her is read: the code (and its card) is
 * all that comes back. While a code is on screen the form is hidden, the law
 * of every one-time code on this console.
 */
function AiderCliente(p: ZoneParametresProps) {
  const ui = p.recupUi;
  const [question, setQuestion] = useState(false);
  const tel = p.recupDraft.trim();
  // One code at a time across both desks: a reseller's code, on screen or on
  // its way, holds this one — said, never a dead tap.
  let attendre: string | null = null;
  if (ui.busy) attendre = t('clientes.creation');
  else if (p.comptesUi.nouveau !== null) attendre = t('comptes.noter_dabord');
  else if (p.comptesUi.busy !== null) attendre = t('comptes.acte_encours');
  return (
    <>
      <Meta>{t('clientes.sens')}</Meta>
      {ui.nouveau === null && (
        <Panel style={COLONNE}>
          {question && attendre === null ? (
            <Question
              texte={t('clientes.question').replace('{tel}', tel)}
              oui={t('clientes.oui')}
              sur
              onOui={() => {
                setQuestion(false);
                p.onCreerRecup();
              }}
              onNon={() => setQuestion(false)}
            />
          ) : (
            <>
              <Field label={t('clientes.champ')} value={p.recupDraft} onChangeText={p.onRecupDraft} />
              {ui.echec !== null && (
                <Text style={ALERTE}>
                  {t(ui.echec === 'no_account' ? 'clientes.aucun' : ui.echec === 'bad_phone' ? 'clientes.numero' : 'clientes.echec')}
                </Text>
              )}
              {attendre !== null ? (
                <Meta>{attendre}</Meta>
              ) : (
                <View style={{ alignItems: 'flex-start' }}>
                  <Btn label={t('clientes.creer')} icon="check" onPress={() => { if (tel !== '') setQuestion(true); }} />
                </View>
              )}
            </>
          )}
        </Panel>
      )}
    </>
  );
}

/* ─────────────────────────── F-81 — the provisional limit ─────────────────────────── */

/**
 * Founder choice 1 (batch 21) — HIS SWITCH: one open order at a time for the
 * suppliers he has not checked yet. The card says what the BOOK says (on or
 * off) in the setting's own words, with the one act that turns it the other
 * way — asked once, the new state said before he confirms — and a turn is
 * shown only once the book confirms it. A book that could not be read claims
 * neither state and offers no turn, only « Réessayer ».
 */
function LimiteProvisoire({ service, opsKey, onCleRefusee }: {
  service: OperationsServicePort;
  opsKey: string;
  onCleRefusee: () => void;
}) {
  // « refusee »: the board above already says the key was refused and offers
  // the way back — the card claims nothing and waits under it.
  const [etat, setEtat] = useState<{ kind: 'lecture' } | { kind: 'refusee' } | { kind: 'echec' } | { kind: 'ok'; actif: boolean }>({ kind: 'lecture' });
  const [envoi, setEnvoi] = useState(false);
  const [rate, setRate] = useState(false);
  const [question, setQuestion] = useState(false);
  const lire = async (): Promise<void> => {
    setEtat({ kind: 'lecture' });
    const r = await service.lireLimiteProvisoire(opsKey).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    if (!r.ok && r.reason === 'bad_key') {
      setEtat({ kind: 'refusee' });
      return onCleRefusee();
    }
    setEtat(r.ok ? { kind: 'ok', actif: r.actif } : { kind: 'echec' });
  };
  useEffect(() => {
    void lire();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (etat.kind === 'refusee') return null;
  if (etat.kind === 'lecture') return <Meta>{t('coursiers.chargement')}</Meta>;
  if (etat.kind === 'echec') {
    return (
      <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
        <Notice tone="warning">{t('operations.limite_lecture_echec')}</Notice>
        <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={() => { void lire(); }} />
      </View>
    );
  }
  const tourner = async (): Promise<void> => {
    if (envoi) return;
    setQuestion(false);
    setEnvoi(true);
    setRate(false);
    const r = await service.tournerLimiteProvisoire(opsKey, !etat.actif).catch(() => ({ ok: false, reason: 'unreachable' } as const));
    setEnvoi(false);
    if (!r.ok && r.reason === 'bad_key') {
      setEtat({ kind: 'refusee' });
      return onCleRefusee();
    }
    if (r.ok) return setEtat({ kind: 'ok', actif: r.actif });
    // No answer is not a « no »: the book may have turned before the answer
    // was lost. It is read again, and the card says what it says now.
    setRate(true);
    void lire();
  };
  return (
    <Panel style={COLONNE}>
      <Text style={ty(TY.denseStrong, R.ink)}>
        {t('operations.limite_ligne').replace('{etat}', t(etat.actif ? 'operations.limite_actif' : 'operations.limite_inactif'))}
      </Text>
      <Meta>{t('parametres.limite_ou_voir')}</Meta>
      {envoi ? (
        <Meta>{t('coursiers.chargement')}</Meta>
      ) : question ? (
        <Question
          texte={t('parametres.limite_apres').replace('{etat}', t(etat.actif ? 'operations.limite_inactif' : 'operations.limite_actif'))}
          oui={t('parametres.confirmer')}
          sur
          onOui={() => { void tourner(); }}
          onNon={() => setQuestion(false)}
        />
      ) : (
        <View style={{ alignItems: 'flex-start' }}>
          <Btn kind="secondary" label={t(etat.actif ? 'operations.limite_desactiver' : 'operations.limite_activer')} onPress={() => setQuestion(true)} />
        </View>
      )}
      {rate && !envoi ? <Text style={ALERTE}>{t('parametres.limite_incertain')}</Text> : null}
    </Panel>
  );
}
