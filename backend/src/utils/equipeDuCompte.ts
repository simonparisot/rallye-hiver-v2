import { getTeamById } from './dynamodb';

/**
 * L'équipe d'un compte joueur, ou rien.
 *
 * Les comptes (table `users`) sont communs à toutes les éditions ; les équipes
 * (table `<service>-<édition>-teams`) ne le sont pas. Un compte inscrit en
 * 2026 garde donc, en 2027, un `teamId` qui désigne une équipe absente de la
 * nouvelle table. Un tel `teamId` est dit orphelin, et il vaut « sans équipe » :
 * le compte peut créer une équipe ou en rejoindre une, et ne voit aucune
 * équipe fantôme.
 *
 * Rien n'est écrit en base : le `teamId` orphelin est masqué, pas effacé. Il
 * sera remplacé tout seul le jour où le compte crée une équipe ou y est
 * accepté (ces deux routes posent le nouveau `teamId`). Ce choix rend la
 * mesure réversible : si la table des équipes était un jour mal configurée
 * (édition erronée, table vide par erreur), rien ne serait perdu, il suffirait
 * de corriger la configuration. Un nettoyage en base reste possible, à la
 * main, avec scripts/nettoyer-equipes-orphelines.mjs.
 *
 * La lecture de l'équipe est fortement cohérente : juste après la création
 * d'une équipe, une lecture ordinaire peut encore ne pas la voir, et le compte
 * de son chef passerait à tort pour orphelin.
 */
export interface CompteResolu<U> {
  /** Le compte, avec `teamId` et `role` à null si son équipe n'existe pas. */
  user: U;
  /** L'équipe du compte, si elle existe dans la table de l'édition. */
  team: Record<string, any> | null;
  /** Le compte portait un `teamId` dont l'équipe n'existe pas. */
  orpheline: boolean;
}

export async function resoudreEquipeDuCompte<U extends { teamId?: string | null; role?: string | null }>(
  user: U
): Promise<CompteResolu<U>> {
  if (!user.teamId) {
    return { user, team: null, orpheline: false };
  }

  const team = (await getTeamById(user.teamId, { consistentRead: true })) ?? null;
  if (team) {
    return { user, team, orpheline: false };
  }

  console.log(`teamId orphelin ignoré : ${user.teamId} (équipe absente de la table de l'édition)`);
  return {
    user: { ...user, teamId: null, role: null },
    team: null,
    orpheline: true,
  };
}
