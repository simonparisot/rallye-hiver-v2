import React from 'react';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { User } from '../types';

/**
 * L'intrigue du jeu de l'oie mène à son plateau (/oie), quel que soit le
 * chemin de sélection : liste du grand écran, menu du téléphone et de la
 * tablette, sélection automatique. Le menu l'ouvrait comme une intrigue
 * ordinaire, avec son PDF.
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
  useStatutJeu: () => ({ data: { phase: 'lance', launchAt: '2026-12-21T21:50:00+01:00', themeOfficiel: true }, isLoading: false }),
  phaseParDefaut: () => 'lance',
}));

// react-router-dom 7 n'est pas résolu par le Jest de react-scripts (champ
// « exports ») : navigate est simulé, et c'est lui qu'on observe.
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ to, children, ...reste }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...reste} onClick={(e) => { e.preventDefault(); mockNavigate(to); }}>{children}</a>
  ),
}), { virtual: true });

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

test('sélection automatique : l\'intrigue de l\'oie, même en tête de liste, est sautée', async () => {
  mockEnigmes = [OIE, ...ORDINAIRES];
  await monter();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(pdfAffiche()).toEqual(['https://cdn.test/e1.pdf']);
});

test('menu du téléphone : choisir l\'intrigue de l\'oie mène à /oie, ferme le menu, sans PDF', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  choisirDansLeMenu(OIE.title);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(mockNavigate).toHaveBeenCalledWith('/oie');
  expect(screen.queryByTestId('menu-tiroir')).not.toBeInTheDocument();
  // Ce qui était affiché reste affiché : jamais le PDF de l'oie.
  expect(pdfAffiche()).toEqual(['https://cdn.test/e1.pdf']);
  expect(document.body.style.overflow).toBe('');
});

test('menu du téléphone : une intrigue ordinaire s\'ouvre comme avant, avec son PDF', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  choisirDansLeMenu('Seconde');
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  expect(mockNavigate).not.toHaveBeenCalled();
  expect(screen.queryByTestId('menu-tiroir')).not.toBeInTheDocument();
  expect(pdfAffiche()).toEqual(['https://cdn.test/e2.pdf']);
  expect(screen.getByTestId('enigma-password-input')).toBeInTheDocument();
});

test('liste du grand écran : l\'intrigue de l\'oie mène à /oie, les autres ouvrent leur PDF', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  await monter();
  fireEvent.click(screen.getByTestId('enigma-card-2'));
  expect(pdfAffiche()).toEqual(['https://cdn.test/e2.pdf']);

  expect(mockNavigate).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId('enigma-card-9'));
  expect(mockNavigate).toHaveBeenCalledWith('/oie');
  expect(pdfAffiche()).toEqual(['https://cdn.test/e2.pdf']);
});

test('seule intrigue de la liste : rien n\'est sélectionné, et jamais son PDF', async () => {
  mockEnigmes = [OIE];
  await monter();
  expect(pdfAffiche()).toEqual([]);
  expect(screen.queryByTestId('enigma-password-input')).not.toBeInTheDocument();
});

test('garde de dernier recours : l\'intrigue de l\'oie sélectionnée n\'affiche ni PDF ni mot de passe, mais un lien vers le plateau', async () => {
  mockEnigmes = [...ORDINAIRES, OIE];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const EnigmasPanel = require('../components/panels/EnigmasPanel').default;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EnigmasPanel isExpanded isCompact={false} onExpand={() => {}} selectionId={ID_OIE} onSelectionner={() => {}} />
    </QueryClientProvider>
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  expect(pdfAffiche()).toEqual([]);
  expect(screen.queryByTestId('enigma-password-input')).not.toBeInTheDocument();
  const lien = within(screen.getByTestId('enigma-oie-lien')).getByRole('link');
  expect(lien).toHaveAttribute('href', '/oie');
  fireEvent.click(lien);
  expect(mockNavigate).toHaveBeenCalledWith('/oie');
});
