import { APIGatewayAuthorizerResult } from '../types';
import jwksClient from 'jwks-rsa';
import jwt from 'jsonwebtoken';
import { getUserByCognitoSub } from '../utils/dynamodb';
import { resumeErreur } from '../utils/journal';

const client = jwksClient({
  jwksUri: `https://cognito-idp.${process.env.COGNITO_REGION}.amazonaws.com/${process.env.COGNITO_USER_POOL_ID}/.well-known/jwks.json`,
});

function getKey(header: any, callback: any) {
  client.getSigningKey(header.kid, (err, key) => {
    if (err) {
      callback(err);
      return;
    }
    const signingKey = key?.getPublicKey();
    callback(null, signingKey);
  });
}

export const handler = async (event: any): Promise<APIGatewayAuthorizerResult> => {
  try {
    // Handle both Authorization and authorization headers
    const authHeader = event.headers?.Authorization || event.headers?.authorization || event.authorizationToken || '';
    const token = authHeader.replace('Bearer ', '').replace('bearer ', '');

    if (!token) {
      throw new Error('No token provided');
    }

    // Verify the JWT token
    const decoded: any = await new Promise((resolve, reject) => {
      jwt.verify(token, getKey, { algorithms: ['RS256'] }, (err, decoded) => {
        if (err) {
          reject(err);
        } else {
          resolve(decoded);
        }
      });
    });

    const cognitoSub = decoded.sub;

    // Get user from database
    const user = await getUserByCognitoSub(cognitoSub);

    if (!user) {
      throw new Error('User not found in database');
    }

    // Generate policy - use wildcard Resource for all endpoints
    // Extract the API Gateway ARN and replace the specific path with wildcard
    const methodArn = event.methodArn || event.routeArn || '';
    const arnParts = methodArn.split('/');
    const apiGatewayArn = arnParts.slice(0, 2).join('/') + '/*';

    const policy: APIGatewayAuthorizerResult = {
      principalId: user.userId,
      policyDocument: {
        Version: '2012-10-17',
        Statement: [
          {
            Action: 'execute-api:Invoke',
            Effect: 'Allow',
            Resource: apiGatewayArn || '*',
          },
        ],
      },
      context: {
        cognitoSub: cognitoSub,
        userId: user.userId,
        email: user.email,
      },
    };

    console.log('autorisé', { userId: user.userId });
    return policy;
  } catch (error) {
    // Jamais le jeton, même tronqué : seulement la nature du refus.
    const nom = (error as any)?.name;
    if (nom === 'TokenExpiredError') console.error('jeton expiré');
    else console.error('jeton invalide', resumeErreur(error));
    throw new Error('Unauthorized');
  }
};
