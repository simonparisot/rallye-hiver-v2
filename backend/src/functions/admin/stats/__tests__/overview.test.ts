import { APIGatewayProxyEvent } from 'aws-lambda';

// GET /admin/stats/overview : les tentatives sur les préliminaires comptent
// (comme sur le graphique), mais les préliminaires restent hors du nombre
// d'intrigues. Chaque Scan est lu page par page.
jest.mock('../../../../utils/dynamodb', () => ({
  getAllEnigmasForAdmin: jest.fn(),
  getAllParcours: jest.fn(),
  dynamoDb: { send: jest.fn() },
  TEAMS_TABLE: 'equipes',
  USERS_TABLE: 'utilisateurs',
  PASSWORD_ATTEMPTS_TABLE: 'tentatives',
}));
jest.mock('../../../../utils/adminAuth', () => ({
  requireAdmin: jest.fn(async () => undefined),
}));

import * as db from '../../../../utils/dynamodb';
import { handler } from '../overview';

const evenement = { requestContext: { authorizer: { userId: 'admin' } } } as unknown as APIGatewayProxyEvent;

test('tentatives préliminaires comptées, intrigues préliminaires non, tables lues en entier', async () => {
  (db.getAllEnigmasForAdmin as jest.Mock).mockResolvedValue([
    { enigmaId: 'e1', isActive: true },
    { enigmaId: 'e2', isActive: false },
    { enigmaId: 'p1', isActive: true, isPreliminary: true },
  ]);
  (db.getAllParcours as jest.Mock).mockResolvedValue([{ parcoursId: 'c1' }]);

  const pages: Record<string, any[]> = {
    equipes: [
      { Items: [{ teamId: 't1', hasPaid: true }], LastEvaluatedKey: { teamId: 't1' } },
      { Items: [{ teamId: 't2' }, { teamId: 'equipe-test', isTestTeam: true }] },
    ],
    utilisateurs: [
      { Items: [{ userId: 'u1', teamId: 't1' }], LastEvaluatedKey: { userId: 'u1' } },
      { Items: [{ userId: 'u2', teamId: 'equipe-test' }] },
    ],
    tentatives: [
      {
        Items: [
          { teamId: 't1', enigmaId: 'e1', success: true },
          { teamId: 't1', enigmaId: 'p1', success: false },
        ],
        LastEvaluatedKey: { attemptId: 'a2' },
      },
      {
        Items: [
          { teamId: 't2', enigmaId: 'p1', success: true },
          { teamId: 'equipe-test', enigmaId: 'e1', success: true },
        ],
      },
    ],
  };
  (db.dynamoDb.send as jest.Mock).mockImplementation(async (commande: any) =>
    pages[commande.input.TableName].shift()
  );

  const reponse = JSON.parse((await handler(evenement)).body);

  expect(reponse).toEqual({
    totalTeams: 2,
    totalPlayers: 1,
    totalEnigmas: 1,
    totalParcours: 1,
    teamsWithPayment: 1,
    totalAttempts: 3,
    successfulAttempts: 2,
  });
  expect(db.dynamoDb.send).toHaveBeenCalledTimes(6);
});
