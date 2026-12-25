import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { getUserById } from '../../utils/dynamodb';
import { successResponse, errorResponse } from '../../utils/response';
import { resoudreEquipeDuCompte } from '../../utils/equipeDuCompte';
import { resumeRequete, resumeErreur } from '../../utils/journal';

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('Get me', resumeRequete(event));

  try {
    // Get userId from authorizer context (REST API format)
    const userId = event.requestContext?.authorizer?.userId;

    if (!userId) {
      return errorResponse('User ID not found in request context', 401);
    }

    // Get user from database
    const compte = await getUserById(userId);

    if (!compte) {
      return errorResponse('User not found', 404);
    }

    // Un teamId d'une édition passée vaut « sans équipe » (utils/equipeDuCompte).
    const { user } = await resoudreEquipeDuCompte(compte);

    return successResponse({
      userId: user.userId,
      email: user.email,
      displayName: user.displayName,
      // Attributs absents une fois le compte détaché (scripts/detacher-comptes-des-equipes.ts).
      teamId: user.teamId ?? null,
      role: user.role ?? null,
    });
  } catch (error: any) {
    console.error('Get me error:', resumeErreur(error));
    return errorResponse(error.message || 'Failed to get user', 500);
  }
};
