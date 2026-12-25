import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { Btn, Chip, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { LAYOUT, R, SP, TY, ty, type Tone } from '../ui/r2/tokens';
import { useGardeTape } from '../ui/r2/garde-tape';
import { usePage } from '../ui/haut-de-page';
import { Onglets } from '../v2/formulaire-r2';
import { formatF } from '../v2/money';
import type { CompteRow, EtatCompte, SuiviLigne } from './dispatch-service';
import { TeteDePage } from './fournisseurs';
import { comptesVue, suiviVue, type ActeCompte, type ComptesRead, type ComptesUi, type SuiviRead } from './view';
import { dateDite } from '../ui/dates';

/**
 * BOUTIK-R2 phase 4b — « Revendeuses » (pack F-43 to F-47), on the pack's
 * tokens, and loaded only when he opens the room (the console's first load
 * had 2 KB left under his signed limit).
 *
 * What used to be a chooser of three doors, then one long card per account
 * with every act on its row, is now:
 *   · two tabs — « Comptes » and « Ventes », one shown at a time
 *     (CONSOLE-REV-1), landing on the accounts as the pack's root page; the
 *     third door, « Aider une cliente », lives in Paramètres since phase 4c
 *     (pack F-80), on the same key C;
 *   · the accounts as a list: who, her state, when she signed up, and whether
 *     a code waits for her; one tap opens her page;
 *   · her own page: her state and number, her access with its acts — the two
 *     that cannot be taken back quietly (a new code kills the old one, « Couper
 *     l'accès » closes her boutique) and its way back each ask once — then a
 *     way back for a forgotten password (MOT-DE-PASSE-REVENDEUSE-1), then her
 *     sales as the board read them.
 *
 * PURE PRESENTATION. The key, the four reads, the one-act-at-a-time law and the
 * live codes stay in `SLivraisons` (`operations/screen.tsx`), which stays
 * mounted across every room: leaving and coming back hides pixels, never
 * facts. The only state kept here is what he is typing and which question is
 * open. Paramètres (`parametres.tsx`) borrows the key's door, the two code
 * cards and the question from here, so both desks say them the same way.
 */

export type OngletRevendeuses = 'comptes' | 'ventes';

/** Which tab, and whose page is open (null = the tab itself). */
export interface PageRevendeuses {
  readonly onglet: OngletRevendeuses;
  readonly compte: string | null;
}

/** COMPTE-CLIENTE-2 — « Aider une cliente »: what the section holds while he works. */
export interface RecupUi {
  readonly busy: boolean;
  readonly echec: null | 'no_account' | 'bad_phone' | 'unreachable';
  /** The one-time code on screen, and the number it is for — until « C'est fait ». */
  readonly nouveau: null | { readonly code: string; readonly phone: string };
}

export interface ZoneRevendeusesProps {
  /** Key C — Shop+'s own key, typed on this device; null shows its door. */
  cleC: string | null;
  cleRefusee: boolean;
  /** What he has typed at the key's door so far: the desk's, so a room change keeps it. */
  cleDraft: string;
  onCleDraft: (v: string) => void;
  onCle: (cle: string) => void;
  /** Forgets key C on this device and shows its door again. */
  onOublierCle: () => void;
  /** After a refusal: forgets key C only if it is still the refused one. */
  onRessaisirCle: () => void;
  page: PageRevendeuses;
  onPage: (p: PageRevendeuses) => void;
  comptesRead: ComptesRead;
  comptesUi: ComptesUi;
  onActe: (acte: ActeCompte, accountId: string) => void;
  /** She forgot her password: a code for her row. */
  onOubli: (c: CompteRow) => void;
  onVu: () => void;
  onRetryComptes: () => void;
  /** Reads the accounts again, quietly; true once they have come. */
  onRelireComptes: () => Promise<boolean>;
  suiviRead: SuiviRead;
  onRetrySuivi: () => void;
  /** A buyer's code, created in Paramètres: its card rides above this desk too. */
  recupUi: RecupUi;
  onRecupVu: () => void;
}

const NOM = ty(TY.section, R.ink);
const CORPS = ty(TY.dense, R.ink);
const ALERTE = ty(TY.denseStrong, R.warningText);
const ACTES = { flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 } as const;
const COLONNE = { gap: SP.x3, maxWidth: LAYOUT.maxReading } as const;
/** CROISSANCE-2 — the accounts drawn at first, and added by each « Voir la suite »:
 *  a long roster drawn whole made the desk slow to open on a small phone. */
const PAS_LISTE = 50;

const ETAT: Readonly<Record<EtatCompte, { label: string; ton: Tone }>> = {
  pending_access: { label: 'comptes.etat_pending', ton: 'warning' },
  active: { label: 'comptes.etat_active', ton: 'success' },
  paused: { label: 'comptes.etat_paused', ton: 'neutral' },
};

const etatDe = (state: string): { label: string; ton: Tone } | undefined =>
  state === 'pending_access' || state === 'active' || state === 'paused' ? ETAT[state] : undefined;

function CodeAffiche({ titre, code, note, vu, onVu }: { titre: string; code: string; note: string; vu: string; onVu: () => void }) {
  return (
    <Panel style={[COLONNE, { borderColor: R.brand }]}>
      <SectionTitle>{titre}</SectionTitle>
      <Text style={ty(TY.stat, R.ink)} selectable>{code}</Text>
      <Text style={CORPS}>{note}</Text>
      <View style={{ alignItems: 'flex-start' }}>
        <Btn label={vu} icon="check" onPress={onVu} />
      </View>
    </Panel>
  );
}

/**
 * Key C's door, or its refusal — or null when the key is in and accepted.
 * One key, one sentence: a refused key silences everything behind it, on
 * either desk. « Ressaisir la clé » forgets it (CLE-UNE-SEULE: unless a newer
 * key was typed meanwhile, which it takes), so it waits, said, while a code is
 * on screen or an act on key C is on its way (phase 4c review).
 */
export function porteShop(p: {
  cleC: string | null;
  cleRefusee: boolean;
  cleDraft: string;
  onCleDraft: (v: string) => void;
  onCle: (cle: string) => void;
  onOublierCle: () => void;
  onRessaisirCle: () => void;
  comptesUi: ComptesUi;
  recupUi: RecupUi;
}): ReactNode | null {
  if (p.cleC === null) return <PorteCleC draft={p.cleDraft} onDraft={p.onCleDraft} onCle={p.onCle} />;
  if (!p.cleRefusee) return null;
  const attente = attenteOubliC(p);
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x3, alignItems: 'flex-start', maxWidth: LAYOUT.maxReading }}>
      <Notice tone="warning">{t('livraisons.cle_refusee')}</Notice>
      {attente !== null
        ? <Meta>{attente}</Meta>
        : <Btn label={t('livraisons.cle_ressaisir')} icon="retry" onPress={p.onRessaisirCle} />}
    </View>
  );
}

/** Why forgetting key C must wait — a live code or an act on its way — or null. */
export function attenteOubliC(p: { comptesUi: ComptesUi; recupUi: RecupUi }): string | null {
  if (p.comptesUi.nouveau !== null || p.recupUi.nouveau !== null) return t('comptes.noter_dabord');
  return p.comptesUi.busy !== null || p.recupUi.busy ? t('comptes.acte_encours') : null;
}

/**
 * The live codes — a reseller's, for her admission or for a forgotten
 * password, and a buyer's way back — sit above whichever page is open, on both
 * desks: never lost to a tab, a room of the desk or a « Retour », and every act
 * on key C waits for « C'est noté ». They leave with the desk, when he opens
 * « Commandes » or « Catalogue »: the two that cannot be shown again say so.
 */
export function CartesCodes(p: Pick<ZoneRevendeusesProps, 'comptesRead' | 'comptesUi' | 'onVu' | 'recupUi' | 'onRecupVu'>) {
  const nouveau = p.comptesUi.nouveau;
  const oubli = nouveau?.oubli;
  const titulaire = nouveau === null || p.comptesRead.kind !== 'ok' ? undefined : p.comptesRead.comptes.find((c) => c.accountId === nouveau.accountId);
  return (
    <>
      {nouveau !== null && (
        <CodeAffiche
          titre={oubli !== undefined
            ? t('comptes.oubli_pour').replace('{id}', () => `${oubli.name} · ${oubli.accountId}`)
            : t('comptes.code_pour').replace('{id}', titulaire === undefined ? nouveau.accountId : `${titulaire.name} · ${nouveau.accountId}`)}
          code={nouveau.code}
          note={oubli !== undefined
            ? t('comptes.oubli_note').replace('{tel}', () => oubli.phone).replace('{email}', () => oubli.email)
            : t(nouveau.revele === true ? 'comptes.code_revu_note' : 'comptes.code_note')}
          vu={t('comptes.vu')}
          onVu={p.onVu}
        />
      )}
      {p.recupUi.nouveau !== null && (
        <CodeAffiche
          titre={t('clientes.pour').replace('{tel}', p.recupUi.nouveau.phone)}
          code={p.recupUi.nouveau.code}
          note={t('clientes.note')}
          vu={t('clientes.vu')}
          onVu={p.onRecupVu}
        />
      )}
    </>
  );
}

export function ZoneRevendeuses(p: ZoneRevendeusesProps) {
  // CROISSANCE-2 — held here, above her page, so « Retour » finds the list as
  // he left it; a tab starts it again at the first step.
  const [montrees, setMontrees] = useState(PAS_LISTE);
  // The account whose page he opened last: back on the list it is still drawn.
  const vu = useRef<string | null>(p.page.compte);
  if (p.page.compte !== null) vu.current = p.page.compte;
  const versOnglet = (onglet: OngletRevendeuses): void => {
    setMontrees(PAS_LISTE);
    vu.current = null;
    p.onPage({ onglet, compte: null });
  };
  const porte = porteShop(p);
  const nouveau = p.comptesUi.nouveau;
  const { onglet, compte } = p.page;
  const retour = usePage(
    porte !== null || compte === null ? null : `revendeuses:${compte}`,
    () => p.onPage({ onglet, compte: null }),
    nouveau !== null || p.recupUi.nouveau !== null,
  );
  // The live codes stay above key C's door: a refusal never hides one.
  if (porte !== null) return <><CartesCodes {...p} />{porte}</>;

  const comptes = p.comptesRead.kind === 'ok' ? p.comptesRead.comptes : null;
  let corps: ReactNode;
  if (compte !== null) corps = <PageCompte key={compte} {...p} id={compte} onRetour={retour} />;
  else if (onglet === 'ventes') corps = <Ventes {...p} />;
  else corps = <ListeComptes {...p} montrees={montrees} vu={vu.current} onSuite={setMontrees} />;

  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      <CartesCodes {...p} />
      {compte === null && (
        <Onglets
          items={[
            {
              cle: 'comptes',
              label: t('revendeuses.onglet_comptes'),
              n: comptes === null ? undefined : comptes.length,
              actif: onglet === 'comptes',
              onPress: () => versOnglet('comptes'),
            },
            { cle: 'ventes', label: t('revendeuses.ventes'), actif: onglet === 'ventes', onPress: () => versOnglet('ventes') },
          ]}
        />
      )}
      {corps}

      {/* F-70 — key C, removable from this device where it was typed; never
          while a code is on screen or an act runs, which it would hide. */}
      {compte === null && nouveau === null && p.recupUi.nouveau === null && p.comptesUi.busy === null && !p.recupUi.busy && (
        <View style={{ marginTop: SP.x4, gap: SP.x2, alignItems: 'flex-start', maxWidth: LAYOUT.maxReading }}>
          <SectionTitle>{t('livraisons.cle_libelle')}</SectionTitle>
          <Meta>{t('livraisons.cle_gardee')}</Meta>
          <Btn kind="quiet" label={t('console.oublier_cle')} onPress={p.onOublierCle} />
        </View>
      )}
    </View>
  );
}

/** Key C's own door — Shop+'s key, not the console's. Typed, never bundled. */
function PorteCleC({ draft, onDraft, onCle }: { draft: string; onDraft: (v: string) => void; onCle: (cle: string) => void }) {
  return (
    <Panel style={[COLONNE, { marginTop: SP.x4 }]}>
      <SectionTitle>{t('livraisons.titre')}</SectionTitle>
      <Text style={CORPS}>{t('livraisons.cle_explication')}</Text>
      <Field label={t('livraisons.cle_saisie')} value={draft} onChangeText={onDraft} secret />
      <View style={{ alignItems: 'flex-start' }}>
        <Btn
          label={t('livraisons.cle_ouvrir')}
          icon="check"
          onPress={() => {
            const v = draft.trim();
            if (v !== '') onCle(v);
          }}
        />
      </View>
    </Panel>
  );
}

/** A read that is not a list yet: its sentence, and « Réessayer » when it failed. */
function Lecture({ vue, onRetry }: { vue: { kind: string; message: string }; onRetry: () => void }) {
  if (vue.kind === 'loading') return <Meta>{t(vue.message)}</Meta>;
  if (vue.kind === 'empty') return <Notice tone="info">{t(vue.message)}</Notice>;
  return (
    <View style={[COLONNE, { gap: SP.x2 }]}>
      <Notice tone="warning">{t(vue.message)}</Notice>
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" icon="retry" label={t('operations.reessayer')} onPress={onRetry} />
      </View>
    </View>
  );
}

/** ACTUALISER-VRAI-1 — « Actualiser la liste » got no answer for what stands below: it stays, said to be old. */
const PasAJour = ({ lus }: { lus: readonly (ComptesRead | SuiviRead)[] }): ReactNode =>
  lus.some((r) => r.kind === 'ok' && r.perimee === true) ? <Notice tone="warning">{t('fournisseur.liste_pas_a_jour')}</Notice> : null;

/* ─────────────────────────────── F-43 — the accounts ─────────────────────────────── */

function ListeComptes(p: ZoneRevendeusesProps & { montrees: number; vu: string | null; onSuite: (n: number) => void }) {
  const vue = comptesVue(p.comptesRead);
  if (vue === null) return null;
  const comptes = vue.kind === 'liste' ? vue.comptes : [];
  const dessines = comptes.slice(0, Math.max(p.montrees, comptes.findIndex((c) => c.accountId === p.vu) + 1));
  return (
    <>
      <Meta>{t('comptes.sens')}</Meta>
      <PasAJour lus={[p.comptesRead]} />
      {vue.kind === 'liste' ? (
        <View style={{ gap: SP.x2 }}>
          {dessines.map((c) => (
            <RangeeCompte key={c.accountId} c={c} onOuvrir={() => p.onPage({ onglet: 'comptes', compte: c.accountId })} />
          ))}
          {dessines.length < comptes.length && (
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="secondary" label={t('listes.voir_suite')} onPress={() => p.onSuite(dessines.length + PAS_LISTE)} />
            </View>
          )}
        </View>
      ) : (
        <Lecture vue={vue} onRetry={p.onRetryComptes} />
      )}
    </>
  );
}

/** One account on the list: who, her state, when she signed up, and whether a code waits for her. */
function RangeeCompte({ c, onOuvrir }: { c: CompteRow; onOuvrir: () => void }) {
  const etat = ETAT[c.state];
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button">
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <Text style={NOM} numberOfLines={1}>{c.name}</Text>
          <Meta>{`${c.accountId} · ${c.phone}`}</Meta>
          <Chip tone={etat.ton} label={t(etat.label)} />
          <Text style={CORPS}>{t('comptes.inscrit_le').replace('{d}', dateDite(c.createdAt))}</Text>
          {c.accessCodePending && <Text style={ALERTE}>{t('comptes.code_en_route')}</Text>}
        </Panel>
      )}
    </Pressable>
  );
}

/* ──────────────────── F-44 to F-46 — her own page ──────────────────── */

function PageCompte(p: ZoneRevendeusesProps & { id: string; onRetour: () => void }) {
  const { id, comptesUi: ui, onRetour: retour } = p;
  /** Which act is asking before it acts. */
  const [question, setQuestion] = useState<null | 'nouveau' | 'couper' | 'rouvrir' | 'oubli'>(null);
  /** Her row, read again for the question that names her number: on its way, or it did not come. */
  const [relecture, setRelecture] = useState<'encours' | 'echec' | null>(null);
  const c = p.comptesRead.kind === 'ok' ? p.comptesRead.comptes.find((r) => r.accountId === id) : undefined;
  // An act on the way, a code on screen, or her row moved under him (she typed
  // her code, the book re-read): no question is left waiting for a state that
  // is no longer hers.
  const encore =
    question === null || question === 'oubli' || c === undefined ||
    (question === 'nouveau' ? c.state === 'pending_access' && c.accessCodePending : question === 'couper' ? c.state === 'active' : c.state === 'paused');
  useEffect(() => {
    if (ui.busy !== null || ui.nouveau !== null || !encore) setQuestion(null);
  }, [ui.busy, ui.nouveau, encore]);
  // Drawn from what still fits her state, so no frame shows a stale « Oui ».
  const q = encore ? question : null;
  const vientDeSOuvrir = useGardeTape(q === 'oubli' ? q : null);
  const ligne = p.suiviRead.kind === 'ok' ? p.suiviRead.lignes.find((l) => l.accountId === id) : undefined;
  /** REPONSE-PERDUE — her act whose answer was lost, and what the roster read again says of it. */
  const perdue = ui.perdue != null && ui.perdue.acte.endsWith(`:${id}`) ? ui.perdue : null;

  if (c === undefined) {
    const vue = comptesVue(p.comptesRead);
    return (
      <>
        <TeteDePage titre={ligne?.name ?? id} sous={ligne === undefined ? undefined : id} onRetour={retour} />
        <PasAJour lus={[p.comptesRead]} />
        {vue === null ? null : vue.kind === 'liste' || vue.kind === 'empty'
          ? <Notice tone="info">{t('revendeuses.introuvable')}</Notice>
          : <Lecture vue={vue} onRetry={p.onRetryComptes} />}
        {perdue?.etat === 'inconnu' && <Text style={ALERTE}>{t('reponse.inconnu')}</Text>}
      </>
    );
  }

  const etat = ETAT[c.state];
  /** The act her state offers now — the one a « Réessayez » can point at. */
  const offert: ActeCompte = c.state === 'pending_access' ? `code:${id}` : c.state === 'active' ? `pause:${id}` : `resume:${id}`;
  const acte = (a: ActeCompte): void => {
    setQuestion(null);
    p.onActe(a, id);
  };
  /** The number to call is the one on her account TODAY: she may have given up
   *  the old one with its SIM since this desk read it. Unread, nothing is asked. */
  const demanderOubli = async (): Promise<void> => {
    setQuestion(null);
    setRelecture('encours');
    const lue = await p.onRelireComptes();
    setRelecture(lue ? null : 'echec');
    if (lue) setQuestion('oubli');
  };

  /** What the acts say while they cannot act — in words, never a dead tap. */
  // A code on screen — hers or a buyer's — holds every act: one code at a time.
  let attendre: string | null = null;
  if (ui.busy !== null && ui.busy.endsWith(`:${id}`)) attendre = perdue?.etat === 'relecture' ? t('reponse.relecture') : t('comptes.acte_encours');
  else if (ui.nouveau !== null || p.recupUi.nouveau !== null) attendre = t('comptes.noter_dabord');
  else if (ui.busy !== null || p.recupUi.busy || relecture === 'encours') attendre = t('comptes.acte_encours');

  let actes: ReactNode;
  if (attendre !== null) {
    actes = <Meta>{attendre}</Meta>;
  } else if (q === 'nouveau') {
    actes = (
      <Question texte={t('comptes.nouveau_code_question')} oui={t('comptes.nouveau_code_oui')} onOui={() => acte(`code:${id}`)} onNon={() => setQuestion(null)} />
    );
  } else if (q === 'couper') {
    actes = (
      <Question texte={t('revendeuses.couper_question')} oui={t('fournisseurs.couper_oui')} onOui={() => acte(`pause:${id}`)} onNon={() => setQuestion(null)}>
        {/* CAUSE AND EFFECT BEFORE THE TAP: her links stop selling. */}
        <Notice tone="warning">{t('comptes.couper_sens')}</Notice>
      </Question>
    );
  } else if (q === 'rouvrir') {
    actes = (
      <Question texte={t('revendeuses.rouvrir_question')} oui={t('revendeuses.rouvrir_oui')} onOui={() => acte(`resume:${id}`)} onNon={() => setQuestion(null)} sur />
    );
  } else if (c.state === 'pending_access') {
    actes = c.accessCodePending ? (
      <View style={ACTES}>
        {/* CODE-REVU: see again the code she has not typed yet — only one the book can show back. */}
        {c.accessCodeRevelable ? <Btn label={t('comptes.voir_code')} onPress={() => acte(`voir:${id}`)} /> : null}
        <Btn kind="secondary" label={t('comptes.nouveau_code')} onPress={() => setQuestion('nouveau')} />
      </View>
    ) : (
      <View style={{ alignItems: 'flex-start' }}>
        <Btn label={t('comptes.donner_code')} onPress={() => acte(`code:${id}`)} />
      </View>
    );
  } else if (c.state === 'active') {
    actes = (
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" label={t('comptes.couper')} onPress={() => setQuestion('couper')} />
      </View>
    );
  } else {
    actes = (
      <View style={{ alignItems: 'flex-start' }}>
        <Btn label={t('comptes.rouvrir')} icon="retry" onPress={() => setQuestion('rouvrir')} />
      </View>
    );
  }

  return (
    <>
      <TeteDePage titre={c.name} sous={`${c.accountId} · ${c.phone}`} onRetour={retour} />
      <PasAJour lus={[p.comptesRead, p.suiviRead]} />

      <Panel style={COLONNE}>
        <SectionTitle>{t('fournisseurs.acces')}</SectionTitle>
        <Chip tone={etat.ton} label={t(etat.label)} />
        <Text style={CORPS}>{t('comptes.inscrit_le').replace('{d}', dateDite(c.createdAt))}</Text>
        {c.accessCodePending && <Text style={ALERTE}>{t('comptes.code_en_route')}</Text>}
        {/* CODE-REVU: a pre-ruling code SAYS why there is no « Voir le code ». */}
        {c.accessCodePending && !c.accessCodeRevelable && <Meta>{t('comptes.code_anterieur')}</Meta>}
        {actes}
        {/* Said only under the act her state still offers: after the book
            moved her, « Réessayez » would point at an act she no longer has. */}
        {ui.echec === offert && <Text style={ALERTE}>{t('comptes.acte_echec')}</Text>}
        {perdue?.etat === 'passe' && <Notice tone="success" check>{t('reponse.passe')}</Notice>}
        {perdue?.etat === 'inconnu' && <Text style={ALERTE}>{t('reponse.inconnu')}</Text>}
        {perdue?.etat === 'rien' && perdue.acte === offert && <Text style={ALERTE}>{t('reponse.rien')}</Text>}
        {/* A new code over one the book shows back: her row cannot tell which
            waits — but the book keeps only its latest code, and « Voir le
            code » shows that one, so nothing is made twice. */}
        {perdue?.etat === 'incertain' && perdue.acte === offert && <Text style={ALERTE}>{t('comptes.code_incertain')}</Text>}
        {/* A NETWORK failure asks for a retry — never the cannot-show-again
            sentence, whose remedy (a new code) would kill her working one. */}
        {ui.echec === `voir:${id}` && <Text style={ALERTE}>{t('comptes.voir_echec')}</Text>}
        {ui.echec === `anterieur:${id}` && <Meta>{t('comptes.code_anterieur')}</Meta>}
      </Panel>

      {/* MOT-DE-PASSE-REVENDEUSE-1 — in every state of her access, which it
          never moves. The number to call is the one on her account: a voice
          that gives another one may not be hers. */}
      <Panel style={COLONNE}>
        <SectionTitle>{t('comptes.oubli_titre')}</SectionTitle>
        {attendre !== null ? (
          <Meta>{attendre}</Meta>
        ) : q === 'oubli' ? (
          <Question
            texte={t('comptes.oubli_question').replace('{tel}', () => c.phone)}
            oui={t('clientes.oui')}
            sur
            attend={vientDeSOuvrir}
            onOui={() => {
              setQuestion(null);
              p.onOubli(c);
            }}
            onNon={() => setQuestion(null)}
          />
        ) : (
          <>
            <Text style={CORPS}>{t('comptes.oubli_sens')}</Text>
            {ui.echec === `oubli:${id}` && <Text style={ALERTE}>{t('comptes.oubli_echec')}</Text>}
            {relecture === 'echec' && <Text style={ALERTE}>{t('comptes.acte_echec')}</Text>}
            <View style={{ alignItems: 'flex-start' }}>
              <Btn kind="secondary" label={t('comptes.oubli_creer')} onPress={() => { void demanderOubli(); }} />
            </View>
          </>
        )}
      </Panel>

      <Panel style={COLONNE}>
        <SectionTitle>{t('revendeuses.ventes')}</SectionTitle>
        <SesVentes read={p.suiviRead} ligne={ligne} onRetry={p.onRetrySuivi} />
      </Panel>
    </>
  );
}

/** A question asked once, its cost said before the tap, and the way out beside it. */
export function Question({ texte, oui, onOui, onNon, sur, attend, children }: {
  texte: string;
  oui: string;
  onOui: () => void;
  onNon: () => void;
  /** The way back (« Rouvrir »): nothing is lost, so the yes is not dressed as danger. */
  sur?: boolean;
  /** SECOND-TAP-1 — the yes has just arrived under his finger: it waits a moment. */
  attend?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={{ gap: SP.x2 }}>
      <Text style={CORPS}>{texte}</Text>
      {children}
      <View style={ACTES}>
        <Btn kind={sur === true ? 'primary' : 'danger'} label={oui} disabled={attend === true} onPress={onOui} />
        <Btn kind="quiet" label={t('comptes.annuler')} onPress={onNon} />
      </View>
    </View>
  );
}

/** Her line of the board, as the board read it — never a figure nobody finished reading. */
function SesVentes({ read, ligne, onRetry }: { read: SuiviRead; ligne: SuiviLigne | undefined; onRetry: () => void }) {
  const vue = suiviVue(read);
  if (vue === null) return null;
  if (vue.kind !== 'liste') return <Lecture vue={vue} onRetry={onRetry} />;
  if (ligne === undefined) return vue.partielle === undefined ? null : <Meta>{t('suivi.incomplet')}</Meta>;
  return <ChiffresVentes l={ligne} />;
}

/** Sales, net and held commissions of one line: « au moins » and no amount for a line read in part (F-72). */
function ChiffresVentes({ l }: { l: SuiviLigne }) {
  return (
    <View style={{ gap: SP.x1 }}>
      <Text style={ty(TY.bodyStrong, R.ink)}>
        {t(l.incomplet
          ? l.ventes < 2 ? 'suivi.vente_au_moins' : 'suivi.ventes_au_moins'
          : l.ventes < 2 ? 'suivi.vente_n' : 'suivi.ventes_n').replace('{n}', String(l.ventes))}
        {l.incomplet ? ` · ${t('suivi.incomplet')}` : ` · ${formatF(l.netFcfa)}`}
      </Text>
      {/* AUDIT-B+2 F-71 — held commissions, apart: her book's Held rung. */}
      {l.misesDeCote !== undefined ? (
        <Meta>
          {l.incomplet
            ? (l.misesDeCote.n === 1 ? t('suivi.mise_de_cote_au_moins_une') : t('suivi.mises_de_cote_au_moins_n').replace('{n}', String(l.misesDeCote.n)))
            : (l.misesDeCote.n === 1 ? t('suivi.mise_de_cote_une') : t('suivi.mises_de_cote_n').replace('{n}', String(l.misesDeCote.n)))
                .replace('{f}', formatF(l.misesDeCote.netFcfa))}
        </Meta>
      ) : null}
    </View>
  );
}

/* ─────────────────────────────── F-47 — the sales board ─────────────────────────────── */

/**
 * Exact counts and copied nets, per reseller, in the order the board sorts
 * them (sales, then net) — his leaderboard (2026-08-04), never a score. A line
 * read only in part wears no rank and no amount, and goes last.
 */
function Ventes(p: ZoneRevendeusesProps) {
  const vue = suiviVue(p.suiviRead);
  if (vue === null) return null;
  return (
    <>
      <Meta>{t('suivi.sens')}</Meta>
      <PasAJour lus={[p.suiviRead]} />
      {vue.kind !== 'liste' ? (
        <Lecture vue={vue} onRetry={p.onRetrySuivi} />
      ) : (
        <>
          {/* SUIVI-PAGES-1 (F-72) — more accounts than the board could read: said, with both numbers. */}
          {vue.partielle !== undefined && (
            <Notice tone="info">
              {t('suivi.partiel_n_sur').replace('{n}', String(vue.partielle.lues)).replace('{total}', String(vue.partielle.total))}
            </Notice>
          )}
          {/* AUDIT-B+2 F-71 — said once, where a held commission appears. */}
          {vue.lignes.some((l) => l.misesDeCote !== undefined) && <Meta>{t('suivi.mises_de_cote_sens')}</Meta>}
          <View style={{ gap: SP.x2 }}>
            {vue.lignes.map((l, rang) => {
              const etat = etatDe(l.state);
              return (
                <Pressable key={l.accountId} onPress={() => p.onPage({ onglet: 'ventes', compte: l.accountId })} accessibilityRole="button">
                  {({ pressed }) => (
                    <Panel style={[{ flexDirection: 'row', gap: SP.x3, alignItems: 'flex-start' }, pressed ? { backgroundColor: R.brandSoft } : null]}>
                      <Text style={[ty(TY.section, rang === 0 && !l.incomplet ? R.brand : R.muted), { minWidth: SP.x6 }]}>
                        {l.incomplet ? '—' : String(rang + 1)}
                      </Text>
                      <View style={{ flex: 1, gap: SP.x1 }}>
                        <Text style={NOM} numberOfLines={1}>{l.name}</Text>
                        {/* AUDIT-B+2 F-75 — a paused reseller sells nothing: said on her line. */}
                        {l.state === 'paused' && etat !== undefined && <Chip tone={etat.ton} label={t(etat.label)} />}
                        <ChiffresVentes l={l} />
                      </View>
                    </Panel>
                  )}
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </>
  );
}
