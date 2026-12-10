import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { P } from '../ui/v2/palette';
import { role } from '../ui/v2/styles';
import { t } from '../i18n';
import { Banner, BtnGhost, C07BtnPrimary, Card, Input } from '../v2/components';
import { mintCommandId } from '../offline/commandId';
import {
  RETRAIT_IDLE,
  retraitAnnule,
  retraitDemande,
  retraitSettled,
  retraitStart,
  sweepAnnule,
  sweepAvance,
  sweepDemande,
  sweepFini,
  sweepStart,
  type RetraitUi,
} from '../operations/view';
import {
  clearStoredCleCoursiers,
  readStoredCleCoursiers,
  resolveCoursiersService,
  storeCleCoursiers,
  type CourseRow,
  type CoursierRow,
  type CoursiersServicePort,
} from './service';
import { CoursierAbsent, livresEnAttente } from './coursier-absent';
import { FinDeService, LeviersCartes, useLeviers } from './leviers';
import {
  COURSIERS_IDLE,
  acteDemarre,
  acteRegle,
  avisCode,
  avisCodeKey,
  codePillule,
  coursiersVue,
  etatPillule,
  oublierCode,
  refuserActe,
  retraitDepuisAnswer,
  type CoursesRead,
  type CoursiersRead,
  type CoursiersUi,
  retraitCoursierDemande,
  retraitCoursierAnnule,
  motifRefusRetrait,
} from './view';

// The send-home on a cancelled order's alert is one of this desk's acts, and it
// rides in this file's lazy chunk: code shared by two lazy files is moved by the
// bundler into one the console loads at once.
export { RenvoiAnnulee } from '../alertes/renvoi';

/**
 * SE-LIVE-4e-B+ — the « Coursiers » zone of the founder's console.
 *
 * FOUNDER ORDER (2026-08-06, standing): « i do not want a separate url for
 * that, put in boutik+'s ops console ». I first built this desk in the Séra
 * dispatch console — a local app he has never run — and he asked twice where
 * it was. This is where it belongs. The REGISTRY does not move: this console is
 * a second client of the logistics Worker's key-gated door, exactly as the
 * Fonds zone is a second client of `protection-service`.
 *
 * THE 5-SECOND TEST for its owner: one question answered first — « qui peut
 * entrer dans Séra ? » Each card names a rider and whether they hold a live
 * code; the one primary act is giving one.
 *
 * SAME DISCIPLINE AS EVERY ZONE (CONSOLE-GT-1): kit components and palette
 * tokens only; the pure decisions live in ./view.ts; the impure substance
 * (service, reads, the key) lives here; every state is designed and TRUE.
 */

const TITRE = role({ f: 'BG', w: 800, s: 17 }, P.ink);
const CORPS = role({ f: 'IS', w: 400, s: 13 }, P.sub);
const NOM = role({ f: 'BG', w: 800, s: 15 }, P.ink);
const PETIT = role({ f: 'IS', w: 400, s: 12 }, P.sub);
/** The one-time code: read at arm's length, or down a phone line. */
const CODE = role({ f: 'BG', w: 800, s: 26 }, P.ink);

export function SZoneCoursiers() {
  const [cle, setCle] = useState<string | null>(() => readStoredCleCoursiers());

  // UNSET ⇒ nothing, never a demo registry: a console showing invented riders
  // would send him minting codes for people who do not exist.
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  if (typeof base !== 'string' || base.trim() === '') {
    return (
      <View style={{ marginTop: 16 }}>
        <Banner tone="info">{t('coursiers.pas_relie')}</Banner>
        <Text style={[CORPS, { marginTop: 8 }]}>{t('coursiers.pas_relie_aide')}</Text>
      </View>
    );
  }

  if (cle === null) {
    return <PorteCoursiers onOuverte={(k) => { storeCleCoursiers(k); setCle(k); }} />;
  }
  return (
    <LivreCoursiers
      cle={cle}
      onCleRefusee={() => {
        clearStoredCleCoursiers();
        setCle(null);
      }}
    />
  );
}

/** Its own door — the Séra ops key is the founder's alone, distinct from the
 *  ops key, key C and the fund key. Typed, never bundled. */
function PorteCoursiers({ onOuverte }: { onOuverte: (cle: string) => void }) {
  const [draft, setDraft] = useState('');
  const trimmed = draft.trim();
  return (
    <Card variant="Llg" style={{ marginTop: 16 }}>
      <Text style={TITRE}>{t('coursiers.cle_titre')}</Text>
      <Text style={[CORPS, { marginTop: 6 }]}>{t('coursiers.cle_aide')}</Text>
      <View style={{ marginTop: 16 }}>
        <Input label={t('coursiers.cle_placeholder')} value={draft} onChangeText={setDraft} />
      </View>
      <View style={{ marginTop: 16 }}>
        <C07BtnPrimary
          label={t('coursiers.cle_entrer')}
          icon="check"
          onPress={() => {
            if (trimmed !== '') onOuverte(trimmed);
          }}
        />
      </View>
    </Card>
  );
}

function LivreCoursiers({ cle, onCleRefusee }: { cle: string; onCleRefusee: () => void }) {
  const [read, setRead] = useState<CoursiersRead>({ kind: 'chargement' });
  const [ui, setUi] = useState<CoursiersUi>(COURSIERS_IDLE);
  const [avis, setAvis] = useState<string | null>(null);
  /** Séra's named refusal of the last code act (mint or revoke), said in the banner. */
  const [motifActe, setMotifActe] = useState<string | null>(null);
  const [nouvelId, setNouvelId] = useState('');
  const [nouveauNom, setNouveauNom] = useState('');
  const [nouveauTel, setNouveauTel] = useState('');
  /** Founder choice 12 — the four rescue buttons, read off Séra's board. */
  const leviers = useLeviers(cle, onCleRefusee);

  const charger = useCallback(async (): Promise<void> => {
    const service: CoursiersServicePort | null = resolveCoursiersService(cle);
    if (service === null) {
      setRead({ kind: 'echec' });
      return;
    }
    setRead({ kind: 'chargement' });
    const answer = await service.liste();
    if (answer.kind === 'bad_key') {
      // Cleared on 401, like every other key in this console.
      setRead({ kind: 'cle_refusee' });
      onCleRefusee();
      return;
    }
    setRead(answer.kind === 'ok' ? { kind: 'ok', coursiers: answer.value } : { kind: 'echec' });
  }, [cle, onCleRefusee]);

  useEffect(() => {
    void charger();
  }, [charger]);

  /** One act at a time — and nothing runs while a one-time code is on screen. */
  const lancer = useCallback(
    async (
      acte: 'mint' | `revoke:${string}` | `certify:${string}` | `reveal:${string}` | `retire:${string}`,
      riderId: string,
      appel: (
        s: CoursiersServicePort,
      ) => Promise<{ ok: boolean; code?: string | undefined; revele?: boolean; badKey?: boolean; motif?: string | undefined }>,
    ): Promise<void> => {
      const refus = refuserActe(ui);
      if (refus !== null) {
        setAvis(t(refus));
        return;
      }
      const service = resolveCoursiersService(cle);
      if (service === null) return;
      const started = acteDemarre(ui, acte);
      if (started === null) return;
      setUi(started);
      setAvis(null);
      setMotifActe(null);
      const r = await appel(service);
      if (r.badKey === true) {
        setUi(COURSIERS_IDLE);
        setRead({ kind: 'cle_refusee' });
        onCleRefusee();
        return;
      }
      setMotifActe(!r.ok && r.motif !== undefined ? r.motif : null);
      setUi((prev) =>
        acteRegle(
          prev,
          acte,
          r.ok
            ? {
                ok: true,
                riderId,
                ...(r.code !== undefined ? { code: r.code } : {}),
                ...(r.revele === true ? { revele: true } : {}),
              }
            : { ok: false, ...(r.motif !== undefined ? { motif: r.motif } : {}) },
        ),
      );
      // The roster reflects the server only AFTER the server answered.
      if (r.ok) await charger();
    },
    [ui, cle, charger, onCleRefusee],
  );

  const vue = coursiersVue(read);
  const roster = read.kind === 'ok' ? read.coursiers : [];

  /**
   * THE ONE-TIME CODE IS THE WHOLE SCREEN — not a card on top of a busy one.
   *
   * FOUNDER REPORT (2026-08-08): « after i generate the code the screen becomes
   * confusing. » He was right, and the cause was mine. The code card used to
   * render ABOVE the live roster, whose « Donner un code » is styled exactly as
   * loud as « C'est noté » — two full-width primary greens on one screen — and
   * every one of those buttons was SILENTLY DEAD, because each `onPress` began
   * with an early return on the blocked flag. A guard that protects the code by
   * making buttons LIE is worse than no guard: he taps, nothing happens, nothing
   * explains why, and the one thing that actually matters — write this down, it
   * never comes back — competes for attention with a row of traps.
   *
   * So the desk steps aside. One primary action per screen, ruthlessly: note the
   * code, tap « C'est noté », and the roster returns. Nothing can be mis-tapped
   * because nothing else is offered — the block is now a fact of the LAYOUT,
   * not a rule the buttons pretend to follow. `refuserActe` keeps the same rule
   * in the pure logic (defence in depth, still tested); the UI simply no longer
   * puts the trap on screen.
   */
  if (ui.nouveau !== null) {
    return (
      <View style={{ marginTop: 16 }}>
        <Text style={TITRE}>{t('coursiers.zone')}</Text>
        <Card variant="Llg" style={{ marginTop: 16 }}>
          {/* CODE-REVU: a REREAD code keeps the same whole-screen treatment
              but its own sentence; a fresh mint says he can see it again too
              (CLE-FONDATEUR-1 corrected « il ne s'affiche qu'une fois »). */}
          <Text style={TITRE}>{t(ui.nouveau.revele === true ? 'coursiers.revu_titre' : 'coursiers.nouveau_titre')}</Text>
          <Text style={[PETIT, { marginTop: 4 }]}>{ui.nouveau.riderId}</Text>
          <Text style={[CODE, { marginTop: 10 }]}>{ui.nouveau.code}</Text>
          <Text style={[CORPS, { marginTop: 10 }]}>{t(ui.nouveau.revele === true ? 'coursiers.revu_aide' : 'coursiers.nouveau_aide')}</Text>
          <View style={{ marginTop: 16 }}>
            <C07BtnPrimary
              label={t('coursiers.note')}
              icon="check"
              onPress={() => {
                setUi((prev) => oublierCode(prev));
                setAvis(null);
              }}
            />
          </View>
        </Card>
      </View>
    );
  }

  return (
    <View style={{ marginTop: 16 }}>
      <Text style={TITRE}>{t('coursiers.zone')}</Text>
      <Text style={[CORPS, { marginTop: 6 }]}>{t('coursiers.intro')}</Text>

      {avis !== null ? (
        <View style={{ marginTop: 12 }}>
          <Banner tone="warn">{avis}</Banner>
        </View>
      ) : null}
      {ui.echec !== null && !ui.echec.startsWith('retire:') ? (
        <View style={{ marginTop: 12 }}>
          {/* A failed REREAD names itself (« pas de réponse, réessayez ») —
              the generic sentence would leave the founder guessing whether
              the code itself is gone (CODE-REVU verifier MINOR-5).

              ⚠ AND A FAILED REMOVAL IS NOT HERE AT ALL (verifier MAJOR). It
              speaks on its own card, next to the rider it concerns, in its own
              words. This banner used to fire alongside it: « Ça n'a pas
              marché. Réessayez. » at the top of the screen, over « Ce coursier
              a un colis. Terminez la course avant de le retirer. » at the
              bottom — the loud one telling him to do the exact thing that
              cannot work. One failure, one sentence, where the tap was. */}
          <Banner tone="warn">
            {t(
              ui.echec.startsWith('reveal:')
                ? 'coursiers.voir_echec'
                : motifActe === 'rider_carrying' && (ui.echec === 'mint' || ui.echec.startsWith('revoke:'))
                  ? 'coursiers.code_en_course'
                  : motifActe === 'rider_id_retired' && ui.echec === 'mint'
                    ? 'coursiers.id_retire'
                    : 'coursiers.acte_echoue',
            )}
          </Banner>
        </View>
      ) : null}

      {/* Live rescue work first: a locked code or a parcel waiting for its next passage. */}
      <LeviersCartes l={leviers} />

      {vue !== null && vue.kind !== 'liste' ? (
        <Card variant="Llg" style={{ marginTop: 16 }}>
          <Text style={CORPS}>{t(vue.message)}</Text>
          {vue.kind === 'echec' ? (
            <View style={{ marginTop: 12 }}>
              <BtnGhost label={t('coursiers.reessayer')} onPress={() => void charger()} />
            </View>
          ) : null}
          {vue.kind === 'vide' ? (
            <Text style={[PETIT, { marginTop: 6 }]}>{t('coursiers.vide_aide')}</Text>
          ) : null}
        </Card>
      ) : null}

      {vue !== null && vue.kind === 'liste'
        ? vue.coursiers.map((c) => {
            const pill = codePillule(c);
            const etat = etatPillule(c);
            /**
             * ONE PRIMARY PER CARD, IN PROCESS ORDER (founder reports
             * 2026-08-08): « when I tap donner un code and got the code it
             * comes back again donner un code » — a full-green « Donner un
             * code » over a rider whose code is already ACTIVE reads as « it
             * did not work », and tapping it destroys the live code. And his
             * rider could never take a course because certification had NO
             * button anywhere. So: not-certified → « Certifier » is the one
             * primary; certified without a code → « Donner un code »; a live
             * code → both code acts whisper, and the loud slot stays empty.
             */
            const mint = (): void => {
              // No silent early return: `lancer` refuses an act while one is
              // in flight and SAYS SO (« un seul geste à la fois »).
              void lancer('mint', c.riderId, async (s) => {
                const a = await s.donnerCode(c.riderId);
                return {
                  ok: a.kind === 'ok',
                  code: a.kind === 'ok' ? a.value : undefined,
                  badKey: a.kind === 'bad_key',
                  ...(a.kind === 'refused' ? { motif: a.reason } : {}),
                };
              });
            };
            return (
              <Card key={c.riderId} variant="Llg" style={{ marginTop: 12 }}>
                <Text style={NOM}>{c.displayName}</Text>
                <Text style={[PETIT, { marginTop: 2 }]}>{c.riderId}</Text>
                <View style={{ marginTop: 8 }}>
                  <Banner tone={pill.ton === 'ok' ? 'success' : 'info'}>
                    {c.mintedAt !== undefined
                      ? `${t(pill.label)} · ${t('coursiers.depuis')} ${c.mintedAt.slice(0, 10)}`
                      : t(pill.label)}
                  </Banner>
                </View>
                <View style={{ marginTop: 8 }}>
                  <Banner tone={etat.ton === 'ok' ? 'success' : 'info'}>{t(etat.label)}</Banner>
                </View>
                <FinDeService l={leviers} riderId={c.riderId} />
                {!c.certified ? (
                  <View style={{ marginTop: 12 }}>
                    <C07BtnPrimary
                      label={t('coursiers.certifier')}
                      icon="check"
                      onPress={() => {
                        void lancer(`certify:${c.riderId}`, c.riderId, async (s) => {
                          const a = await s.certifier(c.riderId);
                          return { ok: a.kind === 'ok', badKey: a.kind === 'bad_key' };
                        });
                      }}
                    />
                  </View>
                ) : null}
                {c.hasCode ? (
                  <>
                    {/* CODE-REVU (founder 2026-08-09): tap and SEE AGAIN the
                        code already given. Only codes minted after the ruling
                        can answer; older ones say so in one honest line. */}
                    {c.revelable ? (
                      <View style={{ marginTop: 10 }}>
                        <BtnGhost
                          label={t('coursiers.voir')}
                          onPress={() => {
                            void lancer(`reveal:${c.riderId}`, c.riderId, async (s) => {
                              const a = await s.voirCode(c.riderId);
                              if (a.kind === 'refused' && a.reason === 'code_anterieur') {
                                // Stale list: the roster refresh below hides
                                // the button; the sentence says why.
                                setAvis(t('coursiers.code_anterieur'));
                                return { ok: true, badKey: false };
                              }
                              return {
                                ok: a.kind === 'ok',
                                code: a.kind === 'ok' ? a.value : undefined,
                                revele: true,
                                badKey: a.kind === 'bad_key',
                              };
                            });
                          }}
                        />
                      </View>
                    ) : (
                      <Text style={[PETIT, { marginTop: 10 }]}>{t('coursiers.code_anterieur')}</Text>
                    )}
                    <Text style={[PETIT, { marginTop: 10 }]}>{t('coursiers.remplace_note')}</Text>
                    <View style={{ marginTop: 8 }}>
                      <BtnGhost label={t('coursiers.donner_nouveau')} onPress={mint} />
                    </View>
                  </>
                ) : (
                  <View style={{ marginTop: 12 }}>
                    {c.certified ? (
                      <C07BtnPrimary label={t('coursiers.donner')} icon="check" onPress={mint} />
                    ) : (
                      <BtnGhost label={t('coursiers.donner')} onPress={mint} />
                    )}
                  </View>
                )}
                {c.hasCode ? (
                  <View style={{ marginTop: 8 }}>
                    <BtnGhost
                      label={t('coursiers.retirer')}
                      onPress={() => {
                        void lancer(`revoke:${c.riderId}`, c.riderId, async (s) => {
                          const a = await s.retirerCode(c.riderId);
                          return { ok: a.kind === 'ok', badKey: a.kind === 'bad_key', ...(a.kind === 'refused' ? { motif: a.reason } : {}) };
                        });
                      }}
                    />
                  </View>
                ) : null}

                {/* ⚠ RETIRER LE COURSIER — off the roster, not just locked out
                    Founder, 2026-08-12. The SECOND destructive act on this row and
                    the heavier one: « Retirer le code » above keeps the rider and
                    kills their key; this erases the row and the key with it. Same
                    two-tap grammar as the Commandes retire, deliberately — a
                    destructive control is the last place to grow a second dialect.
                    The refusal is NAMED on screen: a rider carrying a parcel is
                    told to end the course, never just « ça n'a pas marché ». */}
                {ui.busy === `retire:${c.riderId}` ? (
                  /* IN FLIGHT, SAID OUT LOUD — same as the course retire below.
                     The armed question is gone by now (`acteDemarre`), so there
                     is no « Oui, le retirer » left to tap into silence. */
                  <Text style={[PETIT, { marginTop: 8 }]}>{t('coursiers.retrait_encours')}</Text>
                ) : ui.demandeRetrait === c.riderId ? (
                  <View style={{ marginTop: 8, gap: 8 }}>
                    <Text style={CORPS}>{t('coursiers.retrait_question')}</Text>
                    {/* ⚠ THE CUSTODY BOUND, ASKED BEFORE THE TAP — not assumed
                        by the server, which cannot see it. Séra's board is not
                        custody truth (SE-I04): clear the board and a rider on
                        the road with a sealed parcel becomes invisible to the
                        « il a un colis » refusal. So the question is put to the
                        one person who knows, in words, at the moment of the
                        decision — and « Oui, le retirer » IS the answer. */}
                    <Banner tone="warn">{t('coursiers.retrait_question_colis')}</Banner>
                    <BtnGhost
                      label={t('coursiers.retrait_oui')}
                      onPress={() => {
                        void lancer(`retire:${c.riderId}`, c.riderId, async (s) => {
                          const a = await s.retirerCoursier(c.riderId);
                          return {
                            ok: a.kind === 'ok',
                            badKey: a.kind === 'bad_key',
                            ...(a.kind === 'refused' ? { motif: a.reason } : {}),
                          };
                        });
                      }}
                    />
                    <BtnGhost
                      label={t('coursiers.retrait_annuler')}
                      onPress={() => setUi(retraitCoursierAnnule(ui))}
                    />
                  </View>
                ) : (
                  <View style={{ marginTop: 8 }}>
                    <BtnGhost
                      label={t('coursiers.retrait_bouton')}
                      onPress={() => {
                        const asked = retraitCoursierDemande(ui, c.riderId);
                        if (asked === null) {
                          const refus = refuserActe(ui);
                          if (refus !== null) setAvis(t(refus));
                          return void 0;
                        }
                        setUi(asked);
                      }}
                    />
                  </View>
                )}
                {ui.echec === `retire:${c.riderId}` ? (
                  <Text style={[PETIT, { marginTop: 6 }]}>
                    {t(motifRefusRetrait(ui.motifRetrait ?? ''))}
                  </Text>
                ) : null}
              </Card>
            );
          })
        : null}

      {/* ── Founder choice 10 — « ne porte jamais pour ce fournisseur » ── */}
      <NePorteJamaisPli cle={cle} coursiers={roster} onCleRefusee={onCleRefusee} />

      {/* ── PURGE-ESSAI-COURSES — le tableau Séra, et de quoi le vider ──── */}
      <CoursesDuTableau cle={cle} onCleRefusee={onCleRefusee} />

      {/* ── inscrire ────────────────────────────────────────────────────── */}
      <Card variant="Llg" style={{ marginTop: 16 }}>
        <Text style={TITRE}>{t('coursiers.inscrire_titre')}</Text>
        <View style={{ marginTop: 12 }}>
          <Input label={t('coursiers.champ_id')} value={nouvelId} onChangeText={setNouvelId} />
        </View>
        <View style={{ marginTop: 12 }}>
          <Input label={t('coursiers.champ_nom')} value={nouveauNom} onChangeText={setNouveauNom} />
        </View>
        <View style={{ marginTop: 12 }}>
          <Input label={t('coursiers.champ_tel')} value={nouveauTel} onChangeText={setNouveauTel} />
        </View>
        {/* The warning follows what he types, BEFORE the tap — « this rider
            already has a code and the new one kills it now » is a fact he needs
            first, not a refusal afterwards. */}
        {nouvelId.trim() !== '' ? (
          <Text style={[CORPS, { marginTop: 10 }]}>{t(avisCodeKey(avisCode(roster, nouvelId)))}</Text>
        ) : null}
        <View style={{ marginTop: 16 }}>
          <C07BtnPrimary
            label={t('coursiers.inscrire')}
            icon="check"
            onPress={() => {
              const riderId = nouvelId.trim();
              const displayName = nouveauNom.trim();
              const phoneAlias = nouveauTel.trim();
              if (riderId === '' || displayName === '' || phoneAlias === '') return;
              void lancer('mint', riderId, async (s) => {
                const reg = await s.inscrire({ riderId, displayName, phoneAlias });
                if (reg.kind === 'bad_key') return { ok: false, badKey: true };
                if (reg.kind === 'unreachable') return { ok: false };
                // An id a removed rider used is never given again: no code, and he chooses another.
                if (reg.kind === 'refused' && reg.reason === 'rider_id_retired') return { ok: false, motif: reg.reason };
                // `already_registered` is not a failure to mint — fall through
                // and give the existing rider a code, which is what he came for.
                const a = await s.donnerCode(riderId);
                // Cleared ONLY on a code that actually came back: a form still
                // holding the name he just registered reads as « it did not
                // work » and invites a second submit — which would destroy the
                // code he is holding. A failure keeps what he typed.
                if (a.kind === 'ok') {
                  setNouvelId('');
                  setNouveauNom('');
                  setNouveauTel('');
                }
                return {
                  ok: a.kind === 'ok',
                  code: a.kind === 'ok' ? a.value : undefined,
                  badKey: a.kind === 'bad_key',
                  ...(a.kind === 'refused' ? { motif: a.reason } : {}),
                };
              });
            }}
          />
        </View>
      </Card>

      {/* F-70 — the Séra key, removable from this device where it was typed. */}
      <Text style={[TITRE, { marginTop: 32 }]}>{t('coursiers.cle_titre')}</Text>
      <Text style={[CORPS, { marginTop: 6 }]}>{t('coursiers.cle_aide')}</Text>
      <View style={{ marginTop: 10, alignItems: 'flex-start' }}>
        <BtnGhost label={t('console.oublier_cle')} onPress={onCleRefusee} />
      </View>
    </View>
  );
}

/** Founder choice 10 — the section and its reads load when he opens it, never with the desk. */
const sectionExclusions = (): Promise<typeof import('./exclusions')> => import('./exclusions');

function NePorteJamaisPli({ cle, coursiers, onCleRefusee }: {
  cle: string;
  coursiers: readonly CoursierRow[];
  onCleRefusee: () => void;
}) {
  const [section, setSection] = useState<Awaited<ReturnType<typeof sectionExclusions>> | 'chargement' | 'echec' | null>(null);
  const basculer = (): void => {
    if (section !== null && section !== 'echec') {
      setSection(null);
      return;
    }
    setSection('chargement');
    void sectionExclusions().then(setSection, () => setSection('echec'));
  };
  return (
    <Card variant="Llg" style={{ marginTop: 16 }}>
      <Pressable onPress={basculer} accessibilityRole="button">
        <Text style={TITRE}>{t('coursiers.exclu_titre')}</Text>
      </Pressable>
      <Text style={[CORPS, { marginTop: 6 }]}>{t('coursiers.exclu_sens')}</Text>
      {section === 'chargement' ? (
        <Text style={[CORPS, { marginTop: 12 }]}>{t('coursiers.chargement')}</Text>
      ) : section === 'echec' ? (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Text style={CORPS}>{t('coursiers.acte_echoue')}</Text>
          <BtnGhost label={t('coursiers.reessayer')} onPress={basculer} />
        </View>
      ) : section !== null ? (
        <section.NePorteJamais cle={cle} coursiers={coursiers} onCleRefusee={onCleRefusee} />
      ) : null}
    </Card>
  );
}

/**
 * ═══ PURGE-ESSAI-COURSES — the Séra board, and how he empties it ═══
 *
 * Founder ruling (2026-08-10): « Board yes, custody no » — the test courses
 * leave the dispatch board; the custody ledger stays (append-only proof, on
 * no console). The retire door lives in `logistics-service`; this desk is a
 * second client of the SAME key-gated door it already opens for the roster.
 *
 * WHY IT IS HERE AND NOT IN SÉRA'S OWN CONSOLE: that console has no deploy
 * workflow — built and browser-tested in CI, published nowhere — so a button
 * there had no screen to appear on. He chose this desk. No authority moves:
 * logistics remains the only book that owns a course.
 *
 * ITS OWN READ, DELIBERATELY: the roster read beside it must not be delayed,
 * blanked or failed by a board that is slow. Each desk answers for itself.
 */
function CoursesDuTableau({ cle, onCleRefusee }: { cle: string; onCleRefusee: () => void }) {
  const [read, setRead] = useState<CoursesRead>({ kind: 'chargement' });
  const [ui, setUi] = useState<RetraitUi>(RETRAIT_IDLE);
  /** AUDIT-B+2 F-64 — the row whose one-article retire Séra refused
   *  `colis_en_course`: named under it until the next act. */
  const [enMains, setEnMains] = useState<string | null>(null);
  /** RETOUR-NOMMÉ-1 — the row whose retire Séra kept because the buyer paid
   *  (`commande_payee_en_cours`): said under it until the next act. */
  const [payee, setPayee] = useState<string | null>(null);
  /** The take-back of that row: the question asked (and kept while the call is
   *  out), his « he has it » (`gardee`), or how Séra answered. */
  const [reprise, setReprise] = useState<{ orderId: string; etape: 'question' | 'gardee' | 'verifie' | 'chez_lui' | 'echec' | 'rien' } | null>(null);
  const [repriseBusy, setRepriseBusy] = useState(false);
  /** How Séra answered the take-back, said on the card once the row has left
   *  the board: the course taken back, or a course that had already changed. */
  const [avisCarte, setAvisCarte] = useState<string | null>(null);
  /** The orders the last sweep left on the board because their buyer paid. */
  const [gardees, setGardees] = useState<readonly string[]>([]);
  /** « Le coursier ne revient pas » after Séra's yes: the orders whose book half
   *  this device still owes, read again with every board read. */
  const [livres, setLivres] = useState<readonly string[]>(() => livresEnAttente());

  const charger = useCallback(async (): Promise<void> => {
    setLivres(livresEnAttente());
    const service = resolveCoursiersService(cle);
    if (service === null) {
      setRead({ kind: 'echec' });
      return;
    }
    const answer = await service.courses();
    if (answer.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    setRead(answer.kind === 'ok' ? { kind: 'ok', courses: answer.value } : { kind: 'echec' });
  }, [cle, onCleRefusee]);

  useEffect(() => {
    void charger();
  }, [charger]);

  /** ONE named call, then the BOARD is asked again — never this screen's hope
   *  that a row is gone. A package a rider carries leaves only whole
   *  (`colisEntier`, COLIS-2); one article of it is refused by name. */
  const retirer = async (orderId: string, colisEntier: boolean): Promise<'ok' | 'bad_key' | 'echec' | 'colis_en_course' | 'payee'> => {
    const service = resolveCoursiersService(cle);
    if (service === null) return 'echec';
    setEnMains(null);
    setPayee(null);
    setReprise(null);
    setAvisCarte(null);
    const answer = await service.retirerCourse(orderId, mintCommandId(), colisEntier);
    if (answer.kind === 'refused' && answer.reason === 'colis_en_course') {
      setUi(RETRAIT_IDLE);
      setEnMains(orderId);
      return 'colis_en_course';
    }
    // RETOUR-NOMMÉ-1 — the buyer paid and the road has not ended: Séra keeps
    // the course and wrote nothing. Not a failed retire; the caller says it.
    if (answer.kind === 'refused' && answer.reason === 'commande_payee_en_cours') {
      setUi(RETRAIT_IDLE);
      return 'payee';
    }
    const settled = retraitSettled(orderId, retraitDepuisAnswer(answer));
    setUi(settled.ui);
    if (settled.then === 'refresh') return 'ok';
    return settled.then === 'bad_key' ? 'bad_key' : 'echec';
  };

  /** RETOUR-NOMMÉ-1 — Séra's take-back of ONE course, reached only through
   *  « Non, reprendre la course »: his answer to the custody question is what
   *  the port sends. Then the BOARD is asked again. `articles`: every order
   *  the course carries, named when it comes back. */
  const reprendre = async (orderId: string, assignmentId: string, articles: readonly string[]): Promise<void> => {
    const service = resolveCoursiersService(cle);
    if (service === null || repriseBusy) return;
    setRepriseBusy(true);
    const answer = await service.reprendreCourse(assignmentId, mintCommandId());
    setRepriseBusy(false);
    if (answer.kind === 'bad_key') {
      onCleRefusee();
      return;
    }
    const changee = answer.kind === 'refused' && (answer.reason === 'not_active' || answer.reason === 'unknown_assignment');
    if (answer.kind === 'ok' || changee) {
      // Taken back, or no longer Séra's to take back: either way the row's
      // question is over and the board read below shows where it is now.
      setPayee(null);
      setReprise(null);
      setAvisCarte(changee ? t('coursiers.course_reprise_changee') : t('coursiers.course_reprise').replace('{id}', articles.join(' · ')));
    } else {
      // Séra's record says the rider already has the parcel (`custody_begun`): the
      // course stays with him whatever was answered, so no retry is offered.
      const raison = answer.kind === 'refused' ? answer.reason : null;
      setReprise({ orderId, etape: raison === 'pickup_verified_not_sealed' ? 'verifie' : raison === 'custody_begun' ? 'chez_lui' : 'echec' });
    }
    if (answer.kind !== 'unreachable') void charger();
  };

  /** Each owed book half, named by its act and its order, with the act's own
   *  retry: his book alone, never Séra again. Shown whatever the board read
   *  gave, since his book does not need Séra to answer. */
  const enAttente = livres.map((orderId) => {
    const fini = (avis: string) => {
      setPayee((p) => (p === orderId ? null : p));
      setReprise((r) => (r?.orderId === orderId ? null : r));
      setAvisCarte(avis);
      void charger();
    };
    return (
      <View key={`livre-${orderId}`} style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: P.divider, paddingTop: 12, gap: 8 }}>
        <Text style={CORPS}>{t('coursiers.absent_bouton')}</Text>
        <Text style={CORPS} numberOfLines={1}>{orderId}</Text>
        <CoursierAbsent
          cle={cle}
          orderId={orderId}
          onFait={() => fini(t('coursiers.absent_fait'))}
          onRien={() => void charger()}
          onChangee={() => fini(t('coursiers.course_reprise_changee'))}
          onCleRefusee={onCleRefusee}
        />
      </View>
    );
  });

  if (read.kind === 'chargement') {
    return (
      <Card variant="Llg" style={{ marginTop: 16 }}>
        <Text style={TITRE}>{t('coursiers.courses_titre')}</Text>
        <Text style={[CORPS, { marginTop: 8 }]}>{t('coursiers.courses_chargement')}</Text>
      </Card>
    );
  }
  if (read.kind === 'echec') {
    return (
      <Card variant="Llg" style={{ marginTop: 16 }}>
        <Text style={TITRE}>{t('coursiers.courses_titre')}</Text>
        <Text style={[CORPS, { marginTop: 8 }]}>{t('coursiers.courses_echec')}</Text>
        <View style={{ marginTop: 10 }}>
          <BtnGhost label={t('coursiers.reessayer')} onPress={() => { void charger(); }} />
        </View>
        {enAttente}
      </Card>
    );
  }

  const sweep = ui.sweep;
  /** One question at a time: the row whose custody question is open, or whose
   *  take-back is out. Its retire lever and the sweep wait for it. */
  const ouverte = reprise?.etape === 'question' ? reprise.orderId : null;
  const enMainsEntier = (c: CourseRow): boolean => c.confiee && c.colis !== undefined;
  const confiees = read.courses.filter((c) => c.confiee).length;
  return (
    <Card variant="Llg" style={{ marginTop: 16 }}>
      <Text style={TITRE}>{t('coursiers.courses_titre')}</Text>
      {avisCarte !== null ? <Text style={[CORPS, { marginTop: 8 }]}>{avisCarte}</Text> : null}
      {enAttente}
      {read.courses.length === 0 ? (
        <Text style={[CORPS, { marginTop: 8 }]}>{t('coursiers.courses_vide')}</Text>
      ) : (
        <>
          {read.courses.map((c) => (
            <View key={c.orderId} style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: P.divider, paddingTop: 12 }}>
              <Text style={[CORPS, { marginTop: 0 }]} numberOfLines={1}>{c.orderId}</Text>
              <Text style={[PETIT, { marginTop: 2 }]}>
                {c.confiee
                  ? t('coursiers.course_confiee').replace('{n}', c.coursier ?? '')
                  : t('coursiers.course_attente')}
              </Text>
              {c.controle !== undefined ? (
                <Text style={[PETIT, { marginTop: 2 }]}>
                  {t('coursiers.controle_ligne')
                    .replace('{libelle}', t('coursiers.controle_ramassage'))
                    .replace('{ref}', c.orderId)
                    .replace('{n}', String(c.controle.dwellSec))
                    .replace('{cible}', t(c.controle.withinTarget ? 'coursiers.controle_dans_cible' : 'coursiers.controle_hors_cible'))}
                </Text>
              ) : null}
              {ui.busy === c.orderId ? (
                <Text style={[PETIT, { marginTop: 8 }]}>{t('coursiers.course_encours')}</Text>
              ) : ui.demande === c.orderId ? (
                <View style={{ marginTop: 8, gap: 8 }}>
                  {enMainsEntier(c) && c.colis !== undefined ? (
                    <>
                      <Text style={CORPS}>
                        {t('coursiers.course_question_colis').replace('{n}', String(c.colis.length))}
                      </Text>
                      <Text style={PETIT}>
                        {t('coursiers.course_colis_articles').replace('{ids}', c.colis.join(' · '))}
                      </Text>
                    </>
                  ) : (
                    <Text style={CORPS}>{t('coursiers.course_question')}</Text>
                  )}
                  {/* COLIS-2 — one article of a waiting package leaves alone;
                      the board files the course under this one, so the others
                      go back to be composed again. */}
                  {!c.confiee && c.colis !== undefined ? (
                    <Text style={PETIT}>
                      {t('coursiers.course_colis_attente').replace('{n}', String(c.colis.length))}
                    </Text>
                  ) : null}
                  {/* A CARRIED COURSE IS THE DANGEROUS ONE — say it here, at
                      the moment of the decision (AUDIT-B+2 F-65: what Séra
                      actually does, the same sentence everywhere). */}
                  {c.confiee ? (
                    <Banner tone="warn">{t('coursiers.course_garde')}</Banner>
                  ) : null}
                  <BtnGhost
                    label={t('coursiers.course_oui')}
                    onPress={() => {
                      const started = retraitStart(ui, c.orderId);
                      if (started === null) return void 0;
                      setUi(started);
                      void retirer(c.orderId, enMainsEntier(c)).then((r) => {
                        if (r === 'bad_key') onCleRefusee();
                        else if (r === 'ok' || r === 'colis_en_course') void charger();
                        // RETOUR-NOMMÉ-1 — kept by Séra because the buyer paid:
                        // said under the row, and the board asked again.
                        else if (r === 'payee') {
                          setPayee(c.orderId);
                          void charger();
                        }
                      });
                    }}
                  />
                  <BtnGhost label={t('coursiers.course_annuler')} onPress={() => setUi(retraitAnnule(ui))} />
                </View>
              ) : ouverte === c.orderId ? null : (
                <View style={{ marginTop: 8 }}>
                  <BtnGhost
                    label={t(enMainsEntier(c) ? 'coursiers.course_retirer_colis' : 'coursiers.course_retirer')}
                    onPress={() => {
                      const asked = retraitDemande(ui, c.orderId);
                      if (asked === null) return void 0;
                      if (!repriseBusy) setReprise(null);
                      setUi(asked);
                    }}
                  />
                </View>
              )}
              {ui.echec === c.orderId ? (
                <Text style={[PETIT, { marginTop: 6 }]}>{t('coursiers.course_echec')}</Text>
              ) : enMains === c.orderId ? (
                <Text style={[PETIT, { marginTop: 6 }]}>{t('coursiers.course_colis_en_mains')}</Text>
              ) : payee === c.orderId ? (
                <View style={{ marginTop: 6, gap: 8 }}>
                  <Text style={PETIT}>{t('coursiers.course_payee')}</Text>
                  {/* « Reprendre » only while Séra's board still shows the
                      stall stop ahead: nobody holds the parcel yet. After
                      « Oui, il l'a pris » the course stays with its rider.
                      Séra's refusal because he already has it is said here
                      even once the board read again drops the stall stop. */}
                  {reprise?.orderId === c.orderId && reprise.etape === 'chez_lui' ? (
                    <Text style={PETIT}>{t('coursiers.course_reprise_chez_lui')}</Text>
                  ) : c.reprendre === undefined || (reprise?.orderId === c.orderId && reprise.etape === 'gardee') ? null : reprise?.orderId === c.orderId && reprise.etape === 'verifie' ? (
                    // Its book half owed: offered once, above the list, never twice.
                    livres.includes(c.orderId) ? null : (
                      <>
                        <Text style={PETIT}>{t('coursiers.course_reprise_verifie')}</Text>
                        <CoursierAbsent
                          cle={cle}
                          orderId={c.orderId}
                          onFait={() => {
                            setPayee(null);
                            setReprise(null);
                            setAvisCarte(t('coursiers.absent_fait'));
                            void charger();
                          }}
                          onRien={() => setReprise({ orderId: c.orderId, etape: 'rien' })}
                          onChangee={() => {
                            setPayee(null);
                            setReprise(null);
                            setAvisCarte(t('coursiers.course_reprise_changee'));
                            void charger();
                          }}
                          onCleRefusee={onCleRefusee}
                        />
                      </>
                    )
                  ) : ouverte === c.orderId ? (
                    <>
                      {c.colis !== undefined ? (
                        <Text style={PETIT}>{t('coursiers.course_colis_articles').replace('{ids}', c.colis.join(' · '))}</Text>
                      ) : null}
                      <Text style={CORPS}>{t('coursiers.course_reprendre_question')}</Text>
                      {repriseBusy ? (
                        <Text style={PETIT}>{t('coursiers.course_reprise_encours')}</Text>
                      ) : (
                        <>
                          <BtnGhost
                            label={t('coursiers.course_reprendre_non')}
                            onPress={() => {
                              if (c.reprendre !== undefined) void reprendre(c.orderId, c.reprendre, c.colis ?? [c.orderId]);
                            }}
                          />
                          <BtnGhost
                            label={t('coursiers.course_reprendre_oui')}
                            onPress={() => setReprise({ orderId: c.orderId, etape: 'gardee' })}
                          />
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {reprise?.orderId === c.orderId && reprise.etape === 'echec' ? (
                        <Text style={PETIT}>{t('coursiers.course_reprise_echec')}</Text>
                      ) : reprise?.orderId === c.orderId && reprise.etape === 'rien' ? (
                        <Text style={PETIT}>{t('coursiers.absent_rien')}</Text>
                      ) : (
                        <Text style={PETIT}>{t('coursiers.course_payee_reprendre')}</Text>
                      )}
                      <BtnGhost
                        label={t('coursiers.course_reprendre')}
                        onPress={() => setReprise({ orderId: c.orderId, etape: 'question' })}
                      />
                    </>
                  )}
                </View>
              ) : null}
            </View>
          ))}

          {/* The sweep, under the list: one question for the set, the ids it
              named carried inside it, one call per course. */}
          <View style={{ marginTop: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: P.divider, gap: 8 }}>
            {sweep.kind === 'encours' ? (
              <Text style={PETIT}>
                {t('coursiers.courses_balayage_encours')
                  .replace('{n}', String(sweep.faits))
                  .replace('{t}', String(sweep.total))}
              </Text>
            ) : sweep.kind === 'demande' ? (
              <>
                <Text style={CORPS}>
                  {t('coursiers.courses_balayage_question').replace('{n}', String(sweep.orderIds.length))}
                </Text>
                {/* AUDIT-B+2 F-65 — the sweep retired carried courses without a
                    word; it now says how many, and what that does. */}
                {confiees > 0 ? (
                  <>
                    <Text style={CORPS}>
                      {confiees === 1
                        ? t('coursiers.courses_balayage_une_confiee')
                        : t('coursiers.courses_balayage_confiees').replace('{c}', String(confiees))}
                    </Text>
                    <Banner tone="warn">{t('coursiers.course_garde')}</Banner>
                  </>
                ) : null}
                {/* Slice 10 verifier — a waiting package leaves by its first
                    article alone (COLIS-2); its mates go back to « Prêt à
                    livrer », as the single retire already says. */}
                {read.courses.some((c) => !c.confiee && c.colis !== undefined) ? (
                  <Text style={CORPS}>{t('coursiers.courses_balayage_colis')}</Text>
                ) : null}
                <BtnGhost
                  label={t('coursiers.courses_balayage_oui')}
                  onPress={() => {
                    if (ouverte !== null) return void 0;
                    const started = sweepStart(ui);
                    if (started === null) return void 0;
                    setUi(started.ui);
                    setGardees([]);
                    void (async () => {
                      let vivant = started.ui;
                      let faits = 0;
                      let echecs = 0;
                      const restees: string[] = [];
                      let cleRefusee = false;
                      for (const orderId of started.orderIds) {
                        // A bag a rider carries is ONE call for the whole bag —
                        // one article of it would be refused every time.
                        const ligne = read.courses.find((c) => c.orderId === orderId);
                        const r = await retirer(orderId, ligne !== undefined && enMainsEntier(ligne));
                        if (r === 'ok') faits += 1;
                        // RETOUR-NOMMÉ-1 — kept by Séra because the buyer
                        // paid: neither retired nor failed, named at the end.
                        else if (r === 'payee') restees.push(orderId);
                        else {
                          echecs += 1;
                          if (r === 'bad_key') cleRefusee = true;
                        }
                        vivant = sweepAvance(vivant);
                        setUi(vivant);
                        if (cleRefusee) break;
                      }
                      setUi(sweepFini(vivant, faits, echecs));
                      setGardees(restees);
                      if (cleRefusee) onCleRefusee();
                      else void charger();
                    })();
                  }}
                />
                <BtnGhost label={t('coursiers.course_annuler')} onPress={() => setUi(sweepAnnule(ui))} />
              </>
            ) : sweep.kind === 'fini' ? (
              <>
                <Text style={PETIT}>
                  {sweep.echecs === 0
                    ? t('coursiers.courses_balayage_fini').replace('{n}', String(sweep.faits))
                    : t('coursiers.courses_balayage_reste')
                        .replace('{n}', String(sweep.faits))
                        .replace('{e}', String(sweep.echecs))}
                </Text>
                {gardees.length > 0 ? (
                  <Text style={PETIT}>{t('coursiers.courses_balayage_payees').replace('{ids}', gardees.join(' · '))}</Text>
                ) : null}
              </>
            ) : (
              <BtnGhost
                label={t('coursiers.courses_balayage')}
                onPress={() => {
                  if (ouverte !== null) return void 0;
                  const asked = sweepDemande(ui, read.courses.map((c) => c.orderId));
                  if (asked === null) return void 0;
                  setUi(asked);
                }}
              />
            )}
          </View>
        </>
      )}
    </Card>
  );
}
