import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { BatchWriteCommand, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  dynamoDb,
  TEAMS_TABLE,
  TEAM_ENIGMA_PROGRESS_TABLE,
  TEAM_PARCOURS_ACCESS_TABLE,
  PASSWORD_ATTEMPTS_TABLE,
  PARCOURS_ATTEMPTS_TABLE,
  HINT_REQUESTS_TABLE,
  getTeamById,
  getAllEnigmasForAdmin,
} from '../../../utils/dynamodb';
import { requireAdmin } from '../../../utils/adminAuth';
import { success, error } from '../../../utils/response';
import { OIE_TEAM_STATE_TABLE } from '../../oie/store';
import { resetHandler as resetOie } from '../../oie/admin/teams';
import { resumeErreur } from '../../../utils/journal';

/** Plus grand lot accepté par BatchWriteItem. */
export const TAILLE_LOT = 25;
/** Relances d'un lot dont DynamoDB a renvoyé une partie (UnprocessedItems). */
const RELANCES_MAX = 8;

type Cle = Record<string, any>;

/**
 * POST /admin/teams/{teamId}/reset
 *
 * Remet une équipe au départ, comme si elle n'avait pas encore joué : sert à
 * rejouer un parcours de test, ou à effacer une partie faussée par un incident.
 *
 * Efface, par requêtes sur les clés et les index existants (aucun scan) :
 * - ses progressions sur les intrigues, préliminaires comprises ;
 * - ses accès aux tournées, donc ses tournées débloquées et réalisées ;
 * - ses demandes d'indices ;
 * - ses tentatives de mot de passe, sur les intrigues et sur les tournées,
 *   pour que les statistiques de difficulté repartent de zéro ;
 * - son état sur le plateau de l'oie, par la route d'administration de l'oie.
 * Puis remet à zéro les compteurs portés par l'équipe : `solvedEnigmasCount`,
 * `points` s'il existe, `themeUnlockedAt` et `lastActivityAt`.
 *
 * Ne touche pas au reste de l'équipe : paiement, membres, chef, demandes
 * d'adhésion, nom, drapeaux bêta et test. Le journal de l'oie, partagé par
 * toutes les équipes, garde sa trace : la remise à zéro y ajoute une ligne.
 *
 * Idempotente : un second appel ne trouve plus rien et renvoie des zéros.
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const userId = event.requestContext.authorizer?.userId;
    if (!userId) return error('Authentication required', 401);
    await requireAdmin(userId);

    const teamId = event.pathParameters?.teamId;
    if (!teamId) return error('Missing teamId parameter', 400);

    const team = await getTeamById(teamId);
    if (!team) return error('Team not found', 404);

    // Les demandes d'indices ne s'indexent que par « équipe#intrigue » : on
    // interroge l'index pour chaque intrigue connue, plus celles qu'une
    // progression mentionne encore (une intrigue retirée de la table).
    const progressions = await lireTout({
      TableName: TEAM_ENIGMA_PROGRESS_TABLE,
      KeyConditionExpression: 'teamId = :t',
      ExpressionAttributeValues: { ':t': teamId },
      ProjectionExpression: 'teamId, enigmaId',
    });
    const intrigues = await getAllEnigmasForAdmin();
    const enigmaIds = new Set<string>([
      ...intrigues.map((e: any) => e.enigmaId),
      ...progressions.map((p) => p.enigmaId),
    ]);

    const demandes: Cle[] = [];
    for (const enigmaId of enigmaIds) {
      const lignes = await lireTout({
        TableName: HINT_REQUESTS_TABLE,
        IndexName: 'teamEnigmaKey-requestedAt-index',
        KeyConditionExpression: 'teamEnigmaKey = :k',
        ExpressionAttributeValues: { ':k': `${teamId}#${enigmaId}` },
        ProjectionExpression: 'requestId',
      });
      lignes.forEach((l) => demandes.push({ requestId: l.requestId }));
    }

    const acces = await lireTout({
      TableName: TEAM_PARCOURS_ACCESS_TABLE,
      KeyConditionExpression: 'teamId = :t',
      ExpressionAttributeValues: { ':t': teamId },
      ProjectionExpression: 'teamId, parcoursId',
    });
    const tentativesIntrigues = await lireTout({
      TableName: PASSWORD_ATTEMPTS_TABLE,
      IndexName: 'teamId-attemptedAt-index',
      KeyConditionExpression: 'teamId = :t',
      ExpressionAttributeValues: { ':t': teamId },
      ProjectionExpression: 'attemptId',
    });
    const tentativesTournees = await lireTout({
      TableName: PARCOURS_ATTEMPTS_TABLE,
      IndexName: 'teamId-attemptedAt-index',
      KeyConditionExpression: 'teamId = :t',
      ExpressionAttributeValues: { ':t': teamId },
      ProjectionExpression: 'attemptId',
    });

    const deleted = {
      hintRequests: await supprimer(HINT_REQUESTS_TABLE, demandes),
      passwordAttempts: await supprimer(
        PASSWORD_ATTEMPTS_TABLE,
        tentativesIntrigues.map((l) => ({ attemptId: l.attemptId }))
      ),
      parcoursAttempts: await supprimer(
        PARCOURS_ATTEMPTS_TABLE,
        tentativesTournees.map((l) => ({ attemptId: l.attemptId }))
      ),
      parcoursAccess: await supprimer(
        TEAM_PARCOURS_ACCESS_TABLE,
        acces.map((l) => ({ teamId, parcoursId: l.parcoursId }))
      ),
      enigmaProgress: await supprimer(
        TEAM_ENIGMA_PROGRESS_TABLE,
        progressions.map((l) => ({ teamId, enigmaId: l.enigmaId }))
      ),
      oieTeamState: await remettreOieAZero(event, teamId),
    };

    const countersReset = await remettreCompteursAZero(teamId, team);

    const total = Object.values(deleted).reduce((s, n) => s + n, 0);
    console.log(
      `Équipe ${team.teamName} (${teamId}) réinitialisée par ${userId} : ` +
      `${JSON.stringify(deleted)}, compteurs ${countersReset.join(', ') || 'déjà à zéro'}.`
    );

    return success({
      teamId,
      teamName: team.teamName,
      deleted,
      countersReset,
      message: total || countersReset.length
        ? `${team.teamName} repart de zéro.`
        : `${team.teamName} était déjà au départ.`,
    });
  } catch (err: any) {
    console.error('Error resetting a team:', resumeErreur(err));
    return error(
      err.message || 'Impossible de réinitialiser l\'équipe',
      err.message === 'Admin access required' ? 403 : 500
    );
  }
};

/** Toutes les pages d'une requête. */
async function lireTout(params: Record<string, any>): Promise<Cle[]> {
  const items: Cle[] = [];
  let suite: Cle | undefined;
  do {
    const page: any = await dynamoDb.send(
      new QueryCommand({ ...params, ...(suite ? { ExclusiveStartKey: suite } : {}) } as any)
    );
    (page.Items || []).forEach((i: Cle) => items.push(i));
    suite = page.LastEvaluatedKey;
  } while (suite);
  return items;
}

/**
 * Supprime des lignes par lots de 25, en relançant ce que DynamoDB n'a pas
 * traité (débit dépassé). Renvoie le nombre de lignes supprimées.
 */
export async function supprimer(table: string, cles: Cle[]): Promise<number> {
  for (let i = 0; i < cles.length; i += TAILLE_LOT) {
    let demandes: any[] = cles
      .slice(i, i + TAILLE_LOT)
      .map((Key) => ({ DeleteRequest: { Key } }));

    for (let essai = 0; demandes.length; essai += 1) {
      if (essai > RELANCES_MAX) {
        throw new Error(`Suppression incomplète dans ${table} : ${demandes.length} ligne(s) non traitée(s)`);
      }
      if (essai > 0) await attendre(50 * 2 ** (essai - 1));
      const reponse: any = await dynamoDb.send(
        new BatchWriteCommand({ RequestItems: { [table]: demandes } })
      );
      demandes = reponse.UnprocessedItems?.[table] || [];
    }
  }
  return cles.length;
}

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Le plateau de l'oie : la route d'administration de l'oie fait déjà ce
 * travail (case 0, garde de version, ligne au journal). On ne l'appelle que si
 * l'équipe a quelque chose à effacer, sans quoi chaque appel créerait un état
 * pour une équipe qui n'a jamais ouvert le plateau, et une ligne de plus au
 * journal : la réinitialisation ne serait plus idempotente.
 */
async function remettreOieAZero(event: APIGatewayProxyEvent, teamId: string): Promise<number> {
  const lu: any = await dynamoDb.send(
    new GetCommand({ TableName: OIE_TEAM_STATE_TABLE, Key: { teamId } })
  );
  const etat = lu.Item;
  if (!etat || oieAuDepart(etat)) return 0;

  const reponse = await resetOie({ ...event, pathParameters: { ...(event.pathParameters || {}), teamId } });
  if (reponse.statusCode !== 200) {
    let message = 'Impossible de remettre l\'équipe à zéro sur le plateau de l\'oie';
    try { message = JSON.parse(reponse.body).error || message; } catch { /* corps illisible */ }
    throw new Error(message);
  }
  return 1;
}

/** Un état de l'oie qui n'a rien à effacer : celui d'une équipe qui n'a pas joué. */
function oieAuDepart(etat: any): boolean {
  return (
    !etat.position &&
    !etat.totalRolls &&
    !etat.wrongAnswers &&
    !etat.overshootCount &&
    !etat.bonusRolls &&
    !etat.rollsUsedToday &&
    !etat.questionPending &&
    !etat.inPuits &&
    !etat.inPrison &&
    !etat.finishedAt &&
    !(etat.hintedSquares || []).length
  );
}

/**
 * Compteurs de l'équipe, et rien d'autre : un UpdateItem qui ne nomme que ces
 * champs, conditionné à l'existence de l'équipe pour ne jamais en recréer une
 * supprimée entre-temps. Renvoie les champs effectivement modifiés.
 */
async function remettreCompteursAZero(teamId: string, team: any): Promise<string[]> {
  const aZero = ['solvedEnigmasCount', 'points'].filter(
    (c) => (c === 'solvedEnigmasCount' || c in team) && team[c] !== 0
  );
  const aRetirer = ['themeUnlockedAt', 'lastActivityAt'].filter((c) => c in team);
  if (!aZero.length && !aRetirer.length) return [];

  const noms: Record<string, string> = {};
  [...aZero, ...aRetirer].forEach((c) => { noms[`#${c}`] = c; });
  const parties: string[] = [];
  if (aZero.length) parties.push(`SET ${aZero.map((c) => `#${c} = :zero`).join(', ')}`);
  if (aRetirer.length) parties.push(`REMOVE ${aRetirer.map((c) => `#${c}`).join(', ')}`);

  await dynamoDb.send(
    new UpdateCommand({
      TableName: TEAMS_TABLE,
      Key: { teamId },
      UpdateExpression: parties.join(' '),
      ConditionExpression: 'attribute_exists(teamId)',
      ExpressionAttributeNames: noms,
      ...(aZero.length ? { ExpressionAttributeValues: { ':zero': 0 } } : {}),
    })
  );
  return [...aZero, ...aRetirer];
}
