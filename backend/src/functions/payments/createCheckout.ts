import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { getTeamById } from '../../utils/dynamodb';
import { errorResponse } from '../../utils/response';
import { Resultat, reussite, echec, versReponse } from '../../utils/resultat';

// Version d'API Stripe épinglée, inchangée : le type du SDK n'accepte plus que
// la dernière, d'où la conversion (sans effet à l'exécution). Elle évite que
// l'erreur de type bloque les tests jest qui importent ce module (minitel).
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  apiVersion: '2024-12-18.acacia' as Stripe.LatestApiVersion,
});

/** Adresses de retour de Stripe. Par défaut, la page d'équipe du site principal. */
export interface UrlsRetourPaiement {
  successUrl: string;
  cancelUrl: string;
}

/**
 * Crée la session Stripe Checkout de l'équipe `teamId`, à la demande d'un de
 * ses membres (`userId`). Partagée par POST /payments/create-checkout (retour
 * vers le site principal) et par le minitel (retour vers le minitel, via
 * `urls`). Le webhook Stripe, qui marque l'équipe payée, ne dépend que de
 * `metadata.teamId` : il est le même pour les deux. Les exceptions remontent.
 */
export async function creerSessionPaiement(
  userId: string | undefined,
  teamId: string,
  urls?: UrlsRetourPaiement
): Promise<Resultat<{ checkoutUrl: string | null }>> {
  // Get team
  const team = await getTeamById(teamId);

  if (!team) {
    return echec('Team not found', 404);
  }

  console.log('Team leaderId:', team.leaderId);
  console.log('Team members:', team.members);

  // Check if requester is a member of the team (leader or regular member)
  const isTeamMember = team.leaderId === userId || team.members.includes(userId);

  if (!isTeamMember) {
    console.log('403 - User is not a team member');
    return echec('Only team members can initiate payment', 403);
  }

  console.log('User is team member, proceeding with checkout');

  // Check if team has already paid
  if (team.hasPaid) {
    return echec('Team has already paid', 400);
  }

  // Create Stripe Checkout session
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [
      {
        price: process.env.STRIPE_PRICE_ID,
        quantity: 1,
      },
    ],
    success_url: urls?.successUrl ?? `${process.env.CORS_ORIGIN}/team/${teamId}?payment=success`,
    cancel_url: urls?.cancelUrl ?? `${process.env.CORS_ORIGIN}/team/${teamId}?payment=cancelled`,
    metadata: {
      teamId: teamId,
    },
  });

  return reussite({
    checkoutUrl: session.url,
  });
}

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('Create checkout event:', JSON.stringify(event, null, 2));

  try {
    const userId = event.requestContext?.authorizer?.userId;
    const body = JSON.parse(event.body || '{}');
    const { teamId } = body;

    console.log('UserId from authorizer:', userId);
    console.log('TeamId from body:', teamId);

    if (!teamId) {
      return errorResponse('Team ID is required', 400);
    }

    return versReponse(await creerSessionPaiement(userId, teamId));
  } catch (error: any) {
    console.error('Create checkout error:', error);
    return errorResponse(error.message || 'Failed to create checkout session', 500);
  }
};
