#!/usr/bin/env node
/**
 * Liste, et sur demande efface, les teamId orphelins des comptes joueurs.
 *
 *   node backend/scripts/nettoyer-equipes-orphelines.mjs prod
 *   node backend/scripts/nettoyer-equipes-orphelines.mjs prod --appliquer --oui-production
 *
 * Pour le passage à 2027, c'est detacher-comptes-des-equipes.ts qui sert
 * (étape obligatoire, voir DEPLOIEMENT-EDITION.md) : il retire tout lien
 * d'équipe de TOUS les comptes. Ce script-ci ne traite que les teamId
 * orphelins, et peut servir en cours de saison.
 *
 * La table `users` est commune à toutes les éditions, la table des équipes
 * non (`rallye-hiver-backend-<édition>-teams`). Un compte inscrit en 2026
 * garde donc, en 2027, le teamId d'une équipe absente de la table 2027.
 *
 * CE SCRIPT N'EST PAS NÉCESSAIRE au bon fonctionnement : le backend traite
 * déjà un teamId orphelin comme « sans équipe » (src/utils/equipeDuCompte.ts),
 * et le remplace de lui-même quand le compte crée ou rejoint une équipe. Il
 * sert seulement à ranger la table, par exemple une fois la nouvelle édition
 * bien lancée. Rien ne presse, et rien n'est perdu à ne pas le lancer : les
 * équipes 2026, conservées hors pile, gardent la liste de leurs membres.
 *
 * Sans --appliquer, rien n'est écrit (c'est le défaut) : le script lit les
 * deux tables et affiche ce qu'il ferait. Avec --appliquer, chaque compte
 * orphelin reçoit teamId = null et role = null, comme après un retrait
 * d'équipe (teams/removeMember.ts). L'écriture est conditionnelle : si le
 * compte a changé d'équipe entre la lecture et l'écriture, il n'est pas
 * touché.
 *
 * Garde-fou : si la table des équipes est vide, le script refuse d'écrire.
 * Une table vide veut presque toujours dire une erreur de nom ou d'édition,
 * et tous les comptes passeraient pour orphelins.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

// Noms répétés ici plutôt que devinés (même principe qu'importer-contenu.mjs).
const ENVIRONNEMENTS = {
  test: {
    profil: 'rallye-test',
    region: 'eu-west-1',
    users: 'rallye-hiver-backend-test-users',
    teams: 'rallye-hiver-backend-test-teams',
  },
  prod: {
    profil: 'rallye',
    region: 'eu-west-1',
    users: 'rallye-hiver-backend-users',
    teams: 'rallye-hiver-backend-2027-teams',
    confirmation: '--oui-production',
  },
};

async function toutLire(doc, params) {
  const lignes = [];
  let ExclusiveStartKey;
  do {
    const page = await doc.send(new ScanCommand({ ...params, ExclusiveStartKey }));
    lignes.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return lignes;
}

async function principal() {
  const args = process.argv.slice(2);
  const nomEnv = args[0];
  const env = ENVIRONNEMENTS[nomEnv];
  if (!env) {
    console.error(`Usage : node backend/scripts/nettoyer-equipes-orphelines.mjs <${Object.keys(ENVIRONNEMENTS).join('|')}> [--appliquer]`);
    process.exit(1);
  }
  const appliquer = args.includes('--appliquer');
  if (appliquer && env.confirmation && !args.includes(env.confirmation)) {
    console.error(`Écriture en ${nomEnv} : ajoutez ${env.confirmation} pour confirmer.`);
    process.exit(1);
  }

  process.env.AWS_PROFILE ||= env.profil;
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: env.region }));

  const equipes = await toutLire(doc, { TableName: env.teams, ProjectionExpression: 'teamId' });
  const idsEquipes = new Set(equipes.map((e) => e.teamId));
  const comptes = await toutLire(doc, {
    TableName: env.users,
    ProjectionExpression: 'userId, email, teamId, #r',
    ExpressionAttributeNames: { '#r': 'role' },
  });

  const orphelins = comptes.filter((c) => c.teamId && !idsEquipes.has(c.teamId));

  console.log(`\nComptes : ${env.users} (${comptes.length})`);
  console.log(`Équipes : ${env.teams} (${equipes.length})`);
  console.log(`teamId orphelins : ${orphelins.length}`);
  for (const c of orphelins) {
    console.log(`  ${c.userId}  ${String(c.email).padEnd(40)} teamId=${c.teamId}  role=${c.role ?? '—'}`);
  }

  if (!appliquer) {
    console.log('\nRien n\'a été écrit (lecture seule). Ajoutez --appliquer pour effacer ces teamId.');
    return;
  }
  if (equipes.length === 0) {
    console.error(`\nRefus : ${env.teams} est vide. Vérifiez le nom de la table avant d'écrire.`);
    process.exit(1);
  }

  let faits = 0;
  let ignores = 0;
  const maintenant = new Date().toISOString();
  for (const c of orphelins) {
    try {
      await doc.send(new UpdateCommand({
        TableName: env.users,
        Key: { userId: c.userId },
        UpdateExpression: 'SET teamId = :nul, #r = :nul, updatedAt = :t',
        ConditionExpression: 'teamId = :ancien',
        ExpressionAttributeNames: { '#r': 'role' },
        ExpressionAttributeValues: { ':nul': null, ':ancien': c.teamId, ':t': maintenant },
      }));
      faits += 1;
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e;
      ignores += 1;
    }
  }
  console.log(`\n${faits} compte(s) remis sans équipe, ${ignores} ignoré(s) (changés entre-temps).`);
}

principal().catch((e) => { console.error(e); process.exit(1); });
