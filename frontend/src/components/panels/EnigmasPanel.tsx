import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Enigma } from '../../types';
import { accorder, editionOfficielle, estEnigmeOie, setThemeOfficiel, useEdition } from '../../editions';
import { getEnigmasWithProgress, getEnigmasPreview, submitPasswordAttempt } from '../../services/gameService';
import { teamAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import PDFViewer from '../PDFViewer';
import HintRequestSection from './HintRequestSection';
import './EnigmasPanel.css';
import ResultatTentative from '../ResultatTentative';
import { AnnonceLancementEnigmes } from './AnnonceLancement';
import { CLE_STATUT_JEU, useStatutJeu, phaseParDefaut } from '../../services/statutJeu';

interface EnigmasPanelProps {
  isExpanded: boolean;
  isCompact: boolean;
  onExpand: () => void;
  /**
   * Intrigue affichée, quand la sélection est pilotée de l'extérieur — c'est le
   * cas sur téléphone, où la liste vit dans le menu et non dans le panneau.
   * Absent, le panneau gère sa sélection lui-même, comme sur grand écran.
   */
  selectionId?: string | null;
  onSelectionner?: (enigma: Enigma) => void;
}

/**
 * État d'une intrigue du point de vue du participant.
 *
 * Rien ne distinguait jusqu'ici une intrigue résolue d'une intrigue jamais ouverte :
 * les vingt cartes étaient identiques, et retrouver où l'on en était supposait
 * de toutes les parcourir.
 */
type EtatEnigme = 'resolue' | 'a-faire';

// Deux états, pas trois. La pastille distinguait aussi les intrigues commencées
// des intrigues jamais ouvertes : une nuance que personne ne pouvait deviner et
// qui mettait trois couleurs sur une liste de vingt lignes. Reste ce qui
// compte, et qui se lit sans légende : à faire, ou fait.
function etatDe(enigma: { isSolved: boolean }): EtatEnigme {
  return enigma.isSolved ? 'resolue' : 'a-faire';
}

function libelleEtat(enigma: { isSolved: boolean }): string | null {
  // Seule la résolution est annoncée. Le décompte des essais mettait un score
  // sous les yeux à chaque coup d'œil, là où le jeu se joue sur trois mois.
  return enigma.isSolved ? 'Résolue' : null;
}

const EnigmasPanel: React.FC<EnigmasPanelProps> = ({ isExpanded, isCompact, onExpand, selectionId, onSelectionner }) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const editionAffichee = useEdition();
  const v = editionAffichee.vocabulaire;

  // Édition 2027 : une des vingt intrigues se joue sur un plateau de jeu de l'oie
  // partagé. Elle s'affiche comme les autres, énoncé PDF compris, mais à la
  // place du mot de passe et du souffleur, un grand bouton mène au plateau.
  // Le titre suit l'habillage affiché (neutre ou officiel).
  const enigmeOie = editionAffichee.enigmeOie;

  const { data: team } = useQuery({
    queryKey: ['team', user?.teamId],
    queryFn: () => teamAPI.getTeam(user!.teamId!),
    enabled: !!user?.teamId,
  });

  const hasAccess = !!user?.teamId && !!team?.hasPaid;

  // Avant le lancement, la liste ne contient que les énigmes préliminaires
  // (c'est le serveur qui filtre) : on annonce la date du lancement.
  const { data: statut } = useStatutJeu();
  const avantLancement = (statut?.phase ?? phaseParDefaut()) === 'avant-lancement';

  // Get enigmas with progress if team has paid, otherwise get preview
  const { data: enigmas = [], isLoading, error } = useQuery({
    queryKey: hasAccess ? ['enigmas-with-progress'] : ['enigmas-preview'],
    queryFn: hasAccess ? getEnigmasWithProgress : getEnigmasPreview,
    enabled: true, // Always fetch, even without team (for preview)
    staleTime: 5 * 60 * 1000, // 5 minutes - aligns with backend cache
    gcTime: 10 * 60 * 1000, // 10 minutes - garbage collection time
  });

  const [selectionLocale, setSelectionLocale] = useState<string | null>(null);
  const pilotee = selectionId !== undefined;
  const idSelectionne = pilotee ? selectionId : selectionLocale;
  const selectedEnigma = enigmas.find((e) => e.id === idSelectionne) ?? null;
  const [password, setPassword] = useState('');
  const [attemptMessage, setAttemptMessage] = useState('');
  const [attemptSuccess, setAttemptSuccess] = useState<boolean | null>(null);
  const [attemptNearMiss, setAttemptNearMiss] = useState(false);

  const passwordMutation = useMutation({
    mutationFn: ({ enigmaId, password }: { enigmaId: string; password: string }) =>
      submitPasswordAttempt(enigmaId, password),
    onSuccess: (data) => {
      // Bonne réponse à une préliminaire : le thème officiel est débloqué pour
      // l'équipe. Il s'affiche tout de suite, sans attendre la relecture du
      // statut, qui le confirmera (et le donnera aux autres membres).
      if (data.success && data.data?.themeOfficiel === true) {
        setThemeOfficiel(true);
        queryClient.invalidateQueries({ queryKey: CLE_STATUT_JEU });
      }
      if (data.success) {
        // Refresh enigmas and progress
        queryClient.invalidateQueries({ queryKey: ['enigmas-with-progress'] });
        queryClient.invalidateQueries({ queryKey: ['parcours-with-access'] });
        queryClient.invalidateQueries({ queryKey: ['team-stats'] });
      }
    },
  });

  const handleEnigmaSelect = (enigma: Enigma) => {
    if (onSelectionner) onSelectionner(enigma);
    else setSelectionLocale(enigma.id);
    if (!isExpanded) {
      onExpand();
    }
  };

  // Le champ et le message de tentative appartiennent à l'intrigue affichée :
  // ils se vident quand elle change, d'où que vienne le changement.
  useEffect(() => {
    setPassword('');
    setAttemptMessage('');
    setAttemptSuccess(null);
    setAttemptNearMiss(false);
  }, [idSelectionne]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEnigma || !password.trim()) return;

    try {
      const result = await passwordMutation.mutateAsync({
        enigmaId: selectedEnigma.id,
        password: password.trim(),
      });

      setAttemptMessage(result.message);
      setAttemptSuccess(result.success);
      setAttemptNearMiss(!result.success && result.nearMiss === true);

        // Le champ est vidé quand la réponse est la bonne : l'intrigue est close,
        // réafficher le mot de passe trouvé n'apporte rien.
      if (result.success) {
        setPassword('');
      }
    } catch (error) {
      setAttemptMessage('Une erreur est survenue. Veuillez réessayer.');
      setAttemptSuccess(false);
      setAttemptNearMiss(false);
    }
  };

  const handleDownload = (e: React.MouseEvent, enigma: Enigma) => {
    e.stopPropagation(); // Prevent enigma selection
    if (enigma.pdfUrl) {
      window.open(enigma.pdfUrl, '_blank');
    }
  };

  // No early return - we'll show preview even without team

  if (isLoading) {
    return (
      <div className={`enigmas-panel ${isCompact ? 'panel-compact' : ''}`} data-testid="enigma-panel">
        <div className="panel-header">
          <h2>{v.enigme.Pluriel}</h2>
        </div>
        <div className="panel-content">
          <div className="loading-state" data-testid="enigma-loading">Chargement des {v.enigme.pluriel}...</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={`enigmas-panel ${isCompact ? 'panel-compact' : ''}`} data-testid="enigma-panel">
        <div className="panel-header">
          <h2>{v.enigme.Pluriel}</h2>
        </div>
        <div className="panel-content">
          <div className="error-state" data-testid="enigma-error">Erreur lors du chargement des {v.enigme.pluriel}. Veuillez réessayer.</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`enigmas-panel ${isCompact ? 'panel-compact' : ''}`} data-testid="enigma-panel">
      <div className="panel-header">
        <h2>{v.enigme.Pluriel}</h2>
      </div>
      <div className="panel-content">
        {hasAccess && avantLancement && (
          <AnnonceLancementEnigmes launchAt={statut?.launchAt ?? editionOfficielle.startsAt} />
        )}
        {!hasAccess && (
          <div className="access-blocked-message" data-testid="enigma-access-blocked">
            Pour accéder aux {v.enigme.pluriel}, rejoignez ou créez une équipe depuis « {v.monEquipe} », puis réglez les frais d'inscription.
          </div>
        )}
        {!isExpanded ? (
          // Compact view: Just list titles
          <div className="enigma-list-compact" data-testid="enigma-list-compact">
            {enigmas.map((enigma) => (
              <div
                key={enigma.id}
                data-testid={`enigma-card-${enigma.order}`}
                className={`enigma-item-compact etat-${etatDe(enigma)} ${enigma.isSolved ? 'solved' : ''} ${!hasAccess ? 'locked' : ''}`}
                onClick={() => hasAccess && handleEnigmaSelect(enigma)}
              >
                <span className={`enigma-number pastille-${etatDe(enigma)}`}>{enigma.order}</span>
                <span className="enigma-title-compact">{enigma.title}</span>
                {estEnigmeOie(enigma.id) && (
                  <span className="enigma-oie-badge" data-testid={`enigma-oie-badge-${enigma.order}`}>Plateau</span>
                )}
                {libelleEtat(enigma) && (
                  <span className={`enigma-etat etat-${etatDe(enigma)}`}>{libelleEtat(enigma)}</span>
                )}
                {enigma.isSolved && <span className="solved-badge-small visually-hidden" data-testid={`enigma-solved-badge-${enigma.order}`}>Résolu</span>}
              </div>
            ))}
          </div>
        ) : (
          // Expanded view: List + PDF viewer
          <div className="enigma-expanded-view" data-testid="enigma-expanded-view">
            <div className="enigma-list-full" data-testid="enigma-list">
              {enigmas.map((enigma) => (
                <div
                  key={enigma.id}
                  data-testid={`enigma-card-${enigma.order}`}
                  className={`enigma-item etat-${etatDe(enigma)} ${selectedEnigma?.id === enigma.id ? 'active' : ''} ${
                    enigma.isSolved ? 'solved' : ''
                  }`}
                  onClick={() => handleEnigmaSelect(enigma)}
                >
                  <div className="enigma-header-item">
                    <span className={`enigma-number pastille-${etatDe(enigma)}`}>{enigma.order}</span>
                    <span className="enigma-title">{enigma.title}</span>
                    {estEnigmeOie(enigma.id) && (
                      <span className="enigma-oie-badge" data-testid={`enigma-oie-badge-${enigma.order}`}>
                        Plateau partagé
                      </span>
                    )}
                    {libelleEtat(enigma) && (
                  <span className={`enigma-etat etat-${etatDe(enigma)}`}>{libelleEtat(enigma)}</span>
                )}
                    {enigma.pdfUrl && selectedEnigma?.id === enigma.id && (
                      <button
                        data-testid={`enigma-download-button-${enigma.order}`}
                        className="enigma-download-btn"
                        onClick={(e) => handleDownload(e, enigma)}
                        title="Télécharger le PDF"
                        aria-label="Télécharger le PDF"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 15l-5-5h3V4h4v6h3l-5 5z"/>
                          <path d="M5 18h14v2H5z"/>
                        </svg>
                      </button>
                    )}
                  </div>
                  {enigma.isSolved && (
                    <div className="enigma-meta visually-hidden">
                      <span className="solved-badge" data-testid={`enigma-solved-badge-${enigma.order}`}>Résolue</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="enigma-viewer" data-testid="enigma-viewer">
              {selectedEnigma ? (
                <div className="enigma-details" data-testid="enigma-details">
                  {selectedEnigma.isSolved && (
                    <div className="enigma-solved-banner" data-testid="enigma-solved-banner">
                      ✅ {v.enigme.Singulier} déjà {accorder(v.enigme, 'résolue', 'résolu')}
                    </div>
                  )}
                  {/* La barre de réponse et l'indice précèdent l'énoncé :
                      celui-ci est un PDF long, souvent déjà lu, et ce que
                      l'on vient faire en rouvrant une intrigue, c'est répondre. */}
                  {estEnigmeOie(selectedEnigma.id) ? (
                    // Intrigue du jeu de l'oie : pas de mot de passe ni de
                    // souffleur, elle se joue sur le plateau partagé.
                    <div className="enigma-oie-acces" data-testid="enigma-oie-acces">
                      <button
                        type="button"
                        className="submit-btn submit-btn-principal enigma-oie-bouton"
                        data-testid="enigma-oie-bouton"
                        onClick={() => navigate(enigmeOie?.route ?? '/oie')}
                      >
                        Accéder au plateau
                      </button>
                      {enigmeOie?.titre && <p className="enigma-oie-titre">{enigmeOie.titre}</p>}
                    </div>
                  ) : (
                  <form className="password-form password-form-compact" data-testid="enigma-password-form" onSubmit={handlePasswordSubmit}>
                    <input
                      type="text"
                      placeholder={selectedEnigma.isSolved ? "Retester un mot de passe" : "Entrez le mot de passe"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="password-input"
                      data-testid="enigma-password-input"
                      disabled={passwordMutation.isPending}
                    />
                    <button
                      type="submit"
                      data-testid="enigma-submit"
                      className="submit-btn submit-btn-principal"
                      disabled={passwordMutation.isPending || !password.trim()}
                    >
                      {passwordMutation.isPending ? 'Envoi…' : 'Valider ma réponse'}
                    </button>
                    {/* Le souffleur se tient à côté du geste principal : une
                        icône, et la fenêtre qu'elle ouvre. */}
                    <HintRequestSection enigma={selectedEnigma} />
                  </form>
                  )}
                  <ResultatTentative
                    message={attemptMessage || null}
                    reussi={attemptSuccess === true}
                    chauffe={attemptNearMiss}
                    onFermer={() => setAttemptMessage('')}
                  />
                  {selectedEnigma.pdfUrl ? (
                    <div className="enigma-pdf-container" data-testid="enigma-pdf-container">
                      <PDFViewer pdfUrl={selectedEnigma.pdfUrl} title={selectedEnigma.title} />
                    </div>
                  ) : (
                    <div className="enigma-pdf-placeholder" data-testid="enigma-pdf-placeholder">
                      <p>PDF non disponible</p>
                      <p className="pdf-note">Le PDF de {v.enigme.ce} n'est pas encore disponible</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="enigma-placeholder" data-testid="enigma-placeholder">
                  <p>Sélectionnez {v.enigme.un} pour afficher son énoncé</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

    </div>
  );
};

export default EnigmasPanel;
