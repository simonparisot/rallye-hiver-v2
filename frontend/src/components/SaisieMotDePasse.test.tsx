import React, { useState } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SaisieMotDePasse, { MESSAGE_CHAMP_VIDE } from './SaisieMotDePasse';
import { User } from '../types';

/**
 * Le formulaire de mot de passe des intrigues, des préliminaires et des
 * tournées : le bouton n'est jamais grisé, et un champ vide (ou fait
 * d'espaces) n'envoie rien mais passe en erreur.
 */

/* --- Le composant seul --- */

function Banc({ onEnvoyer, enCours = false }: { onEnvoyer: (m: string) => Promise<unknown>; enCours?: boolean }) {
  const [valeur, setValeur] = useState('');
  return (
    <SaisieMotDePasse
      id="banc" valeur={valeur} onChange={setValeur} onEnvoyer={onEnvoyer} enCours={enCours}
      libelleBouton="Valider" placeholder="Entrez le mot de passe"
      testIdChamp="champ" testIdBouton="bouton"
    />
  );
}

describe('SaisieMotDePasse', () => {
  test('champ vide : clic sans envoi, champ en erreur, message relié, focus dans le champ', () => {
    const onEnvoyer = jest.fn();
    render(<Banc onEnvoyer={onEnvoyer} />);
    const champ = screen.getByTestId('champ');
    const bouton = screen.getByTestId('bouton');

    expect(bouton).not.toBeDisabled();
    expect(champ).not.toHaveAttribute('aria-invalid');
    fireEvent.click(bouton);

    expect(onEnvoyer).not.toHaveBeenCalled();
    expect(champ).toHaveAttribute('aria-invalid', 'true');
    const message = screen.getByText(MESSAGE_CHAMP_VIDE);
    expect(champ).toHaveAttribute('aria-describedby', message.id);
    expect(champ).toHaveFocus();
    expect(bouton).not.toBeDisabled();
  });

  test('champ fait d\'espaces, touche Entrée : rien n\'est envoyé, erreur affichée', () => {
    const onEnvoyer = jest.fn();
    render(<Banc onEnvoyer={onEnvoyer} />);
    const champ = screen.getByTestId('champ');
    fireEvent.change(champ, { target: { value: '   ' } });
    fireEvent.submit(champ.closest('form')!);
    expect(onEnvoyer).not.toHaveBeenCalled();
    expect(screen.getByText(MESSAGE_CHAMP_VIDE)).toBeInTheDocument();
  });

  test('la saisie efface l\'erreur', () => {
    render(<Banc onEnvoyer={jest.fn()} />);
    fireEvent.click(screen.getByTestId('bouton'));
    expect(screen.getByText(MESSAGE_CHAMP_VIDE)).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('champ'), { target: { value: 'a' } });
    expect(screen.queryByText(MESSAGE_CHAMP_VIDE)).not.toBeInTheDocument();
    expect(screen.getByTestId('champ')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByTestId('champ')).not.toHaveAttribute('aria-describedby');
  });

  test('envoi normal : le mot de passe sans espaces autour', () => {
    const onEnvoyer = jest.fn();
    render(<Banc onEnvoyer={onEnvoyer} />);
    fireEvent.change(screen.getByTestId('champ'), { target: { value: '  rideau ' } });
    fireEvent.click(screen.getByTestId('bouton'));
    expect(onEnvoyer).toHaveBeenCalledWith('rideau');
    expect(screen.queryByText(MESSAGE_CHAMP_VIDE)).not.toBeInTheDocument();
  });

  test('deux envois synchrones ne partent qu\'une fois ; le verrou est relâché à la fin de la requête', async () => {
    let regler: () => void = () => {};
    const onEnvoyer = jest.fn(() => new Promise<void>((r) => { regler = r; }));
    render(<Banc onEnvoyer={onEnvoyer} />);
    fireEvent.change(screen.getByTestId('champ'), { target: { value: 'rideau' } });
    const formulaire = screen.getByTestId('champ').closest('form')!;

    await act(async () => {
      fireEvent.submit(formulaire);
      fireEvent.submit(formulaire);
      fireEvent.click(screen.getByTestId('bouton'));
    });
    expect(onEnvoyer).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('bouton')).not.toBeDisabled();

    await act(async () => { regler(); });
    await act(async () => { fireEvent.submit(formulaire); });
    expect(onEnvoyer).toHaveBeenCalledTimes(2);
  });

  test('pendant l\'envoi : bouton actif, occupé, « Vérification… », pas de second envoi', () => {
    const onEnvoyer = jest.fn();
    render(<Banc onEnvoyer={onEnvoyer} enCours />);
    const bouton = screen.getByTestId('bouton');
    expect(bouton).not.toBeDisabled();
    expect(bouton).toHaveAttribute('aria-busy', 'true');
    expect(bouton).toHaveTextContent('Vérification…');
    fireEvent.change(screen.getByTestId('champ'), { target: { value: 'x' } });
    fireEvent.click(bouton);
    expect(onEnvoyer).not.toHaveBeenCalled();
  });
});

/* --- Dans les panneaux : la mutation n'est pas appelée sur un champ vide --- */

const mockSubmitEnigme = jest.fn();
const mockSubmitTournee = jest.fn();
const mockUser: User = { userId: 'u-1', email: 'u@x.org', displayName: 'U', teamId: 't-1', role: 'leader' };

jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
jest.mock('../services/statutJeu', () => ({
  CLE_STATUT_JEU: ['game-status'],
  useStatutJeu: () => ({ data: { phase: 'lance', launchAt: '2026-12-21T21:50:00+01:00', themeOfficiel: true }, isLoading: false }),
  phaseParDefaut: () => 'lance',
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('../services/api', () => ({
  teamAPI: { getTeam: async () => ({ teamId: 't-1', hasPaid: true }) },
  parcoursAPI: { submitAttempt: (...args: unknown[]) => mockSubmitTournee(...args) },
}));
jest.mock('../services/gameService', () => ({
  getEnigmasWithProgress: async () => [{ id: 'e1', title: 'Première', order: 1, isSolved: false, pdfUrl: 'https://cdn.test/e1.pdf' }],
  getEnigmasPreview: async () => [],
  getParcoursWithAccess: async () => [{
    id: 'p1', title: 'Tournée 1', order: 1, isUnlocked: true, isCompleted: false, hasPassword: true,
    requiredEnigmas: 0, solvedEnigmas: 0, pdfUrl: 'https://cdn.test/p1.pdf',
  }],
  getParcoursPreview: async () => [],
  submitPasswordAttempt: (...args: unknown[]) => mockSubmitEnigme(...args),
}));
jest.mock('./PDFViewer', () => () => <div data-testid="pdf" />);
jest.mock('./panels/HintRequestSection', () => () => null);

// eslint-disable-next-line @typescript-eslint/no-var-requires
const EnigmasPanel = require('./panels/EnigmasPanel').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ParcoursPanel = require('./panels/ParcoursPanel').default;

async function monter(element: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  mockSubmitEnigme.mockReset();
  mockSubmitEnigme.mockResolvedValue({ success: false, message: 'Ce n\'est pas le bon mot de passe.' });
  mockSubmitTournee.mockReset();
  mockSubmitTournee.mockResolvedValue({ success: false, message: 'Ce n\'est pas le bon mot de passe.' });
});

describe.each([
  ['intrigue', () => <EnigmasPanel isExpanded isCompact={false} onExpand={() => {}} selectionId="e1" onSelectionner={() => {}} />,
    'enigma-password-input', 'enigma-submit', () => mockSubmitEnigme, ['e1', 'rideau']],
  ['tournée', () => <ParcoursPanel isExpanded isCompact={false} onExpand={() => {}} selectionId="p1" onSelectionner={() => {}} />,
    'parcours-password-input', 'parcours-password-submit', () => mockSubmitTournee, ['p1', 'rideau']],
] as const)('%s', (_nom, panneau, idChamp, idBouton, envoi, attendu) => {
  test('champ vide : pas de mutation, erreur ; la saisie l\'efface ; puis envoi normal', async () => {
    await monter(panneau());
    const champ = screen.getByTestId(idChamp);
    const bouton = screen.getByTestId(idBouton);
    expect(bouton).not.toBeDisabled();

    fireEvent.click(bouton);
    await act(async () => {});
    expect(envoi()).not.toHaveBeenCalled();
    expect(champ).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(MESSAGE_CHAMP_VIDE)).toBeInTheDocument();
    expect(bouton).not.toBeDisabled();

    fireEvent.change(champ, { target: { value: ' rideau ' } });
    expect(screen.queryByText(MESSAGE_CHAMP_VIDE)).not.toBeInTheDocument();

    await act(async () => { fireEvent.click(bouton); });
    expect(envoi()).toHaveBeenCalledTimes(1);
    expect(envoi().mock.calls[0]).toEqual(attendu);
    expect(bouton).not.toBeDisabled();
  });
});
