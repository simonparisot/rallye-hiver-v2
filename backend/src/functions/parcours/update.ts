import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { updateParcours, getParcoursById } from '../../utils/dynamodb';
import { requireAdmin } from '../../utils/adminAuth';
import { success, error } from '../../utils/response';
import { resolveRequiredEnigmaIds } from '../../utils/parcoursAccess';
import { resumeErreur } from '../../utils/journal';

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    const userId = event.requestContext.authorizer?.userId;

    if (!userId) {
      return error('Authentication required', 401);
    }

    // Verify admin status
    await requireAdmin(userId);

    const parcoursId = event.pathParameters?.parcoursId;

    if (!parcoursId) {
      return error('Missing parcoursId parameter', 400);
    }

    const existingParcours = await getParcoursById(parcoursId);
    if (!existingParcours) {
      return error('Parcours not found', 404);
    }

    const body = JSON.parse(event.body || '{}');

    // Build updates object with allowed fields
    const updates: any = {
      updatedAt: new Date().toISOString(),
    };

    // parcoursNumber était ignoré : le glisser-déposer de l'administration ne
    // réordonnait rien.
    if (body.parcoursNumber !== undefined) {
      if (!Number.isInteger(body.parcoursNumber) || body.parcoursNumber < 1) {
        return error('parcoursNumber doit être un entier positif', 400);
      }
      updates.parcoursNumber = body.parcoursNumber;
    }
    if (body.title !== undefined) updates.title = body.title;
    if (body.description !== undefined) updates.description = body.description;
    if (body.pdfUrl !== undefined) updates.pdfUrl = body.pdfUrl;
    if (body.requiredEnigmaIds !== undefined) {
      // Les intrigues supprimées depuis sont retirées sans erreur ; seul un
      // identifiant inconnu et nouveau est refusé.
      const resolved = await resolveRequiredEnigmaIds(
        body.requiredEnigmaIds,
        existingParcours.requiredEnigmaIds || []
      );
      if (resolved.error !== null) return error(resolved.error, 400);
      // Toutes les intrigues cochées sont requises : le compte suit la liste.
      updates.requiredEnigmaIds = resolved.ids;
      updates.requiredEnigmasCount = resolved.ids.length;
    }
    if (body.isActive !== undefined) updates.isActive = body.isActive;
    if (body.correctPassword !== undefined) {
      if (typeof body.correctPassword !== 'string') {
        return error('correctPassword doit être une chaîne', 400);
      }
      // Chaîne vide : la tournée n'a plus de mot de passe.
      updates.correctPassword = body.correctPassword.trim();
    }

    const updatedParcours = await updateParcours(parcoursId, updates);

    return success({
      message: 'Parcours updated successfully',
      parcours: updatedParcours,
    });
  } catch (err: any) {
    console.error('Error updating parcours:', resumeErreur(err));

    if (err.message === 'Admin access required') {
      return error('Admin access required', 403);
    }

    return error(err.message || 'Failed to update parcours');
  }
};
