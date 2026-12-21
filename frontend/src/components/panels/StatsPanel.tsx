import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import { accorder, editionOfficielle, useEdition, useThemeOfficiel } from '../../editions';
import { getTeamStats } from '../../services/gameService';
import { teamAPI, paymentAPI, userAPI } from '../../services/api';
import PendingRequests from '../user/PendingRequests';
import { equipesProches } from '../../utils/ressemblanceEquipe';
import { getErrorMessage } from '../../utils/errorMessages';
import { estDejaEnEquipe, useRelectureAdhesion, useResynchroEquipe } from '../../utils/resynchroEquipe';
import { TeamListItem } from '../../types';
import { BoutonReglesDuJeu, useReglesDuJeu } from '../ReglesDuJeu';
import { BoutonTelechargerTout, TelechargementTout } from '../TelechargerTout';
import './StatsPanel.css';

/** Au-delà, on renonce à chercher les équipes proches et on crée. */
const DELAI_LISTE_EQUIPES_MS = 5000;

interface StatsPanelProps {
  isCompact: boolean;
  hideStats?: boolean; // Hide stats tab when game hasn't started
  /** Retour de Stripe réussi, paiement pas encore confirmé par le serveur :
      pas de bouton « Payer maintenant », qui inviterait à payer deux fois. */
  paiementRecu?: boolean;
  /** « Tout télécharger (PDF) » : fourni pour une équipe payée seulement. */
  telechargement?: TelechargementTout;
}

/**
 * Copie un texte dans le presse-papiers. L'API asynchrone n'existe que sur une
 * origine sûre (https, localhost) : ailleurs, ou si le navigateur la refuse,
 * on retombe sur l'ancienne commande « copy » d'une zone de texte invisible.
 */
async function copierTexte(texte: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texte);
      return true;
    }
  } catch {
    // On tente le repli ci-dessous.
  }
  try {
    const zone = document.createElement('textarea');
    zone.value = texte;
    zone.setAttribute('readonly', '');
    zone.style.position = 'fixed';
    zone.style.top = '0';
    zone.style.opacity = '0';
    document.body.appendChild(zone);
    zone.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(zone);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Les règles du jeu et l'invitation au serveur Discord de l'édition, sous le
 * thème officiel seulement : les règles comme le serveur (salons,
 * vocabulaire) dévoilent le thème. Le téléchargement de tous les PDF, lui,
 * est là pour toute équipe payée, sous les deux habillages : sous le neutre,
 * il est seul dans la rangée.
 */
const ActionsTableau: React.FC<{
  retourFocus: React.RefObject<HTMLElement | null>;
  telechargement?: TelechargementTout;
}> = ({ retourFocus, telechargement }) => {
  const officiel = useThemeOfficiel();
  const lienDiscord = officiel ? editionOfficielle.lienDiscord : undefined;
  // Sous l'habillage neutre, ni règles ni lien : rien à afficher, pas même
  // la rangée et sa marge.
  const regles = useReglesDuJeu();
  if (!regles && !lienDiscord && !telechargement) return null;
  return (
    <div className="tableau-actions" data-testid="tableau-actions">
      <BoutonReglesDuJeu retourFocus={retourFocus} />
      {lienDiscord && (
        <a
          className="tableau-discord"
          data-testid="lien-discord"
          href={lienDiscord}
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
               strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
          </svg>
          Rejoindre le foyer sur Discord
          <span className="visually-hidden"> (nouvel onglet)</span>
        </a>
      )}
      {telechargement && <BoutonTelechargerTout telechargement={telechargement} />}
    </div>
  );
};

const StatsPanel: React.FC<StatsPanelProps> = ({ isCompact, hideStats = false, paiementRecu = false, telechargement }) => {
  const { user, logout, refreshUser } = useAuth();
  const v = useEdition().vocabulaire;
  const queryClient = useQueryClient();
  const [teamName, setTeamName] = useState('');
  const [createError, setCreateError] = useState('');
  const [teamSearchQuery, setTeamSearchQuery] = useState('');
  // Détrompeur : équipes au nom proche de celui qu'on s'apprête à créer.
  const [suggestion, setSuggestion] = useState<{ nom: string; equipes: TeamListItem[] } | null>(null);
  const [verificationNom, setVerificationNom] = useState(false);
  const [erreurAdhesion, setErreurAdhesion] = useState('');
  // Le serveur a répondu « déjà dans une équipe » : la page était en retard.
  const [avisDejaEnEquipe, setAvisDejaEnEquipe] = useState(false);
  const resynchroniser = useResynchroEquipe();
  const champNomRef = useRef<HTMLInputElement>(null);
  const titreSuggestionRef = useRef<HTMLParagraphElement>(null);
  // Retour du bouton « Copier le lien » : réussite, ou échec (on sélectionne
  // alors l'adresse pour une copie à la main).
  const [copie, setCopie] = useState<'ok' | 'echec' | null>(null);
  const minuterieCopie = useRef<number | undefined>(undefined);
  const adresseRef = useRef<HTMLElement>(null);
  // Titre du panneau : reçoit le focus si la fenêtre des règles se ferme
  // d'elle-même (retour à l'habillage neutre), son bouton ayant disparu.
  const titreRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => window.clearTimeout(minuterieCopie.current), []);

  // L'adresse du site servi : test.rallyehiver.fr aujourd'hui, l'adresse de
  // l'édition en production. Jamais écrite en dur.
  const adresseSite = window.location.origin;
  const partagePossible = typeof navigator.share === 'function'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['team-stats', user?.userId, user?.teamId],
    queryFn: () => getTeamStats(user!.userId, user!.teamId!),
    enabled: !!user?.userId && !!user?.teamId,
  });

  const { data: team, isLoading: teamLoading } = useQuery({
    queryKey: ['team', user?.teamId],
    queryFn: () => teamAPI.getTeam(user!.teamId!),
    enabled: !!user?.teamId,
  });

  const { data: pendingRequestsData } = useQuery({
    queryKey: ['pending-requests'],
    queryFn: () => userAPI.getPendingRequests(),
    enabled: !user?.teamId, // Only fetch when user doesn't have a team
  });

  const hasPendingRequests = (pendingRequestsData?.pendingRequests?.length ?? 0) > 0;

  // Demande acceptée pendant que la page est ouverte : on relit le compte.
  useRelectureAdhesion(hasPendingRequests);

  /** Relit le compte et l'équipe, puis le dit. La vue suit le nouvel état. */
  const signalerDejaEnEquipe = () => {
    setAvisDejaEnEquipe(true);
    setSuggestion(null);
    setErreurAdhesion('');
    setCreateError('');
    return resynchroniser();
  };

  const avisEquipe = avisDejaEnEquipe && (
    <p data-testid="team-already-member-notice" className="info-box" role="status">
      Vous faites déjà partie {accorder(v.equipe, "d'une", "d'un")} {v.equipe.singulier} : nous avons mis à jour votre page.
    </p>
  );

  const approveMutation = useMutation({
    mutationFn: ({ userId }: { userId: string }) => teamAPI.approveRequest(user!.teamId!, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team', user?.teamId] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ userId }: { userId: string }) => teamAPI.rejectRequest(user!.teamId!, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team', user?.teamId] });
    },
  });

  const paymentMutation = useMutation({
    mutationFn: () => paymentAPI.createCheckout(user!.teamId!),
    onSuccess: (data) => {
      window.location.href = data.checkoutUrl;
    },
  });

  const createTeamMutation = useMutation({
    mutationFn: (name: string) => teamAPI.createTeam(name),
    onSuccess: async () => {
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['team'] });
      setTeamName('');
      setCreateError('');
    },
    onError: (err: any) => {
      if (estDejaEnEquipe(err)) {
        signalerDejaEnEquipe();
      } else if (err.response?.status === 409) {
        setCreateError(`Ce nom est déjà pris par ${accorder(v.equipe, 'une autre', 'un autre')} ${v.equipe.singulier}. Veuillez choisir un autre nom.`);
      } else {
        setCreateError(err.response?.data?.error || `Échec de la création ${v.equipe.du}`);
      }
    },
  });

  const { data: allTeams, isLoading: teamsLoading } = useQuery({
    queryKey: ['all-teams'],
    queryFn: () => teamAPI.listTeams(),
    enabled: !user?.teamId,
  });

  const joinTeamMutation = useMutation({
    mutationFn: (teamId: string) => teamAPI.joinTeam(teamId),
    onSuccess: async () => {
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ['all-teams'] });
      queryClient.invalidateQueries({ queryKey: ['pending-requests'] });
    },
    onError: (err: any) => {
      if (estDejaEnEquipe(err)) signalerDejaEnEquipe();
    },
  });

  // L'encart du détrompeur prend le focus à son ouverture.
  useEffect(() => {
    if (suggestion) titreSuggestionRef.current?.focus();
  }, [suggestion]);

  /**
   * Validation du formulaire de création. Si une équipe au nom proche existe
   * déjà, on propose d'abord de la rejoindre (encart ci-dessous) ; sinon on
   * crée. La liste des équipes déjà chargée sert telle quelle ; à défaut, un
   * seul GET /teams. S'il échoue ou tarde, on crée sans détrompeur.
   */
  const validerCreation = async () => {
    const nom = teamName.trim();
    if (!nom || hasPendingRequests || verificationNom || createTeamMutation.isPending) return;
    setCreateError('');
    let equipes = allTeams?.teams;
    if (!equipes) {
      setVerificationNom(true);
      let minuterie: number | undefined;
      try {
        const liste = await Promise.race([
          teamAPI.listTeams(),
          new Promise<never>((_, refuser) => {
            minuterie = window.setTimeout(() => refuser(new Error('délai')), DELAI_LISTE_EQUIPES_MS);
          }),
        ]);
        equipes = liste.teams;
        queryClient.setQueryData(['all-teams'], liste);
      } catch {
        equipes = [];
      } finally {
        window.clearTimeout(minuterie);
        setVerificationNom(false);
      }
    }
    const proches = equipesProches(nom, equipes ?? []);
    if (proches.length > 0) {
      setErreurAdhesion('');
      setSuggestion({ nom, equipes: proches });
    } else {
      createTeamMutation.mutate(nom);
    }
  };

  const modifierLeNom = () => {
    setSuggestion(null);
    setErreurAdhesion('');
    // Le champ réapparaît au rendu suivant.
    setTimeout(() => champNomRef.current?.focus(), 0);
  };

  const rejoindreEquipeProche = (teamId: string) => {
    setErreurAdhesion('');
    joinTeamMutation.mutate(teamId, {
      onSuccess: () => setSuggestion(null),
      onError: (err: any) => {
        if (!estDejaEnEquipe(err)) setErreurAdhesion(getErrorMessage(err, 'Échec de la demande'));
      },
    });
  };

  const creerQuandMeme = () => {
    if (!suggestion) return;
    const nom = suggestion.nom;
    setSuggestion(null);
    createTeamMutation.mutate(nom);
  };

  const membres = (n: number) => `${n} membre${n > 1 ? 's' : ''}`;

  const handleLogout = () => {
    logout();
  };

  const isMember = team?.members.some((m: any) => m.userId === user?.userId);

  // Filter teams based on search query
  const filteredTeams = allTeams?.teams?.filter((t: any) =>
    t.teamName.toLowerCase().includes(teamSearchQuery.toLowerCase())
  ) || [];

  const copierLien = async () => {
    const ok = await copierTexte(adresseSite);
    if (!ok && adresseRef.current) {
      const plage = document.createRange();
      plage.selectNodeContents(adresseRef.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(plage);
    }
    setCopie(ok ? 'ok' : 'echec');
    window.clearTimeout(minuterieCopie.current);
    minuterieCopie.current = window.setTimeout(() => setCopie(null), 2500);
  };

  const partagerLien = (nomEquipe: string) => {
    navigator.share({
      title: "Rallye d'Hiver",
      text: `Rejoignez «\u00a0${nomEquipe}\u00a0» au Rallye d'Hiver : inscrivez-vous sur le site, puis demandez à rejoindre ${v.equipe.le}.`,
      url: adresseSite,
    }).catch(() => {
      // Partage annulé : rien à signaler.
    });
  };

  /* Une seule carte pour l'équipe : son nom et son effectif, ses membres, les
     demandes reçues, puis la façon d'en inviter d'autres. Les trois blocs
     séparés d'avant (titre, encart jaune, liste) se lisaient comme trois
     sujets distincts, et l'encart ne disait pas comment inviter.
     Les demandes en attente viennent juste après les membres : ce sont les
     prochains membres, et c'est là que l'invitation aboutit. */
  const renderCarteEquipe = (t: any, statut: React.ReactNode) => {
    const demandes: any[] = isMember && t.pendingRequests ? t.pendingRequests : [];
    return (
      <section data-testid="team-card" className="carte-equipe" aria-labelledby="carte-equipe-nom">
        <header data-testid="team-header" className="carte-equipe-tete">
          <h3 data-testid="team-name" id="carte-equipe-nom">{t.teamName}</h3>
          {statut}
        </header>

        <div data-testid="team-members" className="carte-equipe-bloc">
          <h4 className="carte-equipe-intertitre">Membres</h4>
          <ul data-testid="team-members-list" className="members-list">
            {t.members.map((member: any) => (
              <li data-testid={`team-member-row-${member.userId}`} key={member.userId}>
                <span className="carte-equipe-membre">{member.displayName}</span>
                {member.userId === t.leaderId && (
                  <span data-testid={`team-leader-badge-${member.userId}`} className="badge">Chef</span>
                )}
              </li>
            ))}
          </ul>
        </div>

        {demandes.length > 0 && (
          <div data-testid="team-pending-requests" className="carte-equipe-bloc carte-equipe-demandes">
            <h4 className="carte-equipe-intertitre">Demandes en attente ({demandes.length})</h4>
            <ul data-testid="team-requests-list" className="requests-list">
              {demandes.map((request: any) => (
                <li data-testid={`team-request-row-${request.userId}`} key={request.userId}>
                  <span className="carte-equipe-membre">{request.displayName}</span>
                  <div className="request-actions">
                    <button data-testid={`team-request-approve-${request.userId}`}
                      className="btn btn-small btn-success"
                      onClick={() => approveMutation.mutate({ userId: request.userId })}
                      disabled={approveMutation.isPending}
                    >
                      Accepter
                    </button>
                    <button data-testid={`team-request-reject-${request.userId}`}
                      className="btn btn-small btn-danger"
                      onClick={() => rejectMutation.mutate({ userId: request.userId })}
                      disabled={rejectMutation.isPending}
                    >
                      Refuser
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div data-testid="team-invite" className="carte-equipe-invitation">
          <h4 className="carte-equipe-intertitre">Inviter quelqu'un</h4>
          <p data-testid="team-invite-text">
            Envoyez-lui simplement l'adresse du site. Une fois inscrite, la personne
            recherche «&nbsp;{t.teamName}&nbsp;» depuis son espace et demande
            à {accorder(v.equipe, 'la', 'le')} rejoindre. Sa demande s'affiche alors
            ici : n'importe quel membre {v.equipe.du} peut l'accepter.
          </p>
          <div className="carte-equipe-lien">
            <code data-testid="team-invite-url" ref={adresseRef} className="carte-equipe-adresse">{adresseSite}</code>
            <div className="carte-equipe-lien-actions">
              <button data-testid="team-invite-copy" type="button" className="btn btn-primary btn-small" onClick={copierLien}>
                {copie === 'ok' ? 'Lien copié' : 'Copier le lien'}
              </button>
              {partagePossible && (
                <button data-testid="team-invite-share" type="button" className="btn btn-small carte-equipe-partager" onClick={() => partagerLien(t.teamName)}>
                  Partager
                </button>
              )}
            </div>
          </div>
          {/* Le bouton affiche « Lien copié » ; cette zone le dit aussi aux
              lecteurs d'écran, et explique le repli si la copie a échoué. */}
          <p data-testid="team-invite-feedback" role="status" aria-live="polite"
            className={copie === 'echec' ? 'carte-equipe-retour' : 'visually-hidden'}>
            {copie === 'ok' && 'Lien copié'}
            {copie === 'echec' && "La copie n'a pas fonctionné : l'adresse est sélectionnée, copiez-la à la main."}
          </p>
        </div>
      </section>
    );
  };

  const effectif = (t: any) => `${t.members.length} membre${t.members.length > 1 ? 's' : ''}`;

  // If user has a team but hasn't paid, show simplified view
  if (!isCompact && user?.teamId && team && !team.hasPaid) {
    return (
      <div data-testid="stats-panel" className="stats-panel">
        <div className="panel-header">
          <h2 ref={titreRef} tabIndex={-1}>Tableau de bord</h2>
          <ActionsTableau retourFocus={titreRef} />
        </div>
        <div className="panel-content">
          <div className="stats-full">
            {avisEquipe}
            <div data-testid="team-section" className="tableau-equipe">
              {teamLoading ? (
                <div data-testid="team-loading" className="loading-state">Chargement...</div>
              ) : (
                <>
                  {/* Le règlement d'abord : sans lui, rien n'est jouable. */}
                  {!paiementRecu && <div data-testid="team-payment-section" className="payment-section">
                    <p className="payment-texte">
                      Pensez à régler les frais d'inscription (29 € par {v.equipe.singulier}) pour accéder au rallye.
                    </p>
                    <button data-testid="team-pay-button"
                      className="btn btn-primary btn-large"
                      onClick={() => paymentMutation.mutate()}
                      disabled={paymentMutation.isPending}
                    >
                      {paymentMutation.isPending ? 'Redirection...' : 'Payer maintenant'}
                    </button>
                  </div>}

                  {renderCarteEquipe(team, (
                    <p data-testid="team-payment-status" className="carte-equipe-effectif">
                      {effectif(team)} · {paiementRecu
                        ? <span>Paiement en cours de confirmation</span>
                        : <span className="unpaid">Paiement requis</span>}
                    </p>
                  ))}

                  <div className="logout-section">
                    <button data-testid="nav-logout-button" className="btn btn-logout" onClick={handleLogout}>
                      Déconnexion
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="stats-panel" className={`stats-panel ${isCompact ? 'panel-compact' : ''}`}>
      <div className="panel-header">
        <h2 ref={titreRef} tabIndex={-1}>{!user?.teamId ? `Bienvenue, ${user?.displayName}\u00a0!` : 'Tableau de bord'}</h2>
        {!isCompact && <ActionsTableau retourFocus={titreRef} telechargement={telechargement} />}
      </div>
      <div className="panel-content">
        {/* Compact View */}
        {isCompact && (
          <div data-testid="stats-compact" className="stats-compact">
            {stats ? (
              <>
                <div data-testid="stats-compact-enigmas" className="compact-stat">
                  <span className="compact-label">{v.enigme.Pluriel}:</span>
                  <span data-testid="stats-compact-enigmas-value" className="compact-value">{stats.enigmasSolved}/{stats.totalEnigmas}</span>
                </div>
                <div data-testid="stats-compact-points" className="compact-stat">
                  <span className="compact-label">Points:</span>
                  <span data-testid="stats-compact-points-value" className="compact-value">{stats.totalPoints}</span>
                </div>
              </>
            ) : (
              <div data-testid="stats-compact-no-team" className="compact-stat">
                <span className="compact-value">No team</span>
              </div>
            )}
            <button data-testid="nav-logout-compact-button" className="btn-logout-compact" onClick={handleLogout} title="Déconnexion">
              ×
            </button>
          </div>
        )}

        {/* Full View */}
        {!isCompact && (
          <div data-testid="stats-full" className="stats-full">
            {avisEquipe}
            {/* No Team Message */}
            {!user?.teamId && (
              <div data-testid="team-no-team-message" className="no-team-message">
                <div className="info-box">
                  <p>
                    Pour participer au Rallye d'Hiver, vous devez rejoindre ou créer {v.equipe.un}.
                    Une fois dans {v.equipe.un} et après avoir réglé les frais d'inscription (29 € par {v.equipe.singulier}), vous pourrez accéder aux {v.enigme.pluriel} et aux {v.parcours.pluriel} !
                  </p>
                </div>

                <PendingRequests onDejaEnEquipe={signalerDejaEnEquipe} />

                {/* Create Team Section - Now First */}
                <div data-testid="team-create-section" className="create-team-inline">
                  <h4 className="section-title">Créer {v.equipe.un}</h4>
                  {createError && <div data-testid="team-create-error" className="error-message">{createError}</div>}
                  {suggestion ? (
                    <div
                      data-testid="team-similar-notice"
                      className="detrompeur"
                      role="group"
                      aria-labelledby="detrompeur-titre"
                      onKeyDown={(e) => { if (e.key === 'Escape') modifierLeNom(); }}
                    >
                      <p id="detrompeur-titre" ref={titreSuggestionRef} tabIndex={-1} className="detrompeur-titre">
                        {suggestion.equipes.length === 1
                          ? `${accorder(v.equipe, 'Une', 'Un')} ${v.equipe.singulier} au nom proche existe déjà : «\u00a0${suggestion.equipes[0].teamName}\u00a0» (${membres(suggestion.equipes[0].memberCount)}). Vouliez-vous ${accorder(v.equipe, 'la', 'le')} rejoindre ?`
                          : `Des ${v.equipe.pluriel} aux noms proches existent déjà. Vouliez-vous rejoindre ${accorder(v.equipe, "l'une d'elles", "l'un d'eux")} ?`}
                      </p>
                      {erreurAdhesion && <div data-testid="team-similar-join-error" className="error-message" role="alert">{erreurAdhesion}</div>}
                      {suggestion.equipes.length === 1 ? (
                        <button data-testid={`team-similar-join-${suggestion.equipes[0].teamId}`}
                          type="button"
                          className="btn btn-primary"
                          onClick={() => rejoindreEquipeProche(suggestion.equipes[0].teamId)}
                          disabled={joinTeamMutation.isPending}
                        >
                          {joinTeamMutation.isPending ? 'Envoi...' : `Demander à rejoindre «\u00a0${suggestion.equipes[0].teamName}\u00a0»`}
                        </button>
                      ) : (
                        <ul className="detrompeur-liste">
                          {suggestion.equipes.map((t) => (
                            <li key={t.teamId} className="detrompeur-equipe">
                              <span className="detrompeur-nom">
                                <strong>«&nbsp;{t.teamName}&nbsp;»</strong> ({membres(t.memberCount)})
                              </span>
                              <button data-testid={`team-similar-join-${t.teamId}`}
                                type="button"
                                className="btn btn-primary btn-small"
                                onClick={() => rejoindreEquipeProche(t.teamId)}
                                disabled={joinTeamMutation.isPending}
                              >
                                {joinTeamMutation.isPending ? 'Envoi...' : `Demander à rejoindre «\u00a0${t.teamName}\u00a0»`}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button data-testid="team-similar-create-anyway"
                        type="button"
                        className="btn detrompeur-creer"
                        onClick={creerQuandMeme}
                        disabled={joinTeamMutation.isPending}
                      >
                        Créer quand même «&nbsp;{suggestion.nom}&nbsp;»
                      </button>
                      <button data-testid="team-similar-edit-name"
                        type="button"
                        className="detrompeur-lien"
                        onClick={modifierLeNom}
                      >
                        Modifier le nom
                      </button>
                    </div>
                  ) : (
                  <form data-testid="team-create-form" onSubmit={(e) => {
                    e.preventDefault();
                    validerCreation();
                  }} className="inline-form">
                    <input data-testid="team-name-input"
                      ref={champNomRef}
                      aria-label={`Nom de votre ${v.equipe.singulier}`}
                      type="text"
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      required
                      placeholder={`Nom de votre ${v.equipe.singulier}`}
                      className="team-name-input"
                      disabled={hasPendingRequests}
                    />
                    <button data-testid="team-create-submit"
                      type="submit"
                      className="btn btn-primary"
                      disabled={createTeamMutation.isPending || verificationNom || !teamName.trim() || hasPendingRequests}
                    >
                      {createTeamMutation.isPending ? 'Création...' : verificationNom ? 'Vérification...' : 'Créer'}
                    </button>
                  </form>
                  )}
                </div>

                {/* Show existing teams */}
                <div data-testid="team-browse-section" className="teams-section-inline">
                  <h4 className="section-title">{v.equipe.Pluriel} {accorder(v.equipe, 'existantes', 'existants')}</h4>
                  <input data-testid="team-search-input"
                    type="text"
                    placeholder={`Rechercher ${v.equipe.un}...`}
                    value={teamSearchQuery}
                    onChange={(e) => setTeamSearchQuery(e.target.value)}
                    className="team-search-input"
                  />
                  {teamsLoading ? (
                    <div data-testid="team-list-loading" className="loading-state-inline">Chargement de la liste {v.equipe.dePluriel}...</div>
                  ) : filteredTeams.length > 0 ? (
                    <div data-testid="team-list" className="teams-list-inline">
                      {filteredTeams.map((t: any) => (
                        <div data-testid={`team-row-${t.teamId}`} key={t.teamId} className="team-item-inline">
                          <div className="team-info-inline">
                            <h4 data-testid={`team-row-name-${t.teamId}`}>{t.teamName}</h4>
                          </div>
                          <button data-testid={`team-join-button-${t.teamId}`}
                            className="btn btn-primary btn-small"
                            onClick={() => joinTeamMutation.mutate(t.teamId)}
                            disabled={joinTeamMutation.isPending || hasPendingRequests}
                          >
                            {joinTeamMutation.isPending ? 'Envoi...' : 'Rejoindre'}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div data-testid="team-list-empty" className="no-teams-inline">
                      <p>{teamSearchQuery
                        ? `${accorder(v.equipe, 'Aucune', 'Aucun')} ${v.equipe.singulier} ${accorder(v.equipe, 'trouvée', 'trouvé')}.`
                        : `${accorder(v.equipe, 'Aucune', 'Aucun')} ${v.equipe.singulier} ${accorder(v.equipe, 'existante', 'existant')}. Créez ${accorder(v.equipe, 'la première', 'le premier')} !`}</p>
                    </div>
                  )}
                </div>

                <div className="logout-section">
                  <button data-testid="nav-logout-button" className="btn btn-logout" onClick={handleLogout}>
                    Déconnexion
                  </button>
                </div>
              </div>
            )}

            {/* Tableau de bord : avancement, puis l'équipe et ses demandes. */}
            {user?.teamId && team?.hasPaid && (
              <div data-testid="stats-dashboard" className="unified-dashboard">
                {/* Stats Section - First */}
                {!hideStats && (
                  <div data-testid="stats-container" className="stats-container">
                    {statsLoading ? (
                      <div data-testid="stats-loading" className="loading-state">Chargement...</div>
                    ) : stats ? (
                      <>
                        <div data-testid="stats-enigmas-solved" className="stat-card">
                          <div className="stat-content">
                            <div data-testid="stats-enigmas-solved-value" className="stat-value">
                              {stats.enigmasSolved} / {stats.totalEnigmas}
                            </div>
                            <div className="stat-label">{v.enigme.pluriel} {accorder(v.enigme, 'résolues', 'résolus')}</div>
                          </div>
                          <div className="stat-jauge" aria-hidden="true">
                            <span style={{ width: `${stats.totalEnigmas ? (stats.enigmasSolved / stats.totalEnigmas) * 100 : 0}%` }} />
                          </div>
                        </div>

                        <div data-testid="stats-parcours-completed" className="stat-card">
                          <div className="stat-content">
                            <div data-testid="stats-parcours-completed-value" className="stat-value">
                              {stats.parcoursCompleted} / {stats.totalParcours}
                            </div>
                            <div className="stat-label">{v.parcours.pluriel} {accorder(v.parcours, 'réalisées', 'réalisés')}</div>
                          </div>
                          <div className="stat-jauge" aria-hidden="true">
                            <span style={{ width: `${stats.totalParcours ? (stats.parcoursCompleted / stats.totalParcours) * 100 : 0}%` }} />
                          </div>
                        </div>

                        <div data-testid="stats-attempts-count" className="stat-card">
                          <div className="stat-content">
                            <div data-testid="stats-attempts-count-value" className="stat-value">{stats.passwordAttemptsCount}</div>
                            <div className="stat-label">tentatives de mot de passe</div>
                            <div className="stat-reste">depuis le début du rallye</div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <div data-testid="stats-error" className="error-state">Erreur lors du chargement des statistiques.</div>
                    )}
                  </div>
                )}

                {/* L'équipe s'affiche d'emblée : ses membres et les demandes en
                    attente sont ce qu'on vient consulter, pas ce qu'on déplie. */}
                {teamLoading ? (
                  <div data-testid="team-loading" className="loading-state">Chargement...</div>
                ) : team ? (
                  <>
                    {renderCarteEquipe(team, (
                      <p data-testid="team-payment-status" className="carte-equipe-effectif">
                        {effectif(team)}
                      </p>
                    ))}

                    <div className="logout-section">
                      <button data-testid="nav-logout-button" className="btn btn-logout" onClick={handleLogout}>
                        Déconnexion
                      </button>
                    </div>
                  </>
                ) : (
                  <div data-testid="team-not-found" className="error-state">{v.equipe.Singulier} introuvable</div>
                )}
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
};

export default StatsPanel;
