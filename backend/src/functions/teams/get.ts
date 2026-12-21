import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { getTeamById, getUsersByIds } from '../../utils/dynamodb';
import { errorResponse } from '../../utils/response';
import { Resultat, reussite, echec, versReponse } from '../../utils/resultat';

/**
 * L'équipe `teamId` vue par le compte `userId` : ses membres, et ses demandes
 * d'adhésion en attente si ce compte en est membre. Partagée par
 * GET /teams/{teamId} et par le minitel. Les exceptions remontent.
 */
export async function vueEquipe(teamId: string, userId: string | undefined): Promise<Resultat<any>> {
  const team = await getTeamById(teamId);

  if (!team) {
    return echec('Team not found', 404);
  }

  // Get member details
  const members = await getUsersByIds(team.members || []);
  const memberDetails = members.map(m => ({
    userId: m.userId,
    displayName: m.displayName,
  }));

  // Check if user is part of the team (leader or member)
  const isTeamMember = team.members?.includes(userId);

  console.log('Team members:', team.members);
  console.log('Current userId:', userId);
  console.log('Is team member:', isTeamMember);
  console.log('Pending requests in team:', team.pendingRequests);

  const response: any = {
    teamId: team.teamId,
    teamName: team.teamName,
    leaderId: team.leaderId,
    members: memberDetails,
    hasPaid: team.hasPaid,
  };

  // Only show pending requests if user is a team member or leader
  if (isTeamMember) {
    const pendingUsers = await getUsersByIds(team.pendingRequests || []);
    console.log('Pending users fetched:', pendingUsers);
    response.pendingRequests = pendingUsers.map(u => ({
      userId: u.userId,
      displayName: u.displayName,
    }));
  }

  console.log('Final response:', JSON.stringify(response));
  return reussite(response);
}

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('Get team event:', JSON.stringify(event, null, 2));

  try {
    const userId = event.requestContext?.authorizer?.userId;
    const teamId = event.pathParameters?.teamId;

    if (!teamId) {
      return errorResponse('Team ID is required', 400);
    }

    return versReponse(await vueEquipe(teamId, userId));
  } catch (error: any) {
    console.error('Get team error:', error);
    return errorResponse(error.message || 'Failed to get team', 500);
  }
};
