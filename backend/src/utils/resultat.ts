import { APIGatewayProxyResult } from 'aws-lambda';
import { successResponse, errorResponse } from './response';

/**
 * Résultat d'une opération métier, indépendant du transport.
 *
 * La logique des routes joueurs (tentatives, équipes, paiement) est partagée
 * entre les handlers JSON et l'interface HTML du minitel (functions/minitel).
 * Chaque opération rend un `Resultat` : le handler JSON le convertit avec
 * `versReponse`, exactement comme il répondait avant l'extraction (mêmes
 * statuts, mêmes messages) ; le minitel en tire une page.
 */
export type Resultat<T> =
  | { ok: true; statut: number; donnees: T }
  | { ok: false; statut: number; erreur: string };

export function reussite<T>(donnees: T, statut: number = 200): Resultat<T> {
  return { ok: true, statut, donnees };
}

export function echec(erreur: string, statut: number = 400): Resultat<never> {
  return { ok: false, statut, erreur };
}

/** La réponse JSON d'un résultat, telle que la renvoyaient les handlers. */
export function versReponse<T>(resultat: Resultat<T>): APIGatewayProxyResult {
  return resultat.ok
    ? successResponse(resultat.donnees, resultat.statut)
    : errorResponse(resultat.erreur, resultat.statut);
}
