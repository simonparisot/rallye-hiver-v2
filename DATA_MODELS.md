# Data Models

**Last updated by**: backend agent
**Last updated**: 2026-12-06

---

## Overview

This document defines all database schemas, entity relationships, and type definitions used throughout the Rallye d'Hiver application. All data is stored in AWS DynamoDB with on-demand billing.

---

## Nommage des tables : par édition, sauf `users`

Décidé le 2026-12-06 (voir DECISIONS.md, « Tables par édition »).

| Environnement | Tables de jeu | Comptes joueurs |
|---|---|---|
| prod (`serverless.yml`) | `rallye-hiver-backend-<édition>-<nom>`, édition = `custom.edition` (`2027`) | `rallye-hiver-backend-users` |
| test (`serverless-test.yml`) | `rallye-hiver-backend-test-<nom>` (inchangé) | `rallye-hiver-backend-test-users` |

Tables de jeu : teams, enigmas, parcours, team-enigma-progress,
password-attempts, team-parcours-access, game-status, enigma-difficulty-cache,
hint-requests, parcours-attempts, oie-board, oie-team-state, oie-events.

- **`users` est commune à toutes les éditions**, comme le pool Cognito : un
  compte créé en 2026 se connecte en 2027 sans rien refaire.
- Les tables 2026 de la production portent l'ancien nom sans millésime
  (`rallye-hiver-backend-teams`, ...). Elles sont conservées hors de la pile
  (`DeletionPolicy`/`UpdateReplacePolicy: Retain`) et servent d'archive.
- Conséquence : `User.teamId` peut désigner une équipe d'une édition passée,
  absente de la table `teams` de l'édition en cours. Ce **teamId orphelin**
  vaut « sans équipe » partout (`backend/src/utils/equipeDuCompte.ts`) :
  `/auth/me` et `/auth/login` renvoient `teamId: null` et `role: null`, le
  compte peut créer ou rejoindre une équipe, et les listes d'administration
  le classent « sans équipe ».
- Au passage à 2027, `teamId` et `role` sont retirés (REMOVE) de tous les
  comptes par `backend/scripts/detacher-comptes-des-equipes.ts` : ces deux
  attributs peuvent donc être absents. `/auth/me` et `/auth/login` renvoient
  alors `teamId: null` et `role: null`.
- Toute lecture de l'équipe faite pour ce contrôle est fortement cohérente
  (`getTeamById(id, { consistentRead: true })`).

---

## Core Entities

### User
**Table**: `rallye-hiver-backend-users` (prod), commune à toutes les éditions — voir « Nommage des tables »
**Primary Key**: `userId` (UUID)
**GSI**: `cognitoSub-index` on `cognitoSub`

```typescript
interface User {
  userId: string;              // UUID, primary key
  cognitoSub: string;          // Cognito user identifier (indexed)
  email: string;               // User email
  displayName: string;         // Display name
  teamId: string | null;       // Team membership (null if not in team). Peut être
                               // orphelin (équipe d'une édition passée) : vaut alors null.
  role: 'leader' | 'member' | null;  // Team role
  createdAt: string;           // ISO 8601 timestamp
  updatedAt: string;           // ISO 8601 timestamp
}
```

**Example**:
```json
{
  "userId": "u123e4567-e89b-12d3-a456-426614174000",
  "cognitoSub": "abc123...",
  "email": "user@example.com",
  "displayName": "Jean Dupont",
  "teamId": "t123e4567-e89b-12d3-a456-426614174002",
  "role": "member",
  "createdAt": "2025-01-15T10:00:00Z",
  "updatedAt": "2025-01-20T14:35:22Z"
}
```

---

### Team
**Table**: `rallye-hiver-backend-<édition>-teams` (prod, par édition)
**Primary Key**: `teamId` (UUID)

```typescript
interface Team {
  teamId: string;              // UUID, primary key
  teamName: string;            // Team name
  leaderId: string;            // User ID of team leader
  hasPaid: boolean;            // Payment status
  stripePaymentId: string | null;  // Stripe payment reference
  members: string[];           // Array of user IDs
  pendingRequests: string[];   // Array of user IDs requesting to join
  points: number;              // Total points earned (default: 0)
  solvedEnigmasCount: number;  // Count of solved enigmas (default: 0)
  lastActivityAt: string | null;   // Last password attempt timestamp (hors préliminaires)
  createdAt: string;           // ISO 8601 timestamp
  paidAt: string | null;       // ISO 8601 timestamp when payment completed
  isBetaTeam?: boolean;        // Accès anticipé : voit le jeu lancé avant le lancement
  isTestTeam?: boolean;        // Équipe des tests automatiques, hors listes et statistiques
  themeUnlockedAt?: string;    // Depuis le 2026-11-11 : première préliminaire résolue,
                               // débloque le thème officiel avant le lancement
}
```

**Réinitialisation** (`POST /admin/teams/{teamId}/reset`, 2026-11-29) : remet
`solvedEnigmasCount` (et `points` s'il existe) à 0 et retire `themeUnlockedAt` et
`lastActivityAt` ; tous les autres champs sont conservés. Les lignes de l'équipe
dans TeamEnigmaProgress, TeamParcoursAccess, hint-requests, PasswordAttempts,
ParcoursAttempts et oie-team-state sont effacées ; oie-events (journal partagé)
est conservé.

**Example**:
```json
{
  "teamId": "t123e4567-e89b-12d3-a456-426614174002",
  "teamName": "Les Champions",
  "leaderId": "u123e4567-e89b-12d3-a456-426614174000",
  "hasPaid": true,
  "stripePaymentId": "pi_123456789",
  "members": ["u123e4567-...", "u234e5678-...", "u345e6789-..."],
  "pendingRequests": ["u456e7890-..."],
  "points": 150,
  "solvedEnigmasCount": 15,
  "lastActivityAt": "2025-01-20T15:30:00Z",
  "createdAt": "2025-01-15T10:00:00Z",
  "paidAt": "2025-01-16T12:00:00Z"
}
```

---

## Game Content

### Enigma
**Table**: `rallye-hiver-backend-<édition>-enigmas` (prod, par édition)
**Primary Key**: `enigmaId` (UUID)
**GSI**: `enigmaNumber-index` on `enigmaNumber`

```typescript
interface Enigma {
  enigmaId: string;            // UUID, primary key
  enigmaNumber: number;        // Sequential identifier (1-20)
  title: string;               // Enigma title/name
  description?: string;        // Short description
  pdfUrl: string;              // S3 URL to enigma PDF
  correctPassword: string;     // Solution (NOT exposed to clients)
  solution?: string;           // Démarche de résolution détaillée, fausses pistes comprises
                               // (NOT exposed to clients — sert au choix d'indice)
  hints?: EnigmaHint[];        // Indices pré-écrits, ordre croissant
                               // (NOT exposed to clients — seul hintsCount l'est)
  nearMisses?: NearMiss[];     // « Presques bons » mots de passe (depuis le 2026-11-11)
                               // (NOT exposed to clients — /admin/enigmas seulement)
  points: number;              // Points awarded when solved
  difficulty?: 'easy' | 'medium' | 'hard';  // Difficulty level
  isActive: boolean;           // Whether enigma is active (default: true)
  isPreliminary?: boolean;     // Depuis le 2026-11-11 : intrigue préliminaire
                               // (absent = vraie intrigue ; voir « Phase du jeu »)
  createdAt: string;           // ISO 8601 timestamp
  updatedAt: string;           // ISO 8601 timestamp
  gameId?: string;             // For multi-season support
}
```

**Example**:
```json
{
  "enigmaId": "e123e4567-e89b-12d3-a456-426614174000",
  "enigmaNumber": 1,
  "title": "Le Mystère de la Tour",
  "description": "Trouvez le code caché dans le plan",
  "pdfUrl": "https://s3.amazonaws.com/rallye-hiver-enigmas/2025/enigma-01.pdf",
  "correctPassword": "PARIS1889",
  "points": 10,
  "difficulty": "easy",
  "isActive": true,
  "createdAt": "2025-01-15T10:00:00Z",
  "updatedAt": "2025-01-15T10:00:00Z"
}
```

**Security Note**: `correctPassword`, `solution`, `hints` et `nearMisses` ne sont
JAMAIS renvoyés aux clients. `GET /enigmas` et `GET /enigmas/{enigmaId}` remplacent `hints` par
`hintsCount` (un simple entier), qui suffit au joueur pour savoir s'il peut
demander un indice. Le texte d'un indice n'atteint une équipe que par
`POST /hints/{enigmaId}/request`, une fois payé.

---

### NearMiss

Sous-objet du tableau `nearMisses` de l'intrigue (depuis le 2026-11-11), sans
table à lui. Un « presque bon » mot de passe ne résout pas l'intrigue : l'équipe
qui le saisit reçoit `message` au lieu du message de refus tiré au hasard.

```typescript
interface NearMiss {
  password: string;            // 1 à 100 caractères, rogné ; comparé après
                               // normalizePassword (casse, accents, espaces et
                               // ponctuation ignorés), comme correctPassword
  message: string;             // 1 à 500 caractères, rogné, affiché tel quel
}
```

Règles (vérifiées à l'écriture, `utils/nearMisses.ts`) : pas de nombre maximal ;
aucune forme normalisée égale à celle de `correctPassword` ; pas deux entrées de
même forme normalisée (refusées, pas fusionnées). Champ absent sur les intrigues
antérieures : équivaut à une liste vide.

---

### EnigmaHint

Sous-objet stocké dans le tableau `hints` de l'énigme. Il n'a pas de table à lui :
les indices n'existent que dans le contexte de leur énigme.

```typescript
interface EnigmaHint {
  id: string;                  // Identifiant stable dans l'énigme (ex. "h1")
  order: number;               // Rang, du plus précoce (1) au plus tardif
  text: string;                // Texte affiché à l'équipe, tel quel
}
```

`id` ne doit jamais être réattribué : une demande archivée y renvoie. Un
réordonnancement change `order`, pas `id`.

**Exemple** :
```json
{ "id": "h3", "order": 3, "text": "Retournez chaque cadran comme dans un miroir." }
```

---

### Parcours
**Table**: `rallye-hiver-backend-<édition>-parcours` (prod, par édition)
**Primary Key**: `parcoursId` (UUID)
**GSI**: `parcoursNumber-index` on `parcoursNumber`

Une tournée, dans l'interface. Le code garde `parcours`.

```typescript
interface Parcours {
  parcoursId: string;          // UUID, primary key
  parcoursNumber: number;      // Ordre d'affichage, entier >= 1. À la création
                               // sans numéro : max(parcoursNumber) + 1
  title: string;               // Parcours title/name
  description?: string;        // Short description
  pdfUrl: string;              // S3 URL to parcours PDF (jamais donnée à une
                               // équipe pour qui la tournée est verrouillée)
  requiredEnigmaIds: string[]; // Intrigues qui ouvrent la tournée : UNE
                               // seule résolue suffit. Vide (ou absent) :
                               // tournée libre
  requiredEnigmasCount: number;// Nombre d'intrigues cochées
                               // (requiredEnigmaIds.length), recalculé à
                               // chaque enregistrement et jamais lu dans une
                               // requête. Purement informatif : il ne joue
                               // AUCUN rôle dans la règle de déblocage
  correctPassword?: string;    // Mot de passe de fin de tournée, saisi dans
                               // l'admin. Vide ou absent : la tournée ne peut
                               // pas encore être validée. Jamais renvoyé aux
                               // joueurs, qui ne reçoivent que `hasPassword`
  isActive: boolean;           // Publiée (default: true)
  createdAt: string;           // ISO 8601 timestamp
  updatedAt: string;           // ISO 8601 timestamp
  gameId?: string;             // For multi-season support
}
```

**Example**:
```json
{
  "parcoursId": "p123e4567-e89b-12d3-a456-426614174001",
  "parcoursNumber": 1,
  "title": "Le Circuit des Monuments",
  "description": "Découvrez les secrets architecturaux",
  "pdfUrl": "https://s3.amazonaws.com/rallye-hiver-parcours/2025/parcours-01.pdf",
  "requiredEnigmaIds": ["e123e4567-...", "e234e5678-...", "e345e6789-..."],
  "requiredEnigmasCount": 3,
  "correctPassword": "MOLIERE1673",
  "isActive": true,
  "createdAt": "2025-01-15T10:00:00Z",
  "updatedAt": "2025-01-15T10:00:00Z"
}
```

**Vue joueur** (`GET /parcours`, `GET /parcours/{id}`, `GET /progress/parcours`) :
`correctPassword` est retiré et remplacé par `hasPassword: boolean` ; `pdfUrl`
n'apparaît que dans `/progress/parcours`, pour une tournée ouverte
(`backend/src/utils/parcoursAccess.ts`, `forPlayers`).

**Unlock Logic**: voir « Parcours Unlocking » plus bas.

---

## Progress Tracking

### TeamEnigmaProgress
**Table**: `rallye-hiver-backend-<édition>-team-enigma-progress` (prod, par édition)
**Primary Key**: `teamId` (String)
**Sort Key**: `enigmaId` (String)
**GSI**: `enigmaId-solvedAt-index` on `enigmaId` + `solvedAt`

```typescript
interface TeamEnigmaProgress {
  teamId: string;              // Team identifier (PK)
  enigmaId: string;            // Enigma identifier (SK)
  solved: boolean;             // Whether enigma is solved
  solvedAt?: string;           // ISO 8601 timestamp when solved
  attemptCount: number;        // Total number of attempts (default: 0)
  lastAttemptAt?: string;      // ISO 8601 timestamp of last attempt
  firstAttemptAt?: string;     // ISO 8601 timestamp of first attempt
  hintsRequested?: number;     // Nombre d'indices demandés sur cette énigme
                               // (compteur d'usage : aucun effet sur le score
                               //  pendant l'essai)
  lastHintAt?: string;         // ISO 8601 timestamp du dernier indice obtenu
  createdAt: string;           // ISO 8601 timestamp
  updatedAt: string;           // ISO 8601 timestamp
}
```

Remplace les anciens champs `hintUsed` / `hintUsedAt` (booléen d'usage du PDF
d'indice), retirés avec l'ancien mécanisme.

**Example**:
```json
{
  "teamId": "t123e4567-e89b-12d3-a456-426614174002",
  "enigmaId": "e123e4567-e89b-12d3-a456-426614174000",
  "solved": true,
  "solvedAt": "2025-01-20T14:35:22Z",
  "attemptCount": 5,
  "lastAttemptAt": "2025-01-20T14:35:22Z",
  "firstAttemptAt": "2025-01-20T13:15:10Z",
  "hintsRequested": 2,
  "lastHintAt": "2025-01-20T14:02:10Z",
  "createdAt": "2025-01-20T13:15:10Z",
  "updatedAt": "2025-01-20T14:35:22Z"
}
```

**Access Patterns**:
- Get team progress: Query by `teamId`
- Get enigma leaderboard: Query on GSI by `enigmaId`, sort by `solvedAt`

---

### TeamParcoursAccess
**Table**: `rallye-hiver-backend-<édition>-team-parcours-access` (prod, par édition)
**Primary Key**: `teamId` (String)
**Sort Key**: `parcoursId` (String)

Cet enregistrement **ne donne pas** l'accès : l'accès est recalculé à chaque
lecture (voir « Parcours Unlocking »). Il sert à dater le déblocage et à porter
la réalisation de la tournée.

```typescript
interface TeamParcoursAccess {
  teamId: string;              // Team identifier (PK)
  parcoursId: string;          // Parcours identifier (SK)
  hasAccess: boolean;          // Toujours true quand l'enregistrement existe
  unlockedAt: string;          // ISO 8601 : déblocage constaté (ou, à défaut,
                               // première validation)
  unlockedBy: string[];        // Intrigues requises au moment du déblocage
  completed?: boolean;         // Tournée réalisée : l'équipe a saisi le bon
                               // mot de passe de fin de tournée
  completedAt?: string;        // ISO 8601 : première validation (conservée
                               // si l'équipe ressaisit le mot de passe)
  createdAt: string;           // ISO 8601 timestamp
}
```

**Example**:
```json
{
  "teamId": "t123e4567-e89b-12d3-a456-426614174002",
  "parcoursId": "p123e4567-e89b-12d3-a456-426614174001",
  "hasAccess": true,
  "unlockedAt": "2025-01-20T14:35:22Z",
  "unlockedBy": ["e123e4567-...", "e234e5678-...", "e345e6789-..."],
  "completed": true,
  "completedAt": "2025-01-21T16:02:40Z",
  "createdAt": "2025-01-20T14:35:22Z"
}
```

**Écritures** :
- `POST /progress/attempt`, quand une intrigue résolue ouvre une tournée :
  création avec `unlockedAt` / `unlockedBy`.
- `POST /parcours/{parcoursId}/attempt`, sur le bon mot de passe : une seule
  mise à jour (`completed: true`, `completedAt` si absent), qui crée
  l'enregistrement s'il manque (tournée libre, ou déblocage antérieur à son
  écriture).
- Plus aucune route ne remet `completed` à faux : les anciennes
  `POST/DELETE /parcours/{id}/complete` sont supprimées (2026-11-11). Les
  tournées déjà marquées réalisées le restent.

**Access Patterns**:
- Get access records for team: Query by `teamId`
- Check specific parcours record: GetItem with `teamId` + `parcoursId`

---

### HintRequest
**Table**: `rallye-hiver-backend-<édition>-hint-requests` (prod, par édition)
**Primary Key**: `requestId` (UUID)
**GSI**: `teamEnigmaKey-requestedAt-index` sur `teamEnigmaKey` + `requestedAt`

Une ligne par demande d'indice. C'est à la fois le journal que l'organisateur
relit et la source de vérité de ce qu'une équipe a déjà reçu : la liste des
indices déjà donnés est reconstruite depuis cette table, pas depuis la
progression.

```typescript
type HintRequestStatus = 'pending' | 'processing' | 'done' | 'failed';

interface HintRequest {
  requestId: string;           // UUID, clé primaire
  teamId: string;              // Équipe demandeuse
  enigmaId: string;            // Énigme concernée
  teamEnigmaKey: string;       // Composite "teamId#enigmaId", clé de la GSI
  status: HintRequestStatus;   // Voir ci-dessous
  requestedAt: string;         // ISO 8601
  requestedBy: string;         // userId de la personne qui a cliqué
  progressText: string;        // Texte libre écrit par l'équipe (20 à 3 000 car.)
  excludedHintIds?: string[];  // Indices déjà donnés au moment de la demande
  hintId?: string;             // Identifiant de l'indice choisi (status done)
  hintText?: string;           // Texte de l'indice tel qu'il a été livré
  justification?: string;      // Note interne du modèle, jamais montrée à l'équipe
  model?: string;              // Identifiant du modèle appelé
  inputTokens?: number;        // Jetons consommés, si connus
  outputTokens?: number;
  failureReason?: string;      // Renseignée quand status vaut failed
  processingStartedAt?: string;// Pose du verrou par le worker
  completedAt?: string;
  pointsCharged: number;       // 0 pendant l'essai (barème en sommeil)
}
```

**Cycle de vie du statut.** Il dépend du réglage `HINT_PROVIDER` :

| Mode | Naissance | Suite |
|---|---|---|
| `anthropic` | `done` directement | la lambda appelle l'API et conclut dans la même requête |
| `queue` | `pending` | le worker la prend (`pending` -> `processing`, écriture conditionnelle), puis `done` ou `failed` |

Le passage `pending` -> `processing` est une écriture conditionnelle : c'est ce
qui garantit qu'une demande n'est jamais traitée deux fois, même si deux workers
tournent par mégarde.

Seules les demandes `done` consomment un indice. Une demande `failed` n'a rien
livré : l'indice reste disponible et l'équipe peut redemander.

`hintText` est recopié plutôt que référencé : si l'organisateur réécrit un
indice en cours de rallye, le journal garde ce que l'équipe a réellement lu.

**Écriture** : en mode `anthropic`, une ligne n'est écrite qu'après un choix
d'indice abouti, et un appel en échec n'en laisse aucune. En mode `queue`, la
ligne est écrite dès la demande, avec le statut `pending` ; c'est le statut, et
non la présence de la ligne, qui dit si l'indice a été livré.

**Access Patterns** :
- Indices déjà obtenus par une équipe sur une énigme : Query GSI sur
  `teamEnigmaKey = "{teamId}#{enigmaId}"`, trié par `requestedAt`
- Demandes à traiter (worker) : Scan filtré sur `status = "pending"`. Pas d'index
  dédié : une poignée de lignes en attente à un instant donné ne le justifie pas
- Journal de l'administrateur : Scan complet, filtré et trié en mémoire
  (quelques centaines de lignes par édition)

**Example**:
```json
{
  "requestId": "9f1c1e0a-...",
  "teamId": "t123e4567-...",
  "enigmaId": "e123e4567-...",
  "teamEnigmaKey": "t123e4567-...#e123e4567-...",
  "requestedAt": "2026-01-20T14:02:10Z",
  "requestedBy": "u123e4567-...",
  "progressText": "On a relevé les sept horloges et tenté plusieurs additions...",
  "hintId": "h2",
  "hintText": "Relisez la lettre du propriétaire jusqu'au bout.",
  "status": "done",
  "model": "claude-fable-5-1",
  "inputTokens": 1840,
  "outputTokens": 62,
  "pointsCharged": 0
}
```

---

## Admin Audit Logs

### PasswordAttemptLog
**Table**: `rallye-hiver-backend-<édition>-password-attempts` (prod, par édition)
**Primary Key**: `attemptId` (UUID)
**GSIs**:
- `teamId-attemptedAt-index`: PK=`teamId`, SK=`attemptedAt`
- `enigmaId-attemptedAt-index`: PK=`enigmaId`, SK=`attemptedAt`
- `teamEnigma-index`: PK=`teamEnigmaKey`, SK=`attemptedAt`

```typescript
interface PasswordAttemptLog {
  attemptId: string;           // UUID, primary key
  teamId: string;              // Team identifier (indexed)
  enigmaId: string;            // Enigma identifier (indexed)
  teamEnigmaKey: string;       // Composite: "{teamId}#{enigmaId}" (indexed)
  password: string;            // Password that was attempted
  success: boolean;            // Whether password was correct
  nearMiss?: boolean;          // true : mauvaise tentative qui égalait un
                               // « presque bon » de l'intrigue (depuis le
                               // 2026-11-11). Absent sinon. success reste false :
                               // les statistiques la comptent comme un échec.
  attemptedAt: string;         // ISO 8601 timestamp (sort key for GSIs)
  attemptedBy?: string;        // User ID who made the attempt
  ipAddress?: string;          // IP address for security tracking
}
```

**Example**:
```json
{
  "attemptId": "a123e4567-e89b-12d3-a456-426614174003",
  "teamId": "t123e4567-e89b-12d3-a456-426614174002",
  "enigmaId": "e123e4567-e89b-12d3-a456-426614174000",
  "teamEnigmaKey": "t123e4567-e89b-12d3-a456-426614174002#e123e4567-e89b-12d3-a456-426614174000",
  "password": "PARIS1888",
  "success": false,
  "attemptedAt": "2025-01-20T13:15:10Z",
  "attemptedBy": "u123e4567-e89b-12d3-a456-426614174004",
  "ipAddress": "192.168.1.100"
}
```

**Access Patterns** (Admin only):
- All attempts by team: Query on `teamId-attemptedAt-index`
- All attempts for enigma: Query on `enigmaId-attemptedAt-index`
- Attempts for team+enigma: Query on `teamEnigma-index`

**Purpose**: Complete audit log of all password attempts for admin review and analytics

---

### ParcoursAttemptLog
**Table**: `rallye-hiver-backend-<édition>-parcours-attempts` (prod, par édition)
**Primary Key**: `attemptId` (UUID)
**GSIs**:
- `teamId-attemptedAt-index`: PK=`teamId`, SK=`attemptedAt`
- `parcoursId-attemptedAt-index`: PK=`parcoursId`, SK=`attemptedAt`

Une ligne par tentative de mot de passe de fin de tournée
(`POST /parcours/{parcoursId}/attempt`), juste ou fausse. Tentatives illimitées.

```typescript
interface ParcoursAttemptLog {
  attemptId: string;           // UUID, primary key
  teamId: string;              // Team identifier (indexed)
  parcoursId: string;          // Parcours identifier (indexed)
  password: string;            // Saisie brute
  success: boolean;            // Whether password was correct
  attemptedAt: string;         // ISO 8601 timestamp (sort key for GSIs)
  attemptedBy?: string;        // User ID who made the attempt
  ipAddress?: string;          // IP address for security tracking
}
```

**Pourquoi une table à part** : la table `PasswordAttemptLog` est lue en entier
(Scan) par le calcul de difficulté des intrigues, la chronologie des tentatives,
la liste des tentatives, les statistiques d'équipes et d'utilisateurs ; tous
supposent qu'une ligne porte une intrigue (`enigmaId`, `teamEnigmaKey`). Y
mêler les tournées aurait faussé ces chiffres ou demandé un filtre dans chacun.
Aucun écran d'administration ne lit encore cette table.

---

## Game Control

### GameStatus
**Table**: `rallye-hiver-backend-<édition>-game-status` (prod, par édition)
**Primary Key**: `gameId` (String) - Fixed value: `"rallye-2025"`

```typescript
interface GameStatus {
  gameId: string;              // Fixed ID: "rallye-2025" (PK)
  isStarted: boolean;          // Whether the game has been started by admin
  startedAt?: string;          // ISO 8601 timestamp when game was started
  startedBy?: string;          // Admin userId who started the game
  launchAt?: string;           // Depuis le 2026-11-11 : heure de lancement automatique ;
                               // absente = 2026-12-21T21:50:00+01:00 (constante backend)
  resetAt?: string;            // Dernier retour en avant-lancement (POST /admin/game/reset)
  resetBy?: string;            // Admin userId
  createdAt: string;           // ISO 8601 timestamp
  updatedAt: string;           // ISO 8601 timestamp
}
```

**Example**:
```json
{
  "gameId": "rallye-2025",
  "isStarted": false,
  "createdAt": "2025-12-01T10:00:00Z",
  "updatedAt": "2025-12-01T10:00:00Z"
}
```

**Example (after started)**:
```json
{
  "gameId": "rallye-2025",
  "isStarted": true,
  "startedAt": "2025-12-02T09:00:00Z",
  "startedBy": "u123e4567-e89b-12d3-a456-426614174000",
  "createdAt": "2025-12-01T10:00:00Z",
  "updatedAt": "2025-12-02T09:00:00Z"
}
```

**Access Patterns**:
- Get game status: GetItem with `gameId: "rallye-2025"`
- Start game: UpdateItem (`isStarted = true`, `startedAt`, `startedBy`)
- Retour en avant-lancement : UpdateItem (`isStarted = false`, `resetAt`, `resetBy`, `launchAt` facultatif ; REMOVE `startedAt`, `startedBy`)

**Purpose**: Global flag to control when the Rallye d'Hiver game becomes accessible to players.

**Phase du jeu** (depuis le 2026-11-11, `backend/src/utils/gamePhase.ts`) :
`lance` si `isStarted` est vrai **ou** si l'heure `launchAt` (ou la constante
`DATE_LANCEMENT_PAR_DEFAUT`, `2026-12-21T21:50:00+01:00`) est passée, sinon
`avant-lancement`. La date est une constante plutôt qu'un réglage : elle ne
change pas, se relit dans le code, et s'applique sans écriture en base ;
`launchAt` dans l'item n'est que la soupape pour la repousser (ou rejouer
l'avant-lancement sur test après la date). Une équipe `isBetaTeam` voit
toujours `lance`.

### WrongPasswordMessagesSettings (item de configuration)
**Table**: la même, `rallye-hiver-backend-<édition>-game-status`
**Primary Key**: `gameId` = `"settings#wrong-password-messages"` (valeur fixe)

La table ne sert qu'à des items uniques lus par clé : on y range aussi cette
configuration, sans changer le schéma de clé. Aucun code ne scanne la table ;
le statut du jeu reste lu par `GetItem` sur `"rallye-2025"` et ne voit jamais cet item.

```typescript
interface WrongPasswordMessagesSettings {
  gameId: 'settings#wrong-password-messages'; // PK
  messages: string[];   // 1 à 100 messages trimés, ≤ 300 caractères, sans doublon, ordre de l'orga
  updatedAt: string;    // ISO 8601
  updatedBy?: string;   // userId de l'admin
}
```

**Access Patterns**:
- Mot de passe faux (`POST /progress/attempt`) : GetItem par clé, sans cache (0,5 RCU par tentative fausse). Item absent ou liste vide → les 20 messages par défaut du code (`DEFAULT_WRONG_PASSWORD_MESSAGES`, `backend/src/utils/wrongPasswordMessages.ts`).
- Admin : GetItem (GET), PutItem (PUT), DeleteItem (DELETE = retour aux messages par défaut).

---

## Entity Relationships

```
User ──┬─── (1:1) Team (via teamId)
       │
       └─── (N:1) Team (via Team.members[])

Team ──┬─── (1:N) TeamEnigmaProgress
       │
       ├─── (1:N) TeamParcoursAccess
       │
       ├─── (1:N) PasswordAttemptLog
       │
       └─── (N:1) User (leader via leaderId)

Enigma ─┬─── (1:N) TeamEnigmaProgress
        │
        ├─── (1:N) PasswordAttemptLog
        │
        └─── (N:M) Parcours (via Parcours.requiredEnigmaIds)

Parcours ─── (1:N) TeamParcoursAccess
```

---

## Key Business Rules

### User-Team Relationship
- User can be in **at most one team** at a time
- User `teamId` must match Team `members` array
- User `role` is `leader` if `userId == Team.leaderId`, else `member`

### Team Payment
- Team must have `hasPaid: true` to submit password attempts
- Payment status set via Stripe webhook after successful checkout
- `paidAt` timestamp records when payment completed

### Enigma Progress
- When password attempt is submitted:
  1. Create entry in `PasswordAttemptLog` (always)
  2. Update/create entry in `TeamEnigmaProgress`:
     - Increment `attemptCount`
     - Update `lastAttemptAt`
     - Set `firstAttemptAt` if first attempt
     - If correct: Set `solved: true`, `solvedAt: timestamp`
  3. If correct, update Team:
     - Add `enigma.points` to `team.points`
     - Increment `team.solvedEnigmasCount`
     - Update `team.lastActivityAt`
  4. Check if any parcours should unlock

### Phase du jeu et intrigues préliminaires (depuis le 2026-11-11)
- **Avant le lancement** : seules les intrigues `isPreliminary` publiées sont
  visibles et jouables (équipe payée) ; aucune tournée, aucun PDF de tournée,
  pas de plateau de l'oie, pas d'indice.
- **Après le lancement** : les préliminaires disparaissent (404 / 403), les
  vraies intrigues et les tournées apparaissent.
- **Préliminaire résolue** : `TeamEnigmaProgress` et `PasswordAttemptLog` sont
  écrits comme d'habitude (journal, « Résolue » à l'écran), et
  `Team.themeUnlockedAt` est posé une fois. Rien d'autre : ni
  `solvedEnigmasCount`, ni `lastActivityAt`, ni déblocage de tournée.
- **Ne comptent nulle part** : `/teams/stats` (total, résolues, tentatives,
  classement), `totalSolved` de `/progress`, difficulté (et
  `/enigmas/by-difficulty`, vide avant le lancement), grille de progression,
  vue d'ensemble et chronologie admin, intrigues résolues et tentatives par
  équipe (`/admin/teams`, `/admin/teams/{id}`), progression d'équipe admin
  (`/admin/teams/{id}/progress`), tentatives par joueur (`/admin/users/all`),
  classement (`solvedEnigmasCount` jamais incrémenté).
- **Exception assumée, le journal** : les tentatives restent dans
  `PasswordAttemptLog` et s'affichent dans les journaux admin
  (`/admin/attempts`, par équipe, par intrigue), et `GET /admin/enigmas` garde
  les statistiques propres à chaque préliminaire, signalée par son badge. Ce
  sont des relevés, pas des scores.
- **Tournées** : une préliminaire ne peut pas figurer dans `requiredEnigmaIds`
  (400), et une intrigue requise par une tournée ne peut pas devenir
  préliminaire (400).
- **Thème officiel** (`themeOfficiel` de `GET /game/status`) : phase `lance`,
  ou `Team.themeUnlockedAt` posé.

### Parcours Unlocking
- Une tournée sans intrigue requise (`requiredEnigmaIds` vide ou absent) est
  ouverte à toutes les équipes.
- Sinon elle s'ouvre dès que l'équipe a résolu **au moins une** des intrigues
  requises **qui existent encore** (depuis le 2026-11-11 ; auparavant il les
  fallait toutes). Une intrigue supprimée depuis est ignorée : elle ne compte
  ni comme résolue ni comme requise. Si toutes les intrigues requises ont été
  supprimées, la tournée est ouverte, comme avec une liste vide. La mise à
  jour d'une tournée retire les intrigues supprimées de la liste sans erreur.
- `requiredEnigmasCount` n'intervient pas : c'est seulement le nombre
  d'intrigues cochées.
- `TeamParcoursAccess.unlockedBy` note les intrigues requises déjà résolues
  au moment où le déblocage est constaté.
- La règle est **recalculée à chaque lecture** depuis `TeamEnigmaProgress`
  (`backend/src/utils/parcoursAccess.ts`, `evaluateParcoursAccess`), lue en
  lecture cohérente. Changer la liste en cours de rallye s'applique aussitôt,
  dans un sens comme dans l'autre.
- Une tournée non publiée (`isActive: false`) n'est ni listée aux joueurs ni
  validable.
- Le titre d'une intrigue requise non publiée est montré aux joueurs comme
  « Intrigue à venir ».
- Quand une intrigue résolue ouvre une tournée, un `TeamParcoursAccess` est
  écrit pour dater le déblocage (`unlockedAt`, `unlockedBy`). Il ne donne pas
  l'accès.

### Parcours Completion
- Une tournée se valide par le mot de passe trouvé à sa fin
  (`POST /parcours/{parcoursId}/attempt`), sur une tournée publiée et ouverte
  pour l'équipe, et qui a un mot de passe (sinon 409).
- Bon mot de passe : `TeamParcoursAccess.completed = true`, `completedAt`
  (première validation), `team.lastActivityAt` mis à jour. Toute tentative est
  journalisée dans `ParcoursAttemptLog`.
- Les tournées ne rapportent **aucun point**. La réalisation n'est comptée que
  dans `GET /teams/stats` (`parcoursCompleted`).

### Password Matching
- Même règle pour les intrigues et les tournées
  (`backend/src/utils/password.ts`, `normalizePassword`) : casse, accents,
  ligatures (œ, æ), espaces et ponctuation ignorés ; seuls a-z et 0-9 comptent.
- **Tournées seulement** : un mot de passe de fin de tournée qui ne garde
  aucun caractère une fois normalisé compte comme absent (`hasUsablePassword` :
  `hasPassword: false`, validation refusée en 409). Les intrigues n'appliquent
  pas cette règle.

---

## Jeu de l'oie (édition 2027)

Trois tables dédiées, préfixées `oie-`, isolées du modèle commun : l'énigme est
un essai, et elle doit pouvoir disparaître sans laisser de trace ailleurs.
Aucun champ n'est ajouté à `Enigma`, `Team` ou `TeamEnigmaProgress`.

Le lien avec le reste du jeu tient en une ligne : arriver en case 63 écrit un
`TeamEnigmaProgress` `solved: true` sur l'énigme désignée par `enigmaId`, et
incrémente `solvedEnigmasCount` de l'équipe. Classement et statistiques la
comptent alors comme n'importe quelle autre énigme, sans modification.

### OieBoardConfig — table `${service}-oie-board`

Un seul enregistrement, `boardId = "default"` : le plateau est commun à toutes
les équipes.

```typescript
{
  boardId: "default",        // PK
  squares: OieSquare[],      // les 64 cases, 0 à 63
  rollsPerDay: number,       // quota par jour et par équipe (1 par défaut)
  enigmaId?: string,         // l'Enigma ordinaire que ce plateau résout
  updatedAt: string,         // ISO 8601
  updatedBy?: string         // userId de l'admin
}
```

```typescript
interface OieSquare {
  squareNumber: number,      // 0 à 63
  type: 'depart' | 'normale' | 'oie' | 'pont' | 'souffleur'
      | 'loge' | 'puits' | 'prison' | 'mort' | 'arrivee',
  question?: string,         // absente sur 0, 58, les oies et les ponts ; en 63, la question finale
  acceptedAnswers: string[], // comparées après normalisation
  hint?: string,             // seulement sur une case souffleur
  flavor?: string            // texte d'ambiance, facultatif
}
```

`type` n'est jamais lu dans une charge utile : il découle du numéro de la case,
et le serveur le recalcule à chaque écriture. Les 64 cases tiennent dans un seul
enregistrement, très loin de la limite de 400 Ko.

**Cases spéciales**, fixées par les règles et non par la configuration :
`oie` = 9, 18, 27, 36, 45, 54 · `pont` = 6 (vers 12), 23 (vers 30), 47 (vers 53) · `souffleur` = 14, 39, 50, 60 · `loge` = 19 ·
`puits` = 31 · `prison` = 52 · `mort` = 58.

**Case 63** : sa question est la question finale, dont la réponse (celle de
l'intrigue) emporte la partie. Un plateau sans question en 63 donne l'intrigue
à la seule arrivée, comme avant ; le script de seed et la page admin le
signalent.

### OieTeamState — table `${service}-oie-team-state`

Un enregistrement par équipe, créé à la volée à la première ouverture du plateau.

```typescript
{
  teamId: string,               // PK
  position: number,             // 0 à 63
  questionPending: boolean,     // une question attend une réponse
  inPuits: boolean,             // purge la peine de la 31, libérable par une autre équipe
  inPrison: boolean,            // purge la peine de la 52, libérable par une autre équipe
  bonusRolls: number,           // lancers dus par les oies, hors quota (absent = 0)
  nextRollAllowedDay: string,   // "YYYY-MM-DD", Europe/Paris
  rollsUsedToday: number,
  rollsDay: string,             // jour auquel se rapporte le compteur ci-dessus
  totalRolls: number,
  wrongAnswers: number,
  hintedSquares: number[],      // cases dont l'indice du souffleur a été demandé
  overshootCount: number,       // fois où l'équipe a raté la 63 pile
  finishedAt?: string,          // ISO 8601, posé à la bonne réponse finale
  finishRank?: number,          // 1 pour la première équipe arrivée
  createdAt: string,
  updatedAt: string,
  version: number               // incrémenté à chaque écriture
}
```

`version` porte la concurrence. Deux membres d'une même équipe peuvent cliquer
« Lancer les dés » au même instant ; chaque écriture est conditionnée à la
version lue, si bien qu'un seul lancer est compté et que le second reçoit un
409. Sans cette condition, l'équipe avancerait deux fois pour un seul quota.

**Passer un tour** est modélisé par `nextRollAllowedDay` plutôt que par un
compteur de tours : tomber sur la loge le jour D le porte à D+2, la prison à
D+3, le puits à D+4. Libérer une équipe (puits ou prison) le ramène au jour
courant.

**Migration** : aucune. Un état stocké sans `bonusRolls` vaut 0. Une équipe
restée `inPuits` sous l'ancienne règle (sans échéance) a un
`nextRollAllowedDay` déjà passé : elle peut relancer dès le déploiement, et son
prochain lancer remet `inPuits` à faux.

**Le quota du jour** n'est pas remis à zéro par une tâche planifiée : quand
`rollsDay` n'est plus le jour courant, `rollsUsedToday` est considéré comme nul.
Rien ne tourne la nuit, et changer `rollsPerDay` prend effet immédiatement.

### OieEvent — table `${service}-oie-events`

Le journal du plateau : tout ce qui s'y passe, pour le fil d'événements et pour
l'analyse d'après course.

```typescript
{
  boardId: "default",        // PK, une seule partition
  eventKey: string,          // SK, `${occurredAt}#${eventId}`
  eventId: string,           // UUID v4
  type: 'lancer' | 'deplacement' | 'reponse_juste' | 'reponse_fausse'
      | 'case_speciale' | 'liberation' | 'souffleur' | 'arrivee'
      | 'reinitialisation',
  teamId: string,
  teamName: string,
  userId?: string,           // qui a cliqué
  occurredAt: string,        // ISO 8601
  message: string,           // phrase française prête à afficher
  detail?: object            // dés, positions, effet : jamais affiché tel quel
}
```

**GSI** `teamId-occurredAt-index` : PK=`teamId`, SK=`occurredAt`, pour relire
l'histoire d'une équipe.

Les lignes d'un même lancer sont décalées d'une milliseconde chacune : sans
cela elles partageraient l'horodatage, la clé de tri les départagerait par
identifiant, et le fil raconterait l'histoire dans le désordre.

`detail` ne quitte jamais le serveur : le fil envoyé aux joueurs ne porte que
`message`.

Case occupée (depuis le 2026-11-11) : chaque recul de la chaîne est une ligne
à part, `type` `deplacement` (ou `liberation` pour une équipe tirée du puits ou
de la prison), `teamId` celui de l'équipe qui recule, dans l'ordre de la
chaîne, avec :

```typescript
detail: {
  kind: 'recul',
  dislodgedBy: string,   // équipe qui a lancé et déclenché la chaîne
  pushedBy: string[],    // équipe(s) arrivée(s) sur la case : le lanceur au rang 1
  from: number,          // case quittée
  to: number,            // from - 1, jamais sous 0 : la case où elle recule
  rang: number,          // 1 pour les occupants de la case d'arrivée, 2 ensuite...
  position: number       // depuis le 2026-11-29 : case où elle finit, = to sauf
                         // pont (case d'en face) ou répétition (0)
}
```

Depuis le 2026-11-29, l'équipe qui recule subit l'effet de la case `to`, comme
après un lancer. Chaque effet subi (loge, puits, prison, répétition, oie, pont ;
pas le souffleur) est une ligne `case_speciale` qui suit aussitôt la ligne du
recul, `teamId` celui de l'équipe reculée, avec :

```typescript
detail: {
  effect: OieMoveEffect, // même forme que dans les effets d'un lancer
  dislodgedBy: string,   // équipe qui a lancé et déclenché la chaîne
  rang: number           // rang du recul dans la chaîne
}
```

Ces lignes se distinguent de celles d'un lancer par la présence de
`detail.dislodgedBy`. Après un pont, la ligne de recul suivante (rang + 1) part
de la case d'en face.

### Ce que le serveur ne dit jamais

- les réponses acceptées, sur aucune case ;
- la question d'une autre case que celle où se tient l'équipe (sinon une équipe
  préparerait tout le plateau en regardant où sont les autres) ;
- l'indice d'une case du souffleur tant qu'il n'a pas été demandé ;
- les questions, réponses et tentatives des autres équipes.

---

## DynamoDB Table Specifications

### Table Configuration
- **Billing Mode**: On-demand (pay-per-request)
- **Encryption**: At rest using AWS managed keys
- **Backup**: Point-in-time recovery enabled
- **TTL**: Not used (data retained indefinitely)

### Global Secondary Indexes (GSIs)

**Users Table**:
- `cognitoSub-index`: PK=`cognitoSub` (for login lookup)

**Enigmas Table**:
- `enigmaNumber-index`: PK=`enigmaNumber` (for ordered retrieval)

**Parcours Table**:
- `parcoursNumber-index`: PK=`parcoursNumber` (for ordered retrieval)

**TeamEnigmaProgress Table**:
- `enigmaId-solvedAt-index`: PK=`enigmaId`, SK=`solvedAt` (for leaderboards)

**PasswordAttemptLog Table**:
- `teamId-attemptedAt-index`: PK=`teamId`, SK=`attemptedAt`
- `enigmaId-attemptedAt-index`: PK=`enigmaId`, SK=`attemptedAt`
- `teamEnigma-index`: PK=`teamEnigmaKey`, SK=`attemptedAt`

**ParcoursAttemptLog Table**:
- `teamId-attemptedAt-index`: PK=`teamId`, SK=`attemptedAt`
- `parcoursId-attemptedAt-index`: PK=`parcoursId`, SK=`attemptedAt`

**Teams Table** (optional for leaderboard):
- `points-index`: PK=`points`, SK=`teamName` (for global ranking)

**GameStatus Table**:
- No GSIs (single record access by gameId)

**Oie tables** (édition 2027) :
- `oie-board` : PK=`boardId`, pas de GSI (un seul enregistrement)
- `oie-team-state` : PK=`teamId`, pas de GSI
- `oie-events` : PK=`boardId`, SK=`eventKey` ; GSI `teamId-occurredAt-index`

---

## Data Consistency Notes

1. **Dual Writes**: Password attempts write to 2 tables (PasswordAttemptLog + TeamEnigmaProgress)
2. **Transactions**: Use DynamoDB transactions when:
   - Updating team points + enigma progress + parcours access
   - Critical operations requiring atomicity
3. **Eventual Consistency**: GSI queries are eventually consistent
4. **Idempotency**: Password attempt submission should be idempotent (check if already solved)

---

## Frontend Type Compatibility

Frontend TypeScript types should match these models. When API returns data, it follows these schemas exactly (except `correctPassword` which is never exposed).

See `API_CONTRACT.md` for endpoint response formats.
