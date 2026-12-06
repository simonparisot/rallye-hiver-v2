import { APIGatewayProxyEvent } from 'aws-lambda';

// Aucun service n'est appelé : DynamoDB est un faux en mémoire, qui répond aux
// commandes du SDK selon leur nom. Les noms de tables sont ceux de l'env.
jest.mock('../../../../utils/dynamodb', () => ({
  dynamoDb: { send: jest.fn() },
  TEAMS_TABLE: 'teams',
  TEAM_ENIGMA_PROGRESS_TABLE: 'progress',
  TEAM_PARCOURS_ACCESS_TABLE: 'access',
  PASSWORD_ATTEMPTS_TABLE: 'attempts',
  PARCOURS_ATTEMPTS_TABLE: 'parcours-attempts',
  HINT_REQUESTS_TABLE: 'hints',
  getTeamById: jest.fn(),
  getAllEnigmasForAdmin: jest.fn(),
}));
jest.mock('../../../../utils/adminAuth', () => ({ requireAdmin: jest.fn() }));
jest.mock('../../../oie/store', () => ({ OIE_TEAM_STATE_TABLE: 'oie-state' }));
jest.mock('../../../oie/admin/teams', () => ({ resetHandler: jest.fn() }));

import * as db from '../../../../utils/dynamodb';
import { requireAdmin } from '../../../../utils/adminAuth';
import { resetHandler as resetOie } from '../../../oie/admin/teams';
import { handler } from '../reset';
import { handler as routes } from '../routes';

type Ligne = Record<string, any>;

/** Le faux : des tables, et le journal des commandes reçues. */
let tables: Record<string, Ligne[]>;
let commandes: { nom: string; input: any }[];
/** Nombre de lots à renvoyer en partie non traités, pour tester les relances. */
let lotsPartiels: number;

const CLES: Record<string, string[]> = {
  progress: ['teamId', 'enigmaId'],
  access: ['teamId', 'parcoursId'],
  attempts: ['attemptId'],
  'parcours-attempts': ['attemptId'],
  hints: ['requestId'],
};

const memeCle = (table: string, ligne: Ligne, cle: Ligne) =>
  CLES[table].every((k) => ligne[k] === cle[k]);

function repondre(commande: any): any {
  const nom = commande.constructor.name;
  const input = commande.input;
  commandes.push({ nom, input });

  if (nom === 'QueryCommand') {
    const valeur = input.ExpressionAttributeValues[':t'] ?? input.ExpressionAttributeValues[':k'];
    const attribut = input.KeyConditionExpression.split(' ')[0];
    const lignes = (tables[input.TableName] || []).filter((l) => l[attribut] === valeur);
    // Pages de 10 : la pagination est exercée dès que l'équipe a joué.
    const debut = input.ExclusiveStartKey?.index ?? 0;
    const page = lignes.slice(debut, debut + 10);
    return {
      Items: page,
      LastEvaluatedKey: debut + 10 < lignes.length ? { index: debut + 10 } : undefined,
    };
  }
  if (nom === 'BatchWriteCommand') {
    const [table, demandes] = Object.entries(input.RequestItems)[0] as [string, any[]];
    expect(demandes.length).toBeLessThanOrEqual(25);
    let traitees = demandes;
    let restantes: any[] = [];
    if (lotsPartiels > 0 && demandes.length > 1) {
      lotsPartiels -= 1;
      traitees = demandes.slice(0, 1);
      restantes = demandes.slice(1);
    }
    traitees.forEach((d) => {
      tables[table] = tables[table].filter((l) => !memeCle(table, l, d.DeleteRequest.Key));
    });
    return { UnprocessedItems: restantes.length ? { [table]: restantes } : {} };
  }
  if (nom === 'GetCommand') {
    return { Item: (tables[input.TableName] || []).find((l) => l.teamId === input.Key.teamId) };
  }
  if (nom === 'UpdateCommand') {
    const equipe = tables.teams.find((l) => l.teamId === input.Key.teamId)!;
    const [set, remove] = [/SET ([^]*?)(?= REMOVE|$)/, /REMOVE (.*)$/].map(
      (re) => input.UpdateExpression.match(re)?.[1]
    );
    set?.split(', ').forEach((p: string) => {
      const [n, v] = p.split(' = ');
      equipe[input.ExpressionAttributeNames[n]] = input.ExpressionAttributeValues[v];
    });
    remove?.split(', ').forEach((n: string) => delete equipe[input.ExpressionAttributeNames[n]]);
    return {};
  }
  throw new Error(`Commande inattendue : ${nom}`);
}

function evenement(teamId = 't1', userId: string | null = 'admin'): APIGatewayProxyEvent {
  return {
    httpMethod: 'POST',
    resource: '/admin/teams/{teamId}/reset',
    pathParameters: { teamId },
    requestContext: { authorizer: userId ? { userId } : undefined },
  } as unknown as APIGatewayProxyEvent;
}

const corps = (r: any) => JSON.parse(r.body);

const EQUIPE = {
  teamId: 't1',
  teamName: 'Les Givrés',
  leaderId: 'u1',
  hasPaid: true,
  stripePaymentId: 'pi_123',
  paidAt: '2026-11-01T10:00:00.000Z',
  members: ['u1', 'u2', 'u3'],
  pendingRequests: ['u9'],
  isBetaTeam: true,
  isTestTeam: false,
  createdAt: '2026-10-01T10:00:00.000Z',
  solvedEnigmasCount: 4,
  points: 120,
  themeUnlockedAt: '2026-11-20T10:00:00.000Z',
  lastActivityAt: '2026-11-28T10:00:00.000Z',
};

/** Une équipe qui a joué, et une autre dont rien ne doit bouger. */
function decor({ tentatives = 3 } = {}) {
  const autre = 't2';
  tables = {
    teams: [{ ...EQUIPE }, { teamId: autre, teamName: 'Autres', solvedEnigmasCount: 2 }],
    progress: [
      { teamId: 't1', enigmaId: 'e1', solved: true },
      { teamId: 't1', enigmaId: 'prelim', solved: true },
      { teamId: 't1', enigmaId: 'e-retiree', solved: false },
      { teamId: autre, enigmaId: 'e1', solved: true },
    ],
    access: [
      { teamId: 't1', parcoursId: 'p1', completed: true },
      { teamId: 't1', parcoursId: 'p2' },
      { teamId: autre, parcoursId: 'p1' },
    ],
    attempts: [
      ...Array.from({ length: tentatives }, (_, i) => ({ attemptId: `a${i}`, teamId: 't1' })),
      { attemptId: 'autre', teamId: autre },
    ],
    'parcours-attempts': [
      { attemptId: 'pa1', teamId: 't1' },
      { attemptId: 'pa-autre', teamId: autre },
    ],
    hints: [
      { requestId: 'h1', teamEnigmaKey: 't1#e1' },
      { requestId: 'h2', teamEnigmaKey: 't1#e1' },
      { requestId: 'h3', teamEnigmaKey: 't1#e-retiree' },
      { requestId: 'h-autre', teamEnigmaKey: `${autre}#e1` },
    ],
    'oie-state': [{ teamId: 't1', position: 17, totalRolls: 9, hintedSquares: [3] }],
  };
}

describe('POST /admin/teams/{teamId}/reset', () => {
  beforeEach(() => {
    commandes = [];
    lotsPartiels = 0;
    decor();
    (db.dynamoDb.send as jest.Mock).mockImplementation(async (c: any) => repondre(c));
    (requireAdmin as jest.Mock).mockResolvedValue(undefined);
    (db.getTeamById as jest.Mock).mockImplementation(async (id: string) =>
      tables.teams.find((t) => t.teamId === id)
    );
    (db.getAllEnigmasForAdmin as jest.Mock).mockResolvedValue([
      { enigmaId: 'e1' },
      { enigmaId: 'prelim', isPreliminary: true },
    ]);
    (resetOie as jest.Mock).mockImplementation(async (e: any) => {
      const etat = tables['oie-state'].find((s) => s.teamId === e.pathParameters.teamId)!;
      Object.assign(etat, { position: 0, totalRolls: 0, hintedSquares: [] });
      return { statusCode: 200, body: JSON.stringify({ message: 'Équipe remise à zéro' }) };
    });
  });

  test('401 sans utilisateur authentifié', async () => {
    const r = await handler(evenement('t1', null));
    expect(r.statusCode).toBe(401);
    expect(db.dynamoDb.send).not.toHaveBeenCalled();
  });

  test('403 pour un participant', async () => {
    (requireAdmin as jest.Mock).mockRejectedValue(new Error('Admin access required'));
    const r = await handler(evenement());
    expect(r.statusCode).toBe(403);
    expect(db.dynamoDb.send).not.toHaveBeenCalled();
  });

  test('404 si l\'équipe n\'existe pas', async () => {
    const r = await handler(evenement('inconnue'));
    expect(r.statusCode).toBe(404);
    expect(db.dynamoDb.send).not.toHaveBeenCalled();
  });

  test('la route est servie par la fonction regroupée adminTeams', async () => {
    const r = await routes(evenement());
    expect(r.statusCode).toBe(200);
  });

  test('efface la progression de l\'équipe dans chaque table, et seulement la sienne', async () => {
    const r = await handler(evenement());

    expect(r.statusCode).toBe(200);
    expect(corps(r).deleted).toEqual({
      hintRequests: 3,
      passwordAttempts: 3,
      parcoursAttempts: 1,
      parcoursAccess: 2,
      enigmaProgress: 3,
      oieTeamState: 1,
    });
    expect(tables.progress).toEqual([{ teamId: 't2', enigmaId: 'e1', solved: true }]);
    expect(tables.access).toEqual([{ teamId: 't2', parcoursId: 'p1' }]);
    expect(tables.attempts).toEqual([{ attemptId: 'autre', teamId: 't2' }]);
    expect(tables['parcours-attempts']).toEqual([{ attemptId: 'pa-autre', teamId: 't2' }]);
    expect(tables.hints.map((h) => h.requestId)).toEqual(['h-autre']);
    expect(resetOie).toHaveBeenCalledWith(expect.objectContaining({ pathParameters: { teamId: 't1' } }));
    expect(tables.teams[1]).toEqual({ teamId: 't2', teamName: 'Autres', solvedEnigmasCount: 2 });
  });

  test('aucun scan : tout passe par les clés et les index', async () => {
    await handler(evenement());
    expect(commandes.map((c) => c.nom)).not.toContain('ScanCommand');
    const index = commandes.filter((c) => c.nom === 'QueryCommand').map((c) => c.input.IndexName);
    expect(index).toEqual(expect.arrayContaining([
      'teamId-attemptedAt-index',
      'teamEnigmaKey-requestedAt-index',
    ]));
  });

  test('remet les compteurs à zéro, garde paiement, membres et le reste', async () => {
    const r = await handler(evenement());

    expect(corps(r).countersReset).toEqual(
      ['solvedEnigmasCount', 'points', 'themeUnlockedAt', 'lastActivityAt']
    );
    const { solvedEnigmasCount, points, themeUnlockedAt, lastActivityAt, ...conserve } = EQUIPE;
    expect(tables.teams[0]).toEqual({ ...conserve, solvedEnigmasCount: 0, points: 0 });

    const maj = commandes.filter((c) => c.nom === 'UpdateCommand');
    expect(maj).toHaveLength(1);
    const noms = Object.values(maj[0].input.ExpressionAttributeNames);
    expect(noms).not.toContain('hasPaid');
    expect(noms).not.toContain('members');
    expect(maj[0].input.UpdateExpression).not.toMatch(/hasPaid|members|stripe|leaderId|pendingRequests/);
    expect(maj[0].input.ConditionExpression).toBe('attribute_exists(teamId)');
  });

  test('n\'invente pas de points pour une équipe qui n\'en a jamais eu', async () => {
    delete (tables.teams[0] as any).points;
    await handler(evenement());
    expect(tables.teams[0]).not.toHaveProperty('points');
  });

  test('idempotente : un second appel renvoie des zéros, sans erreur ni écriture', async () => {
    await handler(evenement());
    commandes = [];
    (resetOie as jest.Mock).mockClear();

    const r = await handler(evenement());

    expect(r.statusCode).toBe(200);
    expect(corps(r).deleted).toEqual({
      hintRequests: 0,
      passwordAttempts: 0,
      parcoursAttempts: 0,
      parcoursAccess: 0,
      enigmaProgress: 0,
      oieTeamState: 0,
    });
    expect(corps(r).countersReset).toEqual([]);
    expect(resetOie).not.toHaveBeenCalled();
    expect(commandes.map((c) => c.nom)).not.toContain('BatchWriteCommand');
    expect(commandes.map((c) => c.nom)).not.toContain('UpdateCommand');
  });

  test('une équipe qui n\'a jamais ouvert le plateau de l\'oie n\'y reçoit rien', async () => {
    tables['oie-state'] = [];
    const r = await handler(evenement());
    expect(corps(r).deleted.oieTeamState).toBe(0);
    expect(resetOie).not.toHaveBeenCalled();
  });

  test('plus de 25 lignes : lots de 25 au plus, et toutes les pages lues', async () => {
    decor({ tentatives: 60 });
    const r = await handler(evenement());

    expect(corps(r).deleted.passwordAttempts).toBe(60);
    expect(tables.attempts).toEqual([{ attemptId: 'autre', teamId: 't2' }]);
    const lots = commandes
      .filter((c) => c.nom === 'BatchWriteCommand' && c.input.RequestItems.attempts)
      .map((c) => c.input.RequestItems.attempts.length);
    expect(lots).toEqual([25, 25, 10]);
  });

  test('relance les lignes que DynamoDB n\'a pas traitées', async () => {
    decor({ tentatives: 30 });
    lotsPartiels = 2;
    const r = await handler(evenement());

    expect(r.statusCode).toBe(200);
    expect(corps(r).deleted.passwordAttempts).toBe(30);
    expect(tables.attempts).toEqual([{ attemptId: 'autre', teamId: 't2' }]);
  });

  test('un échec de l\'oie remonte le message du serveur', async () => {
    (resetOie as jest.Mock).mockResolvedValue({
      statusCode: 500,
      body: JSON.stringify({ error: 'Votre équipe vient de jouer depuis un autre appareil.' }),
    });
    const r = await handler(evenement());
    expect(r.statusCode).toBe(500);
    expect(corps(r).error).toBe('Votre équipe vient de jouer depuis un autre appareil.');
  });
});
