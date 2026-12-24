import { authAPI, teamAPI } from './api';
import {
  _reinitialiserSessionPourTests,
  assurerJetonFrais,
  ATTENTE_APRES_ECHEC_MS,
  DELAI_MAX_MINUTERIE,
  delaiMinuterie,
  ecouterSession,
  jetonExpireBientot,
  maintenantServeur,
  rafraichirSession,
  SessionExpiree,
} from './session';
import { creerServeurFactice, fauxJeton } from './testServeurFactice';

jest.mock('../editions', () => ({ oublierThemeMemorise: jest.fn() }));

let serveur: ReturnType<typeof creerServeurFactice>;

function poserSession(acces: string, rafraichissement = 'rt-1') {
  localStorage.setItem('accessToken', acces);
  localStorage.setItem('refreshToken', rafraichissement);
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

describe('rafraîchissement unique et partagé', () => {
  test('trois demandes simultanées ne font qu\'un appel à /auth/refresh', async () => {
    poserSession(fauxJeton(-60));
    const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });

    const resultats = await Promise.all([rafraichirSession(), rafraichirSession(), rafraichirSession()]);

    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(resultats).toEqual([neuf, neuf, neuf]);
    expect(localStorage.getItem('accessToken')).toBe(neuf);
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  });

  test('plusieurs requêtes avec un jeton expiré : un seul renouvellement, toutes partent avec le neuf', async () => {
    poserSession(fauxJeton(-60));
    const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });
    serveur.routes['GET /teams'] = (jeton) => (jeton === neuf ? { status: 200, data: { teams: [] } } : { status: 401 });
    serveur.routes['GET /teams/stats'] = (jeton) => (jeton === neuf ? { status: 200, data: {} } : { status: 401 });

    await Promise.all([teamAPI.listTeams(), teamAPI.getStats(), teamAPI.listTeams()]);

    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(serveur.appels.filter((a) => a.route !== 'POST /auth/refresh').every((a) => a.jeton === neuf)).toBe(true);
  });

  test('plusieurs 401 simultanés : un seul renouvellement, puis chaque requête est rejouée', async () => {
    const ancien = fauxJeton(3600, 'utilisateur-1', 'ancien'); // pas expiré d'après l'horloge locale
    poserSession(ancien);
    const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });
    serveur.routes['GET /teams'] = (jeton) => (jeton === neuf ? { status: 200, data: { teams: ['ok'] } } : { status: 401 });

    const reponses = await Promise.all([teamAPI.listTeams(), teamAPI.listTeams(), teamAPI.listTeams()]);

    expect(reponses.map((r) => r.teams)).toEqual([['ok'], ['ok'], ['ok']]);
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(serveur.appelsA('GET /teams')).toHaveLength(6);
  });
});

describe('401, renouvellement, rejeu', () => {
  test('une requête en 401 renouvelle une fois puis est rejouée avec le nouveau jeton', async () => {
    const ancien = fauxJeton(3600, 'utilisateur-1', 'ancien');
    poserSession(ancien);
    const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'id-2' } });
    serveur.routes['GET /teams'] = (jeton) => (jeton === neuf ? { status: 200, data: { teams: [] } } : { status: 401 });

    await expect(teamAPI.listTeams()).resolves.toEqual({ teams: [] });

    expect(serveur.appels.map((a) => [a.route, a.jeton === neuf ? 'neuf' : a.jeton === ancien ? 'ancien' : '-'])).toEqual([
      ['GET /teams', 'ancien'],
      ['POST /auth/refresh', '-'],
      ['GET /teams', 'neuf'],
    ]);
  });

  test('un rejeu encore en 401 n\'est pas rejoué une seconde fois et ne déconnecte pas', async () => {
    poserSession(fauxJeton(3600));
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: fauxJeton(86400, 'u', 'neuf'), idToken: 'i' } });
    serveur.routes['GET /teams'] = () => ({ status: 401 });

    await expect(teamAPI.listTeams()).rejects.toMatchObject({ response: { status: 401 } });
    expect(serveur.appelsA('GET /teams')).toHaveLength(2);
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  });

  test('401 sans en-tête CORS (erreur réseau) avec un jeton expiré : renouvellement puis rejeu', async () => {
    poserSession(fauxJeton(-60));
    const neuf = fauxJeton(86400, 'utilisateur-1', 'neuf');
    let essais = 0;
    // Le renouvellement proactif échoue une fois (5XX), la requête part donc
    // avec le jeton expiré et l'autorisateur la refuse sans CORS.
    serveur.routes['POST /auth/refresh'] = () =>
      ++essais === 1 ? { status: 500, data: {} } : { status: 200, data: { accessToken: neuf, idToken: 'i' } };
    serveur.routes['GET /teams'] = (jeton) => (jeton === neuf ? { status: 200, data: { teams: [] } } : 'reseau');

    // Pendant l'attente après échec, l'erreur réseau est bien reconnue comme
    // un refus d'authentification (marque renouvellementPassager), mais le
    // serveur n'est pas rappelé.
    await expect(teamAPI.listTeams()).rejects.toMatchObject({ renouvellementPassager: true });
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');

    // L'attente écoulée, le renouvellement repart et la requête aboutit.
    const vraiNow = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(vraiNow + ATTENTE_APRES_ECHEC_MS + 1000);
    await expect(teamAPI.listTeams()).resolves.toEqual({ teams: [] });
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(2);
    expect(localStorage.getItem('accessToken')).toBe(neuf);
  });

  test('un 401 de /auth/login (mauvais mot de passe) ne déclenche aucun renouvellement', async () => {
    serveur.routes['POST /auth/login'] = () => ({ status: 401, data: { error: 'Invalid email or password' } });
    await expect(authAPI.login('a@b.fr', 'x')).rejects.toMatchObject({ response: { status: 401 } });
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(0);
  });
});

describe('échecs passagers : la session est gardée', () => {
  const casPassagers: Array<[string, any]> = [
    ['500', { status: 500, data: { error: 'boom' } }],
    ['502', { status: 502, data: {} }],
    ['429', { status: 429, data: {} }],
    ['erreur réseau', 'reseau'],
    ['délai dépassé', 'delai'],
  ];

  test.each(casPassagers)('/auth/refresh en %s : jetons conservés, aucune fin de session', async (_nom, reponse) => {
    poserSession(fauxJeton(-60));
    const fin = jest.fn();
    ecouterSession(fin);
    serveur.routes['POST /auth/refresh'] = () => reponse;

    await expect(rafraichirSession()).rejects.not.toBeInstanceOf(SessionExpiree);

    expect(localStorage.getItem('refreshToken')).toBe('rt-1');
    expect(localStorage.getItem('accessToken')).not.toBeNull();
    expect(fin).not.toHaveBeenCalledWith('expiree');
  });

  test('requête en 401 et /auth/refresh en 500 : la requête échoue, la session reste', async () => {
    poserSession(fauxJeton(3600));
    serveur.routes['POST /auth/refresh'] = () => ({ status: 500, data: {} });
    serveur.routes['GET /teams'] = () => ({ status: 401 });

    await expect(teamAPI.listTeams()).rejects.toBeTruthy();
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  });

  test('requête en 5XX : pas de renouvellement, pas de déconnexion', async () => {
    poserSession(fauxJeton(3600));
    serveur.routes['GET /teams'] = () => ({ status: 503 });
    await expect(teamAPI.listTeams()).rejects.toMatchObject({ response: { status: 503 } });
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(0);
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');
  });
});

describe('jeton de rafraîchissement refusé : fin de session', () => {
  test.each([401, 400])('/auth/refresh en %i (NotAuthorized) : jetons effacés et abonnés prévenus', async (statut) => {
    poserSession(fauxJeton(-60));
    const fin = jest.fn();
    ecouterSession(fin);
    serveur.routes['POST /auth/refresh'] = () => ({ status: statut, data: { error: 'Invalid or expired refresh token' } });

    await expect(rafraichirSession()).rejects.toBeInstanceOf(SessionExpiree);

    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(localStorage.getItem('idToken')).toBeNull();
    expect(fin).toHaveBeenCalledWith('expiree');
  });

  test('une requête en 401 dont le renouvellement est refusé échoue et la session est effacée', async () => {
    poserSession(fauxJeton(3600));
    serveur.routes['POST /auth/refresh'] = () => ({ status: 401, data: {} });
    serveur.routes['GET /teams'] = () => ({ status: 401 });
    await expect(teamAPI.listTeams()).rejects.toBeInstanceOf(SessionExpiree);
    expect(localStorage.getItem('refreshToken')).toBeNull();
  });

  test('une connexion faite pendant le renouvellement n\'est pas effacée par son refus', async () => {
    poserSession(fauxJeton(-60), 'rt-ancien');
    serveur.routes['POST /auth/refresh'] = () => {
      localStorage.setItem('refreshToken', 'rt-nouveau'); // nouvelle connexion entre-temps
      return { status: 401, data: {} };
    };
    await expect(rafraichirSession()).rejects.toBeInstanceOf(SessionExpiree);
    expect(localStorage.getItem('refreshToken')).toBe('rt-nouveau');
  });
});

describe('outils', () => {
  test('les délais de minuterie sont bornés à 2^31 - 1 ms et jamais négatifs', () => {
    expect(delaiMinuterie(40 * 24 * 3600 * 1000)).toBe(DELAI_MAX_MINUTERIE);
    expect(DELAI_MAX_MINUTERIE).toBe(2147483647);
    expect(delaiMinuterie(-5)).toBe(0);
    expect(delaiMinuterie(NaN)).toBe(0);
    expect(delaiMinuterie(1234)).toBe(1234);
  });

  test('jetonExpireBientot lit le exp du JWT', () => {
    expect(jetonExpireBientot(fauxJeton(60))).toBe(true); // marge de 5 min
    expect(jetonExpireBientot(fauxJeton(3600))).toBe(false);
    expect(jetonExpireBientot(fauxJeton(60), 0)).toBe(false);
    expect(jetonExpireBientot('pas-un-jwt')).toBe(false);
    expect(jetonExpireBientot(null)).toBe(false);
  });
});

describe('pas de rafale ni de boucle', () => {
  test('/auth/refresh en panne : un seul appel pendant l\'attente après échec, puis nouvel essai', async () => {
    poserSession(fauxJeton(-60));
    serveur.routes['POST /auth/refresh'] = () => ({ status: 503, data: {} });

    for (let i = 0; i < 6; i++) {
      await expect(assurerJetonFrais()).resolves.toBe('echec-passager');
    }
    await Promise.allSettled([teamAPI.listTeams(), teamAPI.getStats(), teamAPI.listTeams()]);
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(localStorage.getItem('refreshToken')).toBe('rt-1');

    const vraiNow = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(vraiNow + ATTENTE_APRES_ECHEC_MS + 1000);
    await expect(assurerJetonFrais()).resolves.toBe('echec-passager');
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(2);
  });

  test('appareil en avance de 25 h : le décalage est mesuré, le jeton neuf est tenu pour frais', async () => {
    const vraiNow = Date.now();
    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    // Jeton tel que l'émet Cognito : iat et exp à l'heure du serveur.
    const neuf = `${b64({ alg: 'RS256' })}.${b64({
      sub: 'u',
      iat: Math.floor(vraiNow / 1000),
      exp: Math.floor(vraiNow / 1000) + 86400,
    })}.sig`;
    poserSession(neuf);
    serveur.routes['POST /auth/refresh'] = () => ({ status: 200, data: { accessToken: neuf, idToken: 'i' } });

    const horloge = jest.spyOn(Date, 'now').mockReturnValue(vraiNow + 25 * 3600e3);
    expect(maintenantServeur()).toBe(vraiNow + 25 * 3600e3);
    await expect(assurerJetonFrais()).resolves.toBe('renouvele');

    // Bien après la garde de 30 s, le jeton n'est plus vu comme expiré.
    horloge.mockReturnValue(vraiNow + 25 * 3600e3 + 10 * 60e3);
    for (let i = 0; i < 5; i++) {
      await expect(assurerJetonFrais()).resolves.toBe('frais');
    }
    expect(serveur.appelsA('POST /auth/refresh')).toHaveLength(1);
    expect(Math.abs(maintenantServeur() - (vraiNow + 10 * 60e3))).toBeLessThan(5000);
  });
});
