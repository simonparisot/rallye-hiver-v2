import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StatsPanel from './StatsPanel';
import { teamAPI, userAPI } from '../../services/api';
import { User } from '../../types';
import { RELECTURE_ADHESION_MS } from '../../utils/resynchroEquipe';

/**
 * Compte rangé dans une équipe côté serveur alors que la page le croit sans
 * équipe : demande acceptée pendant que la page était ouverte.
 */

// Faux AuthContext à état : refreshUser relit le compte via mockGetMe.
const mockGetMe = jest.fn();
const mockRefreshUser = jest.fn();
jest.mock('../../contexts/AuthContext', () => {
  const R = require('react');
  const Ctx = R.createContext(null);
  return { MockAuthCtx: Ctx, useAuth: () => R.useContext(Ctx) };
});
const { MockAuthCtx } = jest.requireMock('../../contexts/AuthContext');

jest.mock('../../services/api', () => ({
  teamAPI: {
    listTeams: jest.fn(),
    createTeam: jest.fn(),
    joinTeam: jest.fn(),
    getTeam: jest.fn(),
    cancelJoinRequest: jest.fn(),
  },
  userAPI: { getPendingRequests: jest.fn() },
  paymentAPI: { createCheckout: jest.fn() },
}));
jest.mock('../../services/gameService', () => ({ getTeamStats: jest.fn(async () => null) }));

const listTeams = teamAPI.listTeams as jest.Mock;
const joinTeam = teamAPI.joinTeam as jest.Mock;
const createTeam = teamAPI.createTeam as jest.Mock;
const getTeam = teamAPI.getTeam as jest.Mock;
const cancelJoinRequest = teamAPI.cancelJoinRequest as jest.Mock;
const getPendingRequests = userAPI.getPendingRequests as jest.Mock;

const sansEquipe: User = { userId: 'u-1', email: 'j@x.org', displayName: 'Joueuse', teamId: null, role: null };
const dansLitotes: User = { ...sansEquipe, teamId: 't-lit', role: 'member' };
const LITOTES = {
  teamId: 't-lit', teamName: 'Litotes', leaderId: 'u-cap', hasPaid: false,
  members: [{ userId: 'u-cap', displayName: 'Capitaine' }, { userId: 'u-1', displayName: 'Joueuse' }],
  pendingRequests: [],
};
const DEJA = { response: { status: 400, data: { error: 'You are already in a team' } } };

const FauxAuth: React.FC<{ initial: User; children: React.ReactNode }> = ({ initial, children }) => {
  const [user, setUser] = useState<User | null>(initial);
  mockRefreshUser.mockImplementation(async () => setUser(await mockGetMe()));
  return (
    <MockAuthCtx.Provider value={{ user, loading: false, logout: () => setUser(null), refreshUser: mockRefreshUser }}>
      {children}
    </MockAuthCtx.Provider>
  );
};

function monter(initial: User = sansEquipe) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalider = jest.spyOn(client, 'invalidateQueries');
  const rendu = render(
    <QueryClientProvider client={client}>
      <FauxAuth initial={initial}>
        <StatsPanel isCompact={false} />
      </FauxAuth>
    </QueryClientProvider>
  );
  return { ...rendu, invalider };
}

function clesInvalidees(invalider: jest.SpyInstance) {
  return invalider.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
}

beforeEach(() => {
  mockGetMe.mockReset().mockResolvedValue(dansLitotes);
  mockRefreshUser.mockReset();
  listTeams.mockReset().mockResolvedValue({ teams: [{ teamId: 't-lit', teamName: 'Litotes', memberCount: 2, hasPaid: false }] });
  joinTeam.mockReset().mockRejectedValue(DEJA);
  createTeam.mockReset();
  getTeam.mockReset().mockResolvedValue(LITOTES);
  cancelJoinRequest.mockReset();
  getPendingRequests.mockReset().mockResolvedValue({ pendingRequests: [] });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('réponse « déjà dans une équipe »', () => {
  test('rejoindre : relit le compte, invalide, puis montre la carte d\'équipe', async () => {
    const { invalider } = monter();
    fireEvent.click(await screen.findByTestId('team-join-button-t-lit'));

    expect(await screen.findByTestId('team-card')).toBeInTheDocument();
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('team-name')).toHaveTextContent('Litotes');
    expect(screen.queryByTestId('team-no-team-message')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-already-member-notice')).toHaveTextContent(
      "Vous faites déjà partie d'une équipe : nous avons mis à jour votre page."
    );
    const cles = clesInvalidees(invalider);
    expect(cles).toEqual(expect.arrayContaining(['["team"]', '["all-teams"]', '["pending-requests"]']));
  });

  test('détrompeur : pas de message d\'erreur brut, la vue passe sur l\'équipe', async () => {
    monter();
    await screen.findByTestId('team-list');
    fireEvent.change(screen.getByTestId('team-name-input'), { target: { value: 'Litote' } });
    fireEvent.click(screen.getByTestId('team-create-submit'));
    fireEvent.click(await screen.findByTestId('team-similar-join-t-lit'));

    expect(await screen.findByTestId('team-card')).toBeInTheDocument();
    expect(screen.queryByTestId('team-similar-join-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-already-member-notice')).toBeInTheDocument();
  });

  test('créer : même résynchronisation', async () => {
    createTeam.mockRejectedValue(DEJA);
    listTeams.mockResolvedValue({ teams: [] });
    monter();
    await screen.findByTestId('team-list-empty');
    fireEvent.change(screen.getByTestId('team-name-input'), { target: { value: 'Tout autre nom' } });
    fireEvent.click(screen.getByTestId('team-create-submit'));

    expect(await screen.findByTestId('team-card')).toBeInTheDocument();
    expect(mockRefreshUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('team-create-error')).not.toBeInTheDocument();
  });

  test('annuler une demande déjà acceptée : même résynchronisation', async () => {
    getPendingRequests.mockResolvedValue({ pendingRequests: [{ teamId: 't-lit', teamName: 'Litotes' }] });
    cancelJoinRequest.mockRejectedValue(DEJA);
    monter();
    fireEvent.click(await screen.findByTestId('team-pending-request-cancel-t-lit'));

    expect(await screen.findByTestId('team-card')).toBeInTheDocument();
    expect(screen.getByTestId('team-already-member-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('team-pending-requests-error')).not.toBeInTheDocument();
  });

  test('une autre erreur reste affichée comme avant', async () => {
    joinTeam.mockRejectedValue({ response: { status: 404, data: { error: 'Team not found' } } });
    monter();
    await screen.findByTestId('team-list');
    fireEvent.change(screen.getByTestId('team-name-input'), { target: { value: 'Litote' } });
    fireEvent.click(screen.getByTestId('team-create-submit'));
    fireEvent.click(await screen.findByTestId('team-similar-join-t-lit'));

    expect(await screen.findByTestId('team-similar-join-error')).toBeInTheDocument();
    expect(mockRefreshUser).not.toHaveBeenCalled();
  });
});

describe('relecture du compte pendant une demande en attente', () => {
  test('demande acceptée : la relecture récupère le teamId, puis s\'arrête', async () => {
    jest.useFakeTimers();
    getPendingRequests.mockResolvedValue({ pendingRequests: [{ teamId: 't-lit', teamName: 'Litotes' }] });
    mockGetMe.mockResolvedValueOnce(sansEquipe).mockResolvedValue(dansLitotes);
    const { invalider } = monter();
    await screen.findByTestId('team-pending-request-row-t-lit');
    expect(mockGetMe).not.toHaveBeenCalled();

    // Onglet masqué : pas de relecture.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS); });
    expect(mockGetMe).not.toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    // Première relecture : toujours en attente.
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS); });
    expect(mockGetMe).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('team-card')).not.toBeInTheDocument();

    // Retour du focus : la demande a été acceptée.
    invalider.mockClear();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(mockGetMe).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId('team-card')).toBeInTheDocument();
    expect(clesInvalidees(invalider)).toEqual(expect.arrayContaining(['["team"]', '["all-teams"]', '["pending-requests"]']));

    // Plus aucune relecture.
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS * 4); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(mockGetMe).toHaveBeenCalledTimes(2);
  });

  test('sans demande en attente : aucune relecture', async () => {
    jest.useFakeTimers();
    monter();
    await screen.findByTestId('team-list');
    await waitFor(() => expect(getPendingRequests).toHaveBeenCalled());
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS * 4); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  test('déjà dans une équipe : aucune relecture, ni demande des requêtes en attente', async () => {
    jest.useFakeTimers();
    monter(dansLitotes);
    await screen.findByTestId('team-card');
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS * 4); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(mockGetMe).not.toHaveBeenCalled();
    expect(getPendingRequests).not.toHaveBeenCalled();
  });

  test('déconnexion : la minuterie est arrêtée', async () => {
    jest.useFakeTimers();
    getPendingRequests.mockResolvedValue({ pendingRequests: [{ teamId: 't-lit', teamName: 'Litotes' }] });
    monter();
    await screen.findByTestId('team-pending-request-row-t-lit');
    fireEvent.click(screen.getByTestId('nav-logout-button'));
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS * 4); });
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  test('démontage : la minuterie est arrêtée', async () => {
    jest.useFakeTimers();
    getPendingRequests.mockResolvedValue({ pendingRequests: [{ teamId: 't-lit', teamName: 'Litotes' }] });
    const { unmount } = monter();
    await screen.findByTestId('team-pending-request-row-t-lit');
    unmount();
    await act(async () => { jest.advanceTimersByTime(RELECTURE_ADHESION_MS * 4); });
    expect(mockGetMe).not.toHaveBeenCalled();
  });
});
