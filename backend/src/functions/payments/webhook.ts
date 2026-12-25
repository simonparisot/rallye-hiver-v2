import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import Stripe from 'stripe';
import { updateTeam } from '../../utils/dynamodb';
import { successResponse, errorResponse } from '../../utils/response';
import { resumeRequete, resumeErreur } from '../../utils/journal';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', {
  // Version épinglée, plus ancienne que celle des types du SDK : le cast ne
  // change rien à l'exécution, il lève seulement l'erreur de typage.
  apiVersion: '2024-12-18.acacia' as any,
});

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('Stripe webhook', resumeRequete(event));

  try {
    const sig = event.headers['stripe-signature'] || event.headers['Stripe-Signature'];

    if (!sig) {
      return errorResponse('No signature provided', 400);
    }

    // Verify webhook signature
    let stripeEvent: Stripe.Event;

    try {
      stripeEvent = stripe.webhooks.constructEvent(
        event.body || '',
        sig,
        webhookSecret
      );
    } catch (err: any) {
      console.error('Webhook signature verification failed:', err.message);
      return errorResponse(`Webhook Error: ${err.message}`, 400);
    }

    // Handle the event
    if (stripeEvent.type === 'checkout.session.completed') {
      const session = stripeEvent.data.object as Stripe.Checkout.Session;

      console.log('Checkout session completed:', { sessionId: session.id, teamId: session.metadata?.teamId });

      const teamId = session.metadata?.teamId;
      const paymentIntentId = session.payment_intent as string;

      if (!teamId) {
        console.error('No teamId in session metadata');
        return errorResponse('No teamId in session metadata', 400);
      }

      // Update team payment status and initialize game fields
      const now = new Date().toISOString();
      try {
        // L'équipe doit exister dans la table de l'édition : un paiement qui
        // porterait le teamId d'une équipe d'une édition passée créerait,
        // sans cette condition, une équipe fantôme payée.
        await updateTeam(teamId, {
          hasPaid: true,
          stripePaymentId: paymentIntentId,
          paidAt: now,
          points: 0,
          solvedEnigmasCount: 0,
          lastActivityAt: now,
        }, { mustExist: true });
      } catch (err: any) {
        if (err?.name !== 'ConditionalCheckFailedException') throw err;
        // 200 quand même : Stripe réessaierait en boucle un événement qui ne
        // pourra jamais aboutir. Le paiement est à traiter à la main.
        console.error(
          `PAIEMENT SANS ÉQUIPE : teamId ${teamId} absent de la table des équipes ` +
          `(session ${session.id}, paiement ${paymentIntentId}). Aucune équipe créée.`
        );
        return successResponse({ received: true, ignored: 'team-not-found' });
      }

      console.log(`Team ${teamId} payment completed and game fields initialized`);
    }

    return successResponse({ received: true });
  } catch (error: any) {
    console.error('Webhook handler error:', resumeErreur(error));
    return errorResponse(error.message || 'Webhook handler failed', 500);
  }
};
