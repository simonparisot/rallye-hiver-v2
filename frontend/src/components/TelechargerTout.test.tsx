import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GamePanels from '../pages/GamePanels';
import { BoutonTelechargerTout, useTelechargementTout } from './TelechargerTout';
import { teamAPI } from '../services/api';
import { Enigma, Parcours, User } from '../types';

/**
 * « Tout télécharger (PDF) » : réservé aux équipes payées, progression dans le
 * bouton, jamais deux assemblages à la fois.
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
jest.mock('../services/api', () => ({ teamAPI: { getTeam: jest.fn() } }));
jest.mock('../services/gameService', () => ({
  getEnigmasWithProgress: async () => [{ id: 'e1', title: 'Première', order: 1, isSolved: false, pdfUrl: 'e1.pdf' }],
  getEnigmasPreview: async () => [],
  getParcoursWithAccess: async () => [],
  getParcoursPreview: async () => [],
}));
jest.mock('./panels/EnigmasPanel', () => () => null);
jest.mock('./panels/ParcoursPanel', () => () => null);
jest.mock('./panels/StatsPanel', () => () => null);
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
  getTeam.mockImplementation(async (id: string) => ({ teamId: id, hasPaid: id === 't-paye' }));
});

describe('visibilité', () => {
  const monter = async (user: User) => {
    mockAuth = { user, loading: false };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GamePanels /></QueryClientProvider>);
    await laisserRepondre();
  };

  test('équipe payée : le bouton est là', async () => {
    await monter({ userId: 'u1', email: 'a@x.org', displayName: 'A', teamId: 't-paye', role: 'leader' });
    expect(screen.getByTestId('telecharger-tout')).toHaveTextContent('Tout télécharger (PDF)');
  });

  test('équipe non payée : pas de bouton', async () => {
    await monter({ userId: 'u2', email: 'b@x.org', displayName: 'B', teamId: 't-impaye', role: 'member' });
    expect(screen.queryByTestId('telecharger-tout')).not.toBeInTheDocument();
  });

  test('sans équipe : pas de bouton', async () => {
    await monter({ userId: 'u3', email: 'c@x.org', displayName: 'C', teamId: null, role: null });
    expect(screen.queryByTestId('telecharger-tout')).not.toBeInTheDocument();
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
