import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StatsPanel from './StatsPanel';
import { teamAPI, userAPI } from '../../services/api';
import { User } from '../../types';

/**
 * Détrompeur à la création d'une équipe : un nom proche d'une équipe
 * existante fait d'abord proposer de la rejoindre.
 */

const sansEquipe: User = { userId: 'u-1', email: 'n@x.org', displayName: 'Nouveau', teamId: null, role: null };

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: sansEquipe, loading: false, logout: jest.fn(), refreshUser: jest.fn(async () => undefined) }),
}));

jest.mock('../../services/api', () => ({
  teamAPI: {
    listTeams: jest.fn(),
    createTeam: jest.fn(),
    joinTeam: jest.fn(),
    getTeam: jest.fn(),
  },
  userAPI: { getPendingRequests: jest.fn() },
  paymentAPI: { createCheckout: jest.fn() },
}));
jest.mock('../../services/gameService', () => ({ getTeamStats: jest.fn() }));

const listTeams = teamAPI.listTeams as jest.Mock;
const createTeam = teamAPI.createTeam as jest.Mock;
const joinTeam = teamAPI.joinTeam as jest.Mock;
const getPendingRequests = userAPI.getPendingRequests as jest.Mock;

const EQUIPES = [
  { teamId: 't-malco', teamName: 'les malcomprenants', memberCount: 3, hasPaid: true },
  { teamId: 't-chats', teamName: 'Les chats', memberCount: 2, hasPaid: false },
  { teamId: 't-tortues', teamName: 'Les tortues', memberCount: 1, hasPaid: false },
  { teamId: 't-tortuez', teamName: 'Tortuez', memberCount: 4, hasPaid: false },
];

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <StatsPanel isCompact={false} />
    </QueryClientProvider>
  );
}

/** Attend que la liste des équipes soit affichée (requête de la page). */
async function listeChargee() {
  await screen.findByTestId('team-list');
}

function saisirEtValider(nom: string) {
  fireEvent.change(screen.getByTestId('team-name-input'), { target: { value: nom } });
  fireEvent.click(screen.getByTestId('team-create-submit'));
}

beforeEach(() => {
  listTeams.mockReset().mockResolvedValue({ teams: EQUIPES });
  createTeam.mockReset().mockResolvedValue({ teamId: 't-new', teamName: 'x', leaderId: 'u-1', members: ['u-1'] });
  joinTeam.mockReset().mockResolvedValue({ message: 'ok' });
  getPendingRequests.mockReset().mockResolvedValue({ pendingRequests: [] });
});

test('nom proche : encart, sans création ni nouvel appel à la liste', async () => {
  monter();
  await listeChargee();
  expect(listTeams).toHaveBeenCalledTimes(1);

  saisirEtValider('Mal comprenants');

  const encart = await screen.findByTestId('team-similar-notice');
  expect(encart).toHaveTextContent(
    'Une équipe au nom proche existe déjà : « les malcomprenants » (3 membres). Vouliez-vous la rejoindre ?'
  );
  expect(screen.getByTestId('team-similar-join-t-malco')).toHaveTextContent('Demander à rejoindre « les malcomprenants »');
  expect(screen.getByTestId('team-similar-create-anyway')).toHaveTextContent('Créer quand même « Mal comprenants »');
  expect(screen.getByTestId('team-similar-edit-name')).toHaveTextContent('Modifier le nom');
  // Le focus est porté sur l'encart, pour le clavier et les lecteurs d'écran.
  expect(screen.getByText(/^Une équipe au nom proche/)).toHaveFocus();
  expect(createTeam).not.toHaveBeenCalled();
  expect(listTeams).toHaveBeenCalledTimes(1);
});

test('« Demander à rejoindre » passe par la demande d\'adhésion', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Malcomprenants');
  fireEvent.click(await screen.findByTestId('team-similar-join-t-malco'));

  await waitFor(() => expect(joinTeam).toHaveBeenCalledWith('t-malco'));
  expect(createTeam).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByTestId('team-similar-notice')).not.toBeInTheDocument());
});

test('échec de la demande : message dans l\'encart, qui reste ouvert', async () => {
  joinTeam.mockRejectedValue({ response: { data: { error: 'Team not found' } } });
  monter();
  await listeChargee();
  saisirEtValider('Malcomprenants');
  fireEvent.click(await screen.findByTestId('team-similar-join-t-malco'));

  expect(await screen.findByTestId('team-similar-join-error')).toBeInTheDocument();
  expect(screen.getByTestId('team-similar-notice')).toBeInTheDocument();
});

test('« Créer quand même » crée l\'équipe sous le nom saisi', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Mal comprenants');
  fireEvent.click(await screen.findByTestId('team-similar-create-anyway'));

  await waitFor(() => expect(createTeam).toHaveBeenCalledWith('Mal comprenants'));
  expect(createTeam).toHaveBeenCalledTimes(1);
  expect(joinTeam).not.toHaveBeenCalled();
});

test('« Modifier le nom » rend le formulaire, nom conservé et focus sur le champ', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Mal comprenants');
  fireEvent.click(await screen.findByTestId('team-similar-edit-name'));

  const champ = screen.getByTestId('team-name-input');
  expect(champ).toHaveValue('Mal comprenants');
  await waitFor(() => expect(champ).toHaveFocus());
  expect(createTeam).not.toHaveBeenCalled();
});

test('Échap referme l\'encart comme « Modifier le nom »', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Mal comprenants');
  fireEvent.keyDown(await screen.findByTestId('team-similar-notice'), { key: 'Escape' });
  expect(screen.queryByTestId('team-similar-notice')).not.toBeInTheDocument();
  expect(screen.getByTestId('team-name-input')).toBeInTheDocument();
});

test('plusieurs équipes proches : toutes listées, chacune avec son bouton', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Tortues');

  const encart = await screen.findByTestId('team-similar-notice');
  expect(encart).toHaveTextContent('Des équipes aux noms proches existent déjà. Vouliez-vous rejoindre l\'une d\'elles ?');
  expect(screen.getByTestId('team-similar-join-t-tortues')).toHaveTextContent('« Les tortues »');
  expect(screen.getByTestId('team-similar-join-t-tortuez')).toHaveTextContent('« Tortuez »');
  fireEvent.click(screen.getByTestId('team-similar-join-t-tortuez'));
  await waitFor(() => expect(joinTeam).toHaveBeenCalledWith('t-tortuez'));
});

test('nom unique : création directe, sans encart', async () => {
  monter();
  await listeChargee();
  saisirEtValider('Les Zigotos');

  await waitFor(() => expect(createTeam).toHaveBeenCalledWith('Les Zigotos'));
  expect(screen.queryByTestId('team-similar-notice')).not.toBeInTheDocument();
  expect(listTeams).toHaveBeenCalledTimes(1);
});

test('liste pas encore chargée : un seul GET /teams à la validation', async () => {
  // La requête de la page échoue : la liste n'est pas en cache.
  listTeams.mockRejectedValueOnce(new Error('réseau'));
  monter();
  await screen.findByTestId('team-list-empty');
  expect(listTeams).toHaveBeenCalledTimes(1);

  saisirEtValider('Malcomprenants');
  expect(await screen.findByTestId('team-similar-notice')).toBeInTheDocument();
  expect(listTeams).toHaveBeenCalledTimes(2);
  expect(createTeam).not.toHaveBeenCalled();
});

test('liste indisponible à la validation : création normale, sans blocage', async () => {
  listTeams.mockRejectedValue(new Error('réseau'));
  monter();
  await screen.findByTestId('team-list-empty');

  await act(async () => { saisirEtValider('Malcomprenants'); });
  await waitFor(() => expect(createTeam).toHaveBeenCalledWith('Malcomprenants'));
  expect(listTeams).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId('team-similar-notice')).not.toBeInTheDocument();
});
