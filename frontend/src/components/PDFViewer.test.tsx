import React from 'react';
import { act, render, screen } from '@testing-library/react';
import PDFViewer, { DELAI_CONNEXION_LENTE } from './PDFViewer';
import { edition } from '../editions';

/*
 * react-pdf simulé : le Document affiche sa prop `loading` tant que le test
 * n'a pas déclaré le document ouvert, et expose ses rappels pour qu'on puisse
 * faire avancer le téléchargement.
 */
const rappels: {
  progression?: (p: { loaded: number; total: number }) => void;
  succes?: (pdf: unknown) => void;
  ouvrir?: () => void;
  peindre: Record<number, () => void>;
  echouer: Record<number, () => void>;
} = { peindre: {}, echouer: {} };

jest.mock('react-pdf', () => {
  const R = require('react');
  const Document = (props: any) => {
    const [ouvert, setOuvert] = R.useState(false);
    rappels.progression = props.onLoadProgress;
    rappels.succes = props.onLoadSuccess;
    rappels.ouvrir = () => setOuvert(true);
    return R.createElement('div', { 'data-testid': 'document' }, ouvert ? props.children : props.loading);
  };
  const Page = (props: any) => {
    const [echec, setEchec] = R.useState(false);
    rappels.peindre[props.pageNumber] = props.onRenderSuccess;
    // Comme react-pdf : getPage rejette → onLoadError, puis la prop `error` à la place de la page.
    rappels.echouer[props.pageNumber] = () => {
      setEchec(true);
      props.onLoadError?.(new Error('getPage'));
    };
    return R.createElement('div', { 'data-testid': `page-${props.pageNumber}` }, echec ? props.error : null);
  };
  return { Document, Page, pdfjs: { version: '0.0.0', GlobalWorkerOptions: {} } };
});

const ouvrirDocument = (numPages = 1) =>
  act(async () => {
    rappels.ouvrir!();
    rappels.succes!({ numPages, getPage: () => Promise.resolve({ getViewport: () => ({ width: 1, height: 1 }) }) });
  });

const peindrePremiere = () => act(() => rappels.peindre[1]!());

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('un seul indicateur, nommé selon le vocabulaire, avec une seule zone annoncée', () => {
  render(<PDFViewer pdfUrl="https://s3/x.pdf" nature="enigme" />);
  expect(screen.getAllByTestId('pdf-chargement')).toHaveLength(1);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  expect(screen.getByRole('status')).toHaveTextContent(`Chargement ${edition.vocabulaire.enigme.du}…`);
  expect(screen.queryByText(/Chargement du PDF/)).toBeNull();
  expect(screen.queryByText(/^Chargement\.\.\.$/)).toBeNull();
});

it('sans nature connue : « Chargement du document… »', () => {
  render(<PDFViewer pdfUrl="https://s3/x.pdf" />);
  expect(screen.getByRole('status')).toHaveTextContent('Chargement du document…');
});

it('affiche la progression, puis l’aide après 8 s, puis disparaît une fois chargé', async () => {
  render(<PDFViewer pdfUrl="https://s3/x.pdf" nature="parcours" />);
  expect(screen.getByRole('status')).toHaveTextContent(`Chargement ${edition.vocabulaire.parcours.du}…`);

  // Taille inconnue : la roue seule.
  act(() => rappels.progression!({ loaded: 1000, total: 0 }));
  expect(screen.queryByTestId('pdf-chargement-pourcentage')).toBeNull();

  act(() => rappels.progression!({ loaded: 450, total: 1000 }));
  expect(screen.getByTestId('pdf-chargement-pourcentage')).toHaveTextContent('45 %');
  // Le pourcentage n'est pas annoncé : il changerait sans cesse.
  expect(screen.getByTestId('pdf-chargement-pourcentage')).toHaveAttribute('aria-hidden', 'true');

  expect(screen.queryByTestId('pdf-chargement-aide')).toBeNull();
  act(() => jest.advanceTimersByTime(DELAI_CONNEXION_LENTE - 1));
  expect(screen.queryByTestId('pdf-chargement-aide')).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  const aide = screen.getByTestId('pdf-chargement-aide');
  expect(aide).toHaveTextContent('Connexion lente ? Vous pouvez aussi télécharger le PDF.');
  expect(screen.getByRole('link', { name: 'télécharger le PDF' })).toHaveAttribute('href', 'https://s3/x.pdf');
  expect(screen.getAllByRole('status')).toHaveLength(1);

  await ouvrirDocument();
  // Document ouvert, page 1 pas encore peinte : l'indicateur reste, seul.
  expect(screen.getByTestId('page-1')).toBeInTheDocument();
  expect(screen.getAllByTestId('pdf-chargement')).toHaveLength(1);

  peindrePremiere();
  expect(screen.queryByTestId('pdf-chargement')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByTestId('page-1')).toBeInTheDocument();
});

it('chargé avant 8 s : pas d’aide', async () => {
  render(<PDFViewer pdfUrl="https://s3/x.pdf" nature="enigme" />);
  await ouvrirDocument(3);
  peindrePremiere();
  expect(screen.queryByTestId('pdf-chargement')).toBeNull();
  act(() => jest.advanceTimersByTime(DELAI_CONNEXION_LENTE * 2));
  expect(screen.queryByTestId('pdf-chargement-aide')).toBeNull();
  expect(screen.getAllByRole('separator')).toHaveLength(2);
});

it.each([1, 3])('page 1 qui échoue à se charger (%i page(s)) : l’indicateur s’efface, message en français', async (n) => {
  render(<PDFViewer pdfUrl="https://s3/x.pdf" nature="enigme" />);
  act(() => rappels.progression!({ loaded: 1000, total: 1000 }));
  await ouvrirDocument(n);
  expect(screen.getByTestId('pdf-chargement')).toBeInTheDocument();

  act(() => rappels.echouer[1]!());
  expect(screen.queryByTestId('pdf-chargement')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByTestId('pdf-page-erreur')).toHaveTextContent("Cette page n'a pas pu être affichée.");
  expect(screen.getByRole('link', { name: 'Télécharger le PDF' })).toHaveAttribute('href', 'https://s3/x.pdf');
  expect(screen.queryByText(/Failed to load/)).toBeNull();
  // L'aide « connexion lente » ne revient pas.
  act(() => jest.advanceTimersByTime(DELAI_CONNEXION_LENTE * 2));
  expect(screen.queryByTestId('pdf-chargement-aide')).toBeNull();
});
