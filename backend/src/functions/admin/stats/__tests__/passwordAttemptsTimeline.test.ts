import { APIGatewayProxyEvent } from 'aws-lambda';

// GET /admin/stats/password-attempts-timeline : les tentatives sur les
// préliminaires comptent comme les autres ; seules les équipes de test sont
// exclues. Le Scan est lu page par page.
jest.mock('../../../../utils/dynamodb', () => ({
  dynamoDb: { send: jest.fn() },
  PASSWORD_ATTEMPTS_TABLE: 'tentatives',
}));
jest.mock('../../../../utils/adminAuth', () => ({
  requireAdmin: jest.fn(async () => undefined),
}));
jest.mock('../../../../utils/testTeams', () => ({
  getTestTeamIds: jest.fn(async () => new Set(['equipe-test'])),
  excludeTestTeamRows: (rows: any[], ids: Set<string>) => rows.filter((r) => !ids.has(r.teamId)),
}));

import * as db from '../../../../utils/dynamodb';
import { handler } from '../passwordAttemptsTimeline';

const evenement = { requestContext: { authorizer: { userId: 'admin' } } } as unknown as APIGatewayProxyEvent;
const ilYA = (heures: number) => new Date(Date.now() - heures * 3600 * 1000).toISOString();

test('les tentatives sur une préliminaire sont comptées, celles des équipes de test non', async () => {
  (db.dynamoDb.send as jest.Mock).mockResolvedValueOnce({
    Items: [
      { teamId: 't1', enigmaId: 'e1', success: true, attemptedAt: ilYA(1) },
      { teamId: 't1', enigmaId: 'preliminaire-1', success: false, attemptedAt: ilYA(1) },
      { teamId: 't2', enigmaId: 'preliminaire-1', success: true, attemptedAt: ilYA(1) },
      { teamId: 'equipe-test', enigmaId: 'e1', success: true, attemptedAt: ilYA(1) },
    ],
  });

  const reponse = JSON.parse((await handler(evenement)).body);

  expect(reponse.summary).toMatchObject({ totalAttempts: 3, correctAttempts: 2, incorrectAttempts: 1 });
  expect(db.dynamoDb.send).toHaveBeenCalledTimes(1);
});

test('le Scan est lu en entier, page par page', async () => {
  const send = db.dynamoDb.send as jest.Mock;
  send
    .mockResolvedValueOnce({
      Items: [
        { teamId: 't1', enigmaId: 'e1', success: true, attemptedAt: ilYA(2) },
        { teamId: 't1', enigmaId: 'e2', success: false, attemptedAt: ilYA(30) },
      ],
      LastEvaluatedKey: { attemptId: 'a2' },
    })
    .mockResolvedValueOnce({
      Items: [{ teamId: 't2', enigmaId: 'preliminaire-1', success: false, attemptedAt: ilYA(3) }],
    });

  const reponse = JSON.parse((await handler(evenement)).body);

  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][0].input.ExclusiveStartKey).toBeUndefined();
  expect(send.mock.calls[1][0].input.ExclusiveStartKey).toEqual({ attemptId: 'a2' });
  expect(reponse.summary).toMatchObject({ totalAttempts: 3, correctAttempts: 1, incorrectAttempts: 2 });
});
