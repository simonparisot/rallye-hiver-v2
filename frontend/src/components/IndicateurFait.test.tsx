import React from 'react';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { User, Enigma, Parcours } from '../types';
import { accorder, edition } from '../editions';

/**
 * Listes d'intrigues et de tournées : une entrée résolue (ou réalisée) a
 * exactement le même rendu que les autres, plus un petit signe (étiquette sur
 * ordinateur, coche sur téléphone) au texte accessible. Le titre complet est
 * en attribut title.
 */

const mockUser: User = { userId: 'u-1', email: 'u@x.org', displayName: 'U', teamId: 't-1', role: 'leader' };
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false, logout: jest.fn() }) }));
jest.mock('../services/statutJeu', () => ({
  CLE_STATUT_JEU: ['game-status'],
  useStatutJeu: () => ({ data: { phase: 'lance', launchAt: '2026-12-21T20:00:00+01:00', themeOfficiel: false }, isLoading: false }),
  phaseParDefaut: () => 'lance',
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('../services/api', () => ({
  teamAPI: { getTeam: async () => ({ teamId: 't-1', hasPaid: true }) },
  parcoursAPI: { submitAttempt: jest.fn() },
}));

const LONG = "Je me presse de rire de tout, de peur d'être obligé d'en pleurer";
const ENIGMES: Enigma[] = [
  { id: 'e5', title: 'Pas de trêve pour la baisse de la consommation', order: 5, isSolved: true, points: 10, attemptCount: 1, hintsCount: 0, hintsRequested: 0 },
  { id: 'e10', title: LONG, order: 10, isSolved: false, points: 10, attemptCount: 0, hintsCount: 0, hintsRequested: 0 },
  { id: 'e16', title: 'La métamorphose du salon de Dublin', order: 16, isSolved: true, points: 10, attemptCount: 1, hintsCount: 0, hintsRequested: 0 },
] as Enigma[];
const TOURNEES: Parcours[] = [
  { id: 'p1', title: 'Tournée A : Le grand départ', order: 1, isUnlocked: true, isCompleted: true, hasPassword: true, requiredEnigmas: 0, solvedEnigmas: 0 },
  { id: 'p8', title: "Tournée H : On ne fait pas d'omelette sans casser des œufs", order: 8, isUnlocked: true, isCompleted: false, hasPassword: true, requiredEnigmas: 0, solvedEnigmas: 0 },
] as Parcours[];

jest.mock('../services/gameService', () => ({
  getEnigmasWithProgress: async () => mockListes.enigmes,
  getEnigmasPreview: async () => [],
  getParcoursWithAccess: async () => mockListes.tournees,
  getParcoursPreview: async () => [],
  submitPasswordAttempt: jest.fn(),
}));
const mockListes: { enigmes: Enigma[]; tournees: Parcours[] } = { enigmes: [], tournees: [] };
jest.mock('./PDFViewer', () => () => null);
jest.mock('./panels/HintRequestSection', () => () => null);

// eslint-disable-next-line @typescript-eslint/no-var-requires
const EnigmasPanel = require('./panels/EnigmasPanel').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ParcoursPanel = require('./panels/ParcoursPanel').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const MenuMobile = require('./MenuMobile').default;

const v = edition.vocabulaire;
const RESOLUE = accorder(v.enigme, 'résolue', 'résolu');
const REALISEE = accorder(v.parcours, 'réalisée', 'réalisé');

async function monter(element: React.ReactElement) {
  mockListes.enigmes = ENIGMES;
  mockListes.tournees = TOURNEES;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Classes d'une carte et de tous ses descendants, sans l'indicateur. */
function rendu(carte: HTMLElement): string[] {
  const classes = [carte.className.trim().split(/\s+/).sort().join(' ')];
  carte.querySelectorAll<HTMLElement>('*').forEach((el) => {
    if (el.closest('.indicateur-fait')) return;
    classes.push(`${el.tagName}.${String(el.className).trim().split(/\s+/).sort().join('.')}`);
  });
  return classes;
}

function verifierIndicateur(el: HTMLElement, libelle: string) {
  expect(el).toHaveClass('indicateur-fait');
  // Le libellé est du texte (lu par les lecteurs d'écran) ; la coche est décorative.
  expect(el).toHaveTextContent(libelle);
  expect(within(el).getByText('✓')).toHaveAttribute('aria-hidden', 'true');
}

describe.each([true, false])('liste des intrigues (déployée : %s)', (isExpanded) => {
  test('résolue = même rendu que non résolue, plus l\'indicateur ; titre complet en title', async () => {
    await monter(<EnigmasPanel isExpanded={isExpanded} isCompact={false} onExpand={() => {}} selectionId={null} onSelectionner={() => {}} />);
    const resolue = screen.getByTestId('enigma-card-5');
    const aFaire = screen.getByTestId('enigma-card-10');
    expect(rendu(resolue)).toEqual(rendu(aFaire));

    verifierIndicateur(screen.getByTestId('enigma-solved-badge-5'), RESOLUE);
    expect(within(aFaire).queryByText(RESOLUE)).not.toBeInTheDocument();
    expect(screen.queryByTestId('enigma-solved-badge-10')).not.toBeInTheDocument();

    expect(within(aFaire).getByTitle(LONG)).toHaveTextContent(LONG);
  });
});

test('liste des intrigues : la sélection garde son style', async () => {
  await monter(<EnigmasPanel isExpanded isCompact={false} onExpand={() => {}} selectionId="e16" onSelectionner={() => {}} />);
  expect(screen.getByTestId('enigma-card-16')).toHaveClass('active');
  expect(screen.getByTestId('enigma-card-5')).not.toHaveClass('active');
});

describe.each([true, false])('liste des tournées (déployée : %s)', (isExpanded) => {
  test('réalisée = même rendu que non réalisée, plus l\'indicateur', async () => {
    await monter(<ParcoursPanel isExpanded={isExpanded} isCompact={false} onExpand={() => {}} selectionId={null} onSelectionner={() => {}} />);
    expect(rendu(screen.getByTestId('parcours-card-1'))).toEqual(rendu(screen.getByTestId('parcours-card-8')));
    verifierIndicateur(screen.getByTestId('parcours-completed-badge-1'), REALISEE);
    expect(screen.queryByTestId('parcours-completed-badge-8')).not.toBeInTheDocument();
    expect(screen.getByTitle(TOURNEES[1].title)).toBeInTheDocument();
  });
});

test('menu du téléphone : mêmes lignes, une coche au nom accessible pour les résolues', async () => {
  await monter(
    <MenuMobile section="enigmes" acces enigmas={ENIGMES} parcours={TOURNEES} enigmeId={null} parcoursId={null}
      onChoisirEnigme={() => {}} onChoisirParcours={() => {}} onAllerTroupe={() => {}} onMotDePasse={() => {}} />
  );
  fireEvent.click(screen.getByTestId('menu-burger'));
  fireEvent.click(screen.getByTestId('menu-section-enigmes'));
  fireEvent.click(screen.getByTestId('menu-section-parcours'));
  const tiroir = screen.getByTestId('menu-tiroir');

  const ligne = (titre: string) => within(tiroir).getByTitle(titre).closest('button') as HTMLElement;
  const resolue = ligne(ENIGMES[0].title);
  const aFaire = ligne(LONG);
  expect(resolue.className).toBe(aFaire.className);
  expect(resolue.querySelector('.menu-numero')!.className).toBe(aFaire.querySelector('.menu-numero')!.className);
  expect(within(resolue).getByRole('img', { name: RESOLUE })).toHaveTextContent('✓');
  expect(within(aFaire).queryByRole('img')).not.toBeInTheDocument();

  const realisee = ligne(TOURNEES[0].title);
  const nonRealisee = ligne(TOURNEES[1].title);
  expect(realisee.className).toBe(nonRealisee.className);
  expect(within(realisee).getByRole('img', { name: REALISEE })).toBeInTheDocument();
});
