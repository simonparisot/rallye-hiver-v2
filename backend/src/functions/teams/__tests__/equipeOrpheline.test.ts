import { APIGatewayProxyEvent } from 'aws-lambda';

/*
 * Comptes communs, équipes par édition : un compte inscrit en 2026 garde, en
 * 2027, le teamId d'une équipe absente de la nouvelle table. Ce teamId
 * orphelin vaut « sans équipe » partout (utils/equipeDuCompte), sans rien
 * écrire en base pour l'effacer.
 *
 * DynamoDB est un faux en mémoire : deux tables, `users` et `teams`. Les
 * équipes 2026 n'y sont pas, comme dans la table 2027 au lendemain du
 * déploiement.
 */
jest.mock('../../../utils/dynamodb', () => ({
  dynamoDb: { send: jest.fn() },
  USERS_TABLE: 'users',
  TEAMS_TABLE: 'teams',
  PASSWORD_ATTEMPTS_TABLE: 'attempts',
  getUserById: jest.fn(),
  getUserByCognitoSub: jest.fn(),
  getTeamById: jest.fn(),
  getTeamByName: jest.fn(),
  createTeam: jest.fn(),
  updateTeam: jest.fn(),
  updateUser: jest.fn(),
  getAllEnigmasForAdmin: jest.fn(async () => []),
}));
jest.mock('../../../utils/cognito', () => ({
  signIn: jest.fn(async () => ({ accessToken: 'a', refreshToken: 'r', idToken: 'i' })),
  getCognitoUser: jest.fn(async () => ({ UserAttributes: [{ Name: 'sub', Value: 'sub-1' }] })),
}));
jest.mock('../../../utils/adminAuth', () => ({ requireAdmin: jest.fn() }));
jest.mock('uuid', () => ({ v4: () => 'equipe-2027' }));

import * as db from '../../../utils/dynamodb';
import { resoudreEquipeDuCompte } from '../../../utils/equipeDuCompte';
import { handler as moi } from '../../auth/me';
import { handler as connexion } from '../../auth/login';
import { handler as creer } from '../create';
import { handler as rejoindre } from '../join';
import { handler as annuler } from '../cancelJoin';
import { handler as accepter } from '../approve';
import { handler as listerTousComptes } from '../../admin/users/listAll';
import { handler as listerSansEquipe } from '../../admin/users/list';

const EQUIPE_2026 = 'equipe-2026';

let comptes: Record<string, any>;
let equipes: Record<string, any>;

const corps = (reponse: any) => JSON.parse(reponse.body);

function evenement(userId: string, extra: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent {
  return {
    requestContext: { authorizer: { userId } },
    pathParameters: {},
    body: null,
    ...extra,
  } as unknown as APIGatewayProxyEvent;
}

beforeEach(() => {
  comptes = {
    // Chef d'une équipe 2026 : son équipe n'est pas dans la table de l'édition.
    ancien: { userId: 'ancien', cognitoSub: 'sub-1', email: 'a@x.fr', displayName: 'Ancien', teamId: EQUIPE_2026, role: 'leader', createdAt: '2025-11-01T00:00:00Z' },
    // Chef d'une équipe 2027 bien présente.
    chef: { userId: 'chef', email: 'c@x.fr', displayName: 'Chef', teamId: 'equipe-ok', role: 'leader', createdAt: '2026-12-01T00:00:00Z' },
    // Jamais inscrit dans une équipe.
    nouveau: { userId: 'nouveau', email: 'n@x.fr', displayName: 'Nouveau', teamId: null, role: null, createdAt: '2026-12-02T00:00:00Z' },
  };
  equipes = {
    'equipe-ok': { teamId: 'equipe-ok', teamName: 'Les Présents', leaderId: 'chef', members: ['chef'], pendingRequests: [], hasPaid: true },
  };

  (db.getUserById as jest.Mock).mockImplementation(async (id: string) => comptes[id]);
  (db.getUserByCognitoSub as jest.Mock).mockImplementation(async (sub: string) =>
    Object.values(comptes).find((c) => c.cognitoSub === sub));
  (db.getTeamById as jest.Mock).mockImplementation(async (id: string) => equipes[id]);
  (db.getTeamByName as jest.Mock).mockResolvedValue(undefined);
  (db.createTeam as jest.Mock).mockImplementation(async (team: any) => { equipes[team.teamId] = team; return team; });
  (db.updateTeam as jest.Mock).mockImplementation(async (id: string, maj: any) => {
    equipes[id] = { ...equipes[id], ...maj };
    return equipes[id];
  });
  (db.updateUser as jest.Mock).mockImplementation(async (id: string, maj: any) => {
    comptes[id] = { ...comptes[id], ...maj };
    return comptes[id];
  });
  (db.dynamoDb.send as jest.Mock).mockImplementation(async (commande: any) => {
    const table = commande.input.TableName;
    if (table === 'users') return { Items: Object.values(comptes) };
    if (table === 'teams') return { Items: Object.values(equipes) };
    return { Items: [] };
  });
});

describe('resoudreEquipeDuCompte', () => {
  test('sans teamId : rien n\'est lu', async () => {
    const r = await resoudreEquipeDuCompte(comptes.nouveau);
    expect(r).toEqual({ user: comptes.nouveau, team: null, orpheline: false });
    expect(db.getTeamById).not.toHaveBeenCalled();
  });

  test('équipe présente : le compte est rendu tel quel, avec son équipe', async () => {
    const r = await resoudreEquipeDuCompte(comptes.chef);
    expect(r.user).toBe(comptes.chef);
    expect(r.team).toEqual(equipes['equipe-ok']);
    expect(r.orpheline).toBe(false);
  });

  test('teamId orphelin : teamId et rôle masqués, lecture cohérente, aucune écriture', async () => {
    const r = await resoudreEquipeDuCompte(comptes.ancien);
    expect(r.orpheline).toBe(true);
    expect(r.team).toBeNull();
    expect(r.user).toEqual({ ...comptes.ancien, teamId: null, role: null });
    // Une lecture ordinaire peut manquer une équipe créée l'instant d'avant.
    expect(db.getTeamById).toHaveBeenCalledWith(EQUIPE_2026, { consistentRead: true });
    expect(db.updateUser).not.toHaveBeenCalled();
    expect(db.dynamoDb.send).not.toHaveBeenCalled();
    // Le compte en base n'est pas touché.
    expect(comptes.ancien.teamId).toBe(EQUIPE_2026);
  });
});

describe('GET /auth/me et POST /auth/login', () => {
  test('teamId orphelin : renvoyé à null, rôle à null', async () => {
    const reponse = await moi(evenement('ancien'));
    expect(reponse.statusCode).toBe(200);
    expect(corps(reponse)).toMatchObject({ userId: 'ancien', teamId: null, role: null });
  });

  test('compte détaché (attributs teamId et role absents) : null, pas une clé manquante', async () => {
    comptes.detache = { userId: 'detache', email: 'd@x.fr', displayName: 'D' };
    const reponse = await moi(evenement('detache'));
    expect(reponse.statusCode).toBe(200);
    const json = corps(reponse);
    expect(json).toHaveProperty('teamId', null);
    expect(json).toHaveProperty('role', null);
    const creation = await creer(evenement('detache', { body: JSON.stringify({ teamName: 'Neuve' }) }));
    expect(creation.statusCode).toBe(201);
  });

  test('équipe présente : teamId et rôle inchangés', async () => {
    const reponse = await moi(evenement('chef'));
    expect(corps(reponse)).toMatchObject({ teamId: 'equipe-ok', role: 'leader' });
  });

  test('connexion d\'un compte 2026 : il se connecte, sans équipe', async () => {
    const reponse = await connexion({ body: JSON.stringify({ email: 'a@x.fr', password: 'x' }) } as any);
    expect(reponse.statusCode).toBe(200);
    expect(corps(reponse).user).toMatchObject({ userId: 'ancien', teamId: null, role: null });
  });
});

describe('équipes : un compte au teamId orphelin peut repartir de zéro', () => {
  test('il crée une équipe 2027 : le nouveau teamId remplace l\'ancien', async () => {
    const reponse = await creer(evenement('ancien', { body: JSON.stringify({ teamName: 'Les Revenants' }) }));
    expect(reponse.statusCode).toBe(201);
    expect(db.createTeam).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'equipe-2027', leaderId: 'ancien' }));
    expect(comptes.ancien).toMatchObject({ teamId: 'equipe-2027', role: 'leader' });
  });

  test('un compte dont l\'équipe existe ne peut toujours pas en créer une seconde', async () => {
    const reponse = await creer(evenement('chef', { body: JSON.stringify({ teamName: 'Doublon' }) }));
    expect(reponse.statusCode).toBe(400);
    expect(corps(reponse).error).toBe('You are already in a team');
    expect(db.createTeam).not.toHaveBeenCalled();
  });

  test('il demande à rejoindre une équipe, annule, redemande, et le chef l\'accepte', async () => {
    const rejoindreOk = () => rejoindre(evenement('ancien', { pathParameters: { teamId: 'equipe-ok' } }));

    expect((await rejoindreOk()).statusCode).toBe(200);
    expect(equipes['equipe-ok'].pendingRequests).toEqual(['ancien']);

    const annulation = await annuler(evenement('ancien', { pathParameters: { teamId: 'equipe-ok' } }));
    expect(annulation.statusCode).toBe(200);
    expect(equipes['equipe-ok'].pendingRequests).toEqual([]);

    expect((await rejoindreOk()).statusCode).toBe(200);
    const acceptation = await accepter(evenement('chef', { pathParameters: { teamId: 'equipe-ok', userId: 'ancien' } }));
    expect(acceptation.statusCode).toBe(200);
    expect(equipes['equipe-ok'].members).toEqual(['chef', 'ancien']);
    expect(comptes.ancien).toMatchObject({ teamId: 'equipe-ok', role: 'member' });
  });

  test('un compte dont l\'équipe existe ne peut toujours pas en rejoindre une autre', async () => {
    equipes.autre = { teamId: 'autre', members: ['x'], pendingRequests: [] };
    const reponse = await rejoindre(evenement('chef', { pathParameters: { teamId: 'autre' } }));
    expect(reponse.statusCode).toBe(400);
    expect(equipes.autre.pendingRequests).toEqual([]);
  });
});

describe('administration : un teamId orphelin ne casse rien', () => {
  test('/admin/users/all : le compte est « sans équipe », sans teamId', async () => {
    const reponse = await listerTousComptes(evenement('admin'));
    expect(reponse.statusCode).toBe(200);
    const parId = Object.fromEntries(corps(reponse).users.map((u: any) => [u.userId, u]));
    expect(parId.ancien).toMatchObject({ teamStatus: 'no_team', teamId: null, teamName: null, isTeamLeader: false });
    expect(parId.chef).toMatchObject({ teamStatus: 'member', teamId: 'equipe-ok', teamName: 'Les Présents', isTeamLeader: true });
  });

  test('/admin/users : la liste des comptes sans équipe inclut les teamId orphelins', async () => {
    const reponse = await listerSansEquipe(evenement('admin'));
    expect(reponse.statusCode).toBe(200);
    const ids = corps(reponse).users.map((u: any) => u.userId).sort();
    expect(ids).toEqual(['ancien', 'nouveau']);
  });
});
