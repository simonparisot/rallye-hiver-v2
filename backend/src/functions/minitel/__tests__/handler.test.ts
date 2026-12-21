import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';

// Le minitel de bout en bout, sans AWS : DynamoDB, Cognito, Stripe et la
// vérification des jetons sont remplacés. La logique métier (tentatives,
// accès aux tournées, équipes) est la vraie, celle des handlers JSON.
jest.mock('../../../utils/dynamodb', () => ({
  getGameStatus: jest.fn(),
  getUserByCognitoSub: jest.fn(),
  getUserById: jest.fn(),
  getTeamById: jest.fn(),
  getAllEnigmas: jest.fn(),
  getAllEnigmasForAdmin: jest.fn(),
  getAllParcours: jest.fn(),
  getAllTeamProgress: jest.fn(),
  getAllTeamParcoursAccess: jest.fn(),
  getAllTeams: jest.fn(),
  getTeamsWithPendingRequest: jest.fn(),
  getEnigmaById: jest.fn(),
  getTeamProgress: jest.fn(),
  createOrUpdateTeamProgress: jest.fn(),
  logPasswordAttempt: jest.fn(),
  updateTeam: jest.fn(),
  updateUser: jest.fn(),
  grantParcoursAccess: jest.fn(),
  getTeamParcoursAccess: jest.fn(),
  getParcoursById: jest.fn(),
  logParcoursAttempt: jest.fn(),
  markTeamParcoursCompleted: jest.fn(),
  getUsersByIds: jest.fn(),
  createTeam: jest.fn(),
  getTeamByName: jest.fn(),
  createUser: jest.fn(),
  dynamoDb: { send: jest.fn() },
}));
jest.mock('../../../utils/cognito', () => ({
  signIn: jest.fn(),
  getCognitoUser: jest.fn(),
  signUp: jest.fn(),
}));
jest.mock('../../../utils/wrongPasswordMessages', () => ({
  getWrongPasswordMessages: jest.fn(async () => ['Raté, cherchez encore.']),
  pickWrongPasswordMessage: jest.fn((messages: string[]) => messages[0]),
}));
jest.mock('../../oie/store', () => ({ getBoard: jest.fn(async () => ({ enigmaId: 'e-oie' })) }));
jest.mock('uuid', () => ({ v4: () => 'id-1' }));
const mockCreerSessionStripe = jest.fn();
jest.mock('stripe', () => ({
  __esModule: true,
  default: jest.fn(() => ({ checkout: { sessions: { create: (...a: any[]) => mockCreerSessionStripe(...a) } } })),
}));

import * as db from '../../../utils/dynamodb';
import * as cognito from '../../../utils/cognito';
import { handler } from '../handler';
import { cognitoMinitel, jetonCsrf } from '../session';

const RT = 'jeton-de-rafraichissement';
const CSRF = jetonCsrf(RT);
const SESSION = `__Host-mt_a=acces-valide; __Host-mt_r=${RT}`;

function evt(
  methode: string,
  proxy: string,
  options: { cookie?: string; form?: Record<string, string>; query?: Record<string, string> } = {}
): APIGatewayProxyEvent {
  return {
    httpMethod: methode,
    path: `/minitel${proxy ? '/' + proxy : ''}`,
    pathParameters: proxy ? { proxy } : null,
    requestContext: { path: `/test/minitel${proxy ? '/' + proxy : ''}`, identity: { sourceIp: '1.2.3.4' } },
    headers: { Host: 'api.example.com', ...(options.cookie ? { Cookie: options.cookie } : {}) },
    body: options.form ? new URLSearchParams(options.form).toString() : null,
    isBase64Encoded: false,
    queryStringParameters: options.query || null,
  } as unknown as APIGatewayProxyEvent;
}

function setCookies(rep: APIGatewayProxyResult): string[] {
  return ((rep.multiValueHeaders?.['Set-Cookie'] as string[]) || []).map(String);
}

let equipe: any;
let compte: any;

beforeEach(() => {
  jest.spyOn(cognitoMinitel, 'verifierAcces').mockImplementation(async (jeton: string) => {
    if (jeton === 'acces-valide' || jeton === 'acces-neuf') return 'sub-1';
    throw new Error('JwtExpiredError');
  });
  jest.spyOn(cognitoMinitel, 'rafraichir').mockResolvedValue({ accessToken: 'acces-neuf' });
  jest.spyOn(cognitoMinitel, 'revoquer').mockResolvedValue();

  compte = { userId: 'u1', cognitoSub: 'sub-1', displayName: 'Alice', teamId: 't1', role: 'leader' };
  equipe = {
    teamId: 't1',
    teamName: 'Les <b>Lumières</b>',
    leaderId: 'u1',
    members: ['u1'],
    pendingRequests: ['u2'],
    hasPaid: true,
    solvedEnigmasCount: 0,
  };
  (db.getGameStatus as jest.Mock).mockResolvedValue({ isStarted: true });
  (db.getUserByCognitoSub as jest.Mock).mockImplementation(async () => compte);
  (db.getUserById as jest.Mock).mockImplementation(async (id: string) =>
    id === 'u1' ? compte : id === 'u2' ? { userId: 'u2', displayName: 'Bob', teamId: null } : undefined
  );
  (db.getTeamById as jest.Mock).mockImplementation(async (id: string) => (id === equipe.teamId ? equipe : undefined));
  (db.getAllTeamProgress as jest.Mock).mockResolvedValue([]);
  (db.getAllEnigmas as jest.Mock).mockResolvedValue([]);
  (db.getAllEnigmasForAdmin as jest.Mock).mockResolvedValue([]);
  (db.getAllParcours as jest.Mock).mockResolvedValue([]);
  (db.getAllTeamParcoursAccess as jest.Mock).mockResolvedValue([]);
  (db.getTeamsWithPendingRequest as jest.Mock).mockResolvedValue([]);
  (db.getUsersByIds as jest.Mock).mockImplementation(async (ids: string[]) =>
    ids.map((id) => ({ userId: id, displayName: id === 'u1' ? 'Alice' : 'Bob' }))
  );
  ['updateTeam', 'updateUser', 'logPasswordAttempt', 'createOrUpdateTeamProgress', 'logParcoursAttempt', 'grantParcoursAccess', 'markTeamParcoursCompleted'].forEach(
    (f) => (db as any)[f].mockResolvedValue({})
  );
});

describe('connexion et cookie', () => {
  test('sans session : redirection vers la connexion, base déduite de la requête', async () => {
    const rep = await handler(evt('GET', ''));
    expect(rep.statusCode).toBe(303);
    expect(rep.headers?.Location).toBe('/test/minitel/connexion');
  });

  test('la page de connexion pose le jeton de double soumission et n\'a aucun script', async () => {
    const rep = await handler(evt('GET', 'connexion'));
    expect(rep.statusCode).toBe(200);
    expect(rep.headers?.['Content-Type']).toBe('text/html; charset=utf-8');
    expect(rep.headers?.['Content-Security-Policy']).toContain("default-src 'none'");
    const [pre] = setCookies(rep);
    expect(pre).toMatch(/^__Host-mt_pre=[\w-]+; Path=\/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax$/);
    expect(rep.body).not.toMatch(/<script/i);
  });

  test('connexion réussie : jetons Cognito en cookies HttpOnly, Secure, SameSite=Lax', async () => {
    (cognito.signIn as jest.Mock).mockResolvedValue({ accessToken: 'acces-valide', refreshToken: RT, idToken: 'id' });
    (cognito.getCognitoUser as jest.Mock).mockResolvedValue({ UserAttributes: [{ Name: 'sub', Value: 'sub-1' }] });

    const rep = await handler(
      evt('POST', 'connexion', {
        cookie: '__Host-mt_pre=abcdefghijklmnopqrstuvwx',
        form: { pre: 'abcdefghijklmnopqrstuvwx', email: 'a@b.fr', motDePasse: 'Secret123' },
      })
    );
    expect(cognito.signIn).toHaveBeenCalledWith('a@b.fr', 'Secret123');
    expect(rep.statusCode).toBe(303);
    expect(rep.headers?.Location).toBe('/test/minitel/');
    const cookies = setCookies(rep);
    expect(cookies).toContain(`__Host-mt_a=acces-valide; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
    expect(cookies).toContain(`__Host-mt_r=${RT}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  });

  test('connexion sans jeton de double soumission : refusée sans appeler Cognito', async () => {
    const rep = await handler(
      evt('POST', 'connexion', { form: { pre: 'abcdefghijklmnopqrstuvwx', email: 'a@b.fr', motDePasse: 'x' } })
    );
    expect(cognito.signIn).not.toHaveBeenCalled();
    expect(rep.body).toContain('Le formulaire a expiré');
  });

  test('mauvais mot de passe de compte : message, pas de cookie de session', async () => {
    (cognito.signIn as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAuthorizedException' }));
    const rep = await handler(
      evt('POST', 'connexion', {
        cookie: '__Host-mt_pre=abcdefghijklmnopqrstuvwx',
        form: { pre: 'abcdefghijklmnopqrstuvwx', email: 'a@b.fr', motDePasse: 'faux' },
      })
    );
    expect(rep.body).toContain('E-mail ou mot de passe incorrect');
    expect(setCookies(rep).some((c) => c.startsWith('__Host-mt_a='))).toBe(false);
  });

  test('jeton d\'accès expiré : rafraîchi auprès de Cognito et reposé', async () => {
    const rep = await handler(evt('GET', '', { cookie: `__Host-mt_a=perime; __Host-mt_r=${RT}` }));
    expect(cognitoMinitel.rafraichir).toHaveBeenCalledWith(RT);
    expect(rep.statusCode).toBe(200);
    expect(setCookies(rep)).toContain(`__Host-mt_a=acces-neuf; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  });

  test('rafraîchissement refusé : cookies effacés, retour à la connexion', async () => {
    (cognitoMinitel.rafraichir as jest.Mock).mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAuthorizedException' }));
    const rep = await handler(evt('GET', 'enigmes', { cookie: `__Host-mt_a=perime; __Host-mt_r=${RT}` }));
    expect(rep.statusCode).toBe(303);
    expect(setCookies(rep)).toContain('__Host-mt_a=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
  });

  test('déconnexion : jeton révoqué, cookies effacés', async () => {
    const rep = await handler(evt('POST', 'deconnexion', { cookie: SESSION, form: { csrf: CSRF } }));
    expect(cognitoMinitel.revoquer).toHaveBeenCalledWith(RT);
    expect(rep.headers?.Location).toBe('/test/minitel/connexion');
    expect(setCookies(rep)).toContain(`__Host-mt_r=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  });

  test('MINITEL_BASE_URL : liens et retours Stripe sur le domaine du minitel', async () => {
    process.env.MINITEL_BASE_URL = 'https://minitel.rallyehiver.fr/';
    try {
      const rep = await handler(evt('GET', ''));
      expect(rep.headers?.Location).toBe('/connexion');
    } finally {
      delete process.env.MINITEL_BASE_URL;
    }
  });
});

describe('CSRF', () => {
  test.each([
    ['enigmes', { enigmaId: 'e1', motDePasse: 'EIFFEL' }],
    ['parcours', { parcoursId: 'p1', motDePasse: 'X' }],
    ['equipe/approuver', { userId: 'u2' }],
    ['equipe/payer', {}],
  ])('POST /%s sans jeton valide : 403, rien n\'est fait', async (chemin, form) => {
    for (const csrf of [undefined, 'faux', jetonCsrf('autre-session')]) {
      const rep = await handler(evt('POST', chemin, { cookie: SESSION, form: { ...form, ...(csrf ? { csrf } : {}) } }));
      expect(rep.statusCode).toBe(403);
    }
    expect(db.logPasswordAttempt).not.toHaveBeenCalled();
    expect(db.logParcoursAttempt).not.toHaveBeenCalled();
    expect(db.updateTeam).not.toHaveBeenCalled();
    expect(mockCreerSessionStripe).not.toHaveBeenCalled();
  });
});

describe('tentatives de mot de passe (logique partagée avec l\'API JSON)', () => {
  beforeEach(() => {
    (db.getEnigmaById as jest.Mock).mockResolvedValue({
      enigmaId: 'e1',
      enigmaNumber: 1,
      title: 'La tour',
      isActive: true,
      correctPassword: 'EIFFEL',
      nearMisses: [{ password: 'Tour Eiffel', message: 'Vous chauffez : son architecte ?' }],
    });
    (db.getAllEnigmas as jest.Mock).mockResolvedValue([
      { enigmaId: 'e1', enigmaNumber: 1, title: 'La tour', isActive: true, pdfUrl: 'https://s3/e1.pdf', correctPassword: 'EIFFEL' },
    ]);
    (db.getTeamProgress as jest.Mock).mockResolvedValue(undefined);
  });

  test('bonne réponse : tentative journalisée, intrigue résolue, page « Juste »', async () => {
    (db.getAllTeamProgress as jest.Mock).mockResolvedValue([{ enigmaId: 'e1', solved: true }]);
    const rep = await handler(
      evt('POST', 'enigmes', { cookie: SESSION, form: { csrf: CSRF, enigmaId: 'e1', motDePasse: '  eiffel ' } })
    );
    expect(rep.statusCode).toBe(200);
    expect(db.logPasswordAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 't1', enigmaId: 'e1', password: 'eiffel', success: true, attemptedBy: 'u1', ipAddress: '1.2.3.4' })
    );
    expect(db.createOrUpdateTeamProgress).toHaveBeenCalledWith('t1', 'e1', expect.objectContaining({ solved: true }));
    expect(rep.body).toContain('class="ok"');
    expect(rep.body).toContain('Bravo ! Énigme résolue !');
    expect(rep.body).toContain('résolue</span>');
    // Jeu lancé : vocabulaire officiel.
    expect(rep.body).toContain('Intrigues');
  });

  test('presque bon : message de l\'orga, intrigue non résolue', async () => {
    const rep = await handler(
      evt('POST', 'enigmes', { cookie: SESSION, form: { csrf: CSRF, enigmaId: 'e1', motDePasse: 'tour eiffel' } })
    );
    expect(db.logPasswordAttempt).toHaveBeenCalledWith(expect.objectContaining({ success: false, nearMiss: true }));
    expect(rep.body).toContain('class="presque"');
    expect(rep.body).toContain('Vous chauffez : son architecte ?');
  });

  test('mauvaise réponse : message configuré par l\'orga', async () => {
    const rep = await handler(
      evt('POST', 'enigmes', { cookie: SESSION, form: { csrf: CSRF, enigmaId: 'e1', motDePasse: 'louvre' } })
    );
    expect(rep.body).toContain('class="ko"');
    expect(rep.body).toContain('Raté, cherchez encore.');
  });

  test('équipe non payée : refus traduit, rien de journalisé', async () => {
    equipe.hasPaid = false;
    const rep = await handler(
      evt('POST', 'enigmes', { cookie: SESSION, form: { csrf: CSRF, enigmaId: 'e1', motDePasse: 'eiffel' } })
    );
    expect(db.logPasswordAttempt).not.toHaveBeenCalled();
    expect(rep.body).toContain('doit être payée pour jouer');
  });

  test('avant le lancement : préliminaires seulement, vocabulaire neutre', async () => {
    (db.getGameStatus as jest.Mock).mockResolvedValue({ isStarted: false, launchAt: '2099-01-01T00:00:00Z' });
    (db.getAllEnigmas as jest.Mock).mockResolvedValue([
      { enigmaId: 'e1', enigmaNumber: 1, title: 'Vraie', isActive: true, pdfUrl: 'https://s3/e1.pdf' },
      { enigmaId: 'pre', enigmaNumber: 23, title: 'Préliminaire', isActive: true, isPreliminary: true, pdfUrl: 'https://s3/pre.pdf' },
    ]);
    const rep = await handler(evt('GET', 'enigmes', { cookie: SESSION }));
    expect(rep.body).not.toContain('Vraie');
    expect(rep.body).toContain('1. Préliminaire');
    expect(rep.body).not.toMatch(/intrigue|tournée|troupe|théâtre/i);
  });
});

describe('parcours verrouillés ou débloqués', () => {
  beforeEach(() => {
    (db.getAllEnigmasForAdmin as jest.Mock).mockResolvedValue([
      { enigmaId: 'e1', enigmaNumber: 1, title: 'Un', isActive: true },
      { enigmaId: 'e2', enigmaNumber: 2, title: 'Deux', isActive: true },
    ]);
    (db.getAllParcours as jest.Mock).mockResolvedValue([
      { parcoursId: 'p1', parcoursNumber: 1, title: 'Nord', isActive: true, requiredEnigmaIds: ['e1'], pdfUrl: 'https://s3/p1.pdf', correctPassword: 'NORD' },
      { parcoursId: 'p2', parcoursNumber: 2, title: 'Sud', isActive: true, requiredEnigmaIds: ['e2'], pdfUrl: 'https://s3/p2.pdf', correctPassword: 'SUD' },
    ]);
    (db.getAllTeamProgress as jest.Mock).mockResolvedValue([{ enigmaId: 'e1', solved: true }]);
  });

  test('la tournée requise résolue est ouverte, l\'autre verrouillée sans son PDF', async () => {
    const rep = await handler(evt('GET', 'parcours', { cookie: SESSION }));
    expect(rep.body).toContain('href="https://s3/p1.pdf"');
    expect(rep.body).toContain('name="parcoursId" value="p1"');
    expect(rep.body).not.toContain('https://s3/p2.pdf');
    expect(rep.body).toContain('n° 2 Deux');
    expect(rep.body).toContain('verrouillée');
    expect(rep.body).not.toContain('NORD');
  });

  test('mot de passe de fin : même règle que POST /parcours/{id}/attempt', async () => {
    (db.getParcoursById as jest.Mock).mockResolvedValue({
      parcoursId: 'p1', parcoursNumber: 1, title: 'Nord', isActive: true, requiredEnigmaIds: ['e1'], correctPassword: 'NORD',
    });
    (db.getTeamParcoursAccess as jest.Mock).mockResolvedValue(undefined);
    const rep = await handler(evt('POST', 'parcours', { cookie: SESSION, form: { csrf: CSRF, parcoursId: 'p1', motDePasse: 'nord' } }));
    expect(db.logParcoursAttempt).toHaveBeenCalledWith(expect.objectContaining({ parcoursId: 'p1', success: true }));
    expect(db.markTeamParcoursCompleted).toHaveBeenCalledWith('t1', 'p1', expect.any(String));
    expect(rep.body).toContain('Bravo ! Mot de passe validé.');
  });

  test('tournée verrouillée : tentative refusée sans journal', async () => {
    (db.getParcoursById as jest.Mock).mockResolvedValue({
      parcoursId: 'p2', parcoursNumber: 2, title: 'Sud', isActive: true, requiredEnigmaIds: ['e2'], correctPassword: 'SUD',
    });
    const rep = await handler(evt('POST', 'parcours', { cookie: SESSION, form: { csrf: CSRF, parcoursId: 'p2', motDePasse: 'sud' } }));
    expect(db.logParcoursAttempt).not.toHaveBeenCalled();
    expect(rep.body).toContain('Tournée verrouillée.');
  });
});

describe('équipe : adhésion et approbation', () => {
  test('sans équipe : la liste des équipes, puis demande d\'adhésion', async () => {
    compte = { userId: 'u2', cognitoSub: 'sub-1', displayName: 'Bob', teamId: null };
    equipe.pendingRequests = [];
    (db.getAllTeams as jest.Mock).mockResolvedValue({ items: [equipe, { teamId: 'tt', teamName: 'Test', isTestTeam: true, members: [] }] });

    const page = await handler(evt('GET', 'equipe', { cookie: SESSION }));
    expect(page.body).toContain('Les &lt;b&gt;Lumières&lt;/b&gt;');
    expect(page.body).not.toContain('>Test');
    expect(page.body).toContain('Demander à rejoindre');

    const rep = await handler(evt('POST', 'equipe/rejoindre', { cookie: SESSION, form: { csrf: CSRF, teamId: 't1' } }));
    expect(db.updateTeam).toHaveBeenCalledWith('t1', { pendingRequests: ['u2'] });
    expect(rep.statusCode).toBe(303);
    expect(rep.headers?.Location).toBe('/test/minitel/equipe?ok=demande');
  });

  test('un membre voit et accepte la demande reçue', async () => {
    const page = await handler(evt('GET', 'equipe', { cookie: SESSION }));
    expect(page.body).toContain('Bob');
    expect(page.body).toContain('action="/test/minitel/equipe/approuver"');

    const rep = await handler(evt('POST', 'equipe/approuver', { cookie: SESSION, form: { csrf: CSRF, userId: 'u2' } }));
    expect(db.updateTeam).toHaveBeenCalledWith('t1', { pendingRequests: [], members: ['u1', 'u2'] });
    expect(db.updateUser).toHaveBeenCalledWith('u2', expect.objectContaining({ teamId: 't1', role: 'member' }));
    expect(rep.headers?.Location).toBe('/test/minitel/equipe?ok=acceptee');
  });

  test('refus d\'une demande', async () => {
    const rep = await handler(evt('POST', 'equipe/refuser', { cookie: SESSION, form: { csrf: CSRF, userId: 'u2' } }));
    expect(db.updateTeam).toHaveBeenCalledWith('t1', { pendingRequests: [] });
    expect(rep.headers?.Location).toBe('/test/minitel/equipe?ok=refusee');
  });

  test('création d\'équipe : nom déjà pris, message traduit', async () => {
    compte = { userId: 'u2', cognitoSub: 'sub-1', displayName: 'Bob', teamId: null };
    (db.getTeamByName as jest.Mock).mockResolvedValue(equipe);
    (db.getAllTeams as jest.Mock).mockResolvedValue({ items: [] });
    const rep = await handler(evt('POST', 'equipe/creer', { cookie: SESSION, form: { csrf: CSRF, nom: 'Les Lumières' } }));
    expect(db.createTeam).not.toHaveBeenCalled();
    expect(rep.body).toContain('Ce nom de troupe est déjà pris.');
  });

  test('paiement : session Stripe avec retour vers le minitel, redirection 303', async () => {
    equipe.hasPaid = false;
    mockCreerSessionStripe.mockResolvedValue({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    const rep = await handler(evt('POST', 'equipe/payer', { cookie: SESSION, form: { csrf: CSRF } }));
    expect(mockCreerSessionStripe).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: 'https://api.example.com/test/minitel/equipe?paiement=succes',
        cancel_url: 'https://api.example.com/test/minitel/equipe?paiement=annule',
        metadata: { teamId: 't1' },
      })
    );
    expect(rep.statusCode).toBe(303);
    expect(rep.headers?.Location).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
  });
});
