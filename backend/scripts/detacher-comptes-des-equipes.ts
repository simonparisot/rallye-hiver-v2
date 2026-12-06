/**
 * Détache TOUS les comptes joueurs de toute équipe.
 *
 *   cd backend
 *   npx tsx scripts/detacher-comptes-des-equipes.ts prod                                 # à blanc
 *   npx tsx scripts/detacher-comptes-des-equipes.ts prod --appliquer --oui-production    # écrit
 *
 * Décision de Simon (2026-12-06) : « garder les inscrits de l'année dernière,
 * mais pas les équipes, et aucun lien avec une quelconque équipe ». La table
 * `users` est commune à toutes les éditions ; ce script retire de CHAQUE
 * compte les attributs qui le lient à une équipe (ATTRIBUTS_EQUIPE), que
 * l'équipe existe encore ou non. Il ne lit PAS la table des équipes : la
 * table 2027 est vide au moment où on le lance, et cela ne doit rien bloquer.
 *
 * Il ne touche à rien d'autre : userId, email, displayName, cognitoSub,
 * isAdmin, createdAt, updatedAt restent tels quels.
 *
 * - Sans --appliquer, rien n'est écrit : le script compte, par attribut, les
 *   comptes concernés.
 * - En production, l'écriture exige en plus --oui-production.
 * - Avant toute écriture, la table `users` complète est exportée dans un
 *   fichier JSON horodaté (par défaut ~/rallye-sauvegardes/, hors du dépôt :
 *   il contient des données personnelles). C'est le retour arrière.
 * - Chaque écriture est conditionnelle : le compte existe toujours
 *   (attribute_exists(userId)) et son teamId est encore celui lu et exporté.
 *   Un compte qui aurait rejoint une équipe 2027 entre la lecture et
 *   l'écriture n'est pas touché (compté « ignoré »).
 * - Idempotent : un compte sans aucun de ces attributs n'est pas réécrit ; un
 *   second passage ne modifie rien.
 *
 * À lancer juste après le déploiement du backend 2027, AVANT l'ouverture des
 * inscriptions d'équipes 2027 : lancé plus tard, il détacherait aussi les
 * joueurs de leurs équipes 2027. Voir backend/DEPLOIEMENT-EDITION.md.
 */

import { mkdirSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import path from 'path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * Attributs d'un compte qui le lient à une équipe ou à une édition. Seuls
 * `teamId` et `role` existent aujourd'hui (inventaire prod du 2026-12-06) ;
 * les autres sont listés par prudence et ne coûtent rien s'ils sont absents.
 */
export const ATTRIBUTS_EQUIPE = [
  'teamId',
  'role',
  'pendingTeamId',
  'requestedTeamId',
  'pendingRequests',
  'hasPaid',
  'joinedAt',
  'teamName',
] as const;

export const ENVIRONNEMENTS: Record<string, { profil: string; region: string; users: string; confirmation?: string }> = {
  test: { profil: 'rallye-test', region: 'eu-west-1', users: 'rallye-hiver-backend-test-users' },
  prod: { profil: 'rallye', region: 'eu-west-1', users: 'rallye-hiver-backend-users', confirmation: '--oui-production' },
};

type Compte = Record<string, any>;
type Envoyeur = { send: (commande: any) => Promise<any> };

/** Les attributs d'équipe présents sur ce compte (null compris). */
export function attributsADetacher(compte: Compte): string[] {
  return ATTRIBUTS_EQUIPE.filter((a) => Object.prototype.hasOwnProperty.call(compte, a));
}

/** Nombre de comptes qui portent chaque attribut, tous attributs confondus. */
export function inventaire(comptes: Compte[]): Record<string, number> {
  const n: Record<string, number> = {};
  for (const c of comptes) for (const a of Object.keys(c)) n[a] = (n[a] ?? 0) + 1;
  return n;
}

export async function lireTout(doc: Envoyeur, table: string): Promise<Compte[]> {
  const lignes: Compte[] = [];
  let ExclusiveStartKey: any;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey }));
    lignes.push(...(page.Items ?? []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return lignes;
}

/** La commande qui détache un compte, ou null s'il n'y a rien à faire. */
export function commandeDetachement(table: string, compte: Compte): UpdateCommand | null {
  const attributs = attributsADetacher(compte);
  if (attributs.length === 0) return null;

  const noms: Record<string, string> = {};
  attributs.forEach((a, i) => { noms[`#a${i}`] = a; });
  const valeurs: Record<string, any> = {};

  // Le teamId doit être encore celui qui a été lu (et exporté).
  let conditionEquipe: string;
  if (!Object.prototype.hasOwnProperty.call(compte, 'teamId')) {
    conditionEquipe = 'attribute_not_exists(teamId)';
  } else if (compte.teamId === null) {
    conditionEquipe = 'attribute_type(teamId, :nul)';
    valeurs[':nul'] = 'NULL';
  } else {
    conditionEquipe = 'teamId = :ancien';
    valeurs[':ancien'] = compte.teamId;
  }

  return new UpdateCommand({
    TableName: table,
    Key: { userId: compte.userId },
    UpdateExpression: `REMOVE ${Object.keys(noms).join(', ')}`,
    ConditionExpression: `attribute_exists(userId) AND ${conditionEquipe}`,
    ExpressionAttributeNames: noms,
    ...(Object.keys(valeurs).length ? { ExpressionAttributeValues: valeurs } : {}),
  });
}

export interface Bilan {
  comptes: number;
  concernes: number;
  modifies: number;
  ignores: number;
  parAttribut: Record<string, number>;
  export?: string;
}

/**
 * Lit la table, compte, et si `appliquer` : exporte puis détache.
 * `exporter` reçoit la table complète et rend le chemin du fichier écrit ;
 * il est appelé avant la première écriture, et jamais à blanc.
 */
export async function detacherComptes(
  doc: Envoyeur,
  table: string,
  options: { appliquer: boolean; exporter: (comptes: Compte[]) => string }
): Promise<Bilan> {
  const comptes = await lireTout(doc, table);
  const parAttribut: Record<string, number> = {};
  const aFaire: Compte[] = [];
  for (const c of comptes) {
    const attributs = attributsADetacher(c);
    for (const a of attributs) parAttribut[a] = (parAttribut[a] ?? 0) + 1;
    if (attributs.length) aFaire.push(c);
  }

  const bilan: Bilan = { comptes: comptes.length, concernes: aFaire.length, modifies: 0, ignores: 0, parAttribut };
  if (!options.appliquer || aFaire.length === 0) return bilan;

  bilan.export = options.exporter(comptes);

  for (const c of aFaire) {
    try {
      await doc.send(commandeDetachement(table, c)!);
      bilan.modifies += 1;
    } catch (e: any) {
      if (e?.name !== 'ConditionalCheckFailedException') throw e;
      bilan.ignores += 1;
    }
  }
  return bilan;
}

function exporterDans(dossier: string, table: string) {
  return (comptes: Compte[]) => {
    mkdirSync(dossier, { recursive: true });
    const horodatage = new Date().toISOString().replace(/[:.]/g, '-');
    const fichier = path.join(dossier, `${table}-${horodatage}.json`);
    writeFileSync(fichier, JSON.stringify({ table, exporteLe: new Date().toISOString(), items: comptes }, null, 2));
    return fichier;
  };
}

async function principal() {
  const args = process.argv.slice(2);
  const nomEnv = args[0];
  const env = ENVIRONNEMENTS[nomEnv];
  if (!env) {
    console.error(`Usage : npx tsx scripts/detacher-comptes-des-equipes.ts <${Object.keys(ENVIRONNEMENTS).join('|')}> [--appliquer] [--export-dir <dossier>]`);
    process.exit(1);
  }
  const appliquer = args.includes('--appliquer');
  if (appliquer && env.confirmation && !args.includes(env.confirmation)) {
    console.error(`Écriture en ${nomEnv} : ajoutez ${env.confirmation} pour confirmer.`);
    process.exit(1);
  }
  const iDossier = args.indexOf('--export-dir');
  const dossier = iDossier >= 0 ? path.resolve(args[iDossier + 1]) : path.join(homedir(), 'rallye-sauvegardes');

  process.env.AWS_PROFILE ||= env.profil;
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: env.region }));

  const bilan = await detacherComptes(doc, env.users, { appliquer, exporter: exporterDans(dossier, env.users) });

  console.log(`\nTable : ${env.users} — ${bilan.comptes} compte(s)`);
  console.log(`Comptes liés à une équipe (au moins un attribut à retirer) : ${bilan.concernes}`);
  for (const a of ATTRIBUTS_EQUIPE) console.log(`  ${a.padEnd(16)} ${bilan.parAttribut[a] ?? 0}`);
  if (!appliquer) {
    console.log('\nÀ blanc : rien n\'a été écrit. Ajoutez --appliquer pour détacher ces comptes.');
    return;
  }
  if (bilan.export) console.log(`\nExport complet avant écriture : ${bilan.export}`);
  console.log(`Comptes modifiés : ${bilan.modifies}, ignorés (changés entre-temps ou disparus) : ${bilan.ignores}`);
}

if (require.main === module) {
  principal().catch((e) => { console.error(e); process.exit(1); });
}
