import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './AuthContext';
import { _reinitialiserSessionPourTests } from '../services/session';
import { creerServeurFactice, fauxJeton } from '../services/testServeurFactice';

jest.mock('../editions', () => ({ oublierThemeMemorise: jest.fn(), setThemeOfficiel: jest.fn() }));

let serveur: ReturnType<typeof creerServeurFactice>;

const UTILISATEUR = { userId: 'utilisateur-1', email: 'a@b.fr', displayName: 'Alice' };

function Etat() {
  const { user, loading } = useAuth();
  if (loading) return <div>chargement</div>;
  return <div>{user ? `connecté:${user.displayName}` : 'déconnecté'}</div>;
}

function rendre() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Etat />
      </AuthProvider>
    </QueryClientProvider>
  );
}

function poserSession(acces: string) {
  localStorage.setItem('accessToken', acces);
  localStorage.setItem('refreshToken', 'rt-1');
  localStorage.setItem('idToken', 'id-1');
}

beforeEach(() => {
  localStorage.clear();
  _reinitialiserSessionPourTests();
  serveur = creerServeurFactice();
  serveur.installer();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('jeton expiré au chargement : renouvelé AVANT /auth/me, le joueur reste connecté', async () => {
  poserSession(fauxJeton(-3600));
  const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
  serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });
  serveur.routes['GET /auth/me'] = (jeton) => (jeton === neuf ? { status: 200, data: UTILISATEUR } : { status: 401 });

  const { unmount } = rendre();
  await screen.findByText('connecté:Alice');

  const routes = serveur.appels.map((a) => a.route);
  expect(routes.indexOf('POST /auth/refresh')).toBeLessThan(routes.indexOf('GET /auth/me'));
  expect(serveur.appelsA('GET /auth/me').every((a) => a.jeton === neuf)).toBe(true);
  unmount();
});

test('erreur réseau sur /auth/me au chargement : session gardée, nouvel essai réussi', async () => {
  poserSession(fauxJeton(86400));
  let essais = 0;
  serveur.routes['GET /auth/me'] = () => (++essais === 1 ? 'reseau' : { status: 200, data: UTILISATEUR });

  const { unmount } = rendre();
  await screen.findByText('connecté:Alice', {}, { timeout: 4000 });
  expect(essais).toBe(2);
  expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  unmount();
});

test('/auth/refresh en 500 au chargement : jetons conservés', async () => {
  poserSession(fauxJeton(-3600));
  serveur.routes['POST /auth/refresh'] = () => ({ status: 500, data: {} });
  serveur.routes['GET /auth/me'] = () => 'reseau';

  const { unmount } = rendre();
  await waitFor(() => expect(serveur.appelsA('GET /auth/me').length).toBeGreaterThan(0));
  expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  expect(localStorage.getItem('accessToken')).not.toBeNull();
  unmount();
});

test('jeton de rafraîchissement refusé au chargement : déconnecté, jetons effacés', async () => {
  poserSession(fauxJeton(-3600));
  serveur.routes['POST /auth/refresh'] = () => ({ status: 401, data: { error: 'Invalid or expired refresh token' } });

  const { unmount } = rendre();
  await screen.findByText('déconnecté');
  expect(localStorage.getItem('refreshToken')).toBeNull();
  expect(localStorage.getItem('accessToken')).toBeNull();
  expect(serveur.appelsA('GET /auth/me')).toHaveLength(0);
  unmount();
});

test('refus du jeton de rafraîchissement en cours de partie : déconnexion', async () => {
  poserSession(fauxJeton(86400));
  serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
  const { unmount } = rendre();
  await screen.findByText('connecté:Alice');

  serveur.routes['POST /auth/refresh'] = () => ({ status: 401, data: {} });
  localStorage.setItem('accessToken', fauxJeton(30));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await screen.findByText('déconnecté');
  unmount();
});

test('retour au premier plan avec un jeton proche de l\'expiration : renouvelé', async () => {
  poserSession(fauxJeton(86400));
  const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
  serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
  serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });

  const { unmount } = rendre();
  await screen.findByText('connecté:Alice');
  expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(0);

  // L'appareil a dormi : le jeton expire dans 1 minute.
  localStorage.setItem('accessToken', fauxJeton(60));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(localStorage.getItem('accessToken')).toBe(neuf));
  expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
  expect(screen.getByText('connecté:Alice')).toBeInTheDocument();
  unmount();
});

test('retour au premier plan avec /auth/refresh en échec passager : toujours connecté', async () => {
  poserSession(fauxJeton(86400));
  serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
  serveur.routes['POST /auth/refresh'] = () => 'reseau';

  const { unmount } = rendre();
  await screen.findByText('connecté:Alice');
  localStorage.setItem('accessToken', fauxJeton(-10));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  expect(screen.getByText('connecté:Alice')).toBeInTheDocument();
  expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  unmount();
});

test('jeton valable 40 jours : la minuterie (> 2^31 ms) ne part pas aussitôt', async () => {
  const dateSetTimeout = jest.spyOn(window, 'setTimeout');
  poserSession(fauxJeton(40 * 24 * 3600));
  serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
  serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: fauxJeton(86400), idToken: 'i' } });

  const { unmount } = rendre();
  await screen.findByText('connecté:Alice');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 200));
  });
  expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(0);
  const delais = dateSetTimeout.mock.calls.map((c) => c[1] ?? 0);
  expect(Math.max(...delais)).toBeLessThanOrEqual(2 ** 31 - 1);
  expect(delais).toContain(2 ** 31 - 1);
  unmount();
});

describe('avec une horloge simulée', () => {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const jetonServeur = (exp: number, iat?: number) =>
    `${b64({ alg: 'RS256' })}.${b64({ sub: 'utilisateur-1', exp, ...(iat !== undefined ? { iat } : {}) })}.sig`;

  /** Avance l'horloge simulée par pas de 100 ms en laissant passer les promesses. */
  async function avancer(ms: number) {
    for (let t = 0; t < ms; t += 100) {
      // eslint-disable-next-line no-await-in-loop
      await act(async () => {
        jest.advanceTimersByTime(100);
      });
    }
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  test('appareil en avance de 25 h sans iat lisible : vérifications bornées, pas de boucle', async () => {
    const vraiNow = Date.now();
    jest.useFakeTimers();
    jest.setSystemTime(vraiNow + 25 * 3600e3);
    // Jetons sans iat : le décalage ne peut pas être mesuré, le jeton paraît
    // toujours expiré. Seule la garde de 30 s évite la boucle.
    const serveurExp = Math.floor(vraiNow / 1000) + 86400;
    poserSession(jetonServeur(serveurExp));
    serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: jetonServeur(serveurExp), idToken: 'i' } });

    const { unmount } = rendre();
    await avancer(2000);
    expect(screen.getByText('connecté:Alice')).toBeInTheDocument();

    const lectures = jest.spyOn(Storage.prototype, 'getItem');
    const avant = serveur.appelsA('POST /auth/refresh').length;
    await avancer(60 * 1000);
    const lecturesJeton = lectures.mock.calls.filter((c) => c[0] === 'accessToken').length;
    // Une vérification toutes les 30 s au plus (+ la vérification périodique).
    expect(serveur.appelsA('POST /auth/refresh').length - avant).toBeLessThanOrEqual(3);
    expect(lecturesJeton).toBeLessThan(50);
    unmount();
  });

  test('appareil en avance de 25 h avec iat : décalage mesuré, plus aucun renouvellement inutile', async () => {
    const vraiNow = Date.now();
    jest.useFakeTimers();
    jest.setSystemTime(vraiNow + 25 * 3600e3);
    const iat = Math.floor(vraiNow / 1000);
    poserSession(jetonServeur(iat + 86400, iat));
    serveur.routes['GET /auth/me'] = () => ({ status: 200, data: UTILISATEUR });
    serveur.routes['POST /auth/refresh'] = () => ({
      status: 200,
      data: { accessToken: jetonServeur(iat + 86400, iat), idToken: 'i' },
    });

    const { unmount } = rendre();
    await avancer(2000);
    expect(screen.getByText('connecté:Alice')).toBeInTheDocument();
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    await avancer(3 * 60 * 1000);
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    unmount();
  });

  test('jeton expiré, /auth/refresh en 5XX puis rétabli, /auth/me en 401 lisible : la session revient seule', async () => {
    jest.useFakeTimers();
    poserSession(fauxJeton(-3600));
    let refreshEnPanne = true;
    serveur.routes['POST /auth/refresh'] = () =>
      refreshEnPanne
        ? { status: 503, data: {} }
        : { status: 200, data: { accessToken: fauxJeton(86400, 'utilisateur-1', 'neuf'), idToken: 'i' } };
    serveur.routes['GET /auth/me'] = (jeton) =>
      jeton && JSON.parse(atob(jeton.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).marque === 'neuf'
        ? { status: 200, data: UTILISATEUR }
        : { status: 401, data: { message: 'Unauthorized' } };

    const { unmount } = rendre();
    await avancer(15 * 1000);
    expect(serveur.appelsA('GET /auth/me').length).toBeGreaterThan(1); // on insiste malgré le 401
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');

    refreshEnPanne = false;
    await avancer(40 * 1000);
    expect(screen.getByText('connecté:Alice')).toBeInTheDocument();
    unmount();
  });
});
