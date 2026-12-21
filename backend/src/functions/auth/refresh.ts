import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { CognitoIdentityProviderClient, InitiateAuthCommand } from '@aws-sdk/client-cognito-identity-provider';
import { success, error } from '../../utils/response';

const cognitoClient = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'eu-west-1' });
const USER_POOL_CLIENT_ID = process.env.COGNITO_CLIENT_ID || '';

/**
 * Nouveaux jetons à partir d'un jeton de rafraîchissement (flux
 * REFRESH_TOKEN_AUTH de Cognito). Partagé par POST /auth/refresh et par le
 * minitel. Les erreurs Cognito (NotAuthorizedException...) remontent.
 */
export async function rafraichirJetons(refreshToken: string) {
  // Use Cognito's REFRESH_TOKEN_AUTH flow
  const command = new InitiateAuthCommand({
    AuthFlow: 'REFRESH_TOKEN_AUTH',
    ClientId: USER_POOL_CLIENT_ID,
    AuthParameters: {
      REFRESH_TOKEN: refreshToken,
    },
  });

  const response = await cognitoClient.send(command);
  return response.AuthenticationResult;
}

/**
 * Refresh access token using refresh token
 * POST /auth/refresh
 * Body: { refreshToken: string }
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const body = JSON.parse(event.body || '{}');
    const { refreshToken } = body;

    if (!refreshToken) {
      return error('Refresh token is required', 400);
    }

    const authenticationResult = await rafraichirJetons(refreshToken);

    if (!authenticationResult) {
      return error('Failed to refresh token', 401);
    }

    return success({
      accessToken: authenticationResult.AccessToken,
      idToken: authenticationResult.IdToken,
      expiresIn: authenticationResult.ExpiresIn,
    });
  } catch (err: any) {
    console.error('Refresh token error:', err);

    if (err.name === 'NotAuthorizedException') {
      return error('Invalid or expired refresh token', 401);
    }

    return error(err.message || 'Failed to refresh token', 500);
  }
};
