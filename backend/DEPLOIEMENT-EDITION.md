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

## 3. Les comptes 2026 en 2027

Chaque compte garde dans `users` le `teamId` de son équipe 2026, absente de
`rallye-hiver-backend-2027-teams`. Le backend traite ce teamId orphelin comme
« sans équipe » (`src/utils/equipeDuCompte.ts`) : `/auth/me` et `/auth/login`
renvoient `teamId: null`, le joueur peut créer ou rejoindre une équipe, et
l'administration le compte « sans équipe ». Rien n'est écrit en base.

Rangement facultatif, plus tard, lecture seule par défaut :

```bash
node scripts/nettoyer-equipes-orphelines.mjs prod                                # liste
node scripts/nettoyer-equipes-orphelines.mjs prod --appliquer --oui-production   # efface
```

## 4. Contenu 2027

Après le déploiement, les tables de contenu sont vides.

1. Plateau du jeu de l'oie (une seule ligne, `oie-board`) :

   ```bash
   node scripts/seed-oie-board.js --dry-run --file scripts/oie-board-2027.json
   node scripts/seed-oie-board.js --profile rallye \
     --table rallye-hiver-backend-2027-oie-board --file scripts/oie-board-2027.json
   ```

2. Énigmes, parcours, PDF, avec `scripts/importer-contenu.mjs`. Son
   environnement `prod` vise `rallye-hiver-backend-2027-*` (jamais `users`,
   jamais les tables 2026) et le seau `rallyehiver-enigmas`. Les écritures
   demandent `--oui-production` :

   ```bash
   node scripts/importer-contenu.mjs prod --dossier <contenu-2027> --verifier
   node scripts/importer-contenu.mjs prod --dossier <contenu-2027> --importer --oui-production
   ```

   `--vider` est inutile sur des tables neuves. L'import rebranche le plateau
   de l'oie sur sa nouvelle énigme et affiche l'`OIE_ENIGMA_ID` à reporter
   dans `scripts/deploy-frontend.sh`.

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
