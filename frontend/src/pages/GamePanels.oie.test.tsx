import React from 'react';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { User } from '../types';

/**
 * L'intrigue du jeu de l'oie s'affiche comme les autres, énoncé PDF compris,
 * quel que soit le chemin de sélection (liste du grand écran, menu du
 * téléphone et de la tablette, sélection automatique). À la place du mot de
 * passe et du souffleur, un grand bouton mène à son plateau (/oie).
 */

// L'identifiant est lu à l'import des éditions : il est posé avant.
const ID_OIE = 'id-oie';
process.env.REACT_APP_OIE_ENIGMA_ID = ID_OIE;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const GamePanels = require('./GamePanels').default;

const paye: User = { userId: 'u-paye', email: 'p@x.org', displayName: 'Payé', teamId: 't-paye', role: 'leader' };

jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, loading: false, login: jest.fn(), signup: jest.fn(), logout: jest.fn(), refreshUser: jest.fn() }),
}));
let mockUser: User = { userId: 'u-paye', email: 'p@x.org', displayName: 'Payé', teamId: 't-paye', role: 'leader' };

jest.mock('../services/statutJeu', () => ({
  CLE_STATUT_JEU: ['game-status'],
  useStatutJeu: () => ({ data: { phase: 'lance', launchAt: '2026-12-21T20:00:00+01:00', themeOfficiel: true }, isLoading: false }),
  phaseParDefaut: () => 'lance',
}));

// react-router-dom 7 n'est pas résolu par le Jest de react-scripts (champ
// « exports ») : navigate est simulé, et c'est lui qu'on observe.
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });

jest.mock('../services/api', () => ({ teamAPI: { getTeam: async () => ({ teamId: 't-paye', hasPaid: true }) } }));

let mockEnigmes: { id: string; title: string; order: number; isSolved: boolean; pdfUrl?: string }[] = [];
jest.mock('../services/gameService', () => ({
  getEnigmasWithProgress: async () => mockEnigmes,
  getEnigmasPreview: async () => mockEnigmes,
  getParcoursWithAccess: async () => [],
  getParcoursPreview: async () => [],
  submitPasswordAttempt: jest.fn(),
}));

jest.mock('../components/PDFViewer', () => (props: { pdfUrl: string }) => <div data-testid="pdf" data-url={props.pdfUrl} />);
jest.mock('../components/panels/HintRequestSection', () => () => null);
jest.mock('../components/panels/ParcoursPanel', () => () => <div>tournees</div>);
jest.mock('../components/panels/StatsPanel', () => () => <div>mon equipe</div>);
jest.mock('../components/panels/GeneralInfoPanel', () => () => null);
jest.mock('../components/panels/EditionInfoPanel', () => () => null);
jest.mock('../components/panels/AuthPanel', () => () => null);
jest.mock('../components/CompteMenu', () => () => null);
jest.mock('../components/ModaleMotDePasse', () => () => null);

const ORDINAIRES = [
  { id: 'e1', title: 'Première', order: 1, isSolved: false, pdfUrl: 'https://cdn.test/e1.pdf' },
  { id: 'e2', title: 'Seconde', order: 2, isSolved: false, pdfUrl: 'https://cdn.test/e2.pdf' },
];
const OIE = { id: ID_OIE, title: 'Jacques a dit (Jeu de l\'oie)', order: 9, isSolved: false, pdfUrl: 'https://cdn.test/oie.pdf' };

async function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GamePanels />
    </QueryClientProvider>
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const pdfAffiche = () => screen.queryAllByTestId('pdf').map((el) => el.getAttribute('data-url'));

/** Ouvre le menu du téléphone, déplie les intrigues et choisit celle titrée. */
function choisirDansLeMenu(titre: string) {
  fireEvent.click(screen.getByTestId('menu-burger'));
  const tiroir = screen.getByTestId('menu-tiroir');
  fireEvent.click(within(tiroir).getByTestId('menu-section-enigmes'));
  fireEvent.click(within(tiroir).getByText(titre));
}

beforeEach(() => {
  mockUser = paye;
  mockNavigate.mockReset();
  document.body.style.overflow = '';
});

const bouton = () => screen.queryByRole('button', { name: 'Accéder au plateau' });
const champMdp = () => screen.queryByTestId('enigma-password-input');
const attendre = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

test('menu du téléphone : l\'intrigue de l\'oie s\'affiche avec son PDF et le bouton, sans mot de passe', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  choisirDansLeMenu(OIE.title);
  await attendre();

  expect(mockNavigate).not.toHaveBeenCalled();
  expect(screen.queryByTestId('menu-tiroir')).not.toBeInTheDocument();
  expect(pdfAffiche()).toEqual(['https://cdn.test/oie.pdf']);
  expect(bouton()).toBeInTheDocument();
  expect(champMdp()).not.toBeInTheDocument();
  // Le bouton précède l'énoncé.
  expect(bouton()!.compareDocumentPosition(screen.getByTestId('pdf')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(bouton()!);
  expect(mockNavigate).toHaveBeenCalledWith('/oie');
});

test('liste du grand écran : l\'intrigue de l\'oie s\'affiche avec son PDF et le bouton, qui mène à /oie', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  fireEvent.click(screen.getByTestId('enigma-card-9'));

  expect(mockNavigate).not.toHaveBeenCalled();
  expect(pdfAffiche()).toEqual(['https://cdn.test/oie.pdf']);
  expect(champMdp()).not.toBeInTheDocument();
  expect(screen.getByTestId('enigma-oie-badge-9')).toBeInTheDocument();
  fireEvent.click(bouton()!);
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('/oie');
});

test('sélection automatique : l\'intrigue de l\'oie en tête de liste s\'ouvre comme les autres', async () => {
  mockEnigmes = [OIE, ...ORDINAIRES];
  await monter();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(pdfAffiche()).toEqual(['https://cdn.test/oie.pdf']);
  expect(bouton()).toBeInTheDocument();
});

test('les autres intrigues ne changent pas : PDF, mot de passe, pas de bouton du plateau (menu et liste)', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  expect(pdfAffiche()).toEqual(['https://cdn.test/e1.pdf']);
  expect(champMdp()).toBeInTheDocument();
  expect(bouton()).not.toBeInTheDocument();

  choisirDansLeMenu('Seconde');
  await attendre();
  expect(pdfAffiche()).toEqual(['https://cdn.test/e2.pdf']);
  expect(champMdp()).toBeInTheDocument();
  expect(bouton()).not.toBeInTheDocument();

  fireEvent.click(screen.getByTestId('enigma-card-9'));
  fireEvent.click(screen.getByTestId('enigma-card-1'));
  expect(pdfAffiche()).toEqual(['https://cdn.test/e1.pdf']);
  expect(champMdp()).toBeInTheDocument();
  expect(bouton()).not.toBeInTheDocument();
  expect(mockNavigate).not.toHaveBeenCalled();
});
