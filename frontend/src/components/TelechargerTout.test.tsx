import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GamePanels from '../pages/GamePanels';
import StatsPanel from './panels/StatsPanel';
import { BoutonTelechargerTout, TelechargementTout, useTelechargementTout } from './TelechargerTout';
import { teamAPI } from '../services/api';
import { setThemeOfficiel } from '../editions';
import { Enigma, Parcours, User } from '../types';

/**
 * « Tout télécharger (PDF) » : dans « Mon équipe », à côté des règles et du
 * lien Discord, réservé aux équipes payées ; progression dans le bouton,
 * jamais deux assemblages à la fois.
 */

// --- L'assemblage est simulé : on pilote sa progression et sa fin. ---
let finir: (() => void) | null = null;
const mockAssembler = jest.fn();
const mockProposer = jest.fn();
jest.mock('../utils/pdfUnique', () => {
  const vrai = jest.requireActual('../utils/pdfUnique');
  return {
    ...vrai,
    assemblerPdf: (...args: unknown[]) => mockAssembler(...args),
    proposerTelechargement: (...args: unknown[]) => mockProposer(...args),
  };
});

let mockAuth: { user: User | null; loading: boolean } = { user: null, loading: false };
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ ...mockAuth, login: jest.fn(), signup: jest.fn(), logout: jest.fn(), refreshUser: jest.fn() }),
}));
jest.mock('../services/statutJeu', () => ({
  useStatutJeu: () => ({ data: { phase: 'lance', launchAt: '2026-12-21T20:00:00+01:00', themeOfficiel: false }, isLoading: false }),
  phaseParDefaut: () => 'lance',
}));
jest.mock('../services/api', () => ({
  teamAPI: { getTeam: jest.fn(), listTeams: jest.fn(async () => ({ teams: [] })) },
  userAPI: { getPendingRequests: jest.fn(async () => ({ requests: [] })) },
  paymentAPI: { createCheckout: jest.fn() },
}));
jest.mock('../services/gameService', () => ({
  getTeamStats: async () => null,
  getEnigmasWithProgress: async () => [{ id: 'e1', title: 'Première', order: 1, isSolved: false, pdfUrl: 'e1.pdf' }],
  getEnigmasPreview: async () => [],
  getParcoursWithAccess: async () => [],
  getParcoursPreview: async () => [],
}));
jest.mock('./panels/EnigmasPanel', () => () => null);
jest.mock('./panels/ParcoursPanel', () => () => null);
// Pour GamePanels, StatsPanel dit seulement s'il a reçu le téléchargement ;
// les tests de StatsPanel plus bas utilisent le vrai composant.
let mockStatsReel = false;
jest.mock('./panels/StatsPanel', () => {
  const vrai = jest.requireActual('./panels/StatsPanel').default;
  return (props: { telechargement?: unknown }) => (mockStatsReel
    ? require("react").createElement(vrai, props)
    : <div data-testid="stats-simule" data-telechargement={props.telechargement ? 'oui' : 'non'} />);
});
jest.mock('./panels/AnnonceLancement', () => ({ AnnonceLancementParcours: () => null }));
jest.mock('./CompteMenu', () => () => null);
jest.mock('./ModaleMotDePasse', () => () => null);
jest.mock('./MenuMobile', () => () => null);

const getTeam = teamAPI.getTeam as jest.Mock;
const laisserRepondre = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  mockAssembler.mockReset();
  mockProposer.mockReset();
  finir = null;
  getTeam.mockReset();
  getTeam.mockImplementation(async (id: string) => ({
    teamId: id, teamName: 'Les Flocons', leaderId: 'u1', hasPaid: id === 't-paye',
    members: [{ userId: 'u1', displayName: 'A' }], pendingRequests: [],
  }));
});

const payeur: User = { userId: 'u1', email: 'a@x.org', displayName: 'A', teamId: 't-paye', role: 'leader' };

describe('GamePanels ne le confie à « Mon équipe » que pour une équipe payée', () => {
  const monter = async (user: User) => {
    mockStatsReel = false;
    mockAuth = { user, loading: false };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GamePanels /></QueryClientProvider>);
    await laisserRepondre();
  };

  test('équipe payée : transmis, et plus de bouton au-dessus des sections', async () => {
    await monter(payeur);
    expect(await screen.findByTestId('stats-simule')).toHaveAttribute('data-telechargement', 'oui');
    expect(screen.queryByTestId('telecharger-tout')).not.toBeInTheDocument();
  });

  test('équipe non payée : rien', async () => {
    await monter({ userId: 'u2', email: 'b@x.org', displayName: 'B', teamId: 't-impaye', role: 'member' });
    expect(await screen.findByTestId('stats-simule')).toHaveAttribute('data-telechargement', 'non');
  });

  test('sans équipe : rien', async () => {
    await monter({ userId: 'u3', email: 'c@x.org', displayName: 'C', teamId: null, role: null });
    expect(await screen.findByTestId('stats-simule')).toHaveAttribute('data-telechargement', 'non');
  });
});

describe('« Mon équipe » : la rangée des actions', () => {
  const faux: TelechargementTout = {
    etat: { phase: 'repos' }, lancer: jest.fn(), libelle: 'Tout télécharger (PDF)', message: null, enCours: false,
  };
  const monter = async (user: User, telechargement?: TelechargementTout) => {
    mockStatsReel = true;
    mockAuth = { user, loading: false };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StatsPanel isCompact={false} telechargement={telechargement} /></QueryClientProvider>);
    await laisserRepondre();
  };
  afterEach(() => act(() => setThemeOfficiel(false)));

  test('habillage officiel : règles, Discord et téléchargement côte à côte', async () => {
    act(() => setThemeOfficiel(true));
    await monter(payeur, faux);
    const rangee = await screen.findByTestId('tableau-actions');
    expect(rangee).toContainElement(screen.getByTestId('regles-ouvrir'));
    expect(rangee).toContainElement(screen.getByTestId('lien-discord'));
    expect(rangee).toContainElement(screen.getByTestId('telecharger-tout'));
  });

  test('habillage neutre : le téléchargement seul', async () => {
    act(() => setThemeOfficiel(false));
    await monter(payeur, faux);
    const rangee = await screen.findByTestId('tableau-actions');
    expect(rangee).toContainElement(screen.getByTestId('telecharger-tout'));
    expect(screen.queryByTestId('regles-ouvrir')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lien-discord')).not.toBeInTheDocument();
  });

  test('équipe non payée : pas de bouton, ni de rangée sous le neutre', async () => {
    act(() => setThemeOfficiel(false));
    await monter({ userId: 'u2', email: 'b@x.org', displayName: 'B', teamId: 't-impaye', role: 'member' });
    expect(await screen.findByTestId('stats-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('telecharger-tout')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tableau-actions')).not.toBeInTheDocument();
  });
});

describe('progression et verrou', () => {
  const enigmas = [
    { id: 'e2', title: 'Deux', order: 2, pdfUrl: 'e2.pdf' },
    { id: 'e1', title: 'Un', order: 1, pdfUrl: 'e1.pdf' },
  ] as Enigma[];
  const parcours = [{ id: 'p1', title: 'Verrou', order: 1, isUnlocked: false }] as Parcours[];

  const Banc = () => <BoutonTelechargerTout telechargement={useTelechargementTout(enigmas, parcours, true)} />;

  test('affiche la progression, ignore un second clic, puis propose le fichier', async () => {
    mockAssembler.mockImplementation(async (docs: unknown[], opts: { onProgression: (f: number, t: number) => void }) => {
      opts.onProgression(1, docs.length);
      await new Promise<void>((r) => { finir = r; });
      opts.onProgression(2, docs.length);
      return { octets: new Uint8Array([1]), pages: 2, echecs: [] };
    });

    render(<Banc />);
    const bouton = screen.getByTestId('telecharger-tout');
    fireEvent.click(bouton);
    fireEvent.click(bouton);
    await laisserRepondre();

    expect(bouton).toHaveTextContent('Préparation… 1/2');
    expect(bouton).not.toBeDisabled();
    expect(bouton).toHaveAttribute('aria-busy', 'true');

    fireEvent.click(bouton); // pendant la préparation
    await laisserRepondre();
    expect(mockAssembler).toHaveBeenCalledTimes(1);

    // La tournée verrouillée (sans PDF) n'est pas demandée ; ordre par numéro.
    const docs = mockAssembler.mock.calls[0][0] as { url: string }[];
    expect(docs.map((d) => d.url)).toEqual(['e1.pdf', 'e2.pdf']);

    await act(async () => { finir!(); });
    await laisserRepondre();
    expect(mockProposer).toHaveBeenCalledTimes(1);
    expect(mockProposer.mock.calls[0][1]).toMatch(/^Rallye d'Hiver 2027 – .+\.pdf$/);
    expect(bouton).toHaveTextContent('Tout télécharger (PDF)');
    expect(screen.getByTestId('telecharger-tout-message')).toHaveTextContent('PDF prêt : 2 documents.');

    // Une fois fini, on peut relancer.
    fireEvent.click(bouton);
    await laisserRepondre();
    expect(mockAssembler).toHaveBeenCalledTimes(2);
  });

  test('signale le nombre de documents indisponibles', async () => {
    mockAssembler.mockResolvedValue({ octets: new Uint8Array([1]), pages: 2, echecs: ['Un'] });
    render(<Banc />);
    fireEvent.click(screen.getByTestId('telecharger-tout'));
    await laisserRepondre();
    await laisserRepondre();
    expect(screen.getByTestId('telecharger-tout-message')).toHaveTextContent('1 document sur 2 est indisponible');
  });

  test('un échec complet le dit, et le bouton reste utilisable', async () => {
    mockAssembler.mockRejectedValue(new Error('boum'));
    render(<Banc />);
    fireEvent.click(screen.getByTestId('telecharger-tout'));
    await laisserRepondre();
    await laisserRepondre();
    expect(screen.getByTestId('telecharger-tout-message')).toHaveTextContent("n'a pas pu être préparé");
    expect(mockProposer).not.toHaveBeenCalled();
  });
});
