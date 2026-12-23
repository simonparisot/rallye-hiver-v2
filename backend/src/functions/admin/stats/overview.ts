import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { getAllEnigmasForAdmin, getAllParcours } from '../../../utils/dynamodb';
import { estPreliminaire } from '../../../utils/gamePhase';
import { dynamoDb, TEAMS_TABLE, USERS_TABLE, PASSWORD_ATTEMPTS_TABLE } from '../../../utils/dynamodb';
import { isTestTeam, excludeTestTeams, excludeTestTeamRows } from '../../../utils/testTeams';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { requireAdmin } from '../../../utils/adminAuth';
import { success, error } from '../../../utils/response';
import { resumeErreur } from '../../../utils/journal';

/**
 * Admin stats overview endpoint
 * Returns aggregated statistics for the dashboard
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const userId = event.requestContext.authorizer?.userId;

    if (!userId) {
      return error('Authentication required', 401);
    }

    // Verify admin status
    await requireAdmin(userId);

    // Get all teams
    const allTeams = await scanAll(TEAMS_TABLE);

    // Test teams are automation, not participants: they must not be counted in
    // any of the figures shown on the dashboard (teams, players, attempts)
    const testTeamIds = new Set<string>(
      allTeams.filter((team: any) => isTestTeam(team)).map((team: any) => team.teamId)
    );
    const teams = excludeTestTeams(allTeams);

    // Get all users (to count total players)
    const users = excludeTestTeamRows(await scanAll(USERS_TABLE), testTeamIds);

    // Get all enigmas. Les préliminaires ne comptent pas dans le nombre
    // d'intrigues du jeu (utils/gamePhase).
    const toutesLesEnigmes = await getAllEnigmasForAdmin();
    const enigmas = toutesLesEnigmes.filter((e: any) => e.isActive === true && !estPreliminaire(e));

    // Get all parcours
    const parcours = await getAllParcours();

    // Count teams with payment
    const teamsWithPayment = teams.filter((team: any) => team.hasPaid).length;

    // Get all password attempts. Celles sur les préliminaires comptent comme les
    // autres (même règle que le graphique password-attempts-timeline) ; seules
    // les équipes de test sont exclues.
    const attempts = excludeTestTeamRows(await scanAll(PASSWORD_ATTEMPTS_TABLE), testTeamIds);
    const totalAttempts = attempts.length;
    const successfulAttempts = attempts.filter((attempt: any) => attempt.success).length;

    return success({
      totalTeams: teams.length,
      totalPlayers: users.length,
      totalEnigmas: enigmas.length,
      totalParcours: parcours.length,
      teamsWithPayment,
      totalAttempts,
      successfulAttempts,
    });
  } catch (err: any) {
    console.error('Admin stats overview error:', resumeErreur(err));

    if (err.message === 'Admin access required') {
      return error('Admin access required', 403);
    }

    return error(err.message || 'Failed to fetch admin stats', 500);
  }
};

/** Scan d'une table entière, page par page (LastEvaluatedKey). */
async function scanAll(tableName: string): Promise<any[]> {
  const items: any[] = [];
  let exclusiveStartKey: Record<string, any> | undefined;
  do {
    const page = await dynamoDb.send(
      new ScanCommand({ TableName: tableName, ExclusiveStartKey: exclusiveStartKey })
    );
    items.push(...(page.Items || []));
    exclusiveStartKey = page.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return items;
}
