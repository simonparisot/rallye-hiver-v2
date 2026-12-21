import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GamePanels from './GamePanels';
import { teamAPI } from '../services/api';
import { User } from '../types';

/**
 * Section d'arrivée d'un participant connecté.
 *
 * Règle : sans équipe — ou dans une équipe dont l'inscription n'est pas
 * réglée —, il arrive sur « Mon équipe », juste après l'inscription comme après
 * chaque connexion ou rechargement, quelle que soit la phase du jeu. Ensuite,
 * la navigation est à lui.
 */

let mockAuth: { user: User | null; loading: boolean } = { user: null, loading: false };
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ ...mockAuth, login: jest.fn(), signup: jest.fn(), logout: jest.fn(), refreshUser: jest.fn() }),
}));

let mockPhase: 'avant-lancement' | 'lance' = 'avant-lancement';
jest.mock('../services/statutJeu', () => ({
  useStatutJeu: () => ({ data: { phase: mockPhase, launchAt: '2026-12-21T21:50:00+01:00', themeOfficiel: false }, isLoading: false }),
  phaseParDefaut: () => mockPhase,
}));

// GamePanels mène l'intrigue du jeu de l'oie à son plateau (useNavigate).
// react-router-dom 7 n'est pas résolu par le Jest de react-scripts (champ
// « exports ») : il est simulé, sans objet ici.
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });

jest.mock('../services/api', () => ({ teamAPI: { getTeam: jest.fn() } }));
jest.mock('../services/gameService', () => {
  const enigmes = async () => [
    { id: 'e1', title: 'Première', order: 1, isSolved: false },
    { id: 'e2', title: 'Seconde', order: 2, isSolved: false },
  ];
  return {
    getEnigmasWithProgress: enigmes,
    getEnigmasPreview: enigmes,
    getParcoursWithAccess: async () => [],
    getParcoursPreview: async () => [],
  };
});

// Les panneaux eux-mêmes sont hors sujet : on ne garde que la navigation.
jest.mock('../components/panels/EnigmasPanel', () => () => <div>intrigues</div>);
jest.mock('../components/panels/ParcoursPanel', () => () => <div>tournees</div>);
jest.mock('../components/panels/StatsPanel', () => () => <div>mon equipe</div>);
jest.mock('../components/panels/GeneralInfoPanel', () => () => null);
jest.mock('../components/panels/EditionInfoPanel', () => () => null);
jest.mock('../components/panels/AuthPanel', () => () => <div data-testid="auth-panel" />);
jest.mock('../components/panels/AnnonceLancement', () => ({ AnnonceLancementParcours: () => null }));
jest.mock('../components/CompteMenu', () => () => null);
jest.mock('../components/ModaleMotDePasse', () => () => null);
// Le tiroir du téléphone : la section courante lui est transmise, et « Mon
// équipe » y est une entrée simple.
jest.mock('../components/MenuMobile', () => (props: { section: string; onAllerTroupe: () => void }) => (
  <div data-testid="menu-mobile" data-section={props.section}>
    <button data-testid="menu-section-troupe" onClick={props.onAllerTroupe}>troupe</button>
  </div>
));

const getTeam = teamAPI.getTeam as jest.Mock;

const sansEquipe: User = { userId: 'u-nouveau', email: 'n@x.org', displayName: 'Nouveau', teamId: null, role: null };
const paye: User = { userId: 'u-paye', email: 'p@x.org', displayName: 'Payé', teamId: 't-paye', role: 'leader' };
const impaye: User = { userId: 'u-impaye', email: 'i@x.org', displayName: 'Impayé', teamId: 't-impaye', role: 'member' };

const EQUIPES: Record<string, { teamId: string; hasPaid: boolean }> = {
  't-paye': { teamId: 't-paye', hasPaid: true },
  't-impaye': { teamId: 't-impaye', hasPaid: false },
};

/** La section affichée : celle dont le conteneur n'est pas masqué. */
function sectionAffichee(): string | null {
  const ids: Record<string, string> = { 'nav-panel-enigmas': 'enigmes', 'nav-panel-parcours': 'parcours', 'nav-panel-stats': 'equipe' };
  const visibles = Object.keys(ids).filter((id) => {
    const el = screen.queryByTestId(id);
    return el && !el.hidden;
  });
  return visibles.length === 1 ? ids[visibles[0]] : null;
}

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const arbre = () => (
    <QueryClientProvider client={client}>
      <GamePanels />
    </QueryClientProvider>
  );
  const rendu = render(arbre());
  return {
    /** Change d'utilisateur sans démonter : c'est ce qui se passe dans l'app. */
    async devenir(user: User | null) {
      mockAuth = { user, loading: false };
      await act(async () => { rendu.rerender(arbre()); });
    },
  };
}

/** Attend que les requêtes simulées aient répondu. */
const laisserRepondre = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  mockAuth = { user: null, loading: false };
  getTeam.mockReset();
  getTeam.mockImplementation(async (id: string) => EQUIPES[id]);
});

describe.each(['avant-lancement', 'lance'] as const)('phase %s', (phase) => {
  beforeEach(() => { mockPhase = phase; });

  test('juste après l\'inscription, sans équipe : « Mon équipe », sans passer par les intrigues', async () => {
    const appli = monter();
    expect(screen.getByTestId('auth-panel')).toBeInTheDocument();

    // L'inscription connecte aussitôt : l'utilisateur arrive dans le contexte.
    await appli.devenir(sansEquipe);

    // Dès le premier rendu connecté, pas après un effet.
    expect(sectionAffichee()).toBe('equipe');
    expect(screen.getByTestId('menu-mobile')).toHaveAttribute('data-section', 'equipe');
    await laisserRepondre();
    expect(sectionAffichee()).toBe('equipe');
  });

  test('au rechargement d\'une session sans équipe : « Mon équipe »', async () => {
    mockAuth = { user: null, loading: true };
    const appli = monter();
    expect(screen.getByTestId('nav-loading')).toBeInTheDocument();
    await appli.devenir(sansEquipe);
    expect(sectionAffichee()).toBe('equipe');
  });

  test('après une session payée dans le même onglet, le compte suivant sans équipe arrive sur « Mon équipe »', async () => {
    const appli = monter();
    await appli.devenir(paye);
    await laisserRepondre();
    expect(sectionAffichee()).toBe('enigmes');

    await appli.devenir(null); // déconnexion
    await appli.devenir(sansEquipe); // inscription d'un autre compte
    expect(sectionAffichee()).toBe('equipe');
  });

  test('équipe non réglée : on attend l\'équipe, puis « Mon équipe », sans afficher les intrigues entre-temps', async () => {
    let repondre: (t: unknown) => void = () => {};
    getTeam.mockImplementation(() => new Promise((r) => { repondre = r; }));
    const appli = monter();
    await appli.devenir(impaye);
    await laisserRepondre(); // l'équipe est demandée, pas encore servie

    expect(getTeam).toHaveBeenCalledWith('t-impaye');
    expect(sectionAffichee()).toBeNull();
    expect(screen.getByTestId('nav-loading')).toBeInTheDocument();

    await act(async () => { repondre(EQUIPES['t-impaye']); });
    await laisserRepondre();
    expect(sectionAffichee()).toBe('equipe');
  });

  test('équipe introuvable (erreur serveur) : sans accès, on arrive quand même sur « Mon équipe »', async () => {
    getTeam.mockRejectedValue(new Error('500'));
    const appli = monter();
    await appli.devenir(impaye);
    await laisserRepondre();
    expect(sectionAffichee()).toBe('equipe');
  });

  test('équipe payée : les intrigues, puis la navigation est libre et rien ne ramène de force', async () => {
    const appli = monter();
    await appli.devenir(paye);
    await laisserRepondre();
    expect(sectionAffichee()).toBe('enigmes');

    fireEvent.click(screen.getByTestId('nav-vers-equipe'));
    expect(sectionAffichee()).toBe('equipe');
    fireEvent.click(screen.getByTestId('nav-vers-enigmes'));
    expect(sectionAffichee()).toBe('enigmes');

    // Le même utilisateur relu (rafraîchissement du jeton, adhésion) ne
    // relance pas l'orientation.
    fireEvent.click(screen.getByTestId('menu-section-troupe'));
    await appli.devenir({ ...paye });
    await laisserRepondre();
    expect(sectionAffichee()).toBe('equipe');
  });

  test.each([['réglée', 't-paye'], ['non réglée', 't-impaye']])(
    'équipe %s reçue en cours de session (demande acceptée) : on reste sur « Mon équipe »',
    async (_libelle, teamId) => {
      const appli = monter();
      await appli.devenir(sansEquipe);
      await laisserRepondre();
      expect(sectionAffichee()).toBe('equipe');

      // refreshUser relit le compte : même userId, teamId désormais renseigné.
      await appli.devenir({ ...sansEquipe, teamId, role: 'member' });
      await laisserRepondre();
      expect(getTeam).toHaveBeenCalledWith(teamId);
      expect(sectionAffichee()).toBe('equipe');
      expect(screen.queryByTestId('nav-loading')).not.toBeInTheDocument();
    }
  );
});
