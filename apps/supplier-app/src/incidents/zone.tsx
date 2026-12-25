import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { usePage } from '../ui/haut-de-page';
import { TeteDePage } from '../operations/fournisseurs';
import { clearStoredCleC, readStoredCleC, resolveDispatchService, type LivraisonRow } from '../operations/dispatch-service';
import { NomCommande } from '../commandes/reference';
import { lignesDUnRetard, phraseAlerte, phraseCoupees, pilluleAVerifier, pilluleRemboursement, raisonBlocage } from '../commandes/view';
import { readStoredOpsKey, resolveOperationsService, type EcranArrete, type RetardCommande } from '../operations/service';
import { ALERTES_RELECTURE_MS } from '../alertes/service';
import { SAlertesSera } from '../alertes/section';
import { SHistoriqueAlertes } from '../alertes/historique';
import { SColisPerdu } from '../colis-perdu/section';
import { abonnerActe, lireActe } from '../colis-perdu/acte';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { SEcransArretes } from './ecrans-arretes';

/**
 * ═══ INCIDENTS — the founder's room of what went wrong (BOUTIK-R2 phase 5b) ═══
 *
 * Pack F-71 to F-78 and F-84. One room, five sources, each saying for itself
 * whether it could be read: the riders' SOS (their strip stays above every
 * page, with its answers), Séra's open alerts (each on its own page, and the
 * ones already seen), « Colis perdu en route » (each step on a page), what
 * Shop+ flags on his orders (« À vérifier »), and the messages his acts left
 * for Shop+ or Séra that have not arrived (« Messages en retard »), read
 * together with the suppliers' pages that stopped (ecrans-arretes.tsx). No
 * incident book of its own: every row is what its service says, and « J'ai
 * vu » closes an alert, never the problem.
 *
 * The whole room is ONE file loaded when he opens it, never with the console.
 * Its sections stay mounted while one of its pages is open, so a page and the
 * browser's Back never lose what a section read.
 *
 * ACTUALISER-VRAI-1 — every list of the room is read again each minute while
 * he looks at it, and the room says so over them. Not over « Alertes déjà
 * vues », which is read when he opens it.
 */

const CORPS = ty(TY.dense, R.ink);
const NOM = ty(TY.bodyStrong, R.ink);
/** The refund pill's tone, as Commandes gives it. */
const TON_PILULE = { ok: 'success', alerte: 'danger', attente: 'warning' } as const;

type PageIncidents =
  | null
  | { readonly kind: 'alerte'; readonly id: string }
  | { readonly kind: 'historique' }
  | { readonly kind: 'verifier' };

export function SZoneIncidents({ onVoirCommande }: { onVoirCommande: (orderId: string) => void }) {
  const [page, setPage] = useState<PageIncidents>(null);
  // An open declaration of a lost parcel owns the room until it is closed.
  const acte = useSyncExternalStore(abonnerActe, lireActe, lireActe);
  const surAlerte = useCallback((id: string | null): void => setPage(id === null ? null : { kind: 'alerte', id }), []);

  // A page of the room is a layer: the browser's Back closes it first.
  const retour = usePage(
    page === null || acte !== null ? null : page.kind === 'alerte' ? `incidents:alerte:${page.id}` : `incidents:${page.kind}`,
    () => setPage(null),
  );

  const liste = page === null && acte === null;
  // Not linked to Séra: there is no history to read, so no way to a page that could only fail.
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const relie = typeof base === 'string' && base.trim() !== '';
  return (
    <View>
      {liste && <Meta>{t('console.auto')}</Meta>}
      {liste && <Meta>{t('incidents.sos_haut')}</Meta>}
      <SAlertesSera
        page={page?.kind === 'alerte' ? page.id : null}
        onPage={surAlerte}
        onRetour={retour}
        visible={acte === null && (page === null || page.kind === 'alerte')}
        onVoirCommande={onVoirCommande}
      />
      {liste && relie && (
        <View style={{ marginTop: SP.x3, alignItems: 'flex-start' }}>
          <Btn kind="quiet" label={t('alertes.historique_ouvrir')} onPress={() => setPage({ kind: 'historique' })} />
        </View>
      )}
      {page?.kind === 'historique' && acte === null && <SHistoriqueAlertes onFermer={retour} />}
      <SColisPerdu visible={liste || acte !== null} />
      <SAVerifier
        page={page?.kind === 'verifier' && acte === null}
        visible={liste || (page?.kind === 'verifier' && acte === null)}
        onOuvrir={() => setPage({ kind: 'verifier' })}
        onRetour={retour}
        onVoirCommande={onVoirCommande}
      />
      <SRetards visible={liste} onVoirCommande={onVoirCommande} />
    </View>
  );
}

/* ─────────────── F-78 — « À vérifier »: what Shop+ flags on his orders ─────────────── */

/** What Shop+ last flagged: it stays on screen while a later read is on its way, or fails. */
interface LuVerifier {
  readonly rows: readonly LivraisonRow[];
  readonly incomplet: boolean;
  readonly illisibles: number;
  /** The refused payment messages, as last counted; null: they never were. */
  readonly dlq: number | null;
  /** The last read did not count them. */
  readonly dlqPasRelu: boolean;
}

/**
 * Read on key C through the same carved-out read Commandes makes (Shop+'s
 * order rows and its count of refused payment messages), when the room opens,
 * each minute while he looks at it, and on « Réessayer ». Read only: each row
 * opens its order in Commandes, where the existing acts are; nothing here
 * sends again. A key refused by Shop+ is forgotten only if it is still the one
 * stored, and what it had shown goes with it.
 */
function SAVerifier({ page, visible, onOuvrir, onRetour, onVoirCommande }: {
  page: boolean;
  visible: boolean;
  onOuvrir: () => void;
  onRetour: () => void;
  onVoirCommande: (orderId: string) => void;
}) {
  const [lu, setLu] = useState<LuVerifier | null>(null);
  const [etat, setEtat] = useState<'sans_cle' | 'lecture' | 'echec' | 'refusee' | 'lu'>('lecture');
  const monte = useRef(true);
  const derniere = useRef(0);
  const enRoute = useRef(0);

  const lire = useCallback(async (minute = false): Promise<void> => {
    // The minute never takes the place of a read he waits for.
    if (minute && enRoute.current > 0) return;
    const n = ++derniere.current;
    const cle = readStoredCleC();
    const dispatch = cle === null ? null : resolveDispatchService();
    if (cle === null || dispatch === null) {
      setLu(null);
      // Refused, then forgotten: the minute that finds no key leaves the reason standing.
      setEtat((e) => (minute && e === 'refusee' ? e : 'sans_cle'));
      return;
    }
    if (!minute) setEtat('lecture');
    enRoute.current += 1;
    const l = await dispatch.listLivraisons(cle);
    const d = l.ok ? await dispatch.compterDlq(cle) : null;
    enRoute.current -= 1;
    if (!monte.current || n !== derniere.current) return;
    if (l.ok) {
      setLu((avant) => ({
        rows: l.rows.filter((r) => r.aVerifier !== undefined),
        incomplet: l.incomplet,
        illisibles: l.illisibles,
        dlq: d?.ok === true ? d.n : (avant?.dlq ?? null),
        dlqPasRelu: d?.ok !== true,
      }));
      setEtat('lu');
    } else if (l.reason === 'bad_key') {
      if (readStoredCleC() === cle) clearStoredCleC();
      setLu(null);
      setEtat('refusee');
    } else setEtat('echec');
  }, []);

  useEffect(() => {
    monte.current = true;
    void lire();
    const arreter = rafraichirQuandVisible(() => lire(true), ALERTES_RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, [lire]);

  if (!visible) return null;
  const nowMs = Date.now();
  const reessayer = <Btn kind="secondary" icon="retry" label={t('perdu.reessayer')} onPress={() => { void lire(); }} />;
  const n = lu?.rows.length ?? 0;
  const messages = lu?.dlq ?? 0;
  // A sweep cut short, or a row it could not read (LIGNES-ILLISIBLES), claims
  // no count: what was read is still listed on the page. « Nothing » is said
  // of an answer only, never while Shop+ is asked or silent.
  const compte = lu !== null && !lu.incomplet && lu.illisibles === 0;
  const lectureDite = (
    <>
      {etat === 'lecture' && <Meta>{t('incidents.verifier_lecture')}</Meta>}
      {etat === 'sans_cle' && <Notice tone="warning">{t('incidents.verifier_sans_cle')}</Notice>}
      {etat === 'refusee' && <Notice tone="warning">{t('incidents.verifier_refusee')}</Notice>}
      {etat === 'echec' && (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          <Notice tone="warning">{t('incidents.verifier_echec')}</Notice>
          {reessayer}
        </View>
      )}
      {lu?.incomplet === true && <Notice tone="warning">{t('incidents.verifier_partiel')}</Notice>}
      {lu !== null && lu.illisibles > 0 && <Notice tone="warning">{illisiblesDit(lu.illisibles)}</Notice>}
      {etat === 'lu' && compte && n === 0 && <Meta>{t('incidents.verifier_vide')}</Meta>}
    </>
  );

  if (page) {
    return (
      <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
        <TeteDePage titre={t('incidents.verifier_titre')} sous={t('incidents.verifier_sous')} onRetour={onRetour} />
        {lectureDite}
        {lu?.rows.map((r) => (
          <RangeeAVerifier key={r.orderId} row={r} nowMs={nowMs} onVoir={() => onVoirCommande(r.orderId)} />
        ))}
      </View>
    );
  }

  return (
    <View style={{ marginTop: SP.x6, gap: SP.x3 }}>
      <SectionTitle>{t('incidents.verifier_titre')}</SectionTitle>
      {lectureDite}
      {compte && n > 0 && <Text style={NOM}>{n === 1 ? t('commandes.a_verifier_un') : t('commandes.a_verifier_n').replace('{n}', String(n))}</Text>}
      {messages > 0 && <Notice tone="warning">{messages === 1 ? t('commandes.dlq_un') : t('commandes.dlq_n').replace('{n}', String(messages))}</Notice>}
      {lu?.dlqPasRelu === true && <Notice tone="info">{t(messages > 0 ? 'commandes.dlq_pas_relu' : 'commandes.dlq_illisible')}</Notice>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
        {n > 0 && <Btn kind="secondary" label={t('incidents.verifier_voir')} onPress={onOuvrir} />}
        {etat === 'lu' && reessayer}
      </View>
    </View>
  );
}

/** LIGNES-ILLISIBLES — how many of Shop+'s rows this read could not read. */
const illisiblesDit = (n: number): string => (n === 1 ? t('listes.illisibles_une') : t('listes.illisibles_n').replace('{n}', String(n)));

/** One order Shop+ flags: the order, what is to check and when, Shop+ as the source, and its page in Commandes. */
function RangeeAVerifier({ row, nowMs, onVoir }: { row: LivraisonRow; nowMs: number; onVoir: () => void }) {
  const pill = pilluleAVerifier(row.aVerifier);
  const remb = pilluleRemboursement(row.remboursement);
  const raison = raisonBlocage(row.remboursement);
  const coupees = row.aVerifier === undefined ? null : phraseCoupees(row.aVerifier.coupees);
  return (
    <Panel style={{ gap: SP.x2 }}>
      <NomCommande orderId={row.orderId} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
        {pill !== null && <Chip tone="danger" label={t(pill.label)} />}
        {remb !== null && <Chip tone={TON_PILULE[remb.ton]} label={t(remb.label)} />}
      </View>
      {(row.aVerifier?.elements ?? []).map((e, i) => {
        const { phrase, quand } = phraseAlerte(e, nowMs);
        return <Text key={i} style={CORPS}>{quand !== null ? `${phrase} · ${quand}` : phrase}</Text>;
      })}
      {coupees !== null && <Meta>{coupees}</Meta>}
      {raison !== null && <Text style={CORPS}>{t(raison)}</Text>}
      <Meta>{t('incidents.source_shop')}</Meta>
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" label={t('finances.voir_commande')} onPress={onVoir} />
      </View>
    </Panel>
  );
}

/* ─────────────── MESSAGES-EN-RETARD — what Shop+ or Séra has not received yet ─────────────── */

/** What the book last said: it stays on screen while a later read is on its way, or fails. */
interface LuRetards {
  readonly retards: readonly RetardCommande[];
  readonly total: number;
  readonly ecrans: readonly EcranArrete[];
}

/**
 * Read in the book on his operator key when the room opens, each minute while
 * he looks at it, and on « Réessayer »: each late message under its order, in
 * the words its order page says, and its way there. The book lists the fifty
 * oldest and counts them all. Read only: Boutik+ retries by itself, nothing
 * here sends. No key on this device: nothing is said about them, and nothing
 * is asked. A refused key is a failed read here: the desk's own read says the
 * key, and only the desk forgets it.
 *
 * ECRAN-ARRETE-1 — the same read names the suppliers' pages that stopped: they
 * stand first, for someone may be waiting in front of one. The line that says
 * them above every page is not drawn over this room, so a room left open must
 * read by the minute itself.
 */
function SRetards({ visible, onVoirCommande }: { visible: boolean; onVoirCommande: (orderId: string) => void }) {
  const [lu, setLu] = useState<LuRetards | null>(null);
  const [etat, setEtat] = useState<'sans_cle' | 'lecture' | 'echec' | 'lu'>('lecture');
  const monte = useRef(true);
  const derniere = useRef(0);
  const enRoute = useRef(0);

  const lire = useCallback(async (pour: 'lui' | 'vu' | 'minute' = 'lui'): Promise<void> => {
    // The minute never takes the place of a read he waits for.
    if (pour === 'minute' && enRoute.current > 0) return;
    const n = ++derniere.current;
    const cle = readStoredOpsKey();
    if (cle === null) {
      setEtat('sans_cle');
      return;
    }
    if (pour === 'lui') setEtat('lecture');
    const ops = resolveOperationsService();
    enRoute.current += 1;
    const r = ops === null ? null : await ops.listRetards(cle);
    enRoute.current -= 1;
    if (!monte.current || n !== derniere.current) return;
    if (r !== null && r.ok) {
      setLu(r);
      setEtat('lu');
      return;
    }
    // After his « J'ai vu » what was shown is no longer true: it does not stay over a failed read.
    if (pour === 'vu') setLu(null);
    setEtat('echec');
  }, []);

  useEffect(() => {
    monte.current = true;
    void lire();
    const arreter = rafraichirQuandVisible(() => lire('minute'), ALERTES_RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, [lire]);

  if (!visible || etat === 'sans_cle') return null;
  const maintenant = new Date();
  return (
    <>
      {lu !== null && <SEcransArretes ecrans={lu.ecrans} onRelire={() => lire('vu')} />}
      <View style={{ marginTop: SP.x6, gap: SP.x3 }}>
        <SectionTitle>{t('incidents.retards_titre')}</SectionTitle>
        <Meta>{t('incidents.retards_sous')}</Meta>
        {etat === 'lecture' && <Meta>{t('incidents.retards_lecture')}</Meta>}
        {etat === 'echec' && (
          <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
            <Notice tone="warning">{t('incidents.retards_echec')}</Notice>
            <Btn kind="secondary" icon="retry" label={t('perdu.reessayer')} onPress={() => { void lire(); }} />
          </View>
        )}
        {etat === 'lu' && lu?.total === 0 && <Meta>{t('incidents.retards_vide')}</Meta>}
        {lu?.retards.map((m, i) => (
          <RangeeRetard key={`${i}:${m.orderId}`} m={m} maintenant={maintenant} onVoir={() => onVoirCommande(m.orderId)} />
        ))}
        {lu !== null && lu.total > lu.retards.length && (
          <Meta>{t('incidents.retards_plus').replace('{n}', String(lu.total - lu.retards.length))}</Meta>
        )}
      </View>
    </>
  );
}

/** One late message: its order as the order rooms name it, what its order page says, and the way there. */
function RangeeRetard({ m, maintenant, onVoir }: { m: RetardCommande; maintenant: Date; onVoir: () => void }) {
  return (
    <Panel style={{ gap: SP.x2 }}>
      <NomCommande orderId={m.orderId} />
      {lignesDUnRetard(m, m.refusPar === 'fondateur', maintenant).map((ligne, i) => (
        <Text key={i} style={CORPS}>{ligne}</Text>
      ))}
      <View style={{ alignItems: 'flex-start' }}>
        <Btn kind="secondary" label={t('finances.voir_commande')} onPress={onVoir} />
      </View>
    </Panel>
  );
}
