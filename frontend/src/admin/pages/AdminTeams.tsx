import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminTeamsAPI } from '../services/adminAPI';
import { TeamWithProgress } from '../types';
import { TeamMember } from '../../types';
import './AdminTeams.css';

type Geste = 'equipe' | 'indices';
type FiltrePaiement = 'all' | 'paid' | 'unpaid';

/** Nombre de colonnes du tableau : la ligne de détail les couvre toutes. */
const COLONNES = 9;

const formatDate = (iso?: string | null) => {
  if (!iso) return '-';
  return new Date(iso).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/**
 * Équipes, en tableau dense sur le modèle de la liste des utilisateurs.
 *
 * Un clic sur une ligne (ou « Voir ») déplie, juste dessous, les membres, la
 * progression intrigue par intrigue et les gestes d'organisation. Les deux
 * remises à zéro, irréversibles, se confirment sur place, dans cette ligne
 * dépliée qui nomme l'équipe : une boîte du navigateur bloquerait la page et
 * ne dirait pas ce qui part et ce qui reste.
 */
const AdminTeams: React.FC = () => {
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  const [aConfirmer, setAConfirmer] = useState<{ teamId: string; geste: Geste } | null>(null);
  const [compteRendu, setCompteRendu] = useState<{ teamId: string; texte: string; echec?: boolean } | null>(null);
  const [recherche, setRecherche] = useState('');
  const [paiement, setPaiement] = useState<FiltrePaiement>('all');
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['adminTeams'],
    queryFn: adminTeamsAPI.listAll,
  });

  const { data: progressData, isLoading: progressLoading } = useQuery({
    queryKey: ['teamProgress', selectedTeam],
    queryFn: () => adminTeamsAPI.getProgress(selectedTeam!),
    enabled: !!selectedTeam,
  });

  const echec = (teamId: string, err: any, defaut: string) => {
    setAConfirmer(null);
    setCompteRendu({ teamId, texte: err?.response?.data?.error || defaut, echec: true });
  };

  const reinitIndices = useMutation({
    mutationFn: (teamId: string) => adminTeamsAPI.resetHints(teamId),
    onSuccess: (r, teamId) => {
      setAConfirmer(null);
      setCompteRendu({ teamId, texte: r.message });
      queryClient.invalidateQueries({ queryKey: ['adminTeams'] });
      queryClient.invalidateQueries({ queryKey: ['teamProgress', teamId] });
      queryClient.invalidateQueries({ queryKey: ['adminHintRequests'] });
    },
    onError: (err: any, teamId) => echec(teamId, err, "La réinitialisation des indices n'a pas abouti."),
  });

  const reinitEquipe = useMutation({
    mutationFn: (teamId: string) => adminTeamsAPI.reset(teamId),
    onSuccess: (r, teamId) => {
      setAConfirmer(null);
      const total = Object.values(r.deleted || {}).reduce((s, n) => s + n, 0);
      setCompteRendu({
        teamId,
        texte: total ? `${r.message} ${pluriel(total, 'élément')} effacé${total > 1 ? 's' : ''}.` : r.message,
      });
      // Intrigues, tournées, indices, tentatives, classement, plateau de
      // l'oie : presque tout l'admin en dépend, on relit tout ce qui est affiché.
      queryClient.invalidateQueries();
    },
    onError: (err: any, teamId) => echec(teamId, err, "La réinitialisation de l'équipe n'a pas abouti."),
  });

  const enCours = reinitIndices.isPending || reinitEquipe.isPending;
  const teams: TeamWithProgress[] = useMemo(() => data?.teams || [], [data]);

  const filtrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return teams.filter((t) => {
      const correspond =
        !q ||
        t.teamName.toLowerCase().includes(q) ||
        t.members.some((m: TeamMember) => m.displayName.toLowerCase().includes(q));
      const paye = paiement === 'all' || (paiement === 'paid') === !!t.hasPaid;
      return correspond && paye;
    });
  }, [teams, recherche, paiement]);

  if (isLoading) return <div data-testid="admin-teams-loading" className="loading">Chargement des équipes...</div>;
  if (error) return <div data-testid="admin-teams-error" className="error">Échec du chargement des équipes</div>;

  const totalTeams = teams.length;
  const paidTeams = teams.filter((t) => t.hasPaid).length;
  const activeTeams = teams.filter((t) => {
    if (!t.lastActivityAt) return false;
    return (Date.now() - new Date(t.lastActivityAt).getTime()) / 86400000 <= 7;
  }).length;
  const totalMembers = teams.reduce((sum, t) => sum + t.members.length, 0);
  const avgMembers = totalTeams > 0 ? (totalMembers / totalTeams).toFixed(1) : 0;

  const basculer = (teamId: string) => setSelectedTeam(teamId === selectedTeam ? null : teamId);

  const demander = (teamId: string, geste: Geste) => {
    setCompteRendu(null);
    setAConfirmer({ teamId, geste });
  };

  const chefDe = (team: TeamWithProgress) =>
    team.members.find((m: TeamMember) => m.userId === team.leaderId)?.displayName || '-';

  const confirmation = (team: TeamWithProgress) => {
    if (aConfirmer?.teamId !== team.teamId) return null;
    const equipe = aConfirmer.geste === 'equipe';
    return (
      <div
        className={`team-action-confirm ${equipe ? 'team-action-confirm--danger' : ''}`}
        role="alertdialog"
        aria-label={equipe ? `Réinitialiser ${team.teamName}` : `Réinitialiser les indices de ${team.teamName}`}
        data-testid={equipe ? `admin-teams-reset-confirm-${team.teamId}` : `admin-teams-reset-hints-confirm-${team.teamId}`}
      >
        {equipe ? (
          <>
            <p>
              Remettre <strong>{team.teamName}</strong> au départ ? C'est irréversible.
            </p>
            <ul>
              <li>
                <strong>Effacé :</strong> intrigues résolues et tentées (préliminaires comprises), tournées
                débloquées et réalisées, indices obtenus, tentatives de mot de passe, position sur le plateau de
                l'oie, dernière activité et thème débloqué.
              </li>
              <li>
                <strong>Conservé :</strong> paiement, membres et chef, demandes d'adhésion, nom de l'équipe.
              </li>
            </ul>
          </>
        ) : (
          <p>
            Rendre à <strong>{team.teamName}</strong> tous les indices déjà reçus ?
            Les réponses tentées et les intrigues résolues ne changent pas.
          </p>
        )}
        <div className="team-action-confirm-buttons">
          <button
            type="button"
            className="btn btn-danger btn-small"
            data-testid={equipe ? `admin-teams-reset-go-${team.teamId}` : `admin-teams-reset-hints-go-${team.teamId}`}
            disabled={enCours}
            onClick={() => (equipe ? reinitEquipe.mutate(team.teamId) : reinitIndices.mutate(team.teamId))}
          >
            {enCours ? 'En cours…' : equipe ? "Oui, réinitialiser l'équipe" : 'Oui, réinitialiser les indices'}
          </button>
          <button
            type="button"
            className="btn btn-small"
            data-testid={equipe ? `admin-teams-reset-cancel-${team.teamId}` : `admin-teams-reset-hints-cancel-${team.teamId}`}
            disabled={enCours}
            onClick={() => setAConfirmer(null)}
          >
            Annuler
          </button>
        </div>
      </div>
    );
  };

  const detail = (team: TeamWithProgress) => (
    <div className="teams-detail" data-testid={`admin-teams-detail-${team.teamId}`}>
      <div className="teams-detail-col">
        <h4>En bref</h4>
        <dl className="teams-detail-facts" data-testid={`admin-teams-facts-${team.teamId}`}>
          <dt>Intrigues résolues</dt><dd>{team.solvedEnigmasCount || 0}</dd>
          <dt>Tournées réalisées</dt>
          <dd>{team.completedParcoursCount || 0} sur {pluriel(team.unlockedParcoursCount || 0, 'débloquée')}</dd>
          <dt>Indices obtenus</dt><dd>{team.hintsRequestedCount || 0}</dd>
          <dt>Tentatives</dt><dd>{team.totalAttempts || 0}</dd>
          <dt>Dernière activité</dt><dd>{formatDate(team.lastActivityAt)}</dd>
        </dl>
      </div>
      <div className="teams-detail-col">
        <h4>Membres</h4>
        <ul className="teams-detail-members">
          {team.members.map((member: TeamMember) => (
            <li key={member.userId}>
              {member.displayName}
              {team.leaderId === member.userId && <span className="admin-badge admin-badge--warning">Chef</span>}
            </li>
          ))}
        </ul>
        <div className="teams-detail-actions">
          <button
            type="button"
            className="btn btn-small"
            data-testid={`admin-teams-reset-hints-${team.teamId}`}
            onClick={() => demander(team.teamId, 'indices')}
          >
            Réinitialiser les indices
          </button>
          <button
            type="button"
            className="btn btn-danger btn-small"
            data-testid={`admin-teams-detail-reset-${team.teamId}`}
            onClick={() => demander(team.teamId, 'equipe')}
          >
            Réinitialiser l'équipe
          </button>
        </div>
      </div>
      <div className="teams-detail-col teams-detail-col--wide">
        <h4>Progression</h4>
        {progressLoading ? (
          <p className="teams-detail-empty">Chargement…</p>
        ) : progressData?.progress?.length ? (
          <div className="progress-list">
            {progressData.progress.map((progress: any) => (
              <div key={progress.enigmaId} className="progress-item">
                <span className={`progress-status ${progress.solved ? 'solved' : 'unsolved'}`}>
                  {progress.solved ? '✓' : '○'}
                </span>
                <div className="progress-info">
                  <div className="progress-enigma">Intrigue #{progress.enigmaNumber}</div>
                  <div className="progress-attempts">
                    {pluriel(progress.attemptCount || 0, 'tentative')}
                    {progress.solvedAt && <span> - résolue le {new Date(progress.solvedAt).toLocaleString('fr-FR')}</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="teams-detail-empty">Aucune intrigue tentée.</p>
        )}
      </div>
    </div>
  );

  return (
    <div data-testid="admin-teams-page" className="admin-teams">
      <div className="admin-page-header">
        <div>
          <h1>Suivi des équipes</h1>
          <p className="admin-page-subtitle">
            {pluriel(filtrees.length, 'équipe')}
            {teams.length !== filtrees.length && ` (${teams.length} au total)`}
          </p>
        </div>
      </div>

      <div className="teams-filters card">
        <div className="teams-filters-row">
          <input
            data-testid="admin-teams-search-input"
            type="text"
            placeholder="Rechercher une équipe ou un membre..."
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            className="admin-input teams-search"
          />
          <select
            data-testid="admin-teams-payment-filter"
            value={paiement}
            onChange={(e) => setPaiement(e.target.value as FiltrePaiement)}
            className="admin-select teams-payment-filter"
            aria-label="Paiement"
          >
            <option value="all">Tous les paiements</option>
            <option value="paid">Payées</option>
            <option value="unpaid">Non payées</option>
          </select>
        </div>

        <div className="summary-stats">
          <div className="summary-stat">
            <div className="summary-stat__value">{totalTeams}</div>
            <div className="summary-stat__label">Inscrites</div>
          </div>
          <div className="summary-stat summary-stat--success">
            <div className="summary-stat__value">{paidTeams}</div>
            <div className="summary-stat__label">Payées</div>
          </div>
          <div className="summary-stat summary-stat--purple">
            <div className="summary-stat__value">{activeTeams}</div>
            <div className="summary-stat__label">Actives (7j)</div>
          </div>
          <div className="summary-stat summary-stat--rate">
            <div className="summary-stat__value">{avgMembers}</div>
            <div className="summary-stat__label">Membres / équipe</div>
          </div>
        </div>
      </div>

      <div className="teams-list">
        <table data-testid="admin-teams-list" className="admin-table teams-table">
          <thead>
            <tr>
              <th>Équipe</th>
              <th>Membres</th>
              <th>Payée</th>
              <th className="col-num">Intrigues</th>
              <th className="col-num col-large" title="Réalisées / débloquées">Tournées</th>
              <th className="col-num col-large">Indices</th>
              <th className="col-num col-tentatives">Tentatives</th>
              <th className="col-large">Activité</th>
              <th className="col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtrees.length === 0 ? (
              <tr>
                <td data-testid="admin-teams-empty" colSpan={COLONNES} className="empty-state-cell">
                  <p>
                    {teams.length
                      ? 'Aucune équipe ne correspond aux filtres sélectionnés.'
                      : 'Aucune équipe inscrite pour le moment.'}
                  </p>
                </td>
              </tr>
            ) : (
              filtrees.map((team) => {
                const ouverte = selectedTeam === team.teamId;
                const confirme = aConfirmer?.teamId === team.teamId;
                const message = compteRendu?.teamId === team.teamId ? compteRendu : null;
                return (
                  <React.Fragment key={team.teamId}>
                    <tr
                      data-testid={`admin-teams-row-${team.teamId}`}
                      className={`team-row ${ouverte ? 'is-open' : ''}`}
                      // La ligne entière ouvre le détail, à la souris comme au
                      // clavier (Entrée ou Espace) : pas de bouton « Voir » qui
                      // coûterait une colonne.
                      tabIndex={0}
                      aria-expanded={ouverte}
                      aria-label={`${team.teamName} : ${ouverte ? 'fermer' : 'voir'} le détail`}
                      onClick={() => basculer(team.teamId)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          basculer(team.teamId);
                        }
                      }}
                    >
                      <td>
                        <div className="teams-name">
                          <span className="teams-name-text">{team.teamName}</span>
                          {team.isBetaTeam && <span className="admin-badge admin-badge--info">Bêta</span>}
                        </div>
                      </td>
                      <td
                        className="teams-members-cell"
                        title={team.members.map((m: TeamMember) => m.displayName).join(', ')}
                      >
                        {team.members.length}
                        <span className="team-muted"> · </span>
                        <span className="team-muted teams-chef-name" title={`Chef : ${chefDe(team)}`}>
                          {chefDe(team)}
                        </span>
                      </td>
                      <td>
                        <span className={`admin-badge ${team.hasPaid ? 'admin-badge--success' : 'admin-badge--error'}`}>
                          {team.hasPaid ? 'Payée' : 'À payer'}
                        </span>
                      </td>
                      <td className="col-num">
                        <span className="team-count">{team.solvedEnigmasCount || 0}</span>
                      </td>
                      <td className="col-num col-large" title="Réalisées / débloquées">
                        {team.completedParcoursCount || 0}
                        <span className="team-muted"> / {team.unlockedParcoursCount || 0}</span>
                      </td>
                      <td className="col-num col-large">{team.hintsRequestedCount || 0}</td>
                      <td className="col-num col-tentatives">{team.totalAttempts || 0}</td>
                      <td className="col-large date-cell">{formatDate(team.lastActivityAt)}</td>
                      <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                        <div className="team-row-actions">
                          <button
                            type="button"
                            className="btn btn-danger btn-small"
                            data-testid={`admin-teams-reset-${team.teamId}`}
                            onClick={() => demander(team.teamId, 'equipe')}
                          >
                            Réinitialiser
                          </button>
                        </div>
                      </td>
                    </tr>
                    {(ouverte || confirme || message) && (
                      <tr className="teams-detail-row">
                        <td colSpan={COLONNES}>
                          <div className="teams-detail-inner">
                            {confirmation(team)}
                            {message && (
                              <p
                                className={`team-action-result ${message.echec ? 'echec' : ''}`}
                                role="status"
                                data-testid={`admin-teams-reset-result-${team.teamId}`}
                              >
                                {message.texte}
                              </p>
                            )}
                            {ouverte && detail(team)}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AdminTeams;
