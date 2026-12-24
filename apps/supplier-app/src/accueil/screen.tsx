import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { LAYOUT, R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Chip, Meta, Notice, PageHead, Panel, SectionTitle, StatTile } from '../ui/r2/kit';
import { t } from '../i18n';
import { VignetteProduit } from '../v2/components';
import type { A } from '../v2/machine';
import { resolveMediaBase } from '../supply/media';
import { photoUri } from '../supply/produits-view';
import { resolveOperationsService, type InventaireRow, type PaidOrderRow } from '../operations/service';
import { readStoredCleC, resolveDispatchService, resolveGainsService } from '../operations/dispatch-service';
import { readStoredCleCoursiers } from '../coursiers/service';
import { resolveSeraDispatch } from '../commandes/sera-service';
import { readStoredCleFonds, resolveFondsService } from '../fonds/service';
import { attenteDepuis, reference, segmenter } from '../commandes/view';
import { plusAnciennes, produitsEnLigne, stockBas, ventesPayees } from './view';

/**
 * ═══ RB-4 — THE REAL ACCUEIL (founder direction 2026-08-08) ═══
 *
 * « The whole boutik+ screens except ops console are still mocked and not
 * showing real data. De-mock all of it and make real data flow into them. »
 *
 * This screen replaces the demo S02Accueil, and with it the LAST route into
 * the demo store: no seed persona, no invented orders, no fabricated money.
 * What it shows, it read:
 *
 *   · the product count and low-stock nudge — the same inventory read the
 *     Produits tab already trusts;
 *   · « À faire maintenant » — the real paid-order book (ops key), the same
 *     board the Commandes tab reads; the home shows the head of the queue
 *     and every tap lands ON that tab, never on a copy of it;
 *   · the two counts — ventes payées and prêtes à confier — COUNTS of real
 *     rows, never a summed franc (client-side money sums are forbidden;
 *     the Gains tab serves the money, frozen).
 *
 * NO DOOR LIVES HERE. The ops key is typed at the operator's key door (one
 * tap away: « Entrer votre clé d'opérateur ») and only READ here:
 * a refused key shows the honest sans-clé line and leaves the stored slot
 * alone — clearing another screen's credential from a screen with no door
 * would strand the founder with no way back in from where he stands.
 *
 * Without the key (any other person opening the web app): products, the
 * wizard, the promise banner — and no order data at all.
 */

/**
 * STOCK-VRAI-1 (AUDIT-B+2 F-53) — the road facts the Commandes tab reads, read
 * here too so the home's counts stop claiming what they do not count: Séra's
 * live courses (relayed, so no longer « prêtes à confier »), the settlement's
 * « livrée », and the refunds Shop+ is running. Each only when its key is
 * ALREADY on this device, and READ-ONLY: a refused key is left exactly where it
 * is — the home has no door, and clearing another screen's key from here would
 * strand him (see the header). A failed read leaves its set empty: the book's
 * own marks still class every order.
 *
 * BOUTIK-R2 phase 2a (pack F-03/F-05) — the fund's claims join the same way,
 * with the fund key only if it is already here, so « Incidents » counts what
 * the Commandes tab counts. And the page is TOLD when any of the four could
 * not be read (no key, or a failed read): a count short of a source is never
 * shown as a complete one.
 */
async function faitsDeRoute(): Promise<{ enRoute: Set<string>; livrees: Set<string>; remboursees: Set<string>; signalees: Set<string>; complet: boolean; aucun: boolean }> {
  const enRoute = new Set<string>();
  const livrees = new Set<string>();
  const remboursees = new Set<string>();
  const signalees = new Set<string>();
  let lus = 0;
  // LIGNES-ILLISIBLES — a Shop+ row it could not read leaves these facts short of it.
  let illisibles = 0;
  const cleSera = readStoredCleCoursiers();
  const sera = cleSera === null ? null : resolveSeraDispatch();
  const cleC = readStoredCleC();
  const gains = cleC === null ? null : resolveGainsService();
  const dispatch = cleC === null ? null : resolveDispatchService();
  const cleFonds = readStoredCleFonds();
  const fonds = cleFonds === null ? null : resolveFondsService();
  await Promise.all([
    cleSera !== null && sera !== null
      ? sera.board(cleSera).then((b) => { if (b.kind === 'ok') { lus += 1; for (const a of b.value.affectations) enRoute.add(a.orderId); } })
      : null,
    cleC !== null && gains !== null
      ? gains.listGains(cleC).then((g) => { if (g.ok) { lus += 1; illisibles += g.illisibles; for (const r of g.rows) if (r.livree) livrees.add(r.orderId); } })
      : null,
    cleC !== null && dispatch !== null
      ? dispatch.listLivraisons(cleC).then((l) => { if (l.ok) { lus += 1; illisibles += l.illisibles; for (const r of l.rows) if (r.remboursement !== undefined) remboursees.add(r.orderId); } })
      : null,
    cleFonds !== null && fonds !== null
      ? fonds.lireSignalees(cleFonds).then((f) => { if (f.ok) { lus += 1; for (const id of f.orderIds) signalees.add(id); } })
      : null,
  ]);
  return { enRoute, livrees, remboursees, signalees, complet: lus === 4 && illisibles === 0, aucun: lus === 0 };
}

type Offres =
  | { kind: 'indisponible' }
  /** ACCUEIL-TOUS — no operator key on this device: every supplier's offers are behind it. */
  | { kind: 'sans_cle' }
  | { kind: 'chargement' }
  | { kind: 'echec' }
  /** `incomplet`: the page cap stopped the read — real rows, not all of them. */
  | { kind: 'ok'; rows: readonly InventaireRow[]; at: number; incomplet: boolean };

type Ventes =
  | { kind: 'sans_cle' }
  | { kind: 'chargement' }
  | { kind: 'echec' }
  | {
      kind: 'ok'; aTraiter: readonly PaidOrderRow[]; enAttente: number; pretes: number; enRoute: number; incidents: number; total: number; incomplet: boolean;
      /** LIGNES-ILLISIBLES — records of the book it could not read: every count is short of them. */
      illisibles: number;
      /** The road facts: not landed yet, all four read, or one short (no key, or a failed read). */
      faits: 'attente' | 'complet' | 'partiel';
      /** When the book answered, and when the road facts landed (null while they are read). */
      at: number;
      faitsAt: number | null;
      /** Not one of the four road sources answered: nothing arrived, so no time to show. */
      faitsAucun: boolean;
    };

/** « 10 h 42 », local time — the hour a source's answer reached this screen. */
const heure = (at: number): string => {
  const d = new Date(at);
  return t('sos.heure').replace('{h}', String(d.getHours())).replace('{mm}', String(d.getMinutes()).padStart(2, '0'));
};

/**
 * AUDIT A1 (F-03) — « État des lectures »: each source says when its answer
 * arrived and whether it was whole, so a figure from a short or a pending read
 * is never taken for the full picture. Only what this screen already read.
 */
function etatsDesLectures(offres: Offres, ventes: Ventes): { source: string; etat: string }[] {
  const complete = (at: number) => t('accueil.lecture_complete').replace('{heure}', heure(at));
  const incomplete = (at: number) => t('accueil.lecture_incomplete').replace('{heure}', heure(at));
  const enCours = t('accueil.lecture_en_cours');
  const pasArrivee = t('accueil.lecture_pas_arrivee');
  return [
    {
      source: t('accueil.source_commandes'),
      etat: ventes.kind === 'chargement' ? enCours : ventes.kind === 'ok' ? (ventes.incomplet || ventes.illisibles > 0 ? incomplete(ventes.at) : complete(ventes.at)) : pasArrivee,
    },
    {
      source: t('accueil.source_produits'),
      etat: offres.kind === 'chargement' ? enCours : offres.kind === 'ok' ? (offres.incomplet ? incomplete(offres.at) : complete(offres.at)) : pasArrivee,
    },
    {
      source: t('accueil.source_livraisons'),
      etat:
        ventes.kind === 'chargement' || (ventes.kind === 'ok' && ventes.faitsAt === null)
          ? enCours
          : ventes.kind !== 'ok' || ventes.faitsAt === null || ventes.faitsAucun
            ? pasArrivee
            : ventes.faits === 'complet'
              ? complete(ventes.faitsAt)
              : incomplete(ventes.faitsAt),
    },
  ];
}

export function SAccueilReel({ d, opsKey }: { d: (a: A) => void; opsKey: string | null }) {
  // PHOTO-À-TRAITER — read once per mount, exactly as `produits-real.tsx` does.
  // Null (unset `EXPO_PUBLIC_MEDIA_BASE`) means no thumbnail anywhere, never a
  // broken image.
  const mediaBase = useMemo(() => resolveMediaBase(), []);
  const [offres, setOffres] = useState<Offres>({ kind: 'chargement' });
  const [ventes, setVentes] = useState<Ventes>({ kind: opsKey === null ? 'sans_cle' : 'chargement' });
  // One retry per source (pack F-05): re-reading the products never takes the
  // orders back to « loading », nor asks their services again.
  const [rechargeOffres, setRechargeOffres] = useState(0);
  const [rechargeVentes, setRechargeVentes] = useState(0);

  useEffect(() => {
    let alive = true;
    // ACCUEIL-TOUS — his overview counts every supplier's products, read on the
    // door only his operator key opens (the inventory « Produits » reads); it
    // used to count the console's own supplier id alone.
    const operations = resolveOperationsService();
    if (opsKey === null) {
      setOffres({ kind: 'sans_cle' });
    } else if (operations === null) {
      setOffres({ kind: 'indisponible' });
    } else {
      setOffres({ kind: 'chargement' });
      void operations.listInventaire(opsKey).then((r) => {
        if (!alive) return;
        // A refused key is the desk's to handle (see the orders read below): no number here either.
        setOffres(r.ok ? { kind: 'ok', rows: r.rows, at: Date.now(), incomplet: r.incomplet === true } : r.reason === 'bad_key' ? { kind: 'sans_cle' } : { kind: 'echec' });
      });
    }
    return () => {
      alive = false;
    };
  }, [opsKey, rechargeOffres]);

  useEffect(() => {
    let alive = true;
    const operations = resolveOperationsService();
    if (opsKey === null || operations === null) {
      setVentes({ kind: 'sans_cle' });
    } else {
      setVentes({ kind: 'chargement' });
      const faitsLus = faitsDeRoute();
      void operations.listPaidOrders(opsKey).then((r) => {
        if (!alive) return;
        if (!r.ok) {
          // bad_key included: the honest line, and the slot stays — the
          // Opérations tab owns that credential's lifecycle (see header).
          setVentes(r.reason === 'bad_key' ? { kind: 'sans_cle' } : { kind: 'echec' });
          return;
        }
        const at = Date.now();
        // The fund's claims split out the incidents when its key is here
        // (BOUTIK-R2 phase 2a), as in the Commandes tab.
        // STOCK-VRAI-1 (F-53) — the road facts ARE read (above): an order Séra
        // carries is no longer « prête à confier », and one Shop+ is refunding
        // is neither « à faire » nor a paid sale.
        const peindre = (faits: Awaited<ReturnType<typeof faitsDeRoute>> | null) => {
          const f = faits ?? { enRoute: new Set<string>(), livrees: new Set<string>(), remboursees: new Set<string>(), signalees: new Set<string>() };
          const s = segmenter(r.orders, f.signalees, f.enRoute, f.livrees, f.remboursees);
          setVentes({
            kind: 'ok',
            aTraiter: plusAnciennes(s.a_traiter, 3),
            enAttente: s.a_traiter.length,
            pretes: s.pret.length,
            enRoute: s.en_route.length,
            incidents: s.incidents.length,
            total: ventesPayees(r.orders, f.remboursees),
            // CROISSANCE-1 — counts from a book the page cap stopped are « at least ».
            incomplet: r.incomplet === true,
            illisibles: r.illisibles,
            faits: faits === null ? 'attente' : faits.complet ? 'complet' : 'partiel',
            at,
            faitsAt: faits === null ? null : Date.now(),
            faitsAucun: faits !== null && faits.aucun,
          });
        };
        // The book is the home's own content and shows the moment it answers,
        // classed by its own marks — as on a device without key C or the Séra
        // key. The road facts (up to many pages each) refine it when they land,
        // as the Commandes tab does: a slow Shop+ or Séra never holds back
        // « À faire maintenant » (verifier MINOR, STOCK-VRAI-1).
        peindre(null);
        void faitsLus.then((faits) => {
          if (alive) peindre(faits);
        });
      });
    }
    return () => {
      alive = false;
    };
  }, [opsKey, rechargeVentes]);

  // BOUTIK-R2 phase 2 (pack F-03, F-04, F-05) — one page, read top to bottom
  // in the order of what needs him: the queue, then every other stage of the
  // same book as a COUNT (never a franc), then his stock. Each source says for
  // itself when it could not be read; the others stay whole.
  const { width } = useWindowDimensions();
  const large = width >= LAYOUT.breakpointDesktop;
  const versCommandes = (): void => d({ t: 'TAB', tab: 'commandes' });
  // One primary action: the queue while it holds an order, otherwise a new
  // product (pack F-04 — nothing to do yet is where selling starts).
  const queue = ventes.kind === 'ok' && ventes.enAttente > 0;
  // AUDIT A1 (F-04) — « nothing to do » is known only from a book that answered
  // whole and empty; loading, a failed read or no key is not « nothing to do ».
  const rienAFaire = ventes.kind === 'ok' && ventes.enAttente === 0 && !ventes.incomplet && ventes.illisibles === 0;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: large ? SP.x8 : SP.x4, gap: SP.x4 }} showsVerticalScrollIndicator={false}>
      <PageHead
        title={t('console.nav_ensemble')}
        // A count from a read the page cap stopped is not the whole: no number then.
        sub={offres.kind === 'ok' && !offres.incomplet ? ((p) => t(p.key).replace('{n}', String(p.n)))(produitsEnLigne(offres.rows)) : t('accueil.tagline')}
        wide={large}
      />

      {ventes.kind === 'sans_cle' ? (
        <>
          <Notice tone="info">{t('accueil.sans_cle')}</Notice>
          <Btn kind="secondary" label={t('console.ouvrir_operations')} onPress={() => d({ t: 'TAB', tab: 'operations' })} />
        </>
      ) : ventes.kind === 'chargement' ? (
        <Meta>{t('commandes.chargement')}</Meta>
      ) : ventes.kind === 'echec' ? (
        <>
          <Notice tone="warning">{t('commandes.echec')}</Notice>
          <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={() => setRechargeVentes((n) => n + 1)} />
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x2 }}>
            <SectionTitle>{t('accueil.section_todo')}</SectionTitle>
            <Chip tone={ventes.enAttente > 0 ? 'danger' : 'neutral'} label={String(ventes.enAttente)} />
          </View>
          {ventes.aTraiter.length > 0 ? (
            ventes.aTraiter.map((row) => {
              const brut = attenteDepuis(row.paidAt, Date.now());
              const attente = brut === 'commandes.instant' ? t(brut) : brut;
              return (
                <Pressable key={row.orderId} onPress={versCommandes} accessibilityRole="button">
                  <Panel style={{ flexDirection: 'row', alignItems: 'center', gap: SP.x3 }}>
                    {/* PHOTO-À-TRAITER — the photograph leads the row, and the
                        text keeps its own column so a row WITHOUT one reads
                        the same. */}
                    <VignetteProduit uri={photoUri(row.productPhotoRef, mediaBase)} />
                    <View style={{ flex: 1, gap: SP.x1 }}>
                      <Text style={ty(TY.bodyStrong, R.ink)} numberOfLines={1}>
                        {row.productName !== '' ? row.productName : reference(row.orderId)}
                      </Text>
                      {row.productName !== '' && <Meta strong>{reference(row.orderId)}</Meta>}
                      <Meta>{`${attente}${row.zoneTo !== '' ? ` · ${row.zoneTo}` : ''}`}</Meta>
                      {/* STOCK-VENDU-1b — the OVERSOLD mark: this sale arrived
                          while the counter said zero. He must know before he
                          prepares it. */}
                      {row.oversold === true && <Meta strong color={R.dangerText}>{t('commandes.vendu_stock_zero')}</Meta>}
                    </View>
                  </Panel>
                </Pressable>
              );
            })
          ) : ventes.illisibles === 0 ? (
            <Meta>{t('commandes.vide_a_traiter')}</Meta>
          ) : null}
          <Btn kind={queue ? 'primary' : 'secondary'} label={t('accueil.voir_commandes')} onPress={versCommandes} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x3 }}>
            <StatTile label={t('commandes.seg_pret')} value={ventes.pretes} />
            <StatTile label={t('commandes.seg_en_route')} value={ventes.enRoute} />
            {/* AUDIT A1 (F-03) — the incidents come from the fund and the road:
                until those land there is no count to give, so no tile. */}
            {ventes.faits !== 'attente' && <StatTile label={t('commandes.seg_incidents')} value={ventes.incidents} />}
            <StatTile label={t('accueil.ventes_payees')} value={ventes.total} />
          </View>
          {ventes.faits === 'attente' && <Meta>{t('accueil.chiffres_en_lecture')}</Meta>}
          {/* CROISSANCE-1 — the counts above came from a book the page cap
              stopped: they are real, and not everything. */}
          {ventes.incomplet && <Meta>{t('operations.carnet_partiel')}</Meta>}
          {(ventes.faits === 'partiel' || ventes.illisibles > 0) && <Meta>{t('accueil.chiffres_partiels')}</Meta>}
        </>
      )}

      <Btn kind={rienAFaire ? 'primary' : 'secondary'} icon="plus" label={t('accueil.card_nouveau')} onPress={() => d({ t: 'OPEN_WIZ' })} />

      {offres.kind === 'chargement' && <Meta>{t('produits.chargement')}</Meta>}
      {offres.kind === 'indisponible' && <Meta>{t('produits.non_configure')}</Meta>}
      {offres.kind === 'echec' && (
        <>
          <Notice tone="warning">{t('produits.lecture_echec')}</Notice>
          <Btn kind="secondary" icon="retry" label={t('commandes.reessayer')} onPress={() => setRechargeOffres((n) => n + 1)} />
        </>
      )}
      {offres.kind === 'ok' && stockBas(offres.rows).length > 0 ? (
        <Panel style={{ gap: SP.x2 }}>
          <SectionTitle>{t('accueil.stock_bas')}</SectionTitle>
          {stockBas(offres.rows).map((o) => (
            <Text key={o.offerId} style={ty(TY.dense, R.ink)} numberOfLines={1}>
              {`${o.name} · ${t('accueil.reste')} ${o.available}`}
            </Text>
          ))}
        </Panel>
      ) : null}

      <Panel style={{ gap: SP.x2 }}>
        <SectionTitle>{t('accueil.lectures_titre')}</SectionTitle>
        {etatsDesLectures(offres, ventes).map((l) => (
          <View key={l.source} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: SP.x2 }}>
            <Text style={ty(TY.dense, R.ink)}>{l.source}</Text>
            <Meta>{l.etat}</Meta>
          </View>
        ))}
      </Panel>

      <Notice tone="info">{t('fp.accueil_gratuite_note')}</Notice>
    </ScrollView>
  );
}
