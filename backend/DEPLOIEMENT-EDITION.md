# Déployer une nouvelle édition en production (2027)

En production, les tables de jeu portent le millésime de l'édition :
`rallye-hiver-backend-<édition>-<nom>`, édition donnée par `custom.edition`
dans `serverless.yml` (`'2027'`). La table `users` et le pool Cognito sont
communs à toutes les éditions. Le nom du service, le stage, la pile
`rallye-hiver-backend-prod`, l'API `rpg0alko8b` et l'URL du webhook Stripe
ne changent pas. L'environnement de test (`serverless-test.yml`) n'est pas
concerné : ses tables gardent leurs noms.

## 1. Avant de déployer

1. Vérifier `custom.edition` dans `serverless.yml`.
2. Générer le template sans déployer, puis relire les noms de tables :

   ```bash
   cd backend
   AWS_PROFILE=rallye npx serverless package --package /tmp/pkg-prod
   python3 -c "import json;r=json.load(open('/tmp/pkg-prod/cloudformation-template-update-stack.json'))['Resources'];print(len(r));[print(v['Properties']['TableName']) for v in r.values() if v['Type']=='AWS::DynamoDB::Table']"
   ```

   On attend 13 tables `rallye-hiver-backend-2027-*`, `rallye-hiver-backend-users`
   sans millésime, et moins de 500 ressources (451 au 2026-12-06).
3. Par prudence, une sauvegarde à la demande des tables 2026 (gratuite à
   créer, facturée au stockage) :

   ```bash
   for t in users teams enigmas parcours team-enigma-progress password-attempts \
            team-parcours-access game-status enigma-difficulty-cache; do
     aws dynamodb create-backup --profile rallye --region eu-west-1 \
       --table-name rallye-hiver-backend-$t --backup-name avant-2027-$t
   done
   ```

## 2. Ce que fera CloudFormation

- Les ressources gardent leur identifiant logique (`TeamsTable`, ...), seul
  `TableName` change : CloudFormation **remplace** chaque table de jeu. Il
  crée `rallye-hiver-backend-2027-<nom>`, vide, puis, grâce à
  `UpdateReplacePolicy: Retain`, **laisse l'ancienne table intacte** et la
  sort de la pile. Les deux politiques `Retain` sont présentes dans le
  template déployé comme dans le nouveau (vérifié le 2026-12-06).
- Les 8 tables de jeu 2026 existantes (`rallye-hiver-backend-teams`, `-enigmas`,
  `-parcours`, `-team-enigma-progress`, `-password-attempts`,
  `-team-parcours-access`, `-game-status`, `-enigma-difficulty-cache`) restent
  donc telles quelles, hors pile : c'est l'archive 2026. Ne pas les supprimer.
- Les 5 tables qui n'existaient pas encore en production (hint-requests,
  parcours-attempts, oie-board, oie-team-state, oie-events) sont créées
  directement sous leur nom 2027.
- `rallye-hiver-backend-users` n'est pas touchée : les comptes se connectent
  comme avant.
- Les variables `*_TABLE` des lambdas et les ARN de la politique IAM suivent
  (elles dérivent toutes de `provider.environment`).

## 3. Après le déploiement backend, avant l'ouverture : détacher les comptes (OBLIGATOIRE)

Décision de Simon (2026-12-06) : « garder les inscrits de l'année dernière,
mais pas les équipes, et aucun lien avec une quelconque équipe ». Les comptes
restent (table `users` commune) ; tout lien vers une équipe est effacé en
base. Le script retire `teamId` et `role` (et, par prudence, `pendingTeamId`,
`requestedTeamId`, `pendingRequests`, `hasPaid`, `joinedAt`, `teamName` s'ils
existaient) de CHAQUE compte, que l'équipe existe ou non. Il ne lit pas la
table des équipes et ne touche à aucun autre attribut (userId, email,
displayName, cognitoSub, isAdmin, createdAt, updatedAt).

À lancer **juste après le déploiement du backend et avant d'ouvrir le site
2027** (création d'équipes) : lancé plus tard, il détacherait aussi les
joueurs de leurs équipes 2027.

```bash
cd backend
# 1. À blanc : nombre de comptes concernés par attribut (360 / teamId 360 / role 360 au 2026-12-06)
npx tsx scripts/detacher-comptes-des-equipes.ts prod
# 2. Écriture : exporte d'abord toute la table users dans
#    ~/rallye-sauvegardes/rallye-hiver-backend-users-<horodatage>.json
#    (ou --export-dir <dossier>), puis REMOVE conditionnel compte par compte
npx tsx scripts/detacher-comptes-des-equipes.ts prod --appliquer --oui-production
# 3. Vérification : relancer à blanc, on attend 0 compte concerné
npx tsx scripts/detacher-comptes-des-equipes.ts prod
```

Le script est idempotent (un second passage ne modifie rien) et chaque
écriture est conditionnelle (`attribute_exists(userId)` et teamId inchangé
depuis la lecture). Le fichier d'export contient des données personnelles :
le garder hors du dépôt, et le supprimer une fois la saison lancée.
Retour arrière : réécrire les `items` de l'export (PutItem compte par compte),
ou restaurer la sauvegarde à la demande de l'étape 1.

En défense, le backend traite de toute façon un teamId qui désigne une
équipe absente comme « sans équipe » (`src/utils/equipeDuCompte.ts`), et
`/auth/me` comme `/auth/login` renvoient `teamId: null` et `role: null`
quand les attributs sont absents.

Ne pas lancer `--appliquer` sur `test` sans le vouloir : cela détacherait les
comptes de test de leurs équipes de test.

(`scripts/nettoyer-equipes-orphelines.mjs` ne traite que les teamId
orphelins ; il est remplacé ici par le détachement complet.)

## 4. Contenu 2027

Après le déploiement, les tables de contenu sont vides.

1. Intrigues, tournées, plateau du jeu de l'oie et PDF : recopiés depuis
   l'environnement de test par `scripts/copier-contenu-vers-prod.mjs`
   (branche `chore/prep-prod-2027`). Il **conserve les identifiants** (rien à
   remapper : `requiredEnigmaIds`, `enigmaId` du plateau), vise
   `rallye-hiver-backend-2027-*` par défaut, simule par défaut et refuse
   d'écrire dans une table cible non vide :

   ```bash
   node scripts/copier-contenu-vers-prod.mjs            # simulation
   node scripts/copier-contenu-vers-prod.mjs --ecrire   # écriture
   ```

2. **`scripts/importer-contenu.mjs` ne sert PAS à l'import 2027** : il part
   d'un dossier, tire de nouveaux identifiants et ne connaît que
   l'environnement de test.

3. Si l'on passe un jour au mode `queue` pour les indices, le worker vise
   les tables 2027 avec
   `--table rallye-hiver-backend-2027-hint-requests --enigmas-table rallye-hiver-backend-2027-enigmas`.

## 5. Statut du jeu

`rallye-hiver-backend-2027-game-status` est neuve : aucun item. Le backend le
lit comme « rien de posé » (`utils/gamePhase.ts`, `lireEtatJeu`) : phase
`avant-lancement` jusqu'à `DATE_LANCEMENT_PAR_DEFAUT`
(2026-12-21T21:50:00+01:00), puis `lance` toute seule. Le bouton de lancement
de l'administration crée l'item s'il manque. Aucune remise à zéro à faire.

À noter : l'item 2026 portait `isStarted: true`. Sans tables par édition, le
jeu 2027 aurait été ouvert dès le déploiement.

Les messages de mauvais mot de passe personnalisés vivent dans la même table
(`settings#wrong-password-messages`) : ils repartent de la liste par défaut,
à ressaisir dans l'administration si besoin.

## 6. Après le déploiement

- Les équipes de test de la production (`isTestTeam`) sont à recréer dans la
  table 2027, de même que toute équipe bêta (`isBetaTeam`).
- Tests fonctionnels en prod : `tests/config/environments.js` vise déjà
  `rallye-hiver-backend-2027-*` pour le jeu et `rallye-hiver-backend-users`
  pour les comptes.
