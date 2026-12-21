import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { getTeamById, updateTeam } from '../../utils/dynamodb';
import { errorResponse } from '../../utils/response';
import { Resultat, reussite, echec, versReponse } from '../../utils/resultat';

/**
 * Un membre (`requesterId`) refuse la demande d'adhésion de `targetUserId`.
 * Partagée par POST /teams/{teamId}/reject/{userId} et par le minitel. Les
 * exceptions remontent.
 */
export async function refuserDemande(
  requesterId: string | undefined,
  teamId: string,
  targetUserId: string
): Promise<Resultat<{ message: string }>> {
  // Get team
  const team = await getTeamById(teamId);

  if (!team) {
    return echec('Team not found', 404);
  }

  // Check if requester is team leader or member
  const isTeamMember = team.members?.includes(requesterId);

  if (!isTeamMember) {
    return echec('Only team members can reject join requests', 403);
  }

  // Check if target user is in pending requests
  if (!team.pendingRequests?.includes(targetUserId)) {
    return echec('User does not have a pending request for this team', 400);
  }

  // Remove from pending requests
  const updatedPendingRequests = team.pendingRequests.filter((id: string) => id !== targetUserId);

  await updateTeam(teamId, {
    pendingRequests: updatedPendingRequests,
  });

  return reussite({
    message: 'User rejected',
  });
}

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('Reject request event:', JSON.stringify(event, null, 2));

  try {
    const requesterId = event.requestContext?.authorizer?.userId;
    const teamId = event.pathParameters?.teamId;
    const targetUserId = event.pathParameters?.userId;

    if (!teamId || !targetUserId) {
      return errorResponse('Team ID and User ID are required', 400);
    }

    return versReponse(await refuserDemande(requesterId, teamId, targetUserId));
  } catch (error: any) {
    console.error('Reject request error:', error);
    return errorResponse(error.message || 'Failed to reject request', 500);
  }
};
