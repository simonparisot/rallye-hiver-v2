import { APIGatewayProxyEvent } from 'aws-lambda';

// Stripe est remplacé : la signature est « vérifiée » et l'événement rendu
// est celui que le test a préparé.
let evenementStripe: any;
jest.mock('stripe', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    webhooks: { constructEvent: jest.fn(() => evenementStripe) },
  })),
}));
jest.mock('../../../utils/dynamodb', () => ({ updateTeam: jest.fn() }));

import * as db from '../../../utils/dynamodb';
import { handler } from '../webhook';

const requete = { headers: { 'stripe-signature': 'sig' }, body: '{}' } as unknown as APIGatewayProxyEvent;

function paiement(teamId: string) {
  evenementStripe = {
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', payment_intent: 'pi_1', metadata: { teamId } } },
  };
}

describe('POST /payments/webhook', () => {
  test('équipe existante : marquée payée, sous condition d\'existence', async () => {
    paiement('equipe-2027');
    (db.updateTeam as jest.Mock).mockResolvedValue({});

    const reponse = await handler(requete);

    expect(reponse.statusCode).toBe(200);
    expect(JSON.parse(reponse.body)).toEqual({ received: true });
    expect(db.updateTeam).toHaveBeenCalledWith(
      'equipe-2027',
      expect.objectContaining({ hasPaid: true, stripePaymentId: 'pi_1' }),
      { mustExist: true }
    );
  });

  test('teamId d\'une équipe absente (édition passée) : aucune équipe créée, erreur journalisée, 200 à Stripe', async () => {
    paiement('equipe-2026');
    const refus: any = new Error('The conditional request failed');
    refus.name = 'ConditionalCheckFailedException';
    (db.updateTeam as jest.Mock).mockRejectedValue(refus);
    const journal = jest.spyOn(console, 'error').mockImplementation(() => {});

    const reponse = await handler(requete);

    expect(reponse.statusCode).toBe(200);
    expect(JSON.parse(reponse.body)).toEqual({ received: true, ignored: 'team-not-found' });
    expect(journal).toHaveBeenCalledWith(expect.stringContaining('PAIEMENT SANS ÉQUIPE : teamId equipe-2026'));
    journal.mockRestore();
  });

  test('autre erreur DynamoDB : 500, pour que Stripe réessaie', async () => {
    paiement('equipe-2027');
    (db.updateTeam as jest.Mock).mockRejectedValue(new Error('Throttling'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const reponse = await handler(requete);

    expect(reponse.statusCode).toBe(500);
  });
});
