/**
 * Shared plumbing of the four player endpoints: who is calling, which team,
 * and the sentences of the event feed.
 */

import { APIGatewayProxyEvent } from 'aws-lambda';
import { getTeamById, getUserById } from '../../utils/dynamodb';
import { lireEtatJeu, phasePourEquipe } from '../../utils/gamePhase';
import { OieMoveEffect, OiePush } from '../../types/oie';
import { MAX_OVERSHOOTS } from './rules';

export interface OiePlayerContext {
  userId: string;
  teamId: string;
  teamName: string;
}

/** Refusal of a player endpoint: a message and the status to answer with. */
export class OieAccessError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'OieAccessError';
    this.statusCode = statusCode;
  }
}

/**
 * Same guard as the rest of the game: authenticated, in a team, team paid.
 * The jeu de l'oie is one of the twenty enigmas, it is not more open than them.
 */
export async function requirePlayer(event: APIGatewayProxyEvent): Promise<OiePlayerContext> {
  const userId = event.requestContext.authorizer?.userId;

  if (!userId) {
    throw new OieAccessError('Unauthorized', 401);
  }

  const user = await getUserById(userId);
  if (!user || !user.teamId) {
    throw new OieAccessError('Vous devez appartenir à une équipe pour jouer au jeu de l\'oie', 403);
  }

  const team = await getTeamById(user.teamId);
  if (!team) {
    throw new OieAccessError('Équipe introuvable', 404);
  }

  if (!team.hasPaid) {
    throw new OieAccessError('Votre équipe doit avoir réglé son inscription', 403);
  }

  // Le plateau est une vraie intrigue : fermé avant le lancement (utils/gamePhase).
  const { phase } = await lireEtatJeu();
  if (phasePourEquipe(phase, team) !== 'lance') {
    throw new OieAccessError("Le jeu de l'oie ouvrira au lancement du rallye", 403);
  }

  return { userId, teamId: team.teamId, teamName: team.teamName };
}

// ==================== NARRATION ====================

/**
 * Turns one move effect into the sentence shown in the shared feed.
 * Returns null for the steps that are not worth a line of their own.
 */
export function narrateEffect(teamName: string, effect: OieMoveEffect): string | null {
  switch (effect.kind) {
    case 'avance':
      return null; // le deplacement est deja resume par la ligne du lancer
    case 'oie':
      return `${teamName} tombe sur l'acteur et son oie en case ${effect.at} et relance les dés`;
    case 'rebond':
      return `${teamName} dépasse la case 63 de ${effect.depassement} et recule en case ${effect.to} (63 manqué ${effect.manques} fois sur ${MAX_OVERSHOOTS})`;
    case 'metteur_en_scene':
      return `Troisième essai manqué : le metteur en scène place ${teamName} directement en case 63`;
    case 'pont':
      return `${teamName} emprunte le pont de la case ${effect.from} et passe directement en case ${effect.to}`;
    case 'mort':
      return `${teamName} tombe sur la répétition en case ${effect.from} et repart de la case 0`;
    case 'puits':
      return `${teamName} tombe dans le puits en case ${effect.at} et passe trois tours`;
    case 'prison':
      return `${teamName} est enfermé dans la prison en case ${effect.at} et passe deux tours`;
    case 'loge':
      return `${teamName} s'attarde dans la loge en case ${effect.at} et passe un tour`;
    case 'souffleur':
      return `${teamName} arrive sur une case du souffleur en case ${effect.at}`;
    case 'arrivee':
      return `${teamName} arrive en case 63`;
    default:
      return null;
  }
}

/** "A", "A et B", "A, B et C". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] || 'Une équipe';
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}

/**
 * Sentence of one step back of the occupied-square chain: who pushes whom,
 * from which square to which, and, past the first step, its rank in the chain.
 * A team pushed off the puits or the prison is freed by it, and the sentence
 * says so.
 */
export function narratePush(
  pusherNames: string[],
  pushedName: string,
  push: OiePush,
  before: { inPuits?: boolean; inPrison?: boolean }
): string {
  const pousseurs = joinNames(pusherNames);
  const plusieurs = pusherNames.length > 1;
  const chaine = push.rang > 1 ? ` (recul en chaîne n° ${push.rang})` : '';

  if (before.inPuits) {
    return `${pousseurs} ${plusieurs ? 'arrivent' : 'arrive'} au puits et en ${plusieurs ? 'tirent' : 'tire'} ${pushedName}, qui recule en case ${push.to}${chaine}`;
  }
  if (before.inPrison) {
    return `${pousseurs} ${plusieurs ? 'prennent' : 'prend'} la place de ${pushedName} en prison : ${pushedName} sort et recule en case ${push.to}${chaine}`;
  }
  return `${pousseurs} ${plusieurs ? 'arrivent' : 'arrive'} en case ${push.from} : ${pushedName} recule en case ${push.to}${chaine}`;
}

/**
 * Sentence of the effect undergone by a team pushed back onto a special
 * square (since 2026-11-29), e.g. "B recule en case 19 : la loge, elle passe
 * un tour". It follows the sentence of the push itself (narratePush). The
 * souffleur is not an effect undergone: the push sentence says where the team
 * is, and its question awaits it as on any square.
 */
export function narratePushEffect(teamName: string, effect: OieMoveEffect): string | null {
  switch (effect.kind) {
    case 'oie':
      return `${teamName} recule en case ${effect.at} : l'acteur sur son oie, elle gagne un lancer supplémentaire`;
    case 'pont':
      return `${teamName} recule en case ${effect.from} : le pont, elle passe directement en case ${effect.to}`;
    case 'mort':
      return `${teamName} recule en case ${effect.from} : la répétition, elle repart de la case 0`;
    case 'puits':
      return `${teamName} recule en case ${effect.at} : elle tombe dans le puits et passe trois tours`;
    case 'prison':
      return `${teamName} recule en case ${effect.at} : la prison, elle y est enfermée et passe deux tours`;
    case 'loge':
      return `${teamName} recule en case ${effect.at} : la loge, elle passe un tour`;
    default:
      return null;
  }
}
