/**
 * Tests du handler POST /oie/roll, la couche DynamoDB remplacee par des faux :
 * on verifie ce qui est ecrit (l'equipe qui lance, puis toute la chaine de
 * recul en une seule ecriture groupee) et ce qui est journalise.
 */

import { APIGatewayProxyEvent } from 'aws-lambda';

jest.mock('../store', () => {
  class OieConflictError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'OieConflictError';
    }
  }
  return {
    OieConflictError,
    getBoard: jest.fn(),
    getTeamState: jest.fn(),
    getAllTeamStates: jest.fn(),
    putTeamState: jest.fn(),
    putTeamStates: jest.fn(),
    logEvent: jest.fn(),
  };
});

jest.mock('../view', () => ({
  buildBoardView: jest.fn(),
  getTeamNames: jest.fn(),
}));

jest.mock('../finish', () => ({
  finishRankAmong: jest.fn(() => 1),
  markEnigmaSolved: jest.fn(),
}));

jest.mock('../context', () => ({
  ...jest.requireActual('../context'),
  requirePlayer: jest.fn(),
}));

import * as store from '../store';
import * as view from '../view';
import * as context from '../context';
import { handler } from '../roll';
import { addDays, emptySquare, initialTeamState, parisDay } from '../rules';
import { OieSquare, OieTeamState } from '../../../types/oie';

const evenement = { requestContext: { authorizer: { userId: 'u1' } } } as unknown as APIGatewayProxyEvent;

const NOMS: Record<string, string> = { A: 'Les Arlequins', B: 'Les Bouffons', C: 'Les Coryphées', D: 'Les Doublures' };

function equipe(teamId: string, position: number, overrides: Partial<OieTeamState> = {}): OieTeamState {
  const today = parisDay(new Date());
  return { ...initialTeamState(teamId, today, '2027-01-15T10:00:00.000Z'), position, version: 4, ...overrides };
}

/** Des truques : chaque valeur de Math.random donne un de (0.2 -> 2, 0.4 -> 3). */
function des(premier: number, second: number) {
  const valeurs = [(premier - 1) / 6 + 0.01, (second - 1) / 6 + 0.01];
  jest.spyOn(Math, 'random').mockImplementation(() => valeurs.shift() ?? 0);
}

function plateau() {
  const squares: OieSquare[] = [];
  for (let n = 0; n <= 63; n += 1) squares.push(emptySquare(n));
  // Seules quelques cases portent une question : 42, 41, 29 et 23 n'en ont pas.
  [19, 24, 30, 31, 43, 52].forEach((n) => {
    squares[n] = { ...squares[n], question: 'Qui ?', acceptedAnswers: ['moi'] };
  });
  squares[63] = { ...squares[63], question: 'Fin ?', acceptedAnswers: ['fin'] };
  return { boardId: 'default', squares, rollsPerDay: 1, updatedAt: '' };
}

function decor(states: OieTeamState[]) {
  (context.requirePlayer as jest.Mock).mockResolvedValue({ userId: 'u1', teamId: 'A', teamName: NOMS.A });
  (store.getBoard as jest.Mock).mockResolvedValue(plateau());
  (store.getTeamState as jest.Mock).mockResolvedValue(states.find((s) => s.teamId === 'A'));
  (store.getAllTeamStates as jest.Mock).mockResolvedValue(states);
  (store.putTeamState as jest.Mock).mockImplementation(async (next) => next);
  (store.putTeamStates as jest.Mock).mockImplementation(async (changes) => changes.map((c: any) => c.next));
  (store.logEvent as jest.Mock).mockResolvedValue({});
  (view.buildBoardView as jest.Mock).mockResolvedValue({});
  (view.getTeamNames as jest.Mock).mockResolvedValue(
    new Map(Object.entries(NOMS).map(([teamId, teamName]) => [teamId, { teamName, isTest: false }]))
  );
}

afterEach(() => jest.restoreAllMocks());

/** Evenements journalises, dans l'ordre. */
const journalise = () => (store.logEvent as jest.Mock).mock.calls.map((call) => call[0]);

/** Lignes d'effet de case subi apres un recul. */
const effetsApresRecul = () => journalise().filter((e) => e.type === 'case_speciale' && e.detail?.dislodgedBy);

/** Etats ecrits par la chaine, au n-ieme appel de putTeamStates. */
const ecrites = (appel = 0) =>
  (store.putTeamStates as jest.Mock).mock.calls[appel][0].map((c: any) => c.next);

describe('POST /oie/roll, case occupee', () => {
  test('A arrive sur B en 44 : B, puis C et D reculent en chaine, ecrits en une seule fois', async () => {
    const states = [
      equipe('A', 34),
      equipe('B', 44, { bonusRolls: 0 }),
      equipe('C', 43, { questionPending: true }),
      equipe('D', 42, { version: 9 }),
    ];
    decor(states);
    des(5, 5); // 34 + 10 = 44

    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    const corps = JSON.parse(reponse.body);
    expect(corps.to).toBe(44);

    // L'equipe qui lance est ecrite d'abord, seule, sous sa version.
    expect(store.putTeamState).toHaveBeenCalledTimes(1);
    expect((store.putTeamState as jest.Mock).mock.calls[0][0]).toMatchObject({ teamId: 'A', position: 44 });

    // Puis toute la chaine, en un seul appel (une transaction).
    expect(store.putTeamStates).toHaveBeenCalledTimes(1);
    const changes = (store.putTeamStates as jest.Mock).mock.calls[0][0];
    expect(changes.map((c: any) => [c.next.teamId, c.next.position, c.expectedVersion])).toEqual([
      ['B', 43, 4],
      ['C', 42, 4],
      ['D', 41, 9],
    ]);
    // Question de la nouvelle case : 43 en a une, 42 et 41 non.
    expect(changes.map((c: any) => c.next.questionPending)).toEqual([true, false, false]);

    // Un evenement par recul, dans l'ordre, avec qui pousse qui et le rang.
    const reculs = (store.logEvent as jest.Mock).mock.calls
      .map((call) => call[0])
      .filter((e) => e.detail?.kind === 'recul');
    expect(reculs.map((e) => [e.type, e.teamId, e.detail.pushedBy, e.detail.from, e.detail.to, e.detail.rang])).toEqual([
      ['deplacement', 'B', ['A'], 44, 43, 1],
      ['deplacement', 'C', ['B'], 43, 42, 2],
      ['deplacement', 'D', ['C'], 42, 41, 3],
    ]);
    expect(reculs.every((e) => e.detail.dislodgedBy === 'A')).toBe(true);
    expect(reculs[0].message).toBe('Les Arlequins arrive en case 44 : Les Bouffons recule en case 43');
    expect(reculs[2].message).toBe('Les Coryphées arrive en case 42 : Les Doublures recule en case 41 (recul en chaîne n° 3)');
    // Cases ordinaires : aucun effet de case journalise apres les reculs.
    expect(effetsApresRecul()).toEqual([]);

    // Les horodatages suivent l'ordre de la chaine, et la reponse les raconte.
    const horaires = reculs.map((e) => e.occurredAt);
    expect([...horaires].sort()).toEqual(horaires);
    expect(corps.releases).toEqual(reculs.map((e) => e.message));
  });

  test('case libre : aucune ecriture groupee, aucun recul journalise', async () => {
    decor([equipe('A', 20), equipe('B', 26)]);
    des(2, 3);
    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    expect(store.putTeamStates).not.toHaveBeenCalled();
    expect(JSON.parse(reponse.body).releases).toEqual([]);
  });

  test('tiree de la prison par le recul : evenement de liberation', async () => {
    const states = [equipe('A', 45), equipe('B', 52, { inPrison: true, nextRollAllowedDay: '2099-01-01' })];
    decor(states);
    des(3, 4); // 45 + 7 = 52, la prison
    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    const changes = (store.putTeamStates as jest.Mock).mock.calls[0][0];
    expect(changes[0].next).toMatchObject({ teamId: 'B', position: 51, inPrison: false });
    const recul = (store.logEvent as jest.Mock).mock.calls.map((c) => c[0]).find((e) => e.detail?.kind === 'recul');
    expect(recul.type).toBe('liberation');
    expect(recul.message).toBe('Les Arlequins prend la place de Les Bouffons en prison : Les Bouffons sort et recule en case 51');
  });

  test('conflit : le plateau est relu (lecture coherente) et la chaine recalculee', async () => {
    const avant = [equipe('A', 20), equipe('B', 25), equipe('C', 24)];
    decor(avant);
    // Entre-temps, C a quitte la case 24 : seule B doit reculer.
    const apres = [equipe('A', 25, { version: 5 }), equipe('B', 25, { version: 5 }), equipe('C', 30, { version: 5 })];
    (store.getAllTeamStates as jest.Mock).mockResolvedValueOnce(avant).mockResolvedValueOnce(apres);
    (store.putTeamStates as jest.Mock)
      .mockRejectedValueOnce(new store.OieConflictError('conflit'))
      .mockImplementationOnce(async (changes) => changes.map((c: any) => c.next));
    des(2, 3);

    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    expect(store.getAllTeamStates).toHaveBeenLastCalledWith(true);
    expect(store.putTeamStates).toHaveBeenCalledTimes(2);
    const second = (store.putTeamStates as jest.Mock).mock.calls[1][0];
    expect(second.map((c: any) => [c.next.teamId, c.next.position, c.expectedVersion])).toEqual([['B', 24, 5]]);
  });

  test('conflits repetes : le lancer reste valide, la chaine est abandonnee et tracee', async () => {
    decor([equipe('A', 20), equipe('B', 25)]);
    (store.putTeamStates as jest.Mock).mockRejectedValue(new store.OieConflictError('conflit'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    des(2, 3);

    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    expect(store.putTeamStates).toHaveBeenCalledTimes(3);
    expect(JSON.parse(reponse.body).releases).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });
});

describe('POST /oie/roll, l\'equipe reculee subit l\'effet de sa case (2026-11-29)', () => {
  const today = () => parisDay(new Date());

  test('recul en 19, la loge : elle passe un tour, sa question l\'attend, et le journal le dit', async () => {
    decor([equipe('A', 15), equipe('B', 20)]);
    des(2, 3); // 15 + 5 = 20
    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);

    const [b] = ecrites();
    expect(b).toMatchObject({ teamId: 'B', position: 19, questionPending: true, nextRollAllowedDay: addDays(today(), 2) });

    const effets = effetsApresRecul();
    expect(effets.map((e) => [e.teamId, e.message])).toEqual([
      ['B', 'Les Bouffons recule en case 19 : la loge, elle passe un tour'],
    ]);
    expect(effets[0].detail).toEqual({ effect: { kind: 'loge', at: 19 }, dislodgedBy: 'A', rang: 1 });
    // L'effet suit le recul, dans le journal comme dans la reponse.
    const lignes = journalise().map((e) => e.message);
    expect(lignes.indexOf(effets[0].message)).toBe(
      lignes.indexOf('Les Arlequins arrive en case 20 : Les Bouffons recule en case 19') + 1
    );
    expect(JSON.parse(reponse.body).releases).toEqual([
      'Les Arlequins arrive en case 20 : Les Bouffons recule en case 19',
      'Les Bouffons recule en case 19 : la loge, elle passe un tour',
    ]);
  });

  test('chaine double : B tombe dans le puits, et en tire C, libre', async () => {
    decor([
      equipe('A', 25),
      equipe('B', 32),
      equipe('C', 31, { inPuits: true, nextRollAllowedDay: '2099-01-01' }),
    ]);
    des(3, 4); // 25 + 7 = 32
    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);

    expect(store.putTeamStates).toHaveBeenCalledTimes(1);
    const [b, c] = ecrites();
    expect(b).toMatchObject({ teamId: 'B', position: 31, inPuits: true, nextRollAllowedDay: addDays(today(), 4) });
    expect(c).toMatchObject({ teamId: 'C', position: 30, inPuits: false, nextRollAllowedDay: today(), questionPending: true });

    expect(JSON.parse(reponse.body).releases).toEqual([
      'Les Arlequins arrive en case 32 : Les Bouffons recule en case 31',
      'Les Bouffons recule en case 31 : elle tombe dans le puits et passe trois tours',
      'Les Bouffons arrive au puits et en tire Les Coryphées, qui recule en case 30 (recul en chaîne n° 2)',
    ]);
    const types = journalise().filter((e) => e.teamId !== 'A').map((e) => e.type);
    expect(types).toEqual(['deplacement', 'case_speciale', 'liberation']);
  });

  test('chaine double : les deux equipes subissent un effet (loge, puis oie)', async () => {
    decor([equipe('A', 15), equipe('B', 20), equipe('C', 19, { nextRollAllowedDay: '2099-01-01' })]);
    des(2, 3); // 15 + 5 = 20
    await handler(evenement);
    const [b, c] = ecrites();
    expect(b).toMatchObject({ teamId: 'B', position: 19, nextRollAllowedDay: addDays(today(), 2) });
    // C sort de la loge, libre, et tombe sur l'oie de la 18.
    expect(c).toMatchObject({ teamId: 'C', position: 18, bonusRolls: 1, nextRollAllowedDay: today() });
    expect(effetsApresRecul().map((e) => [e.teamId, e.detail.rang])).toEqual([['B', 1], ['C', 2]]);
  });

  test('recul en 52, la prison : elle y est enfermee deux tours', async () => {
    decor([equipe('A', 45), equipe('B', 53)]);
    des(4, 4); // 45 + 8 = 53
    await handler(evenement);
    expect(ecrites()[0]).toMatchObject({ teamId: 'B', position: 52, inPrison: true, nextRollAllowedDay: addDays(today(), 3) });
    expect(effetsApresRecul().map((e) => e.message)).toEqual([
      'Les Bouffons recule en case 52 : la prison, elle y est enfermée et passe deux tours',
    ]);
  });

  test('recul en 58, la repetition : retour en 0, sans question', async () => {
    decor([equipe('A', 52), equipe('B', 59, { questionPending: true })]);
    des(3, 4); // 52 + 7 = 59
    await handler(evenement);
    expect(ecrites()[0]).toMatchObject({ teamId: 'B', position: 0, questionPending: false });
    expect(effetsApresRecul().map((e) => e.message)).toEqual([
      'Les Bouffons recule en case 58 : la répétition, elle repart de la case 0',
    ]);
  });

  test('recul sur une oie : un lancer gratuit', async () => {
    decor([equipe('A', 20), equipe('B', 28, { rollsUsedToday: 1, rollsDay: parisDay(new Date()) })]);
    des(4, 4); // 20 + 8 = 28
    await handler(evenement);
    expect(ecrites()[0]).toMatchObject({ teamId: 'B', position: 27, bonusRolls: 1, rollsUsedToday: 1 });
    expect(effetsApresRecul().map((e) => e.message)).toEqual([
      "Les Bouffons recule en case 27 : l'acteur sur son oie, elle gagne un lancer supplémentaire",
    ]);
  });

  test('recul sur un pont : la chaine repart de la case d\'en face, dans la meme transaction', async () => {
    // D, en 23, sous le pont, n'est pas touchee : B ne s'y arrete pas.
    decor([equipe('A', 20), equipe('B', 24), equipe('C', 30), equipe('D', 23)]);
    des(2, 2); // 20 + 4 = 24
    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);

    expect(store.putTeamStates).toHaveBeenCalledTimes(1);
    expect(ecrites().map((n: OieTeamState) => [n.teamId, n.position, n.questionPending])).toEqual([
      ['B', 30, true],
      ['C', 29, false],
    ]);
    expect(JSON.parse(reponse.body).releases).toEqual([
      'Les Arlequins arrive en case 24 : Les Bouffons recule en case 23',
      'Les Bouffons recule en case 23 : le pont, elle passe directement en case 30',
      'Les Bouffons arrive en case 30 : Les Coryphées recule en case 29 (recul en chaîne n° 2)',
    ]);
    const recul = journalise().find((e) => e.detail?.kind === 'recul' && e.teamId === 'B');
    expect(recul.detail).toMatchObject({ from: 24, to: 23, position: 30 });
  });

  test('conflit : la chaine et ses effets sont recalcules apres relecture', async () => {
    const avant = [equipe('A', 15), equipe('B', 20), equipe('C', 19)];
    decor(avant);
    // Premier calcul : B en 19 (loge), C en 18 (oie). Entre-temps, C est
    // partie en 40 : seule B recule, et subit toujours la loge.
    const apres = [equipe('A', 20, { version: 5 }), equipe('B', 20, { version: 5 }), equipe('C', 40, { version: 5 })];
    (store.getAllTeamStates as jest.Mock).mockResolvedValueOnce(avant).mockResolvedValueOnce(apres);
    (store.putTeamStates as jest.Mock)
      .mockRejectedValueOnce(new store.OieConflictError('conflit'))
      .mockImplementationOnce(async (changes) => changes.map((c: any) => c.next));
    des(2, 3);

    const reponse = await handler(evenement);
    expect(reponse.statusCode).toBe(200);
    expect(ecrites(0).map((n: OieTeamState) => [n.teamId, n.position, n.bonusRolls])).toEqual([
      ['B', 19, 0],
      ['C', 18, 1],
    ]);
    expect(store.getAllTeamStates).toHaveBeenLastCalledWith(true);
    const second = (store.putTeamStates as jest.Mock).mock.calls[1][0];
    expect(second.map((c: any) => [c.next.teamId, c.next.position, c.next.nextRollAllowedDay, c.expectedVersion])).toEqual([
      ['B', 19, addDays(today(), 2), 5],
    ]);
    // Seul ce qui a ete ecrit est raconte : pas d'oie pour C.
    expect(effetsApresRecul().map((e) => e.teamId)).toEqual(['B']);
  });
});
