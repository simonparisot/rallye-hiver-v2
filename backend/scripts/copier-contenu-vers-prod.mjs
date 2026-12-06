#!/usr/bin/env node
/**
 * Recopie le contenu de jeu de l'environnement de test vers la production :
 * intrigues (préliminaires, presque-bons, indices, solutions comprises),
 * tournées, plateau du jeu de l'oie, et les PDF de chacune.
 *
 *   node backend/scripts/copier-contenu-vers-prod.mjs                 (simulation)
 *   node backend/scripts/copier-contenu-vers-prod.mjs --ecrire        (écriture)
 *
 * Options :
 *   --prefixe-cible <p>   préfixe des tables de production
 *                         (défaut : rallye-hiver-backend-2027)
 *   --dossier-s3 <d>      dossier des PDF dans le seau de production
 *                         (défaut : 2027, celui de S3_ENIGMAS_PREFIX en prod)
 *   --lancers-par-jour <n> quota de lancers du plateau de l'oie copié
 *                         (défaut : 1 ; test en a 20 pour la recette)
 *
 * Pourquoi pas importer-contenu.mjs : il part d'un dossier de PDF et de
 * fichiers texte, tire de nouveaux identifiants et recalcule les tournées par
 * numéro. Le contenu 2027 a été saisi dans l'administration de test : ce qui
 * fait foi est en base (préliminaires, presque-bons, mots de passe des
 * tournées, intrigues requises, cases du plateau), pas dans un dossier.
 *
 * Les identifiants sont CONSERVÉS : les tables de production 2027 sont neuves,
 * aucune collision n'est possible, et rien n'a donc à être remappé —
 * requiredEnigmaIds des tournées et enigmaId du plateau restent valables tels
 * quels. Seule l'adresse des PDF change (seau et dossier de production).
 *
 * Garde-fous :
 *   - la simulation est le défaut ; elle lit tout et n'écrit rien ;
 *   - l'écriture refuse de partir si une table cible n'est pas vide ou si un
 *     PDF cible existe déjà ;
 *   - chaque ligne est écrite avec attribute_not_exists : jamais d'écrasement.
 *
 * Ni les comptes, ni les équipes, ni le statut du jeu ne sont copiés : la
 * production part d'un statut vide, donc en avant-lancement.
 */

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { fromIni } from '@aws-sdk/credential-providers';

const REGION = 'eu-west-1';

const args = process.argv.slice(2);
const option = (nom, defaut) => {
  const i = args.indexOf(nom);
  return i >= 0 && args[i + 1] ? args[i + 1] : defaut;
};
const ECRIRE = args.includes('--ecrire');
// Quota de lancers du plateau en production : test en autorise 20 par jour
// pour la recette, l'édition s'ouvre à 1.
const LANCERS_PAR_JOUR = Number(option('--lancers-par-jour', '1'));
if (!Number.isInteger(LANCERS_PAR_JOUR) || LANCERS_PAR_JOUR < 1) {
  console.error('--lancers-par-jour attend un entier ≥ 1.');
  process.exit(1);
}

const SOURCE = {
  profil: 'rallye-test',
  compte: '516341735006',
  prefixe: 'rallye-hiver-backend-test',
  bucket: 'rallyehiver-enigmas-test',
};
const CIBLE = {
  profil: 'rallye',
  compte: '388660028527',
  prefixe: option('--prefixe-cible', 'rallye-hiver-backend-2027'),
  bucket: 'rallyehiver-enigmas',
  dossier: option('--dossier-s3', '2027'),
};

// Les tables copiées et leur clé de partition.
const TABLES = [
  { suffixe: 'enigmas', cle: 'enigmaId' },
  { suffixe: 'parcours', cle: 'parcoursId' },
  { suffixe: 'oie-board', cle: 'boardId' },
];

function clients(env) {
  const credentials = fromIni({ profile: env.profil });
  const ddb = new DynamoDBClient({ region: REGION, credentials });
  return {
    doc: DynamoDBDocumentClient.from(ddb, { marshallOptions: { removeUndefinedValues: true } }),
    s3: new S3Client({ region: REGION, credentials }),
    credentials,
  };
}

async function verifierCompte(env) {
  // Un profil mal réglé ne doit jamais faire écrire dans le mauvais compte :
  // le seau de l'environnement doit appartenir au compte attendu.
  const s3 = new S3Client({ region: REGION, credentials: fromIni({ profile: env.profil }) });
  try {
    await s3.send(new HeadBucketCommand({ Bucket: env.bucket, ExpectedBucketOwner: env.compte }));
  } catch (e) {
    throw new Error(`Profil ${env.profil} : le seau ${env.bucket} n'est pas accessible dans le compte ${env.compte} (${e.name}).`);
  }
  console.log(`  profil ${env.profil} : seau ${env.bucket} du compte ${env.compte} ✓`);
}

async function toutLire(doc, table) {
  const lignes = [];
  let suite;
  do {
    const r = await doc.send(new ScanCommand({ TableName: table, ExclusiveStartKey: suite }));
    lignes.push(...(r.Items ?? []));
    suite = r.LastEvaluatedKey;
  } while (suite);
  return lignes;
}

async function estVide(doc, table) {
  const r = await doc.send(new ScanCommand({ TableName: table, Limit: 1 }));
  return (r.Items ?? []).length === 0;
}

/** Clé S3 d'une URL de PDF du seau source, ou null si l'URL vient d'ailleurs. */
function cleSource(url) {
  const prefixe = `https://${SOURCE.bucket}.s3.${REGION}.amazonaws.com/`;
  return typeof url === 'string' && url.startsWith(prefixe) ? url.slice(prefixe.length) : null;
}

function cleCible(cle) {
  return `${CIBLE.dossier}/${cle.split('/').pop()}`;
}

function urlCible(cle) {
  return `https://${CIBLE.bucket}.s3.${REGION}.amazonaws.com/${cle}`;
}

async function existe(s3, bucket, cle) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: cle }));
    return true;
  } catch (e) {
    if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return false;
    throw e;
  }
}

async function principal() {
  console.log(`\nMode : ${ECRIRE ? 'ÉCRITURE EN PRODUCTION' : 'simulation (rien n\'est écrit)'}`);
  console.log(`Source : ${SOURCE.prefixe}-*  s3://${SOURCE.bucket}  (profil ${SOURCE.profil})`);
  console.log(`Cible  : ${CIBLE.prefixe}-*  s3://${CIBLE.bucket}/${CIBLE.dossier}/  (profil ${CIBLE.profil})\n`);

  await verifierCompte(SOURCE);
  await verifierCompte(CIBLE);

  const src = clients(SOURCE);
  const dst = clients(CIBLE);

  // 1. Lecture de la source.
  const contenu = {};
  for (const { suffixe } of TABLES) {
    contenu[suffixe] = await toutLire(src.doc, `${SOURCE.prefixe}-${suffixe}`);
  }
  const { enigmas, parcours } = contenu;
  const plateau = contenu['oie-board'];

  const soucis = [];
  const ids = new Set(enigmas.map((e) => e.enigmaId));

  console.log(`Intrigues : ${enigmas.length}`);
  for (const e of [...enigmas].sort((a, b) => (a.enigmaNumber ?? 0) - (b.enigmaNumber ?? 0))) {
    const drapeaux = [
      e.isPreliminary ? 'préliminaire' : null,
      e.isActive === false ? 'NON PUBLIÉE' : null,
      e.hints?.length ? `${e.hints.length} indice(s)` : null,
      e.nearMisses?.length ? `${e.nearMisses.length} presque-bon(s)` : null,
      e.hintsEnabled ? 'indices activés' : null,
    ].filter(Boolean).join(', ');
    console.log(`  ${String(e.enigmaNumber ?? '?').padStart(3)}  ${String(e.title).slice(0, 40).padEnd(40)} ${e.enigmaId}  ${drapeaux}`);
    if (!cleSource(e.pdfUrl)) soucis.push(`intrigue ${e.enigmaNumber} : PDF hors du seau de test (${e.pdfUrl})`);
  }

  console.log(`\nTournées : ${parcours.length}`);
  for (const p of [...parcours].sort((a, b) => (a.parcoursNumber ?? 0) - (b.parcoursNumber ?? 0))) {
    const requises = p.requiredEnigmaIds ?? [];
    const manquantes = requises.filter((id) => !ids.has(id));
    console.log(`  P${p.parcoursNumber}  ${String(p.title).slice(0, 40).padEnd(40)} ${requises.length} intrigue(s) requise(s)${p.isActive === false ? '  NON PUBLIÉE' : ''}`);
    if (manquantes.length) soucis.push(`tournée ${p.parcoursNumber} : intrigues requises inexistantes ${manquantes.join(', ')}`);
    if (!cleSource(p.pdfUrl)) soucis.push(`tournée ${p.parcoursNumber} : PDF hors du seau de test (${p.pdfUrl})`);
  }

  console.log(`\nPlateau du jeu de l'oie : ${plateau.length} ligne(s)`);
  for (const b of plateau) {
    console.log(`  ${b.boardId} : ${b.squares?.length ?? 0} cases, intrigue ${b.enigmaId}, lancers par jour ${b.rollsPerDay ?? '—'} → ${LANCERS_PAR_JOUR} en prod`);
    if (b.enigmaId && !ids.has(b.enigmaId)) soucis.push(`plateau ${b.boardId} : intrigue ${b.enigmaId} inexistante`);
  }

  // 2. État de la cible.
  console.log('\nCible :');
  for (const { suffixe } of TABLES) {
    const table = `${CIBLE.prefixe}-${suffixe}`;
    try {
      const vide = await estVide(dst.doc, table);
      console.log(`  ${table.padEnd(45)} ${vide ? 'vide' : 'NON VIDE'}`);
      if (!vide) soucis.push(`${table} n'est pas vide`);
    } catch (e) {
      console.log(`  ${table.padEnd(45)} ${e.name}`);
      soucis.push(`${table} : ${e.name} (backend déployé ?)`);
    }
  }

  const pdfs = [...enigmas, ...parcours]
    .map((x) => cleSource(x.pdfUrl))
    .filter(Boolean);
  let dejaLa = 0;
  for (const cle of pdfs) {
    if (await existe(dst.s3, CIBLE.bucket, cleCible(cle))) dejaLa += 1;
  }
  console.log(`  s3://${CIBLE.bucket}/${CIBLE.dossier}/ : ${pdfs.length} PDF à copier, ${dejaLa} déjà présent(s)`);
  if (dejaLa) soucis.push(`${dejaLa} PDF déjà présents dans le dossier cible`);

  const oie = plateau.find((b) => b.boardId === 'default')?.enigmaId;
  if (soucis.length) {
    console.log('\nÀ regarder :');
    for (const s of soucis) console.log(`  ⚠ ${s}`);
  }

  if (!ECRIRE) {
    console.log('\nSimulation terminée. Relancer avec --ecrire pour copier.');
    if (oie) console.log(`OIE_ENIGMA_ID attendu après copie : ${oie}`);
    return;
  }
  if (soucis.length) {
    throw new Error('Écriture refusée : corriger les points ci-dessus d\'abord.');
  }

  // 3. PDF d'abord : une ligne ne doit jamais pointer vers un fichier absent.
  console.log('\nCopie des PDF :');
  for (const cle of pdfs) {
    const objet = await src.s3.send(new GetObjectCommand({ Bucket: SOURCE.bucket, Key: cle }));
    const corps = Buffer.from(await objet.Body.transformToByteArray());
    await dst.s3.send(new PutObjectCommand({
      Bucket: CIBLE.bucket,
      Key: cleCible(cle),
      Body: corps,
      ContentType: 'application/pdf',
    }));
    console.log(`  ${cle} → ${cleCible(cle)} (${corps.length} octets)`);
  }

  // 4. Lignes, avec l'adresse des PDF réécrite.
  console.log('\nÉcriture des lignes :');
  for (const { suffixe, cle } of TABLES) {
    const table = `${CIBLE.prefixe}-${suffixe}`;
    for (const ligne of contenu[suffixe]) {
      const copie = { ...ligne };
      const source = cleSource(copie.pdfUrl);
      if (source) copie.pdfUrl = urlCible(cleCible(source));
      if (suffixe === 'oie-board') copie.rollsPerDay = LANCERS_PAR_JOUR;
      await dst.doc.send(new PutCommand({
        TableName: table,
        Item: copie,
        ConditionExpression: 'attribute_not_exists(#k)',
        ExpressionAttributeNames: { '#k': cle },
      }));
    }
    console.log(`  ${table.padEnd(45)} ${contenu[suffixe].length} ligne(s)`);
  }

  console.log('\nCopie terminée.');
  if (oie) {
    console.log(`OIE_ENIGMA_ID=${oie}`);
    console.log(`  aws ssm put-parameter --profile rallye --region ${REGION} --name /rallye-hiver/prod/oie-enigma-id --type String --value ${oie}`);
  }
}

principal().catch((e) => {
  console.error(`\nERREUR ${e.name ?? ''} ${e.message}`);
  process.exit(1);
});
