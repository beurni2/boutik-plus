import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Field, Ligne, Meta, Notice, PageHead, Panel } from '../ui/r2/kit';
import { PageRetour } from '../v2/formulaire-r2';
import { cadreDePage, usePage, useSalle } from '../ui/haut-de-page';
import { formatF } from '../v2/money';
import {
  clearStoredCleC,
  readStoredCleC,
  resolveDispatchService,
  resolveGainsService,
  storeCleC,
  type GainRow,
  type GainsServicePort,
  type LivraisonRow,
} from '../operations/dispatch-service';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { resolveSeraDispatch, type BoardSera } from '../commandes/sera-service';
import { NomCommande } from '../commandes/reference';
import { pilluleRemboursement, raisonBlocage, reference } from '../commandes/view';
import { coursierDeLaVente, ordonnerGains, remboursementsDe, type LectureShop } from './view';
import { dateDite } from '../ui/dates';

/**
 * ═══ BOUTIK-R2 phase 5a — FINANCES (pack F-62, F-63, F-64) ═══
 *
 * RB-3 (founder direction 2026-08-08): « the successful orders completed with
 * the money share well explained between supplier, reseller, and fees and
 * which rider delivered ». Since the redesign: the paid sales as a list, each
 * sale on its own page, and the refunds Shop+ is carrying.
 *
 * Every franc on these screens is a FROZEN byte of the order's immutable
 * Quote, served by the Shop+ Worker behind key C and rendered field by field —
 * nothing is added, derived or rounded here (Ten Laws #1/#2). The Worker
 * serves a sale only when every leg its payment mode owes is confirmed by the
 * provider, and refuses any split canon's reconciliation rejects.
 *
 * A refund is Shop+'s word from its own order row, never this screen's: no
 * refund is started, marked or guessed here. Shop+ lists a sale only while it
 * stands — an order whose refund was asked leaves the sales — so refunds have
 * their own view, never a line on a sale. « Voir la commande » takes him to
 * the order in Commandes, where the acts live.
 *
 * The rider line is Séra's OWN book, joined only when the Séra key already
 * sits in its slot — no second door on this screen.
 */

const CORPS = ty(TY.dense, R.ink);
const TON = { ok: 'success', alerte: 'danger', attente: 'warning' } as const;

/** Sales (F-62) or refunds (F-64): the choice at the top of Finances. */
export type VueFinances = 'ventes' | 'remboursements';

type Ventes =
  | { kind: 'chargement' }
  | { kind: 'echec' }
  | { kind: 'pret'; rows: readonly GainRow[]; board: BoardSera | null; incomplet: boolean; illisibles: number };

export function SGainsReel({ vue = 'ventes', onVoirCommande }: {
  vue?: VueFinances;
  /** Opens the order in Commandes; absent, no sale or refund links out. */
  onVoirCommande?: (orderId: string) => void;
}) {
  const service = useMemo(() => resolveGainsService(), []);
  if (service === null) {
    return (
      <PageFinances>
        <Notice tone="info">{t('gains.pas_relie')}</Notice>
      </PageFinances>
    );
  }
  return <FinancesAvecService service={service} vue={vue} onVoirCommande={onVoirCommande} />;
}

/** The page every state of Finances stands on: one title, then the work. */
function PageFinances({ outil, children }: { outil?: ReactNode; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  return (
    <ScrollView ref={cadreDePage} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, paddingBottom: SP.x16, gap: SP.x4 }} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: SP.x3 }}>
        <PageHead title={t('console.nav_finances')} wide={large} />
        {outil}
      </View>
      <View style={{ gap: SP.x3, width: '100%', maxWidth: LAYOUT.maxReading }}>{children}</View>
    </ScrollView>
  );
}

function FinancesAvecService({ service, vue, onVoirCommande }: {
  service: GainsServicePort;
  vue: VueFinances;
  onVoirCommande: ((orderId: string) => void) | undefined;
}) {
  const [cle, setCle] = useState<string | null>(() => readStoredCleC());
  const [cleDraft, setCleDraft] = useState('');
  const [ventes, setVentes] = useState<Ventes>({ kind: 'chargement' });
  const [shop, setShop] = useState<LectureShop>({ kind: 'lecture' });
  const [recharge, setRecharge] = useState(0);
  /** The sale open on its own page (F-63). */
  const [ouvert, setOuvert] = useState<string | null>(null);

  useEffect(() => {
    if (cle === null) return void 0;
    let alive = true;
    setVentes((prev) => (prev.kind === 'pret' ? prev : { kind: 'chargement' }));
    setShop((prev) => (prev.kind === 'lu' ? prev : { kind: 'lecture' }));
    // A key either read refuses sends him to the door. It is forgotten only if
    // it is still the key this device holds (another room may have saved a new one).
    const refusee = (): void => {
      alive = false;
      if (readStoredCleC() === cle) clearStoredCleC();
      setVentes({ kind: 'chargement' });
      setShop({ kind: 'lecture' });
      setOuvert(null);
      setCle(null);
    };
    // Both reads ride key C side by side and land on their own: the sales never
    // wait for Shop+'s order rows, which only the refunds use.
    const dispatch = resolveDispatchService();
    if (dispatch === null) setShop({ kind: 'echec' });
    else {
      void dispatch.listLivraisons(cle).then((l) => {
        if (!alive) return;
        if (!l.ok && l.reason === 'bad_key') return refusee();
        setShop(l.ok ? { kind: 'lu', rows: l.rows, incomplet: l.incomplet, illisibles: l.illisibles } : { kind: 'echec' });
      });
    }
    void (async () => {
      const g = await service.listGains(cle);
      if (!alive) return;
      if (!g.ok && g.reason === 'bad_key') return refusee();
      if (!g.ok) {
        setVentes({ kind: 'echec' });
        return;
      }
      // The rider join is BEST EFFORT and never blocks the money: the Séra
      // key may be absent from this device, the Worker unreachable — the
      // sales still show, the carrier line says what it honestly can.
      let board: BoardSera | null = null;
      const cleSera = readStoredCleCoursiers();
      const sera = resolveSeraDispatch();
      if (cleSera !== null && sera !== null) {
        const b = await sera.board(cleSera);
        if (!alive) return;
        if (b.kind === 'ok') board = b.value;
        else if (b.kind === 'bad_key' && readStoredCleCoursiers() === cleSera) clearStoredCleCoursiers();
      }
      setVentes({ kind: 'pret', rows: ordonnerGains(g.rows), board, incomplet: g.incomplet, illisibles: g.illisibles });
    })();
    return () => {
      alive = false;
    };
  }, [service, cle, recharge]);

  // The sale's page is a layer: the browser's Back closes it first.
  const retour = usePage(ouvert === null ? null : `finance:${ouvert}`, () => setOuvert(null));
  useSalle(vue);
  // Switching to the refunds closes the sale's page; so does a new read that
  // no longer holds the sale (he opened it while « Actualiser » was on its way).
  useEffect(() => setOuvert(null), [vue]);
  const vente = ouvert !== null && ventes.kind === 'pret' ? ventes.rows.find((r) => r.orderId === ouvert) : undefined;
  useEffect(() => {
    if (ouvert !== null && ventes.kind === 'pret' && vente === undefined) setOuvert(null);
  }, [ouvert, ventes, vente]);

  if (cle === null) {
    return (
      <PageFinances>
        <Panel style={{ gap: SP.x3 }}>
          <Text style={CORPS}>{t('gains.cle_requise')}</Text>
          <Field label={t('commandes.cle_c_placeholder')} value={cleDraft} onChangeText={setCleDraft} secret />
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn
              label={t('commandes.cle_entrer')}
              icon="check"
              onPress={() => {
                const k = cleDraft.trim();
                if (k === '') return;
                storeCleC(k);
                setCleDraft('');
                setCle(k);
              }}
            />
          </View>
        </Panel>
      </PageFinances>
    );
  }

  if (vue === 'ventes' && vente !== undefined && ventes.kind === 'pret') {
    return (
      <PageVente
        row={vente}
        coursier={coursierDeLaVente(vente.orderId, ventes.board)}
        onRetour={retour}
        onVoirCommande={onVoirCommande}
      />
    );
  }

  const actualiser = <Btn kind="quiet" icon="retry" label={t('operations.actualiser')} onPress={() => setRecharge((n) => n + 1)} />;

  if (vue === 'remboursements') {
    return (
      <PageFinances outil={actualiser}>
        <Remboursements shop={shop} onVoirCommande={onVoirCommande} onReessayer={() => setRecharge((n) => n + 1)} />
      </PageFinances>
    );
  }

  return (
    <PageFinances outil={actualiser}>
      {ventes.kind === 'chargement' ? (
        <Meta>{t('commandes.chargement')}</Meta>
      ) : ventes.kind === 'echec' ? (
        <>
          <Notice tone="warning">{t('commandes.echec')}</Notice>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={() => setRecharge((n) => n + 1)} />
          </View>
        </>
      ) : ventes.rows.length === 0 && !ventes.incomplet && ventes.illisibles === 0 ? (
        // DISPATCH-PAGES-1 (verifier MAJOR): a capped sweep with zero rows is
        // NOT « aucun gain » — it falls through to the list arm, where the
        // partial declaration stands over however little the sweep held.
        <Notice tone="info">{t('gains.vide')}</Notice>
      ) : (
        <>
          {/* DISPATCH-PAGES-1 — the sweep hit its page cap with more standing:
              the rows below are real and newest-first, and the money read is
              DECLARED partial (B3's law) rather than served as the whole. */}
          {ventes.incomplet && <Notice tone="warning">{t('suivi.incomplet')}</Notice>}
          {/* LIGNES-ILLISIBLES — a sale it could not read is not in the list, and is said. */}
          {ventes.illisibles > 0 && (
            <Notice tone="warning">
              {ventes.illisibles === 1 ? t('listes.illisibles_une') : t('listes.illisibles_n').replace('{n}', String(ventes.illisibles))}
            </Notice>
          )}
          <Meta>{t('gains.reconcilie')}</Meta>
          {ventes.rows.map((row) => (
            <RangeeVente key={row.orderId} row={row} onOuvrir={() => setOuvert(row.orderId)} />
          ))}
        </>
      )}
    </PageFinances>
  );
}

/** F-62 — one paid sale in the list: which order, where it stands, what the buyer paid. */
function RangeeVente({ row, onOuvrir }: { row: GainRow; onOuvrir: () => void }) {
  const quand = `${t('gains.commande_du')} ${dateDite(row.createdAt)}`;
  return (
    <Pressable onPress={onOuvrir} accessibilityRole="button" accessibilityLabel={`${t('finances.detail')} · ${reference(row.orderId)}`}>
      {({ pressed }) => (
        <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
          <NomCommande orderId={row.orderId} coupe />
          <Meta>{row.zoneTo !== '' ? `${quand} · ${row.zoneTo}` : quand}</Meta>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
            <Chip tone="success" label={t('finances.paiement_confirme')} />
            {row.livree && <Chip tone="success" label={t('gains.livree')} />}
          </View>
          <Ligne label={t('gains.total')} valeur={formatF(row.split.buyerTotal)} fort />
        </Panel>
      )}
    </Pressable>
  );
}

/**
 * F-63 — ONE SALE ON ITS OWN PAGE, part by part: what the buyer paid, the
 * products' sub-total, each party's share, the fees that were frozen with it,
 * the delivery; then where it stands (« État de règlement »: delivered by Séra or not).
 * No sums happen here: every figure is a stored byte, and canon already proved
 * they meet to the franc.
 */
function PageVente({ row, coursier, onRetour, onVoirCommande }: {
  row: GainRow;
  coursier: string | null;
  onRetour: () => void;
  onVoirCommande: ((orderId: string) => void) | undefined;
}) {
  const s = row.split;
  return (
    <PageRetour titre={t('finances.detail')} sous={`${reference(row.orderId)} · ${t('gains.commande_du')} ${dateDite(row.createdAt)}`} onRetour={onRetour}>
      <Meta>{row.orderId}</Meta>
      <Notice tone="success" check>{t('finances.paiement_prestataire')}</Notice>
      <Panel>
        <Ligne label={t('gains.total')} valeur={formatF(s.buyerTotal)} fort />
        <Ligne label={t('finances.sous_total')} valeur={formatF(s.productSubtotal)} />
        <Ligne label={t('gains.part_fournisseur')} valeur={formatF(s.sellerNet)} />
        <Ligne label={t('gains.part_revendeuse')} valeur={formatF(s.resellerNet)} />
        {/* FRAIS-ZERO (founder 2026-08-25): a « 0 F » fee line would name a
            charge that does not exist — so none shows at today's rate. STOCK-VRAI-1
            (AUDIT-B+2 F-54): an order quoted BEFORE that day still carries its
            fees, and without their lines its parts fell short of « La cliente a
            payé ». A fee line shows exactly when its frozen amount is not zero. */}
        {s.sellerPlatformFee !== 0 && <Ligne label={t('gains.frais_fournisseur')} valeur={formatF(s.sellerPlatformFee)} />}
        {s.resellerPlatformFee !== 0 && <Ligne label={t('gains.frais_revendeuse')} valeur={formatF(s.resellerPlatformFee)} />}
        <Ligne label={t('gains.livraison')} valeur={formatF(s.deliveryFee)} />
      </Panel>
      <Meta>{t('gains.reconcilie')}</Meta>

      <Panel style={{ gap: SP.x2 }}>
        {/* SE-LIVE-5c — the ecosystem's badge words, only when Séra's validated
            signal folded the settlement records: never a default, never a guess. */}
        {row.livree ? <Chip tone="success" label={t('gains.livree')} /> : <Text style={CORPS}>{t('finances.pas_livree')}</Text>}
        {coursier !== null ? (
          // Séra's live board names who CARRIES it: « Livrée par » only once delivered.
          <Text style={CORPS} numberOfLines={1}>{`${t(row.livree ? 'gains.coursier' : 'finances.coursier')} ${coursier}`}</Text>
        ) : row.livree ? null : (
          // Delivered: the live board no longer carries this course, and
          // « pas encore connu » would read as doubt about a finished thing.
          <Meta>{t('gains.coursier_inconnu')}</Meta>
        )}
      </Panel>

      {onVoirCommande !== undefined && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label={t('finances.voir_commande')} onPress={() => onVoirCommande(row.orderId)} />
        </View>
      )}
    </PageRetour>
  );
}

/**
 * F-64 — THE REFUNDS SHOP+ IS CARRYING: which order, where its refund stands
 * and, when it cannot finish by itself, why. Read only: the provider confirms
 * a refund, nobody marks one by hand; the order's own page holds the acts.
 */
function Remboursements({ shop, onVoirCommande, onReessayer }: {
  shop: LectureShop;
  onVoirCommande: ((orderId: string) => void) | undefined;
  onReessayer: () => void;
}) {
  if (shop.kind === 'lecture') return <Meta>{t('commandes.chargement')}</Meta>;
  if (shop.kind === 'echec') {
    return (
      <>
        <Notice tone="warning">{t('commandes.echec')}</Notice>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={onReessayer} />
        </View>
      </>
    );
  }
  const rows = remboursementsDe(shop.rows);
  return (
    <>
      {shop.incomplet && <Notice tone="warning">{t('suivi.incomplet')}</Notice>}
      {shop.illisibles > 0 && (
        <Notice tone="warning">
          {shop.illisibles === 1 ? t('listes.illisibles_une') : t('listes.illisibles_n').replace('{n}', String(shop.illisibles))}
        </Notice>
      )}
      <Meta>{t('finances.remb_sens')}</Meta>
      {rows.length === 0 && !shop.incomplet && shop.illisibles === 0 ? (
        <Notice tone="info">{t('finances.remb_vide')}</Notice>
      ) : (
        rows.map((r) => <RangeeRemboursement key={r.orderId} row={r} onVoirCommande={onVoirCommande} />)
      )}
    </>
  );
}

function RangeeRemboursement({ row, onVoirCommande }: { row: LivraisonRow; onVoirCommande: ((orderId: string) => void) | undefined }) {
  const pill = pilluleRemboursement(row.remboursement);
  const raison = raisonBlocage(row.remboursement);
  const quand = `${t('gains.commande_du')} ${dateDite(row.createdAt)}`;
  const contenu = (pressed: boolean) => (
    <Panel style={[{ gap: SP.x1 }, pressed ? { backgroundColor: R.brandSoft } : null]}>
      <NomCommande orderId={row.orderId} coupe />
      <Meta>{row.zoneTo !== '' ? `${quand} · ${row.zoneTo}` : quand}</Meta>
      {pill !== null && <Chip tone={TON[pill.ton]} label={t(pill.label)} />}
      {raison !== null && <Text style={CORPS}>{t(raison)}</Text>}
    </Panel>
  );
  if (onVoirCommande === undefined) return contenu(false);
  return (
    <Pressable onPress={() => onVoirCommande(row.orderId)} accessibilityRole="button" accessibilityLabel={`${t('finances.voir_commande')} · ${reference(row.orderId)}`}>
      {({ pressed }) => contenu(pressed)}
    </Pressable>
  );
}
