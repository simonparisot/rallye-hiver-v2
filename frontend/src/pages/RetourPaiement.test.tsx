import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GamePanels from './GamePanels';
import { teamAPI } from '../services/api';
import { DELAIS_RELECTURE } from '../components/RetourPaiement';
import { User } from '../types';

/**
 * Retour de Stripe Checkout. Le serveur renvoie sur
 * `/team/<id>?payment=success|cancelled` ; la route attrape-tout sert
 * GamePanels, qui doit ouvrir « Mon équipe », dire ce qui s'est passé, relire
 * l'équipe jusqu'à la voir payée (le webhook peut arriver après le joueur),
 * puis nettoyer l'adresse.
 */

const capitaine: User = { userId: 'u-cap', email: 'c@x.org', displayName: 'Cap', teamId: 't-1', role: 'leader' };
let mockAuth: { user: User | null; loading: boolean } = { user: capitaine, loading: false };
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ ...mockAuth, login: jest.fn(), signup: jest.fn(), logout: jest.fn(), refreshUser: jest.fn() }),
}));

jest.mock('../services/statutJeu', () => ({
  useStatutJeu: () => ({ data: { phase: 'avant-lancement', launchAt: '2026-12-21T21:50:00+01:00', themeOfficiel: false }, isLoading: false }),
  phaseParDefaut: () => 'avant-lancement',
}));

// GamePanels mène l'intrigue du jeu de l'oie à son plateau (useNavigate).
// react-router-dom 7 n'est pas résolu par le Jest de react-scripts (champ
// « exports ») : il est simulé, sans objet ici.
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });

jest.mock('../services/api', () => ({ teamAPI: { getTeam: jest.fn() } }));
jest.mock('../services/gameService', () => {
  const enigmes = async () => [{ id: 'e1', title: 'Première', order: 1, isSolved: false }];
  return {
    getEnigmasWithProgress: enigmes,
    getEnigmasPreview: enigmes,
    getParcoursWithAccess: async () => [],
    getParcoursPreview: async () => [],
  };
});

jest.mock('../components/panels/EnigmasPanel', () => () => <div>enigmes</div>);
jest.mock('../components/panels/ParcoursPanel', () => () => null);
// Le panneau de l'équipe : on vérifie seulement qu'il masque le bouton de
// paiement tant que la confirmation est attendue.
jest.mock('../components/panels/StatsPanel', () => (props: { paiementRecu?: boolean }) => (
  <div data-testid="stats" data-paiement-recu={String(!!props.paiementRecu)} />
));
jest.mock('../components/panels/GeneralInfoPanel', () => () => null);
jest.mock('../components/panels/EditionInfoPanel', () => () => null);
jest.mock('../components/panels/AuthPanel', () => () => null);
jest.mock('../components/panels/AnnonceLancement', () => ({ AnnonceLancementParcours: () => null }));
jest.mock('../components/CompteMenu', () => () => null);
jest.mock('../components/ModaleMotDePasse', () => () => null);
jest.mock('../components/MenuMobile', () => () => null);

const getTeam = teamAPI.getTeam as jest.Mock;
const equipe = (hasPaid: boolean) => ({ teamId: 't-1', teamName: 'Givrés', leaderId: 'u-cap', members: [], hasPaid });

/** Avance l'horloge, puis laisse promesses et notifications de React Query passer. */
async function avancer(ms: number) {
  act(() => { jest.advanceTimersByTime(ms); });
  for (let i = 0; i < 5; i++) {
    await act(async () => { await Promise.resolve(); });
    act(() => { jest.advanceTimersByTime(0); });
  }
}

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GamePanels />
    </QueryClientProvider>
  );
}

const message = () => screen.queryByTestId('retour-paiement');
const sectionEquipeVisible = () => !screen.getByTestId('nav-panel-stats').hidden;

beforeEach(() => {
  jest.useFakeTimers();
  mockAuth = { user: capitaine, loading: false };
  getTeam.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
  window.history.replaceState(null, '', '/');
});

test('retour réussi, webhook en retard : « Mon équipe », message, relecture, puis adresse nettoyée', async () => {
  window.history.replaceState(null, '', '/team/t-1?payment=success');
  getTeam.mockResolvedValueOnce(equipe(false)).mockResolvedValue(equipe(true));

  monter();
  await avancer(0);

  expect(sectionEquipeVisible()).toBe(true);
  expect(message()).toHaveAttribute('data-etat', 'attente');
  expect(message()).toHaveTextContent('Paiement reçu');
  expect(screen.getByTestId('stats')).toHaveAttribute('data-paiement-recu', 'true');
  // L'adresse n'est pas encore nettoyée : un rechargement relancerait l'attente.
  expect(window.location.pathname).toBe('/team/t-1');
  expect(getTeam).toHaveBeenCalledTimes(1);

  await avancer(DELAIS_RELECTURE[0]);

  expect(getTeam).toHaveBeenCalledTimes(2);
  expect(message()).toHaveAttribute('data-etat', 'confirme');
  expect(message()).toHaveTextContent('est confirmée');
  expect(screen.getByTestId('stats')).toHaveAttribute('data-paiement-recu', 'false');
  expect(window.location.pathname + window.location.search).toBe('/');
  // Les onglets du jeu sont ouverts, mais on reste sur « Mon équipe ».
  expect(screen.getByTestId('nav-vers-enigmes')).not.toBeDisabled();
  expect(sectionEquipeVisible()).toBe(true);

  // Plus aucune relecture une fois le paiement vu.
  await avancer(60000);
  expect(getTeam).toHaveBeenCalledTimes(2);

  fireEvent.click(screen.getByRole('button', { name: 'Fermer le message' }));
  expect(message()).toBeNull();
});

test('retour réussi, paiement jamais confirmé : quelques relectures, puis on cesse', async () => {
  window.history.replaceState(null, '', '/team/t-1?payment=success');
  getTeam.mockResolvedValue(equipe(false));

  monter();
  await avancer(0);
  for (const delai of DELAIS_RELECTURE) await avancer(delai);

  expect(getTeam).toHaveBeenCalledTimes(1 + DELAIS_RELECTURE.length);
  expect(message()).toHaveAttribute('data-etat', 'tarde');
  expect(message()).toHaveTextContent('rechargez la page');
  // Pas d'invitation à payer une seconde fois.
  expect(screen.getByTestId('stats')).toHaveAttribute('data-paiement-recu', 'true');
  expect(window.location.pathname + window.location.search).toBe('/');

  await avancer(120000);
  expect(getTeam).toHaveBeenCalledTimes(1 + DELAIS_RELECTURE.length);
});

test('retour réussi, équipe déjà payée : « Mon équipe » et confirmation, pas les énigmes', async () => {
  window.history.replaceState(null, '', '/team/t-1?payment=success');
  getTeam.mockResolvedValue(equipe(true));

  monter();
  await avancer(0);

  expect(sectionEquipeVisible()).toBe(true);
  expect(message()).toHaveAttribute('data-etat', 'confirme');
  expect(window.location.pathname + window.location.search).toBe('/');
  await avancer(30000);
  expect(getTeam).toHaveBeenCalledTimes(1);
});

test('retour annulé : « Mon équipe », message neutre, adresse nettoyée, aucune relecture', async () => {
  window.history.replaceState(null, '', '/team/t-1?payment=cancelled');
  getTeam.mockResolvedValue(equipe(false));

  monter();
  await avancer(0);

  expect(sectionEquipeVisible()).toBe(true);
  expect(message()).toHaveAttribute('data-etat', 'annule');
  expect(message()).toHaveTextContent('Paiement annulé');
  expect(screen.getByTestId('stats')).toHaveAttribute('data-paiement-recu', 'false');
  expect(window.location.pathname + window.location.search).toBe('/');

  await avancer(30000);
  expect(getTeam).toHaveBeenCalledTimes(1);
});

test('sans paramètre de paiement : aucun message, équipe payée sur les énigmes', async () => {
  getTeam.mockResolvedValue(equipe(true));
  monter();
  await avancer(0);
  expect(message()).toBeNull();
  expect(sectionEquipeVisible()).toBe(false);
});
