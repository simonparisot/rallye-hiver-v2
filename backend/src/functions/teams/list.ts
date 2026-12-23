import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { getAllTeams } from '../../utils/dynamodb';
import { excludeTestTeams } from '../../utils/testTeams';
import { successResponse, errorResponse } from '../../utils/response';
import { resumeRequete, resumeErreur } from '../../utils/journal';

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('List teams', resumeRequete(event));

  try {
    const limit = parseInt(event.queryStringParameters?.limit || '200');
    const nextToken = event.queryStringParameters?.nextToken;

    let lastKey;
    if (nextToken) {
      try {
        lastKey = JSON.parse(Buffer.from(nextToken, 'base64').toString());
      } catch (e) {
        return errorResponse('Invalid nextToken', 400);
      }
    }

    const result = await getAllTeams(limit, lastKey);

    // Test teams must never surface in the public team list
    const teams = excludeTestTeams(result.items).map(team => ({
      teamId: team.teamId,
      teamName: team.teamName,
      memberCount: team.members?.length || 0,
      hasPaid: team.hasPaid,
    }));

    const response: any = { teams };

    if (result.lastKey) {
      response.nextToken = Buffer.from(JSON.stringify(result.lastKey)).toString('base64');
    }

    return successResponse(response);
  } catch (error: any) {
    console.error('List teams error:', resumeErreur(error));
    return errorResponse(error.message || 'Failed to list teams', 500);
  }
};
