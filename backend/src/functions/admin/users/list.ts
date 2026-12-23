import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { dynamoDb, USERS_TABLE, TEAMS_TABLE } from '../../../utils/dynamodb';
import { excludeTestTeams } from '../../../utils/testTeams';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { requireAdmin } from '../../../utils/adminAuth';
import { success, error } from '../../../utils/response';
import { resumeErreur } from '../../../utils/journal';

/**
 * Admin list users endpoint
 * Returns users without a team (including those with pending join requests)
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const userId = event.requestContext.authorizer?.userId;

    if (!userId) {
      return error('Authentication required', 401);
    }

    // Verify admin status
    await requireAdmin(userId);

    // La table des comptes est commune à toutes les éditions, celle des équipes
    // non : un compte peut porter le teamId d'une équipe d'une édition passée,
    // absente de la table de l'édition. Il est « sans équipe » comme un compte
    // sans teamId. On lit donc tous les comptes, et on trie après avoir lu les
    // équipes, au lieu de filtrer sur l'attribut dans le Scan.
    const usersResult = await dynamoDb.send(
      new ScanCommand({
        TableName: USERS_TABLE,
      })
    );

    // Get all teams to check for pending requests
    const teamsResult = await dynamoDb.send(
      new ScanCommand({
        TableName: TEAMS_TABLE,
      })
    );

    const allTeams = teamsResult.Items || [];
    // Toutes les équipes de l'édition, test comprises : le membre d'une équipe
    // de test a bien une équipe et reste hors de cette liste, comme avant.
    const existingTeamIds = new Set<string>(allTeams.map((team: any) => team.teamId));
    const users = (usersResult.Items || []).filter(
      (user: any) => !user.teamId || !existingTeamIds.has(user.teamId)
    );

    // Without this, the name of a test team would leak through pendingTeamName
    const teams = excludeTestTeams(allTeams);

    // Build a map of userId -> pending team info
    const pendingRequestsMap = new Map<string, { teamId: string; teamName: string }>();

    teams.forEach((team: any) => {
      const pendingRequests = team.pendingRequests || [];
      pendingRequests.forEach((requestUserId: string) => {
        pendingRequestsMap.set(requestUserId, {
          teamId: team.teamId,
          teamName: team.teamName,
        });
      });
    });

    // Enhance users with pending request information
    const usersWithPendingInfo = users.map((user: any) => {
      const pendingRequest = pendingRequestsMap.get(user.userId);

      return {
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
        hasPendingRequest: !!pendingRequest,
        pendingTeamName: pendingRequest?.teamName || null,
        createdAt: user.createdAt,
      };
    });

    // Sort by creation date (newest first)
    usersWithPendingInfo.sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return success({
      users: usersWithPendingInfo,
      count: usersWithPendingInfo.length,
    });
  } catch (err: any) {
    console.error('Admin list users error:', resumeErreur(err));

    if (err.message === 'Admin access required') {
      return error('Admin access required', 403);
    }

    return error(err.message || 'Failed to fetch users', 500);
  }
};
