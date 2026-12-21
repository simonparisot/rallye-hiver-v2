import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { v4 as uuidv4 } from 'uuid';
import {
  getEnigmaById,
  getUserById,
  getTeamById,
  getTeamProgress,
  createOrUpdateTeamProgress,
  logPasswordAttempt,
  updateTeam,
  getAllParcours,
  grantParcoursAccess,
  getTeamParcoursAccess,
} from '../../utils/dynamodb';
import { error } from '../../utils/response';
import { Resultat, reussite, echec, versReponse } from '../../utils/resultat';
import { PasswordAttemptLog } from '../../types';
import { loadAccessContext, evaluateParcoursAccess } from '../../utils/parcoursAccess';
import { normalizePassword } from '../../utils/password';
import { getWrongPasswordMessages, pickWrongPasswordMessage } from '../../utils/wrongPasswordMessages';
import { trouverNearMiss } from '../../utils/nearMisses';
import { lireEtatJeu, phasePourEquipe, estPreliminaire, intrigueOuverte } from '../../utils/gamePhase';

/** Réponse d'une tentative acceptée (bonne, mauvaise ou presque bonne). */
export interface ReponseTentativeIntrigue {
  success: boolean;
  message: string;
  nearMiss?: true;
  themeOfficiel?: true;
}

/**
 * Tentative de mot de passe sur une intrigue, pour le compte `userId`.
 *
 * Toute la règle est ici, partagée par POST /progress/attempt et par le
 * minitel (functions/minitel) : une tentative compte de la même façon d'où
 * qu'elle vienne. Les exceptions remontent à l'appelant.
 */
export async function tenterMotDePasseIntrigue(params: {
  userId: string;
  enigmaId: string;
  password: string;
  ipAddress?: string;
}): Promise<Resultat<ReponseTentativeIntrigue>> {
  const { userId, enigmaId, password, ipAddress } = params;

  // Get user and verify team membership
  const user = await getUserById(userId);
  if (!user || !user.teamId) {
    return echec('User must be in a team to attempt enigmas', 403);
  }

  const team = await getTeamById(user.teamId);
  if (!team) {
    return echec('Team not found', 404);
  }

  // Check if team has paid
  if (!team.hasPaid) {
    return echec('Team must complete payment to attempt enigmas', 403);
  }

  // Get enigma
  const enigma = await getEnigmaById(enigmaId);
  if (!enigma) {
    return echec('Enigma not found', 404);
  }

  if (!enigma.isActive) {
    return echec('This enigma is not currently active', 403);
  }

  // Phase du jeu (utils/gamePhase) : les préliminaires se jouent avant le
  // lancement, les vraies intrigues après. Rien n'est journalisé d'une
  // tentative refusée ici.
  const { phase: phaseGlobale } = await lireEtatJeu();
  const phase = phasePourEquipe(phaseGlobale, team);
  const preliminaire = estPreliminaire(enigma);
  if (!intrigueOuverte(enigma, phase)) {
    return echec(
      preliminaire
        ? 'Les énigmes préliminaires sont closes : le rallye est lancé.'
        : "Cette énigme n'est pas encore ouverte : elle le sera au lancement du rallye.",
      403
    );
  }

  const now = new Date().toISOString();

  // Normalize passwords for comparison (removes spaces, accents, punctuation, case-insensitive)
  const normalizedInput = normalizePassword(password);
  const normalizedCorrect = normalizePassword(enigma.correctPassword);
  const isCorrect = normalizedInput === normalizedCorrect;
  // « Presque bon » prévu par l'orga : l'intrigue n'est pas résolue, mais
  // l'équipe reçoit son message. Le vrai mot de passe passe toujours avant.
  const nearMiss = isCorrect ? undefined : trouverNearMiss(password, enigma.nearMisses);

  // Check if enigma is already solved by this team
  const existingProgress = await getTeamProgress(user.teamId, enigmaId);
  const alreadySolved = existingProgress && existingProgress.solved;

  // Log the password attempt
  const attemptLog: PasswordAttemptLog = {
    attemptId: uuidv4(),
    teamId: user.teamId,
    enigmaId,
    teamEnigmaKey: `${user.teamId}#${enigmaId}`,
    password,
    success: isCorrect,
    ...(nearMiss ? { nearMiss: true } : {}),
    attemptedAt: now,
    attemptedBy: userId,
    ipAddress,
  };

  await logPasswordAttempt(attemptLog);

  // Update team lastActivityAt on every password attempt (correct or incorrect).
  // Pas pour une préliminaire : elle ne compte nulle part, pas même dans
  // l'activité qui départage le classement.
  if (!preliminaire) {
    await updateTeam(user.teamId, { lastActivityAt: now });
  }

  // Only update progress if not already solved (or if correct answer to mark as solved)
  if (!alreadySolved) {
    // Update team progress
    const progressUpdates: any = {
      lastAttemptAt: now,
      attemptCount: (existingProgress?.attemptCount || 0) + 1,
      updatedAt: now,
    };

    if (!existingProgress) {
      progressUpdates.firstAttemptAt = now;
      progressUpdates.solved = false;
      progressUpdates.createdAt = now;
    }

    if (isCorrect) {
      progressUpdates.solved = true;
      progressUpdates.solvedAt = now;
    }

    await createOrUpdateTeamProgress(user.teamId, enigmaId, progressUpdates);
  }

  // Préliminaire résolue : elle ne compte pas (ni solvedEnigmasCount, ni
  // tournées), mais elle débloque le thème officiel pour toute l'équipe.
  // La date n'est posée qu'une fois.
  if (preliminaire && isCorrect) {
    if (!team.themeUnlockedAt) {
      await updateTeam(user.teamId, { themeUnlockedAt: now });
    }
    return reussite({
      success: true,
      message: alreadySolved
        ? 'Bravo, c\'est le bon mot de passe ! (Cette énigme était déjà résolue par votre équipe)'
        : 'Bravo ! Énigme résolue !',
      themeOfficiel: true,
    });
  }

  // If solved, update team solved count
  let newlyUnlockedParcours: any[] = [];
  if (isCorrect && !alreadySolved) {
    // Update team solved count (points removed - no longer tracked)
    const teamUpdates = {
      solvedEnigmasCount: (team.solvedEnigmasCount || 0) + 1,
    };
    await updateTeam(user.teamId, teamUpdates);

    // Check for parcours unlocks
    const allParcours = await getAllParcours();
    const accessContext = await loadAccessContext(user.teamId);

    for (const parcours of allParcours) {
      // Check if team already has access
      const existingAccess = await getTeamParcoursAccess(user.teamId, parcours.parcoursId);
      if (existingAccess && existingAccess.hasAccess) {
        continue; // Already unlocked
      }

      // Même règle que pour l'affichage : toutes les intrigues cochées.
      // L'enregistrement ne sert qu'à dater le déblocage et aux statistiques ;
      // l'accès lui-même est recalculé à chaque lecture.
      const { isUnlocked, requiredEnigmas } = evaluateParcoursAccess(parcours, accessContext);

      if (isUnlocked) {
        await grantParcoursAccess({
          teamId: user.teamId,
          parcoursId: parcours.parcoursId,
          hasAccess: true,
          unlockedAt: now,
          // Une seule intrigue résolue suffit : on note celles qui l'ont ouverte.
          unlockedBy: requiredEnigmas.filter((e) => e.solved).map((e) => e.enigmaId),
          createdAt: now,
        });

        newlyUnlockedParcours.push({
          parcoursId: parcours.parcoursId,
          title: parcours.title,
          parcoursNumber: parcours.parcoursNumber,
        });
      }
    }
  }

  if (nearMiss) {
    return reussite({ success: false, message: nearMiss.message, nearMiss: true });
  }

  // Simple response: just success status and message
  return reussite({
    success: isCorrect,
    message: isCorrect
      ? (alreadySolved ? 'Bravo, c\'est le bon mot de passe ! (Cette énigme était déjà résolue par votre équipe)' : 'Bravo ! Énigme résolue !')
      : pickWrongPasswordMessage(await getWrongPasswordMessages()),
  });
}

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const body = JSON.parse(event.body || '{}');
    const userId = event.requestContext.authorizer?.userId;

    if (!userId) {
      return error('Unauthorized', 401);
    }

    const { enigmaId, password } = body;

    if (!enigmaId || !password) {
      return error('Missing required fields: enigmaId, password', 400);
    }

    return versReponse(
      await tenterMotDePasseIntrigue({
        userId,
        enigmaId,
        password,
        ipAddress: event.requestContext.identity?.sourceIp,
      })
    );
  } catch (err: any) {
    console.error('Error submitting password attempt:', err);
    return error(err.message || 'Failed to submit password attempt');
  }
};
