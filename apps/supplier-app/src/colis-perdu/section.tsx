import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { R, SP, TY, ty } from '../ui/r2/tokens';
import { Btn, Field, Meta, Notice, Panel, SectionTitle } from '../ui/r2/kit';
import { TeteDePage } from '../operations/fournisseurs';
import { mintCommandId } from '../offline/commandId';
import { formatF } from '../v2/money';
import { rafraichirQuandVisible } from '../ui/rafraichir';
import { ordreLectures } from '../ui/ordre-lectures';
import { useCouche } from '../ui/retour-web';
import { usePlace } from '../ui/haut-de-page';
import { clearStoredCleCoursiers, readStoredCleCoursiers } from '../coursiers/service';
import { referenceCourte } from '../commandes/view';
import { resolveColisPerdu, type ColisEnMain, type Montant } from './service';
import { aRenvoyer, montantTape, phraseFin, phraseReponse } from './view';
import { abonnerActe, lireActe, poserActe, poserIssue, type Acte, type Issue } from './acte';

/**
 * ═══ COLIS-PERDU — « Colis perdu en route », in the « Incidents » room ═══
 *
 * Founder ruling 2026-11-27 put the button next to the SOS alerts, across
 * every zone; BOUTIK-R2 phase 5b (pack F-76, F-77) puts it in « Incidents »,
 * beside Séra's alerts, and each step of a declaration on a page of the room.
 * The open declaration lives in `./acte`, not here, so leaving the room never
 * drops one in flight, and the room opens on it again.
 *
 * Four steps, one primary action each: choose the parcel a rider holds → one
 * empty amount per order he still holds (a package's orders that already
 * ended are named, never priced) → the confirmation that says it is final and what
 * happens next (the command id is minted here, once) → Séra's answer by name.
 * Only « Réessayer » after an unknown outcome sends again, with the SAME id,
 * so a retry can never open a second claim.
 *
 * SUIVI-VRAI-1 — each order by its short name, as in every room; six
 * characters are not unique and this act is final, so the long numbers of what
 * he declares stand whole in the list and at every step (`Numeros`).
 */

const CORPS = ty(TY.dense, R.ink);
const NOM = ty(TY.bodyStrong, R.ink);

/** The list re-reads at the console's own pace while no declaration is open. */
const RELECTURE_MS = 60_000;

type Lecture =
  | { kind: 'chargement' }
  /** `perimee`: a later read got no answer; what he was reading stays, and is said to be old. */
  | { kind: 'ok'; colis: readonly ColisEnMain[]; perimee?: true }
  | { kind: 'echec' }
  | { kind: 'sans_cle' };

const declare = (r: Issue): boolean => r.kind === 'declare' || r.kind === 'deja_declare';

/** Séra's answer in his words; `reste`: the act covered only what the rider still held of a package. */
const phraseIssue = (r: Issue, reste: boolean): string =>
  r.kind === 'sans_cle'
    ? t('perdu.sans_cle')
    : t(phraseReponse(r, reste)).replace('{refs}', r.kind === 'pas_chez_le_livreur' ? (r.orderIds ?? []).map(referenceCourte).join(' · ') : '');

/** An article whose custody is not read is never said to be with the rider: only the held ones are
 *  counted as his, and with none read there is no heading (the « not read » lines say the rest). */
const phraseColis = (c: ColisEnMain): string | null => {
  const autres = (c.finies?.length ?? 0) + (c.inconnues?.length ?? 0);
  if (c.inconnues !== undefined && c.commandes.length === 0) return null;
  return autres > 0
    ? t('perdu.course_colis_reste')
        .replace('{n}', String(c.commandes.length + autres))
        .replace('{k}', String(c.commandes.length))
        .replace('{nom}', c.nom)
    : c.commandes.length > 1
      ? t('perdu.course_colis').replace('{n}', String(c.commandes.length)).replace('{nom}', c.nom)
      : t('perdu.course').replace('{ref}', referenceCourte(c.orderId)).replace('{nom}', c.nom);
};

function Numeros({ colis }: { colis: ColisEnMain }) {
  return <>{colis.commandes.map((id) => <Meta key={id}>{id}</Meta>)}</>;
}

/** A package part of which ended or is not read yet: each ended order by its road; with `tenues`, the held ones too. */
function Articles({ colis, tenues }: { colis: ColisEnMain; tenues: boolean }) {
  if (colis.finies === undefined && colis.inconnues === undefined) return null;
  return (
    <>
      {tenues
        ? colis.commandes.map((id) => <Text key={id} style={CORPS}>{t('perdu.article_tenu').replace('{ref}', referenceCourte(id))}</Text>)
        : null}
      {(colis.finies ?? []).map((f) => <Text key={f.orderId} style={CORPS}>{t(phraseFin(f.fin)).replace('{ref}', referenceCourte(f.orderId))}</Text>)}
    </>
  );
}

/** `visible`: false while another page of the room is open; what was read stays, for his way back. */
export function SColisPerdu({ visible = true }: { visible?: boolean }) {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const relie = typeof base === 'string' && base.trim() !== '';
  const [lecture, setLecture] = useState<Lecture>({ kind: 'chargement' });
  const acte = useSyncExternalStore(abonnerActe, lireActe, lireActe);
  const monte = useRef(true);
  const [ordre] = useState(ordreLectures);

  const charger = useCallback(async (): Promise<void> => {
    const n = ordre.demander();
    /** No key: nothing read until now shows again, not even a read still on its way. */
    const sansCle = (): void => {
      ordre.acte();
      setLecture({ kind: 'sans_cle' });
    };
    const k = readStoredCleCoursiers();
    const port = k === null ? null : resolveColisPerdu(k);
    if (k === null || port === null) return sansCle();
    const lu = await port.lire();
    if (!monte.current) return;
    const sort = ordre.arrive(n, lu.kind === 'ok');
    if (sort === 'ignorer') return;
    if (lu.kind === 'bad_key') {
      // Cleared like every Séra key in this console, only if it is still the one refused.
      if (readStoredCleCoursiers() === k) clearStoredCleCoursiers();
      return sansCle();
    }
    if (lu.kind === 'ok') setLecture({ kind: 'ok', colis: lu.colis });
    else setLecture((prev) => (sort === 'garder' && prev.kind === 'ok' ? { ...prev, perimee: true } : { kind: 'echec' }));
  }, [ordre]);

  useEffect(() => {
    monte.current = true;
    if (!relie) return () => { monte.current = false; };
    void charger();
    // The read handed over: a minute that finds it on its way starts none (CROISSANCE-2).
    const arreter = rafraichirQuandVisible(() => (lireActe() === null ? charger() : undefined), RELECTURE_MS);
    return () => {
      monte.current = false;
      arreter();
    };
  }, [charger, relie]);

  const envoyer = useCallback(async (colis: ColisEnMain, montants: readonly Montant[], commandId: string): Promise<void> => {
    poserActe({ etape: 'envoi', colis, montants, commandId });
    const k = readStoredCleCoursiers();
    const port = k === null ? null : resolveColisPerdu(k);
    // No key: nothing is sent, and the act keeps its id for when the key is back.
    const reponse: Issue = k === null || port === null ? { kind: 'sans_cle' } : await port.declarer(commandId, colis.orderId, montants);
    if (reponse.kind === 'bad_key' && k !== null && readStoredCleCoursiers() === k) clearStoredCleCoursiers();
    if (declare(reponse) || (reponse.kind === 'pas_chez_le_livreur' && reponse.orderIds !== undefined)) {
      // Declared, or Séra named orders that already left him: either way the list
      // he read is no longer true, and it waits for Séra's new board.
      ordre.acte();
      if (monte.current) setLecture({ kind: 'chargement' });
    }
    // Lands in the holder even if he left the tab meanwhile.
    poserIssue(commandId, reponse);
  }, [ordre]);

  // The question that says it is final is read from its top; from there on
  // nothing moves: Séra's answer lands where he pressed.
  const parLui = usePlace(
    acte === null ? null : `${acte.colis.orderId}:${acte.etape === 'montants' ? 'montants' : 'suite'}`,
    false,
    lecture.kind === 'chargement' ? null : lecture.kind === 'ok',
  );
  const fermer = (): void => {
    parLui();
    const repondu = lireActe()?.etape === 'issue';
    poserActe(null);
    if (!repondu) return;
    // Whatever Séra answered, the parcel may no longer stand as he read it.
    ordre.acte();
    void charger();
  };

  // A step of a declaration is a page of the room: the browser's Back leaves
  // it as its « Retour » does. While Séra is being asked there is no way back:
  // the page keeps its entry, and a Back pressed then is held and re-armed (a
  // new key pushes a fresh entry), so it never leaves the console either.
  const [retenus, setRetenus] = useState(0);
  useCouche(
    acte === null ? null : acte.etape === 'envoi' ? `perdu:${acte.colis.orderId}:envoi:${retenus}` : `perdu:${acte.colis.orderId}`,
    () => {
      if (lireActe()?.etape === 'envoi') setRetenus((n) => n + 1);
      else fermer();
    },
  );

  if (!visible) return null;
  if (!relie) {
    return (
      <Cadre>
        <Notice tone="warning">{t('perdu.pas_relie')}</Notice>
      </Cadre>
    );
  }

  if (acte !== null) {
    return <Etape acte={acte} onActe={poserActe} onEnvoyer={envoyer} onFermer={fermer} />;
  }

  const manque =
    lecture.kind === 'sans_cle' ? 'perdu.sans_cle'
    : lecture.kind === 'echec' ? 'perdu.echec_lecture'
    : lecture.kind === 'ok' && lecture.perimee === true ? 'fournisseur.liste_pas_a_jour'
    : null;
  return (
    <Cadre>
      {lecture.kind === 'chargement' && <Meta>{t('perdu.chargement')}</Meta>}
      {manque !== null && (
        <View style={{ gap: SP.x2, alignItems: 'flex-start' }}>
          <Notice tone="warning">{t(manque)}</Notice>
          <Btn kind="secondary" icon="retry" label={t('perdu.reessayer')} onPress={() => { void charger(); }} />
        </View>
      )}
      {lecture.kind === 'ok' && lecture.colis.length === 0 && <Meta>{t('perdu.vide')}</Meta>}
      {lecture.kind === 'ok'
        ? lecture.colis.map((c) => (
            <Panel key={c.orderId} style={{ gap: SP.x2 }}>
              {phraseColis(c) !== null ? <Text style={NOM}>{phraseColis(c)}</Text> : null}
              <Articles colis={c} tenues />
              <Numeros colis={c} />
              {c.sansCourse ? <Text style={CORPS}>{t('perdu.sans_course')}</Text> : null}
              {/* While one article's custody is not read, nothing is declared on
                  the parcel: the minute's re-read asks Séra again. */}
              {c.inconnues !== undefined ? (
                <>
                  {c.inconnues.map((id) => <Text key={`inconnue-${id}`} style={CORPS}>{t('perdu.garde_pas_lue').replace('{ref}', referenceCourte(id))}</Text>)}
                  <Notice tone="info">{t('perdu.lecture_inconnue')}</Notice>
                </>
              ) : (
                <View style={{ alignItems: 'flex-start' }}>
                  <Btn
                    kind="secondary"
                    label={t('perdu.choisir')}
                    icon="alertTriangle"
                    onPress={() => poserActe({ etape: 'montants', colis: c, saisies: {} })}
                  />
                </View>
              )}
            </Panel>
          ))
        : null}
    </Cadre>
  );
}

function Cadre({ children }: { children: ReactNode }) {
  return (
    <View style={{ marginTop: SP.x6, gap: SP.x3 }}>
      <SectionTitle>{t('perdu.titre')}</SectionTitle>
      <Meta>{t('perdu.sens')}</Meta>
      {children}
    </View>
  );
}

/** F-76 / F-77 — each step of a declaration on a page of the room, the parcel named at its head. */
function PagePerte({ colis, onRetour, children }: { colis: ColisEnMain; onRetour: (() => void) | null; children: ReactNode }) {
  const sous = phraseColis(colis) ?? undefined;
  return (
    <View style={{ marginTop: SP.x4, gap: SP.x4 }}>
      {onRetour !== null ? (
        <TeteDePage titre={t('perdu.titre')} sous={sous} onRetour={onRetour} />
      ) : (
        // While Séra is being asked there is no way back: the answer lands on this page.
        <View style={{ gap: SP.x1 }}>
          <Text accessibilityRole="header" style={ty(TY.section, R.ink)}>{t('perdu.titre')}</Text>
          {sous !== undefined && <Meta>{sous}</Meta>}
        </View>
      )}
      <Articles colis={colis} tenues={false} />
      <Numeros colis={colis} />
      {children}
    </View>
  );
}

function Etape({ acte, onActe, onEnvoyer, onFermer }: {
  acte: Acte;
  onActe: (a: Acte) => void;
  onEnvoyer: (colis: ColisEnMain, montants: readonly Montant[], commandId: string) => Promise<void>;
  onFermer: () => void;
}) {
  const { colis } = acte;
  if (acte.etape === 'montants') {
    const lus = colis.commandes.map((orderId) => ({ orderId, amount: montantTape(acte.saisies[orderId] ?? '') }));
    const tousLus = lus.every((m) => m.amount !== null);
    const unFaux = colis.commandes.some((id) => (acte.saisies[id] ?? '').trim() !== '' && montantTape(acte.saisies[id] ?? '') === null);
    return (
      <PagePerte colis={colis} onRetour={onFermer}>
        <Text style={CORPS}>{t(colis.finies !== undefined ? 'perdu.montant_sens_reste' : 'perdu.montant_sens')}</Text>
        {colis.commandes.map((orderId) => (
          <Field
            key={orderId}
            label={t('perdu.montant_article').replace('{ref}', referenceCourte(orderId))}
            value={acte.saisies[orderId] ?? ''}
            chiffres
            onChangeText={(v) => onActe({ ...acte, saisies: { ...acte.saisies, [orderId]: v } })}
          />
        ))}
        {unFaux && <Notice tone="warning">{t('perdu.montant_invalide')}</Notice>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
          <Btn
            label={t('perdu.continuer')}
            icon="check"
            disabled={!tousLus}
            onPress={() => {
              if (!tousLus) return;
              onActe({ etape: 'confirmer', colis, montants: lus.map((m) => ({ orderId: m.orderId, amount: m.amount! })) });
            }}
          />
          <Btn kind="quiet" label={t('perdu.annuler')} onPress={onFermer} />
        </View>
      </PagePerte>
    );
  }

  const lignes = (
    <Panel style={{ gap: SP.x1 }}>
      {acte.montants.map((m) => (
        <Text key={m.orderId} style={CORPS}>
          {t('perdu.ligne_montant').replace('{ref}', referenceCourte(m.orderId)).replace('{montant}', formatF(m.amount))}
        </Text>
      ))}
    </Panel>
  );

  if (acte.etape === 'confirmer') {
    return (
      <PagePerte colis={colis} onRetour={onFermer}>
        {lignes}
        <Notice tone="warning">{t('perdu.final')}</Notice>
        <Text style={CORPS}>{t(colis.finies !== undefined ? 'perdu.suite_reste' : 'perdu.suite')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
          <Btn
            kind="danger"
            label={t('perdu.oui')}
            icon="check"
            // Minted once, here: every send of this declaration carries it.
            onPress={() => { void onEnvoyer(colis, acte.montants, mintCommandId()); }}
          />
          <Btn kind="quiet" label={t('perdu.annuler')} onPress={onFermer} />
        </View>
      </PagePerte>
    );
  }

  if (acte.etape === 'envoi') {
    return (
      <PagePerte colis={colis} onRetour={null}>
        {lignes}
        <View style={{ alignItems: 'flex-start' }}>
          <Btn label={t('perdu.envoi')} icon="check" disabled onPress={() => {}} />
        </View>
      </PagePerte>
    );
  }

  const { reponse } = acte;
  const reessayer = reponse.kind === 'sans_cle' || aRenvoyer(reponse);
  return (
    <PagePerte colis={colis} onRetour={onFermer}>
      {lignes}
      <Notice tone={declare(reponse) ? 'success' : 'warning'} check={declare(reponse)}>{phraseIssue(reponse, colis.finies !== undefined)}</Notice>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SP.x2 }}>
        {reessayer && (
          <Btn
            label={t('perdu.reessayer')}
            icon="retry"
            onPress={() => { void onEnvoyer(colis, acte.montants, acte.commandId); }}
          />
        )}
        {reessayer ? <Btn kind="quiet" label={t('perdu.fermer')} onPress={onFermer} /> : <Btn label={t('perdu.fermer')} icon="check" onPress={onFermer} />}
      </View>
    </PagePerte>
  );
}
