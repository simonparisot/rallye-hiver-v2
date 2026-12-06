# API Contract

**Last updated by**: backend agent
**Last updated**: 2026-12-06
**Base URL**: `https://rpg0alko8b.execute-api.eu-west-1.amazonaws.com/prod`

---

## Overview

This document is the **single source of truth** for all API endpoints in the Rallye d'Hiver application. Both frontend and backend agents must follow these contracts exactly.

### Authentication

All endpoints (except signup, login, refresh, and webhook) require JWT Bearer token:
```
Authorization: Bearer <accessToken>
```

Tokens are obtained from login and expire after 24 hours. Refresh tokens valid for 90 days.

### Response Format

**Success responses** wrap data in an object:
```json
{
  "message": "Success message",
  "data": { ... }
}
```

**Error responses** follow this format:
```json
{
  "error": "Error message description"
}
```

### Status Codes
- `200` - Success
- `400` - Bad Request (validation error)
- `401` - Unauthorized (missing/invalid token)
- `403` - Forbidden (insufficient permissions)
- `404` - Not Found
- `409` - Conflict
- `500` - Internal Server Error

---

## Game Status Endpoints

### GET /game/status

**Status**: ✅ Implemented (2025-12-02, updated 2026-11-11)
**Purpose**: Phase du jeu et thème débloqué pour l'appelant
**Authentication**: Aucune (route publique) ; le jeton `Authorization: Bearer <accessToken>` est facultatif et vérifié dans la lambda

**Response** (200):
```json
{
  "isStarted": boolean,          // = phase === "lance" (compatibilité)
  "startedAt": "ISO 8601 | null",// lancement à la main par l'orga, sinon null
  "phase": "avant-lancement" | "lance",
  "launchAt": "ISO 8601",        // heure du lancement officiel
  "themeOfficiel": boolean       // thème officiel débloqué pour l'appelant
}
```

**Règles** (backend/src/utils/gamePhase.ts, seule source de vérité) :
- `phase` vaut `lance` si l'orga a lancé le jeu (`isStarted` dans l'item de statut) **ou** si l'heure `launchAt` est passée. `launchAt` vaut par défaut `2026-12-21T21:50:00+01:00` (constante `DATE_LANCEMENT_PAR_DEFAUT`) ; l'item peut la remplacer (voir `POST /admin/game/reset`).
- Une équipe bêta (`isBetaTeam`) voit toujours `phase: "lance"` (accès anticipé, équipe des tests automatiques).
- `themeOfficiel` vaut `true` si `phase` est `lance`, ou si l'équipe de l'appelant a résolu une intrigue préliminaire (`Team.themeUnlockedAt`), qu'elle soit payée ou non. Visiteur ou jeton invalide : `phase === "lance"`.
- Après le lancement, la réponse est la même pour tous (l'équipe n'est pas lue).

---

## Authentication Endpoints

### POST /auth/signup

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Create new user account
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required, valid email)",
  "password": "string (required, min 8 chars, 1 uppercase, 1 lowercase, 1 number)",
  "displayName": "string (required)"
}
```

**Response** (200):
```json
{
  "message": "User created successfully",
  "user": {
    "userId": "uuid",
    "email": "string",
    "displayName": "string"
  }
}
```

**Errors**:
- `400`: Missing or invalid fields
- `409`: User already exists

### POST /auth/login

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Authenticate user and receive tokens
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)",
  "password": "string (required)"
}
```

**Response** (200):
```json
{
  "accessToken": "string (JWT)",
  "refreshToken": "string (JWT)",
  "idToken": "string (JWT)",
  "user": {
    "userId": "uuid",
    "email": "string",
    "displayName": "string",
    "teamId": "string | null",
    "role": "'leader' | 'member' | null"
  }
}
```

**Errors**:
- `400`: Missing email or password
- `401`: Invalid credentials
- `404`: User not found

**Notes**:
- Store all three tokens in localStorage
- accessToken expires in 1 hour
- refreshToken expires in 30 days

### GET /auth/me

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get current user information
**Authentication**: Required

**Response** (200):
```json
{
  "userId": "uuid",
  "email": "string",
  "displayName": "string",
  "teamId": "string | null",
  "role": "'leader' | 'member' | null"
}
```

`teamId` et `role` valent `null` quand le compte porte le `teamId` d'une
équipe d'une édition passée, absente de la table de l'édition (2026-12-06,
DATA_MODELS.md « Nommage des tables »). Même règle pour `user` dans la
réponse de `POST /auth/login`.

**Errors**:
- `401`: Unauthorized (invalid token)
- `404`: User not found

### POST /auth/forgot-password

**Status**: ✅ Implemented (2025-11-23)
**Purpose**: Initiate password reset flow
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)"
}
```

**Response** (200):
```json
{
  "message": "Password reset code sent to your email"
}
```

**Errors**:
- `400`: Missing email or invalid email format
- `429`: Too many requests (rate limited)

**Notes**:
- Sends a 6-digit verification code to user's email
- Code expires after 24 hours
- For security, always returns success even if email doesn't exist
- User will receive email from AWS Cognito with reset code

### POST /auth/reset-password

**Status**: ✅ Implemented (2025-11-23)
**Purpose**: Complete password reset with verification code
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)",
  "code": "string (required, 6-digit verification code)",
  "newPassword": "string (required, min 8 chars, 1 uppercase, 1 lowercase, 1 number)"
}
```

**Response** (200):
```json
{
  "message": "Password reset successful. You can now login with your new password"
}
```

**Errors**:
- `400`: Missing required fields
- `400`: Invalid verification code (CodeMismatchException)
- `400`: Verification code expired (ExpiredCodeException)
- `400`: Password doesn't meet requirements (InvalidPasswordException)
- `404`: User not found
- `429`: Too many attempts (rate limited)

**Password Requirements**:

---

### POST /auth/refresh

**Status**: ✅ Implemented (2025-12-23)
**Purpose**: Refresh access token using refresh token
**Authentication**: None required

**Request**:
```json
{
  "refreshToken": "string (required)"
}
```

**Response** (200):
```json
{
  "accessToken": "string (JWT access token)",
  "idToken": "string (JWT ID token)",
  "expiresIn": number (seconds until expiration, typically 86400 for 24 hours)
}
```

**Errors**:
- `400`: Missing refresh token
- `401`: Invalid or expired refresh token
- `500`: Failed to refresh token

**Notes**:
- Use this endpoint when the access token expires (after 24 hours)
- The refresh token is valid for 90 days
- Frontend should automatically refresh tokens before expiration
- Store refresh token securely (httpOnly cookie recommended)

**Password Requirements**:
- Minimum 8 characters
- At least 1 uppercase letter
- At least 1 lowercase letter
- At least 1 number

---

## Team Endpoints

### POST /teams

**Status**: ✅ Implemented (2025-11-15, updated 2025-12-02)
**Purpose**: Create a new team
**Authentication**: Required

**Request**:
```json
{
  "teamName": "string (required)"
}
```

**Response** (200):
```json
{
  "message": "Team created successfully",
  "team": {
    "teamId": "uuid",
    "teamName": "string",
    "leaderId": "uuid",
    "members": [],
    "hasPaid": false
  }
}
```

**Errors**:
- `400`: Missing team name
- `409`: User already in a team
- `409`: A team with this name already exists (as of 2025-12-02)

**Notes**:
- Creator becomes team leader automatically
- User's teamId and role are updated to leader
- **As of 2025-12-02**: Team names must be unique across the application
- Team names are compared case-sensitively after trimming whitespace

### GET /teams

**Status**: ✅ Implemented (2025-11-15, updated 2025-12-12)
**Purpose**: List all teams for browsing
**Authentication**: Required
**Query Parameters**:
- `limit` (number, optional, default: 200): Maximum teams to return
- `nextToken` (string, optional): Pagination token for next page

**Response** (200):
```json
{
  "teams": [
    {
      "teamId": "uuid",
      "teamName": "string",
      "memberCount": number,
      "hasPaid": boolean
    }
  ],
  "nextToken": "string (optional, if more results available)"
}
```

**Notes**:
- Returns lightweight team list for browsing
- Does not include full member details
- **As of 2025-12-12**: Default limit increased from 50 to 200
- Supports pagination via `nextToken` if more than 200 teams exist

### GET /teams/{teamId}

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Get detailed team information
**Authentication**: Required

**Response** (200):
```json
{
  "teamId": "uuid",
  "teamName": "string",
  "leaderId": "uuid",
  "members": [
    {
      "userId": "uuid",
      "displayName": "string"
    }
  ],
  "hasPaid": boolean,
  "pendingRequests": [
    {
      "userId": "uuid",
      "displayName": "string"
    }
  ]
}
```

**Errors**:
- `404`: Team not found

**Notes**:
- `pendingRequests` only returned to team leader

### GET /teams/stats

**Status**: ✅ Implemented (documenté le 2026-09-12, à l'occasion de la pénalité d'indices)
**Purpose**: Statistiques de l'équipe de l'utilisateur connecté
**Authentication**: Required

**Response** (200):
```json
{
  "teamName": "string",
  "memberCount": number,
  "enigmasSolved": number,
  "totalEnigmas": number,
  "parcoursCompleted": number,
  "totalParcours": number,
  "totalPoints": number,
  "hintsRequestedCount": number,
  "passwordAttemptsCount": number,
  "attemptsRanking": number,
  "attemptsRankingMessage": "string"
}
```

**Notes**:
- `totalPoints` : somme des points des énigmes résolues. **Les indices n'en
  retirent rien pendant l'essai** : le commanditaire veut d'abord juger le
  mécanisme de choix, et facturer des points brouillerait cette question
- `hintsRequestedCount` : nombre total d'indices obtenus. C'est une mesure
  d'usage, sans effet sur le score

**Errors**:
- `403`: L'utilisateur n'appartient à aucune équipe
- `404`: Team not found

### POST /teams/{teamId}/join

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Request to join a team
**Authentication**: Required

**Response** (200):
```json
{
  "message": "Join request sent successfully"
}
```

**Errors**:
- `400`: User already in a team
- `404`: Team not found

### POST /teams/{teamId}/approve/{userId}

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Approve pending join request (leader only)
**Authentication**: Required (must be team leader)

**Response** (200):
```json
{
  "message": "User approved successfully"
}
```

**Errors**:
- `403`: Not team leader
- `404`: Team or user not found

**Notes**:
- Removes user from pendingRequests
- Adds user to team members
- Updates user's teamId and role

### POST /teams/{teamId}/reject/{userId}

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Reject pending join request (leader only)
**Authentication**: Required (must be team leader)

**Response** (200):
```json
{
  "message": "User rejected successfully"
}
```

**Errors**:
- `403`: Not team leader
- `404`: Team or user not found

### DELETE /teams/{teamId}/members/{userId}

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Remove member from team (leader only)
**Authentication**: Required (must be team leader)

**Response** (200):
```json
{
  "message": "Member removed successfully"
}
```

**Errors**:
- `403`: Not team leader or trying to remove self
- `404`: Team or user not found

**Notes**:
- Cannot remove team leader
- User's teamId and role are cleared

---

## Payment Endpoints

### POST /payments/create-checkout

**Status**: ✅ Implemented (2025-11-15, updated 2025-11-24)
**Purpose**: Create Stripe checkout session
**Authentication**: Required (must be team member)

**Request**:
```json
{
  "teamId": "uuid (required)"
}
```

**Response** (200):
```json
{
  "checkoutUrl": "string (Stripe checkout URL)"
}
```

**Errors**:
- `400`: Missing teamId
- `403`: Not a team member
- `404`: Team not found

**Notes**:
- **As of 2025-11-24**: Any team member can initiate payment (not just leader)
- Frontend should redirect to checkoutUrl
- Success URL: `{FRONTEND_URL}?payment=success`
- Cancel URL: `{FRONTEND_URL}?payment=cancelled`

### POST /payments/webhook

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Handle Stripe webhook events
**Authentication**: None (Stripe signature verification)

**Response** (200):
```json
{
  "received": true
}
```

**Errors**:
- `400`: Invalid signature or payload

**Supported Events**:
- `checkout.session.completed` - Marks team as paid

**Notes**:
- Called by Stripe, not frontend
- Updates team's `hasPaid` status
- Verified using `STRIPE_WEBHOOK_SECRET`

---

## Content Access Endpoints

### GET /content/check-access

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Check if user has access to premium content
**Authentication**: Required

**Response** (200):
```json
{
  "hasAccess": boolean,
  "reason": "string (optional, when hasAccess=false)"
}
```

**Possible Reasons**:
- `"No team"` - User not in a team
- `"Team hasn't paid"` - Team hasn't completed payment

**Notes**:
- Used before showing game content UI
- hasAccess=true means user can access enigmas

### GET /content/enigma

**Status**: ✅ Implemented (2025-11-15)
**Purpose**: Get enigma content (paid teams only)
**Authentication**: Required

**Response** (200):
```json
{
  "enigmaData": {
    "title": "string",
    "description": "string",
    "enigmas": [
      {
        "id": number,
        "title": "string",
        "content": "string",
        "hint": "string"
      }
    ]
  }
}
```

**Errors**:
- `403`: Access denied (no team or team hasn't paid)

---

## User Endpoints

### GET /users/pending-requests

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get list of teams where user has pending join requests
**Authentication**: Required

**Response** (200):
```json
{
  "pendingRequests": [
    {
      "teamId": "uuid",
      "teamName": "string"
    }
  ]
}
```

**Notes**:
- Returns empty array if no pending requests

---

## Game Endpoints

### Enigma Endpoints

#### GET /enigmas

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: List all enigmas
**Authentication**: Required

**Response** (200):
```json
{
  "enigmas": [
    {
      "enigmaId": "uuid",
      "enigmaNumber": number,
      "title": "string",
      "description": "string",
      "pdfUrl": "string (S3 URL)",
      "points": number,
      "hintsCount": number,
      "difficulty": "'easy' | 'medium' | 'hard'",
      "isActive": boolean,
      "createdAt": "ISO 8601 timestamp",
      "updatedAt": "ISO 8601 timestamp"
    }
  ],
  "count": number
}
```

**Notes**:
- `correctPassword`, `solution`, `hints`, `hintsAvailableFrom` et `nearMisses`
  ne sont JAMAIS exposés aux clients (la date d'ouverture des indices n'est pas
  annoncée aux équipes ; `nearMisses` depuis le 2026-11-11)
- `hintsCount` : nombre d'indices pré-écrits existants. Le joueur en a besoin pour
  savoir s'il peut demander un indice ; le texte des indices reste côté serveur
- `hintsEnabled` peut figurer dans la réponse (réglage brut de l'orga) ; le
  frontend joueur ne s'en sert pas et lit `hintsAvailable` sur `GET /hints/{enigmaId}`
- Ne renvoie que les intrigues publiées (`isActive !== false`) depuis le
  2026-11-11. Les intrigues non publiées ne sont visibles que par
  `GET /admin/enigmas`
- **Phase du jeu (depuis le 2026-11-11)** : avant le lancement, seules les
  intrigues préliminaires publiées (`isPreliminary: true`) sont rendues ; après,
  seules les vraies intrigues. `GET /enigmas/{id}` répond 404 pour une intrigue
  fermée dans la phase de l'appelant. Les préliminaires ont `hintsCount: 0`. La
  réponse porte aussi `phase`. Voir `GET /game/status`

#### GET /enigmas/{enigmaId}

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get detailed enigma information
**Authentication**: Required

**Response** (200):
```json
{
  "enigma": {
    "enigmaId": "uuid",
    "enigmaNumber": number,
    "title": "string",
    "description": "string",
    "pdfUrl": "string",
    "points": number,
    "hintsCount": number,
    "difficulty": "'easy' | 'medium' | 'hard'",
    "isActive": boolean,
    "createdAt": "ISO 8601 timestamp",
    "updatedAt": "ISO 8601 timestamp"
  }
}
```

**Notes**:
- `correctPassword`, `solution`, `hints`, `hintsAvailableFrom` et `nearMisses`
  ne sont JAMAIS exposés aux clients

**Errors**:
- `404`: Enigma not found, ou intrigue non publiée (`isActive === false`) depuis
  le 2026-11-11

#### GET /enigmas/by-difficulty

**Status**: ✅ Implemented (2024-12-24, updated algorithm 2024-12-24)
**Purpose**: Get all enigmas sorted by calculated difficulty score (easiest first)
**Authentication**: Required
**Caching**: 24-hour aggressive cache - recalculation happens ~once per day on average

**Response** (200):
```json
{
  "enigmas": [
    {
      "enigmaId": "uuid",
      "enigmaNumber": number,
      "title": "string",
      "difficulty": number | null,  // 0-10 scale, null if not calculable
      "lastCalculated": "ISO 8601 timestamp"
    }
  ],
  "fromCache": boolean,
  "calculatedAt": "ISO 8601 timestamp"
}
```

**Difficulty Calculation** (updated 2024-12-24):
- Score from 0-10 based on team behavior
- Factors: attempt intensity, failure rate among active teams, resolution time from first attempt
- `null` if no attempts yet (not calculable)
- Sorted easiest first, nulls at end

**Avant le lancement (depuis le 2026-11-11)** : pour un joueur en phase
`avant-lancement` (voir `GET /game/status`), la réponse est
`{ "enigmas": [], "fromCache": false, "calculatedAt": null, "phase": "avant-lancement" }`,
rendue avant toute lecture du cache, qui porte les titres des vraies
intrigues. Les préliminaires n'entrent jamais dans le calcul.

**Frontend Implementation Notes**:
- Display difficulty as visual indicator (e.g., star rating, color gradient)
- Cache response client-side for at least 1 hour
- Show `lastCalculated` timestamp to users
- Handle `null` difficulty gracefully (e.g., "Not yet rated")

#### POST /enigmas (Admin Only)

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: Create new enigma
**Authentication**: Required (admin only)

Même handler que `POST /admin/enigmas`, la route qu'utilise le panneau d'administration.

**Request**:
```json
{
  "enigmaNumber": number,
  "title": "string",
  "description": "string",
  "pdfUrl": "string (S3 URL)",
  "correctPassword": "string",
  "points": number,
  "difficulty": "'easy' | 'medium' | 'hard'",
  "nearMisses": [
    { "password": "string", "message": "string" }
  ],
  "isActive": boolean
}
```

**Response** (200):
```json
{
  "message": "Enigma created successfully",
  "enigma": { ... }
}
```

**Notes**:
- **Depuis le 2026-11-11** : `nearMisses`, « presques bons » mots de passe.
  Liste sans limite de nombre de `{ password, message }`. Une équipe qui saisit
  l'un d'eux ne résout pas l'intrigue mais reçoit `message` (voir
  `POST /progress/attempt`). Validation, sinon `400` :
  - `password` et `message` non vides une fois rognés (ils sont enregistrés rognés) ;
  - `password` : 100 caractères au plus, au moins une lettre ou un chiffre ;
    `message` : 500 caractères au plus ;
  - aucun `password` ne peut égaler le vrai mot de passe une fois normalisé
    (casse, accents, espaces et ponctuation ignorés, comme à la saisie) ;
  - deux `password` de même forme normalisée sont refusés (pas de fusion) ;
  - `null` vaut liste vide.
- `nearMisses` absent : liste vide.

#### PUT /enigmas/{enigmaId} (Admin Only)

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: Update enigma
**Authentication**: Required (admin only)

**Request** (all fields optional):
```json
{
  "title": "string",
  "description": "string",
  "pdfUrl": "string",
  "correctPassword": "string",
  "points": number,
  "difficulty": "'easy' | 'medium' | 'hard'",
  "nearMisses": [
    { "password": "string", "message": "string" }
  ],
  "isActive": boolean,
  "enigmaNumber": number
}
```

**Notes**:
- **Depuis le 2026-11-11** : `nearMisses`, « presques bons » mots de passe.
  Liste sans limite de nombre de `{ password, message }`. Une équipe qui saisit
  l'un d'eux ne résout pas l'intrigue mais reçoit `message` (voir
  `POST /progress/attempt`). Validation, sinon `400` :
  - `password` et `message` non vides une fois rognés (ils sont enregistrés rognés) ;
  - `password` : 100 caractères au plus, au moins une lettre ou un chiffre ;
    `message` : 500 caractères au plus ;
  - aucun `password` ne peut égaler le vrai mot de passe une fois normalisé
    (casse, accents, espaces et ponctuation ignorés, comme à la saisie) ;
  - deux `password` de même forme normalisée sont refusés (pas de fusion) ;
  - `null` vaut liste vide.
- `nearMisses` envoyé : remplace toute la liste. Absent : la liste existante est
  conservée (une mise à jour partielle comme `{ "hintsEnabled": true }` ne l'efface pas).
  Changer `correctPassword` pour la forme normalisée d'un presque bon existant est refusé (`400`).
- **As of 2025-11-29**: Added `enigmaNumber` field support for drag-and-drop reordering
- **As of 2025-11-29**: Fixed CORS configuration to support preflight OPTIONS requests

---

### Parcours Endpoints

#### GET /parcours

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: List all parcours (tournées), as seen by any player
**Authentication**: Required

**Response** (200):
```json
{
  "parcours": [
    {
      "parcoursId": "uuid",
      "parcoursNumber": number,
      "title": "string",
      "description": "string",
      "requiredEnigmaIds": ["uuid", ...],
      "requiredEnigmasCount": number,
      "hasPassword": boolean,
      "isActive": boolean,
      "createdAt": "ISO 8601 timestamp",
      "updatedAt": "ISO 8601 timestamp"
    }
  ],
  "count": number
}
```

**Notes**:
- `pdfUrl` is never returned here: the PDF address is enough to open it. Only `GET /progress/parcours` returns it, and only for parcours unlocked for the team.
- `correctPassword` is never returned to players. `hasPassword` tells whether the end-of-parcours password has been set (a parcours without one cannot be validated yet).
- API Gateway caches this response for 5 minutes.

#### GET /parcours/{parcoursId}

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: Get one parcours (metadata only)
**Authentication**: Required

**Response** (200):
```json
{
  "parcours": {
    "parcoursId": "uuid",
    "parcoursNumber": number,
    "title": "string",
    "description": "string",
    "requiredEnigmaIds": ["uuid", ...],
    "requiredEnigmasCount": number,
    "hasPassword": boolean,
    "isActive": boolean,
    "createdAt": "ISO 8601 timestamp",
    "updatedAt": "ISO 8601 timestamp"
  }
}
```

**Notes**:
- Same fields as `GET /parcours`: no `pdfUrl`, no `correctPassword`, `hasPassword` instead.

**Errors**:
- `404`: Parcours not found, or not published (`isActive: false`)

#### GET /parcours/{parcoursId}/access

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: Check whether the user's team has unlocked a parcours
**Authentication**: Required

**Response** (200) - Unlocked:
```json
{
  "hasAccess": true,
  "unlockedAt": "ISO 8601 timestamp | null",
  "unlockedBy": ["enigmaId", ...],
  "requiredEnigmas": [
    { "enigmaId": "uuid", "enigmaNumber": number, "title": "string", "solved": true }
  ]
}
```

**Response** (200) - Locked:
```json
{
  "hasAccess": false,
  "unlockedAt": null,
  "unlockedBy": [],
  "requiredEnigmas": [
    { "enigmaId": "uuid", "enigmaNumber": number, "title": "string", "solved": boolean }
  ],
  "reason": "Required enigmas not solved"
}
```

**Response** (200) - Not in a team:
```json
{
  "hasAccess": false,
  "reason": "User is not in a team"
}
```

**Errors**:
- `400`: Missing parcoursId parameter
- `401`: Unauthorized
- `404`: Parcours not found, or not published (`isActive: false`)

**Notes**:
- Access is recomputed on every read from the team's progress: a parcours is unlocked when the team has solved **at least one** of the required enigmas that still exist (since 2026-11-11). An empty `requiredEnigmaIds`, or a list whose enigmas have all been deleted, means the parcours is open to every team. `requiredEnigmasCount` plays no part in the rule. See DATA_MODELS.md, "Parcours Unlocking".
- `requiredEnigmas` is sorted by `enigmaNumber`. The title of a required enigma that is not published yet is replaced by `"Intrigue à venir"`.
- `unlockedAt` / `unlockedBy` come from the TeamParcoursAccess record, when one exists (written when an enigma attempt unlocks the parcours). They only date the unlock; they do not grant it.

#### POST /parcours/{parcoursId}/attempt

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Validate a parcours with the password the team finds at its end (replaces `POST/DELETE /parcours/{parcoursId}/complete`)
**Authentication**: Required (team member)

**Request**:
```json
{
  "password": "string"
}
```

**Response** (200) - Correct password:
```json
{
  "success": true,
  "message": "Bravo ! Mot de passe validé.",
  "alreadyCompleted": false
}
```
`alreadyCompleted` is `true` when the team had already validated this parcours; nothing is rewritten then (the first `completedAt` is kept).

**Response** (200) - Wrong password:
```json
{
  "success": false,
  "message": "string"
}
```
A wrong password is a 200, as for `POST /progress/attempt`, and `message` is drawn from the same editable list of wrong-password messages (`/admin/settings/wrong-password-messages`).

**Errors**:
- `400`: Missing parcoursId, or missing/empty `password`
- `400`: `Corps invalide` (body is `null`, not valid JSON, or not an object)
- `401`: Unauthorized
- `403`: `User must be in a team`
- `403`: `Parcours locked` (the parcours is not published, or not unlocked for the team)
- `404`: Parcours not found
- `409`: `Ce mot de passe n'est pas encore disponible.` The parcours has no password yet (`hasPassword: false`), it cannot be validated

**Notes**:
- Password matching is the same as for enigmas (`backend/src/utils/password.ts`): case, accents, ligatures (œ, æ), whitespace and punctuation are ignored.
- Unlimited attempts. Every attempt (right or wrong) is logged in the `ParcoursAttempts` table, separate from the enigma `PasswordAttempts` table so that enigma statistics (difficulty, timeline, attempts per enigma) are unaffected. Every attempt also updates the team's `lastActivityAt`.
- A correct password sets `completed: true` and `completedAt` on the team's TeamParcoursAccess record, creating it if missing.
- Messages are neutral (no edition vocabulary such as "tournée"): the front end shows them as is, whatever the theme.
- Parcours give no points. Completion is only counted in `GET /teams/stats` (`parcoursCompleted`).
- No payment check (unlike `POST /progress/attempt`): an unpaid team only sees parcours in preview mode.

#### ~~POST /parcours/{parcoursId}/complete~~, ~~DELETE /parcours/{parcoursId}/complete~~

**Status**: ❌ Removed (2026-11-11)
Replaced by `POST /parcours/{parcoursId}/attempt`. A player can no longer mark or unmark a parcours as completed by hand. Parcours already marked as completed stay completed.

#### POST /parcours, PUT /parcours/{parcoursId}, DELETE /parcours/{parcoursId} (Admin Only)

Same handlers as `POST /admin/parcours`, `PUT /admin/parcours/{parcoursId}` and `DELETE /admin/parcours/{parcoursId}`: see "Admin Parcours Management".

---

### Progress Endpoints

#### POST /progress/attempt

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Submit password attempt for enigma
**Authentication**: Required

**Request**:
```json
{
  "enigmaId": "uuid",
  "password": "string"
}
```

**Response** (200) - Correct:
```json
{
  "success": true,
  "message": "Correct password! Enigma solved!",
  "attemptCount": number,
  "newlyUnlockedParcours": [
    {
      "parcoursId": "uuid",
      "title": "string",
      "parcoursNumber": number
    }
  ]
}
```

**Response** (200) - Incorrect:
```json
{
  "success": false,
  "message": "string (random funny message in French)",
  "attemptCount": number
}
```

**Example Error Messages** (randomly selected on each incorrect attempt):
- "Oups ! Ce n'est pas le bon code. Essayez encore !"
- "Presque ! Enfin... non, pas du tout en fait."
- "Raté ! Mais ne vous découragez pas !"
- "Hmm... Non. Retournez voir l'énigme !"
- "Incorrect ! Peut-être qu'une petite pause café vous aidera ?"
- "Nope ! Retour à l'énigme, détective !"
- _(20 different humorous messages total, selected randomly)_
- Depuis le 2026-11-11, la liste est modifiable par l'orga (`/admin/settings/wrong-password-messages`) ; ces 20 messages restent la liste par défaut.

**Response** (200) - Presque bon (depuis le 2026-11-11):
```json
{
  "success": false,
  "message": "string (message saisi par l'orga pour ce presque bon)",
  "nearMiss": true
}
```
- Si la saisie, normalisée comme le vrai mot de passe, égale l'un des
  `nearMisses` de l'intrigue, `message` est celui de l'orga au lieu du message
  tiré au hasard. L'intrigue n'est pas résolue. Le vrai mot de passe est
  toujours vérifié d'abord.
- La tentative est journalisée comme une mauvaise tentative (`success: false`)
  avec `nearMiss: true` : les statistiques (difficulté, timeline, taux de
  réussite) la comptent comme un échec, comme avant.
- `nearMiss` est absent des autres réponses.

**Response** (200) - Already Solved:
```json
{
  "success": false,
  "message": "Enigma already solved by your team",
  "alreadySolved": true
}
```

**Errors**:
- `400`: Missing required fields
- `403`: Team must pay to attempt enigmas
- `403`: User must be in a team
- `404`: Enigma not found

**Notes**:
- Passwords are matched case-insensitively
- All attempts are logged for admin review
- Team's `solvedEnigmasCount` increments on correct answer
- A correct answer may unlock parcours: their TeamParcoursAccess record is written to date the unlock (access itself is recomputed on every read, see `GET /progress/parcours`)
- **As of 2025-11-16**: Points system removed - no points awarded or tracked

#### GET /progress

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get team's enigma progress
**Authentication**: Required

**Response** (200):
```json
{
  "teamId": "uuid",
  "progress": [
    {
      "teamId": "uuid",
      "enigmaId": "uuid",
      "solved": boolean,
      "solvedAt": "ISO 8601 timestamp (if solved)",
      "attemptCount": number,
      "lastAttemptAt": "ISO 8601 timestamp",
      "firstAttemptAt": "ISO 8601 timestamp"
    }
  ],
  "totalSolved": number
}
```

**Errors**:
- `403`: User must be in a team

#### GET /progress/parcours

**Status**: ✅ Implemented (2025-11-16, updated 2026-11-11)
**Purpose**: All published parcours, with their state for the user's team
**Authentication**: Required

**Response** (200):
```json
{
  "teamId": "uuid",
  "parcours": [
    {
      "parcoursId": "uuid",
      "parcoursNumber": number,
      "title": "string",
      "description": "string",
      "pdfUrl": "string (only when isUnlocked)",
      "requiredEnigmaIds": ["uuid", ...],
      "requiredEnigmasCount": number,
      "hasPassword": boolean,
      "isActive": true,
      "isUnlocked": boolean,
      "requiredEnigmas": [
        { "enigmaId": "uuid", "enigmaNumber": number, "title": "string", "solved": boolean }
      ],
      "unlockedAt": "ISO 8601 timestamp | null",
      "unlockedBy": ["enigmaId", ...],
      "completed": boolean,
      "completedAt": "ISO 8601 timestamp | null"
    }
  ],
  "accessibleParcours": ["same objects, only those with isUnlocked: true"],
  "count": number
}
```

**Errors**:
- `401`: Unauthorized
- `403`: User is not in a team

**Notes**:
- `parcours` lists every published parcours, sorted by `parcoursNumber`, locked or not. `accessibleParcours` keeps only the unlocked ones (for older clients); `count` is its length.
- `isUnlocked` is recomputed on every read: true when the team has solved at least one of the required enigmas that still exist (always true when none of them exists, e.g. `requiredEnigmaIds` is empty).
- `requiredEnigmas` details those enigmas, sorted by `enigmaNumber`; an unpublished one is titled `"Intrigue à venir"`.
- `pdfUrl` is present only when `isUnlocked` is true. `correctPassword` is never returned; `hasPassword` says whether the parcours can be validated yet.
- `completed` / `completedAt` are set when the team enters the end-of-parcours password (`POST /parcours/{parcoursId}/attempt`); `completed` is `false` and `completedAt` `null` until then.

---

### Hint Endpoints

Récupération d'indices par les équipes. L'équipe décrit son avancement en texte
libre ; un modèle choisit, parmi les indices pré-écrits de l'énigme, celui qui
correspond le mieux à ce qu'elle décrit.

Le modèle ne rédige jamais rien qui atteigne le joueur : sa seule sortie possible
est un appel d'outil désignant l'identifiant d'un indice existant, et le texte
renvoyé est celui, pré-écrit, retrouvé par cet identifiant côté serveur. C'est ce
qui rend le prompt hacking sans objet.

#### GET /hints/{enigmaId}

**Status**: ✅ Implemented (2026-09-12)
**Purpose**: Demandes d'indice de l'équipe sur cette énigme, avec leur statut
**Authentication**: Required (équipe ayant réglé son inscription)

**Response** (200):
```json
{
  "enigmaId": "uuid",
  "hints": [
    {
      "id": "string",
      "text": "string",
      "requestedAt": "ISO 8601 timestamp",
      "pointsCharged": number
    }
  ],
  "requests": [
    {
      "requestId": "uuid",
      "status": "'pending' | 'done' | 'failed'",
      "requestedAt": "ISO 8601 timestamp",
      "pointsCharged": number,
      "hint": { "id": "string", "text": "string" },
      "failureReason": "string"
    }
  ],
  "hintsRequested": number,
  "remainingHints": number,
  "totalHints": number,
  "hintsAvailable": boolean,
  "pendingRequest": boolean,
  "nextHintCost": number,
  "enigmaPoints": number,
  "totalPointsCharged": number
}
```

**Notes**:
- `hints` ne contient que les indices déjà livrés. Les indices non obtenus ne
  sortent jamais du backend, et une demande en attente ne porte aucun texte
- `requests` sert au suivi : c'est cet endpoint que le frontend interroge toutes
  les 3 secondes tant que `pendingRequest` est vrai
- `hint` n'est présent que sur une demande `done`, `failureReason` que sur une
  demande `failed`
- Le statut interne `processing` est replié sur `pending` : la distinction
  regarde le worker, pas l'équipe
- `nextHintCost` vaut 0 pendant l'essai (voir la note sur le coût plus bas)
- Aucun appel au modèle : cet endpoint est rapide et gratuit
- `totalHints` : nombre d'indices rédigés pour l'énigme, quoi que l'équipe ait reçu
- `hintsAvailable` : vrai si l'équipe peut demander un indice maintenant. C'est
  l'organisateur qui ouvre les indices, énigme par énigme, éventuellement à une
  date (voir `hintsEnabled` / `hintsAvailableFrom` sur l'énigme). Fermés, les
  indices déjà reçus restent lisibles dans `hints`. La date d'ouverture n'est pas
  transmise aux équipes

**Errors**:
- `403`: L'utilisateur n'a pas d'équipe, ou l'équipe n'a pas réglé son inscription
- `404`: Enigma not found, ou intrigue non publiée (`isActive === false`) depuis
  le 2026-11-11

#### POST /hints/{enigmaId}/request

**Status**: ✅ Implemented (2026-09-12)
**Purpose**: Demander un indice en décrivant son avancement
**Authentication**: Required (équipe ayant réglé son inscription)

**Request**:
```json
{
  "progress": "string (obligatoire, 20 à 3 000 caractères)",
  "requestKey": "string (optionnel, identifiant de la demande côté client)"
}
```

**Response** (200, mode `anthropic`) — l'indice est déjà là :
```json
{
  "requestId": "uuid",
  "status": "done",
  "hint": { "id": "string", "text": "string" },
  "pointsCharged": number,
  "hintsRequested": number,
  "remainingHints": number
}
```

**Response** (202, mode `queue`) — accusé de réception, l'indice viendra :
```json
{
  "requestId": "uuid",
  "status": "pending",
  "pointsCharged": number,
  "hintsRequested": number,
  "remainingHints": number
}
```

**Notes**:
- **Deux modes, un seul contrat.** `HINT_PROVIDER` vaut `anthropic` (la lambda
  appelle l'API Anthropic, réponse synchrone) ou `queue` (la lambda enregistre la
  demande, un worker extérieur l'exécute via `claude -p` et l'abonnement du
  commanditaire). Le client n'a pas à savoir lequel tourne : il lit `status`, et
  interroge `GET /hints/{enigmaId}` tant que c'est `pending`
- `progress` est du contenu écrit par les joueurs. Il est transmis au modèle
  entre balises, déclaré sans autorité, et n'est jamais interprété comme une
  instruction
- `requestKey` protège du double clic : deux envois portant la même clé pendant
  qu'une demande est en vol donnent un `409` au second
- **Coût nul pendant l'essai.** `pointsCharged` vaut 0 et aucun score n'est
  affecté : le commanditaire veut d'abord juger le mécanisme de choix. Le barème
  (25 % par indice, cumulatif) dort dans `backend/src/utils/hintCost.ts`, qui
  documente les deux gestes à faire pour le rebrancher

**Errors**:
- `400`: `progress` absent, de moins de 20 caractères, ou de plus de 3 000
- `403`: Pas d'équipe, équipe non payante, énigme inactive, ou indices pas
  (encore) ouverts sur cette énigme
- `404`: Énigme inconnue, ou énigme sans aucun indice pré-écrit
- `409`: Énigme déjà résolue, tous les indices déjà donnés, demande déjà en
  attente pour cette énigme, ou demande concurrente portant la même clé
- `502`: (mode `anthropic` seulement) l'appel au modèle a échoué. **Aucune
  demande n'est archivée** : l'équipe peut réessayer. En mode `queue`, un échec
  du worker se lit dans le statut `failed` de la demande, pas dans un code HTTP

---

### Admin Endpoints

#### Admin Authentication

##### POST /admin/auth/login

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: Admin login with enhanced verification
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)",
  "password": "string (required)"
}
```

**Response** (200):
```json
{
  "accessToken": "string (JWT)",
  "refreshToken": "string (JWT)",
  "idToken": "string (JWT)",
  "user": {
    "userId": "uuid",
    "email": "string",
    "displayName": "string",
    "isAdmin": boolean
  }
}
```

**Errors**:
- `400`: Missing email or password
- `401`: Invalid credentials
- `403`: User is not an admin
- `404`: User not found

##### GET /admin/auth/verify

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: Verify admin authentication status
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "user": {
    "userId": "uuid",
    "email": "string",
    "displayName": "string",
    "isAdmin": boolean
  }
}
```

**Errors**:
- `401`: Unauthorized
- `403`: Admin access required
- `404`: User not found

##### POST /admin/auth/forgot-password

**Status**: ✅ Implemented (2025-11-23)
**Purpose**: Initiate password reset flow for admin users
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)"
}
```

**Response** (200):
```json
{
  "message": "Password reset code sent to your email"
}
```

**Errors**:
- `400`: Missing email or invalid email format
- `429`: Too many requests (rate limited)

**Notes**:
- Same flow as regular users, but intended for admin panel
- Admin status verified on login, not during password reset
- Sends 6-digit verification code to email

##### POST /admin/auth/reset-password

**Status**: ✅ Implemented (2025-11-23)
**Purpose**: Complete password reset for admin users
**Authentication**: None required

**Request**:
```json
{
  "email": "string (required)",
  "code": "string (required, 6-digit verification code)",
  "newPassword": "string (required, min 8 chars, 1 uppercase, 1 lowercase, 1 number)"
}
```

**Response** (200):
```json
{
  "message": "Password reset successful. You can now login with your new password"
}
```

**Errors**:
- `400`: Invalid verification code or password requirements not met
- `404`: User not found
- `429`: Too many attempts

---

##### POST /admin/auth/refresh

**Status**: ✅ Implemented (2025-12-23)
**Purpose**: Refresh admin access token using refresh token
**Authentication**: None required

**Request**:
```json
{
  "refreshToken": "string (required)"
}
```

**Response** (200):
```json
{
  "accessToken": "string (JWT access token)",
  "idToken": "string (JWT ID token)",
  "expiresIn": number (seconds until expiration, typically 86400 for 24 hours)
}
```

**Errors**:
- `400`: Missing refresh token
- `401`: Invalid or expired refresh token
- `500`: Failed to refresh token

**Notes**:
- Use this endpoint when the admin access token expires (after 24 hours)
- The refresh token is valid for 90 days
- Admin frontend should automatically refresh tokens before expiration

#### Admin Game Control

##### GET /admin/game/status

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Phase du jeu vue par l'orga, sans passe-droit bêta
**Authentication**: Required (admin only) — 401 sans jeton, 403 pour un joueur

**Response** (200):
```json
{
  "phase": "avant-lancement" | "lance",
  "launchAt": "ISO 8601",
  "launchAtIsDefault": boolean,   // true : date de l'édition (constante backend)
  "launchAtPassed": boolean,      // l'heure de lancement est-elle passée ?
  "isStarted": boolean,           // lancé à la main
  "startedAt": "ISO 8601 | null",
  "startedBy": "userId | null",
  "resetAt": "ISO 8601 | null",   // dernier retour en avant-lancement
  "resetBy": "userId | null"
}
```

##### POST /admin/game/start

**Status**: ✅ Implemented (2025-12-02, updated 2026-11-11)
**Purpose**: Lancer le jeu maintenant, sans attendre `launchAt` (admin only)
**Authentication**: Required (admin only)

**Response** (200): `{ "message": "Game started successfully", "gameStatus": { …item… }, …champs de GET /admin/game/status }`

**Errors**:
- `400`: Game has already been started (`isStarted` déjà vrai)
- `401`: Authentication required
- `403`: Admin access required

**Notes**:
- Depuis le 2026-11-11, le jeu peut revenir en avant-lancement (`POST /admin/game/reset`).
- Sans clic, le jeu se lance tout seul à l'heure `launchAt`.

##### POST /admin/game/reset

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Revenir en avant-lancement (indispensable pour essayer les préliminaires sur test)
**Authentication**: Required (admin only) — 401 sans jeton, 403 pour un joueur

**Request** (facultatif): `{ "launchAt": "ISO 8601, dans le futur" }`

**Response** (200): `{ "message": "Game back to pre-launch", …champs de GET /admin/game/status }`

**Errors**:
- `400`: `launchAt` qui n'est pas une date ISO, ou qui est dans le passé ; corps invalide
- `401`, `403`

**Notes**:
- Passe `isStarted` à `false`, retire `startedAt`/`startedBy`, pose `resetAt`/`resetBy`. Sans `launchAt`, l'heure en vigueur est gardée : si elle est passée, la phase reste `lance` (la réponse le dit). Avec `launchAt`, l'heure est repoussée.
- Rien d'autre n'est effacé : progressions, tentatives et `themeUnlockedAt` des équipes restent.

#### Admin Settings

##### GET /admin/settings/wrong-password-messages

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Lire les messages servis au hasard quand une équipe donne un mauvais mot de passe
**Authentication**: Required (admin only)

**Response** (200) — même forme pour GET, PUT et DELETE :
```json
{
  "messages": ["Raté ! Mais ne vous découragez pas !", "..."],
  "isDefault": false,
  "updatedAt": "ISO 8601 timestamp | null",
  "updatedBy": "uuid (admin userId) | null",
  "defaults": ["Oups ! Ce n'est pas le bon code. Essayez encore !", "..."],
  "limits": { "maxMessages": 100, "maxLength": 300 }
}
```
- `messages` : la liste en vigueur. Sans liste enregistrée (ou liste vide), ce sont les 20 messages par défaut et `isDefault` vaut `true`.
- `defaults` : la liste par défaut, toujours renvoyée.

**Errors**: `401` Authentication required, `403` Admin access required, `500`.

##### PUT /admin/settings/wrong-password-messages

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Remplacer la liste
**Authentication**: Required (admin only)

**Request**:
```json
{ "messages": ["string", "..."] }
```

**Validation** (400 `{ "error": "..." }` sinon, rien n'est écrit) :
- `messages` est un tableau ; chaque entrée est une chaîne, non vide une fois trimée, d'au plus 300 caractères ;
- les messages sont trimés et les doublons supprimés (première occurrence gardée, ordre conservé) ;
- après dédoublonnage : au moins 1 message, au plus 100.

**Response** (200) : la liste enregistrée (forme du GET, `isDefault: false`).

**Errors**: `400` validation ou JSON invalide, `401`, `403`, `500`.

##### DELETE /admin/settings/wrong-password-messages

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Revenir aux messages par défaut (supprime la liste enregistrée)
**Authentication**: Required (admin only)

**Response** (200) : forme du GET, avec `isDefault: true` et `messages` = `defaults`.

**Notes**:
- Effet immédiat, sans cache : chaque mot de passe faux (`POST /progress/attempt`) relit la liste (un GetItem sur la table game-status).
- Si la lecture échoue, la tentative répond quand même avec un message par défaut.

#### Admin Statistics

##### GET /admin/stats/overview

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: Get aggregated statistics for admin dashboard
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "totalTeams": number,
  "totalPlayers": number,
  "totalEnigmas": number,
  "totalParcours": number,
  "teamsWithPayment": number,
  "totalAttempts": number,
  "successfulAttempts": number
}
```

**Errors**:
- `401`: Unauthorized
- `403`: Admin access required

---

##### GET /admin/stats/password-attempts-timeline

**Status**: ✅ Implemented (2026-01-02 - Updated to daily buckets)
**Purpose**: **Highly optimized** timeline of password attempts (correct and incorrect) grouped by day over the last 30 days
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "timeline": [
    {
      "day": "2025-12-03",
      "timestamp": "2025-12-03T00:00:00.000Z",
      "correctAttempts": 15,
      "incorrectAttempts": 42,
      "totalAttempts": 57,
      "successRate": 26.32
    },
    {
      "day": "2025-12-04",
      "timestamp": "2025-12-04T00:00:00.000Z",
      "correctAttempts": 23,
      "incorrectAttempts": 38,
      "totalAttempts": 61,
      "successRate": 37.70
    }
    // ... 30 days of data points
  ],
  "summary": {
    "totalAttempts": 1234,
    "correctAttempts": 234,
    "incorrectAttempts": 1000,
    "successRate": 18.96,
    "periodStart": "2025-12-03T00:00:00.000Z",
    "periodEnd": "2026-01-02T00:00:00.000Z",
    "daysIncluded": 30
  }
}
```

**Response Format**:
- `timeline`: Array of daily data points, sorted chronologically (oldest to newest)
  - `day`: Human-readable day bucket ("YYYY-MM-DD")
  - `timestamp`: ISO 8601 timestamp of the day start (midnight UTC)
  - `correctAttempts`: Number of correct password attempts on this day
  - `incorrectAttempts`: Number of incorrect password attempts on this day
  - `totalAttempts`: Total attempts on this day (correct + incorrect)
  - `successRate`: Daily success rate percentage (rounded to 2 decimals) - **NEW**
- `summary`: Aggregated statistics for the entire 30-day period
  - `totalAttempts`: Total password attempts in the period
  - `correctAttempts`: Total correct attempts
  - `incorrectAttempts`: Total incorrect attempts
  - `successRate`: Overall success rate percentage (rounded to 2 decimals)
  - `periodStart`: Start of the 30-day period (ISO 8601)
  - `periodEnd`: End of the 30-day period (ISO 8601)
  - `daysIncluded`: Number of day buckets in the timeline (always 30)

**Performance**:
- Single DynamoDB Scan with FilterExpression for time range
- Optimized for chart rendering (all 30 days included, even if count is 0)
- Typical response time: ~100-300ms

**Use Cases**:
- Admin dashboard long-term activity timeline chart (30-day view)
- Identifying peak activity hours
- Monitoring success/failure patterns
- Detecting suspicious activity spikes

**Errors**:
- `401`: Unauthorized
- `403`: Admin access required

---

#### Admin Teams Management

##### GET /admin/teams

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: List all teams with progress statistics
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "teams": [
    {
      "teamId": "uuid",
      "teamName": "string",
      "leaderId": "uuid",
      "members": [
        {
          "userId": "uuid",
          "displayName": "string",
          "email": "string",
          "role": "'leader' | 'member'"
        }
      ],
      "hasPaid": boolean,
      "solvedEnigmasCount": number,
      "unlockedParcoursCount": number,
      "completedParcoursCount": number,   // tournées validées par leur mot de passe (2026-11-29)
      "hintsRequestedCount": number,      // indices obtenus, somme des progressions (2026-11-29)
      "totalAttempts": number,
      "lastActivityAt": "ISO 8601 timestamp"
    }
  ],
  "count": number
}
```

##### GET /admin/teams/progress-grid

**Status**: ✅ Implemented (2025-12-23)
**Purpose**: **Highly optimized** endpoint for admin progress grid - returns complete 20×68 enigma grid + 10×68 parcours grid in ONE request
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "teams": [
    {
      "teamId": "uuid",
      "teamName": "string",
      "hasPaid": boolean,
      "isBetaTeam": boolean,
      "memberCount": number,
      "lastActivityAt": "ISO 8601 timestamp | null",
      "enigmasProgress": [true, false, false, true, ...],
      "parcoursProgress": [false, true, false, ...],
      "solvedCount": number,
      "completedParcoursCount": number
    }
  ],
  "metadata": {
    "totalTeams": number,
    "enigmaIds": ["id1", "id2", ...],
    "enigmaTitles": ["Title 1", "Title 2", ...],
    "enigmaNumbers": [1, 2, 3, ...],
    "parcoursIds": ["id1", "id2", ...],
    "parcoursTitles": ["Title 1", "Title 2", ...],
    "parcoursNumbers": [1, 2, 3, ...]
  }
}
```

**Notes**:
- **CRITICAL PERFORMANCE**: Replaces 68+ individual API calls with **1 single aggregated request**
- `enigmasProgress`: Array of 20 booleans (one per enigma, in enigmaNumber order) - `true` = solved, `false` = not solved
- `parcoursProgress`: Array of 10 booleans (one per parcours, in parcoursNumber order) - `true` = completed, `false` = not completed
- `metadata.enigmaIds/enigmaTitles/enigmaNumbers`: Ordered arrays to map grid columns to enigmas
- `metadata.parcoursIds/parcoursTitles/parcoursNumbers`: Ordered arrays to map grid columns to parcours
- Teams are sorted alphabetically by `teamName` for consistent display
- All enigmas and parcours are sorted by their `enigmaNumber`/`parcoursNumber` fields
- Frontend can render grid directly: `teams[i].enigmasProgress[j]` = checkbox state for team i, enigma j

**Performance**:
- Before: 68 requests (1 per team) → ~5-10 seconds, frequent 500 errors
- After: 1 request → ~500ms, no errors
- **68x reduction in API calls**

**Use Case**:
- Admin progress grid dashboard showing 20 enigma columns + 10 parcours columns
- Each row = 1 team, each cell = checkbox (solved/completed or not)
- Replace existing implementation that calls `/admin/teams/{teamId}/progress` 68 times

##### GET /admin/users

**Status**: ✅ Implemented (2025-12-06)
**Purpose**: List all users without a team (including those with pending join requests)
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "users": [
    {
      "userId": "uuid",
      "email": "string",
      "displayName": "string",
      "hasPendingRequest": boolean,
      "pendingTeamName": "string | null",
      "createdAt": "ISO 8601 timestamp"
    }
  ],
  "count": number
}
```

**Notes**:
- Returns users who are not currently in any team
- Includes users with pending join requests to teams
- Users are sorted by creation date (newest first)
- `hasPendingRequest` is `true` if user has requested to join a team
- `pendingTeamName` contains the name of the team they requested to join, or `null`

##### GET /admin/users/all

**Status**: ✅ Implemented (2025-12-07)
**Purpose**: List ALL users with comprehensive information including team status and activity
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "users": [
    {
      "userId": "uuid",
      "email": "string",
      "displayName": "string",
      "createdAt": "ISO 8601 timestamp",
      "lastLoginAt": "ISO 8601 timestamp | null",
      "teamId": "uuid | null",
      "teamName": "string | null",
      "isTeamLeader": boolean,
      "teamStatus": "'no_team' | 'pending' | 'member'",
      "pendingTeamName": "string | null",
      "passwordAttemptsCount": number,
      "isAdmin": boolean
    }
  ],
  "count": number
}
```

**Notes**:
- Returns ALL users in the system (not just those without teams)
- Users are sorted by creation date (newest first)
- `teamStatus` indicates user's team relationship:
  - `no_team`: User has no team and no pending requests
  - `pending`: User has requested to join a team (see `pendingTeamName`)
  - `member`: User is a member of a team (see `teamName`)
- `isTeamLeader` is `true` if user is the leader of their team
- `passwordAttemptsCount` shows total number of enigma password attempts by this user
- `lastLoginAt` is currently `null` (login tracking to be implemented)
- `isAdmin` indicates if user has admin privileges

##### GET /admin/teams/{teamId}

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: Get detailed team information with statistics
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "team": {
    "teamId": "uuid",
    "teamName": "string",
    "leaderId": "uuid",
    "members": [...],
    "hasPaid": boolean,
    "solvedEnigmasCount": number,
    "unlockedParcoursCount": number,
    "completedParcoursCount": number,
    "hintsRequestedCount": number,
    "totalAttempts": number,
    "lastActivityAt": "ISO 8601 timestamp"
  }
}
```

**Errors**:
- `400`: Missing teamId
- `404`: Team not found

##### GET /admin/teams/{teamId}/progress

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: Get detailed enigma progress for a team
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "progress": [
    {
      "teamId": "uuid",
      "enigmaId": "uuid",
      "enigmaTitle": "string",
      "enigmaNumber": number,
      "solved": boolean,
      "solvedAt": "ISO 8601 timestamp",
      "attemptCount": number,
      "lastAttemptAt": "ISO 8601 timestamp",
      "firstAttemptAt": "ISO 8601 timestamp"
    }
  ]
}
```

**Errors**:
- `400`: Missing teamId
- `404`: Team not found

##### POST /admin/teams/{teamId}/reset

**Status**: ✅ Implemented (2026-11-29)
**Purpose**: Remettre une équipe au départ, comme si elle n'avait pas joué
**Authentication**: Required (admin only). Servie par la fonction regroupée `adminTeams` (pas de nouvelle fonction).
**Request**: aucun corps.

Efface, par requêtes sur les clés et index (aucun scan), en lots `BatchWriteItem` de 25 :
- `TeamEnigmaProgress` de l'équipe (préliminaires comprises) ;
- `TeamParcoursAccess` (tournées débloquées et réalisées) ;
- `hint-requests` (index `teamEnigmaKey-requestedAt-index`, une requête par intrigue connue ou présente dans une progression) ;
- `PasswordAttempts` et `ParcoursAttempts` (index `teamId-attemptedAt-index`) ;
- l'état du plateau de l'oie, via la logique de `POST /admin/oie/teams/{teamId}/reset`, seulement si l'équipe a quelque chose à effacer. Le journal `oie-events`, partagé, n'est pas purgé : la remise à zéro y ajoute une ligne `reinitialisation`.

Puis un `UpdateItem` sur l'équipe qui ne touche que : `solvedEnigmasCount` → 0, `points` → 0 s'il existe, `themeUnlockedAt` et `lastActivityAt` retirés.
Conservés : `hasPaid`, `stripePaymentId`, `paidAt`, `members`, `leaderId`, `pendingRequests`, `teamName`, `isBetaTeam`, `isTestTeam`, `createdAt`.

**Response** (200):
```json
{
  "teamId": "uuid",
  "teamName": "string",
  "deleted": {
    "hintRequests": number,
    "passwordAttempts": number,
    "parcoursAttempts": number,
    "parcoursAccess": number,
    "enigmaProgress": number,
    "oieTeamState": number      // 1 si le plateau a été remis à zéro, 0 sinon
  },
  "countersReset": ["solvedEnigmasCount", "points", "themeUnlockedAt", "lastActivityAt"],  // champs réellement modifiés
  "message": "string"
}
```
Idempotente : un second appel renvoie des zéros et `countersReset: []`, sans écriture.

**Errors**:
- `401`: non authentifié
- `403`: `Admin access required`
- `404`: `Team not found`
- `500`: message du serveur (par exemple conflit sur le plateau de l'oie) ; ce qui a déjà été effacé le reste, un nouvel appel termine le travail

#### Admin Enigmas Management

##### GET /admin/enigmas

**Status**: ✅ Implemented (2025-11-22)
**Purpose**: List all enigmas with statistics
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "enigmas": [
    {
      "enigmaId": "uuid",
      "enigmaNumber": number,
      "title": "string",
      "description": "string",
      "pdfUrl": "string",
      "points": number,
      "difficulty": "'easy' | 'medium' | 'hard'",
      "isActive": boolean,
      "nearMisses": [{ "password": "string", "message": "string" }],
      "totalAttempts": number,
      "successfulAttempts": number,
      "teamsSolved": number
    }
  ],
  "count": number
}
```

**Notes**:
- `nearMisses` (depuis le 2026-11-11) : seule réponse qui renvoie les presques bons
  mots de passe. Absent sur une intrigue créée avant.

##### GET /admin/enigmas/by-difficulty

**Status**: ✅ Implemented (2024-12-24, updated algorithm 2024-12-24)
**Purpose**: Get all enigmas sorted by calculated difficulty score with detailed metrics (admin view, easiest first)
**Authentication**: Required (admin only)
**Caching**: 24-hour aggressive cache - recalculation happens ~once per day on average

**Query Parameters**:
- `forceRefresh` (optional): Set to "true" to bypass cache and force recalculation

**Response** (200):
```json
{
  "enigmas": [
    {
      "enigmaId": "uuid",
      "enigmaNumber": number,
      "title": "string",
      "difficulty": number | null,  // 0-10 scale, null if not calculable
      "metrics": {
        "totalAttempts": number,
        "resolutions": number,
        "activeTeams": number,
        "totalTeams": number,
        "avgResolutionTimeDays": number | null,
        "intensityScore": number,      // 0-10: log₂(attempts/resolutions)
        "failureRateScore": number,    // 0-10: (1 - resolutions/activeTeams)
        "timeScore": number            // 0-10: time from first attempt
      },
      "lastCalculated": "ISO 8601 timestamp"
    }
  ],
  "fromCache": boolean,
  "calculatedAt": "ISO 8601 timestamp",
  "cacheTtlHours": 24
}
```

**Difficulty Algorithm** (updated 2024-12-24):
```
Difficulty = (0.3 × I) + (0.5 × E) + (0.2 × T)

Where:
- I (Intensity) = log₂(attempts / resolutions) - search effort
- E (Failure rate) = proportion of ACTIVE teams that haven't solved (not all teams)
- T (Time) = avg time from first attempt to resolution (not from rally start)
```

**Frontend Implementation Notes (Admin)**:
- Display full metrics breakdown for analysis
- Use `forceRefresh=true` sparingly (only when needed)
- Visualize the 3 component scores (I, E, T) separately
- Show which factor contributes most to difficulty
- Cache client-side for at least 1 hour
- Export data for offline analysis if needed

##### PUT /admin/enigmas/{enigmaId}

**Status**: ✅ Implemented (2025-11-29, updated 2026-11-11)
**Purpose**: Update enigma (admin-only endpoint with full CORS support)
**Authentication**: Required (admin only)

**Request** (all fields optional):
```json
{
  "title": "string",
  "description": "string",
  "pdfUrl": "string",
  "correctPassword": "string",
  "points": number,
  "difficulty": "'easy' | 'medium' | 'hard'",
  "nearMisses": [
    { "password": "string", "message": "string" }
  ],
  "isActive": boolean,
  "enigmaNumber": number
}
```

`nearMisses` : mêmes règles que `PUT /enigmas/{enigmaId}` (remplacement complet si
envoyé, conservé si absent, `400` en cas de saisie invalide).

**Response** (200):
```json
{
  "message": "Enigma updated successfully",
  "enigma": {
    "enigmaId": "uuid",
    "enigmaNumber": number,
    "title": "string",
    ...
  }
}
```

**Errors**:
- `400`: Missing enigmaId parameter
- `400`: `nearMisses` invalide (voir `PUT /enigmas/{enigmaId}`)
- `401`: Authentication required
- `403`: Admin access required
- `404`: Enigma not found

**Notes**:
- **As of 2025-11-29**: Admin-specific endpoint with full CORS preflight support
- Used by admin panel for drag-and-drop reordering via `enigmaNumber` field
- CORS headers configured for `https://proto.rallyehiver.fr`

#### Admin Parcours Management

##### GET /admin/parcours

**Status**: ✅ Implemented (2025-11-22, updated 2026-11-11)
**Purpose**: List all parcours (including unpublished ones) with statistics
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "parcours": [
    {
      "parcoursId": "uuid",
      "parcoursNumber": number,
      "title": "string",
      "description": "string",
      "pdfUrl": "string",
      "requiredEnigmaIds": ["uuid", ...],
      "requiredEnigmasCount": number,
      "correctPassword": "string (may be empty)",
      "hasPassword": boolean,
      "isActive": boolean,
      "teamsUnlocked": number
    }
  ],
  "count": number
}
```

**Notes**:
- The admin gets `correctPassword` (players never do), and `hasPassword`, computed with the same rule as `POST /parcours/{parcoursId}/attempt` (a password that is empty once normalized counts as missing). When `hasPassword` is false the parcours cannot be validated yet; the admin list shows "⚠ sans mot de passe".
- `teamsUnlocked` counts TeamParcoursAccess records, test teams excluded.

##### POST /admin/parcours

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Create a parcours
**Authentication**: Required (admin only)

**Request**:
```json
{
  "title": "string (required)",
  "pdfUrl": "string (required, S3 URL from /admin/upload/generate-url)",
  "description": "string (optional)",
  "requiredEnigmaIds": ["uuid", ...],
  "correctPassword": "string (optional)",
  "parcoursNumber": number,
  "isActive": boolean
}
```

- `parcoursNumber` is optional: when absent, the parcours takes `max(parcoursNumber) + 1` (1 for the first one). When present it must be an integer ≥ 1.
- `requiredEnigmaIds` is optional, default `[]` (open to every team). Otherwise the parcours opens as soon as the team has solved any one of them. `requiredEnigmasCount` is the number of listed enigmas, derived from it, never read from the request, and has no role in the unlock rule.
- `correctPassword` is optional, trimmed, default `""` (no password: teams cannot validate the parcours yet).
- `isActive` defaults to `true`.

**Response** (200): `{ "message": "Parcours created successfully", "parcours": { ...all fields, correctPassword included } }`

**Errors**:
- `400`: `Champs obligatoires : title, pdfUrl`
- `400`: `requiredEnigmaIds doit être une liste d'identifiants d'intrigues`
- `400`: `Intrigues inconnues : id1, id2`
- `400`: `parcoursNumber doit être un entier positif`
- `400`: `correctPassword doit être une chaîne`
- `401`, `403`: not authenticated, not an admin

##### PUT /admin/parcours/{parcoursId}

**Status**: ✅ Implemented (2026-11-11)
**Purpose**: Update a parcours (only the fields sent are changed)
**Authentication**: Required (admin only)

**Request** (all optional): `title`, `description`, `pdfUrl`, `parcoursNumber`, `requiredEnigmaIds`, `correctPassword`, `isActive`.

- `parcoursNumber`: integer ≥ 1 (used by drag-and-drop reordering).
- `requiredEnigmaIds`: replaces the list; `requiredEnigmasCount` follows. An id that no longer exists but was already in the stored list (a deleted enigma) is silently dropped; only an unknown **new** id is refused.
- `correctPassword`: trimmed; `""` removes the password.

**Response** (200): `{ "message": "Parcours updated successfully", "parcours": { ...updated parcours } }`

**Errors**:
- `400`: Missing parcoursId, `Intrigues inconnues : …`, `requiredEnigmaIds doit être une liste d'identifiants d'intrigues`, `parcoursNumber doit être un entier positif`, `correctPassword doit être une chaîne`
- `401`, `403`: not authenticated, not an admin
- `404`: Parcours not found

##### DELETE /admin/parcours/{parcoursId}

**Status**: ✅ Implemented
**Purpose**: Delete a parcours
**Authentication**: Required (admin only)

**Errors**: `401`, `403`, `404` (Parcours not found)

#### Admin Attempts Monitoring

##### GET /admin/attempts

**Status**: ✅ Implemented (2025-11-22, updated 2026-01-02)
**Purpose**: List all password attempts with filtering and global statistics
**Authentication**: Required (admin only)
**Query Parameters**:
- `success` (boolean, optional): Filter by success status
- `teamId` (uuid, optional): Filter by team
- `enigmaId` (uuid, optional): Filter by enigma
- `limit` (number, optional, default: 100): Results per page
- `offset` (number, optional, default: 0): Pagination offset

**Performance Note**: This endpoint now uses Query with DynamoDB indexes when `enigmaId` or `teamId` filters are provided (much more efficient than Scan). It also handles pagination correctly to return ALL matching attempts.

**Response** (200):
```json
{
  "attempts": [
    {
      "attemptId": "uuid",
      "teamId": "uuid",
      "teamName": "string",
      "enigmaId": "uuid",
      "enigmaTitle": "string",
      "password": "string",
      "success": boolean,
      "nearMiss": true,  // présent seulement sur un presque bon (depuis le 2026-11-11)
      "attemptedAt": "ISO 8601 timestamp",
      "attemptedBy": "uuid",
      "attemptedByName": "string"
    }
  ],
  "stats": {
    "totalAttempts": number,
    "totalSuccessful": number,
    "totalFailed": number,
    "activeTeams": number,
    "successRate": number
  }
}
```

**Response Fields**:
- `attempts`: Array of password attempt objects (paginated based on limit/offset query params)
- `stats`: Global statistics calculated on ALL matching attempts (not just the paginated page)

**Stats Field Description**:
- `totalAttempts`: Total number of attempts matching the filters
- `totalSuccessful`: Number of successful attempts (correct passwords)
- `totalFailed`: Number of failed attempts (incorrect passwords)
- `activeTeams`: Number of unique teams that attempted this enigma/filter
- `successRate`: Percentage of successful attempts (0-100, 2 decimal places)

**Frontend Usage**:
```typescript
// Example: Display stats for a specific enigma
const response = await fetch('/admin/attempts?enigmaId=xxx&limit=100&offset=0');
const data = await response.json();

// Use stats object for global statistics (NOT from paginated data!)
console.log(`${data.stats.totalSuccessful} successes out of ${data.stats.totalAttempts} attempts`);
console.log(`${data.stats.activeTeams} teams active on this enigma`);
console.log(`Success rate: ${data.stats.successRate}%`);

// Use attempts array for displaying paginated list
data.attempts.forEach(attempt => {
  console.log(`${attempt.teamName}: ${attempt.password} - ${attempt.success ? 'SUCCESS' : 'FAILED'}`);
});
```

##### GET /admin/hints/requests

**Status**: ✅ Implemented (2026-09-12)
**Purpose**: Journal des demandes d'indices, pour évaluer la fonctionnalité
**Authentication**: Required (Admin)

**Query parameters**:
| Paramètre | Défaut | Description |
|---|---|---|
| `enigmaId` | — | Ne garder que les demandes sur cette énigme |
| `teamId` | — | Ne garder que les demandes de cette équipe |
| `sort` | `desc` | `desc` (plus récentes d'abord) ou `asc` |
| `limit` | `50` | Taille de page, 1 à 200 |
| `cursor` | — | Curseur renvoyé par la réponse précédente |

**Response** (200):
```json
{
  "requests": [
    {
      "requestId": "uuid",
      "teamId": "uuid",
      "teamName": "string",
      "enigmaId": "uuid",
      "enigmaNumber": number,
      "enigmaTitle": "string",
      "requestedAt": "ISO 8601 timestamp",
      "requestedBy": "uuid (userId)",
      "progressText": "string (texte intégral écrit par l'équipe)",
      "status": "'pending' | 'processing' | 'done' | 'failed'",
      "hintId": "string",
      "hintText": "string (texte intégral de l'indice livré)",
      "justification": "string (note interne du modèle)",
      "failureReason": "string (renseignée quand status vaut failed)",
      "model": "string",
      "inputTokens": number,
      "outputTokens": number,
      "pointsCharged": number
    }
  ],
  "total": number,
  "limit": number,
  "cursor": "string | null",
  "stats": {
    "totalRequests": number,
    "uniqueTeams": number,
    "uniqueEnigmas": number,
    "totalPointsCharged": number
  }
}
```

**Notes**:
- Les équipes de test sont exclues, comme dans toutes les statistiques
- `total` porte sur la sélection filtrée ; `stats` porte sur l'ensemble du journal
- Les textes ne sont jamais tronqués : c'est l'objet même de cette page

**Errors**:
- `401`: Authentication required
- `403`: Admin access required

**Remplace** `GET /admin/hints/usage`, retiré avec l'ancien mécanisme de PDF d'indice.

#### POST /admin/upload/generate-url

**Status**: ✅ Implemented (2025-12-06)
**Purpose**: Generate presigned URL for PDF upload to S3
**Authentication**: Required (admin only)

**Request**:
```json
{
  "contentType": "application/pdf",
  "fileExtension": "pdf"
}
```

**Response** (200):
```json
{
  "uploadUrl": "string (presigned S3 URL valid for 15 minutes)",
  "fileUrl": "string (final public URL for the PDF)",
  "fileKey": "string (S3 key: 2025/{uuid}.pdf)",
  "expiresIn": 900,
  "message": "Upload the PDF using a PUT request to the uploadUrl"
}
```

**Errors**:
- `400`: Only PDF files are allowed
- `400`: File extension must be .pdf
- `401`: Authentication required
- `403`: Admin access required

**Notes**:
- Generates non-guessable filenames using UUID to prevent users from discovering unpublished enigmas/parcours
- Filename format: `2025/{random-uuid}.pdf` (e.g., `2025/a3f8c9d2-4e1b-4c7a-9f3e-5d2a1b4c6e8f.pdf`)
- Upload URL is valid for 15 minutes
- After receiving the response, admin frontend should upload the PDF file using a PUT request to `uploadUrl`
- The `fileUrl` should be stored in the enigma or parcours `pdfUrl` field
- S3 bucket: `rallyehiver-enigmas` (eu-west-1)

**Upload Flow**:
1. Admin calls `POST /admin/upload/generate-url` with content type
2. Backend generates presigned URL with unique filename
3. Admin frontend uploads PDF to S3 using presigned URL (PUT request)
4. Admin frontend stores `fileUrl` in enigma/parcours record

#### GET /admin/leaderboard

**Status**: ✅ Implemented (2025-11-16, updated 2025-11-22)
**Purpose**: Get global team rankings
**Authentication**: Required (admin only)

**Response** (200):
```json
{
  "leaderboard": [
    {
      "rank": number,
      "teamId": "uuid",
      "teamName": "string",
      "points": number,
      "solvedEnigmasCount": number,
      "memberCount": number,
      "lastActivityAt": "ISO 8601 timestamp"
    }
  ],
  "totalTeams": number
}
```

#### GET /admin/attempts/team/{teamId}

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get password attempts by team
**Authentication**: Required (admin only)
**Query**: `?limit=100` (optional)

**Response** (200):
```json
{
  "teamId": "uuid",
  "attempts": [
    {
      "attemptId": "uuid",
      "teamId": "uuid",
      "enigmaId": "uuid",
      "password": "string",
      "success": boolean,
      "attemptedAt": "ISO 8601 timestamp",
      "attemptedBy": "uuid (userId)",
      "ipAddress": "string"
    }
  ],
  "count": number
}
```

#### GET /admin/attempts/enigma/{enigmaId}

**Status**: ✅ Implemented (2025-11-16)
**Purpose**: Get password attempts by enigma
**Authentication**: Required (admin only)
**Query**: `?limit=100` (optional)

**Response** (200):
```json
{
  "enigmaId": "uuid",
  "attempts": [
    {
      "attemptId": "uuid",
      "teamId": "uuid",
      "enigmaId": "uuid",
      "password": "string",
      "success": boolean,
      "attemptedAt": "ISO 8601 timestamp",
      "attemptedBy": "uuid (userId)",
      "ipAddress": "string"
    }
  ],
  "count": number
}
```

---

## Jeu de l'oie (édition 2027)

Énigme jouée sur un **plateau partagé** : toutes les équipes se déplacent sur le
même plateau de 63 cases. Toute la logique de règles est côté serveur ; le
navigateur n'évalue rien, il affiche ce que ces endpoints répondent.

Le plateau n'existe que pour une édition qui déclare `enigmeOie`
(`frontend/src/editions/2027.ts`). Les endpoints restent inoffensifs sans lui :
le plateau se charge, mais rien dans l'application n'y mène.

**Garde d'accès** (identique au reste du jeu) : authentifié, membre d'une
équipe, équipe à jour de son inscription (`hasPaid`).

### GET /oie

**Purpose**: Charger le plateau partagé pour l'équipe appelante.

**Auth**: Bearer token requis.

**Response** (200):
```json
{
  "board": {
    "rollsPerDay": 1,
    "squares": [
      { "squareNumber": 0, "type": "depart", "hasQuestion": false, "hasHint": false },
      { "squareNumber": 14, "type": "souffleur", "hasQuestion": true, "hasHint": true }
    ]
  },
  "today": "2027-01-15",
  "teams": [
    {
      "teamId": "uuid",
      "teamName": "Les Orcades",
      "position": 31,
      "status": "dans_le_puits",
      "inPuits": true,
      "inPrison": false,
      "finishedAt": null,
      "finishRank": null,
      "isMine": false
    }
  ],
  "me": {
    "teamId": "uuid",
    "teamName": "Les Bachibouzouks",
    "position": 14,
    "squareType": "souffleur",
    "flavor": "Le souffleur tousse discrètement.",
    "status": "question_en_attente",
    "questionPending": true,
    "finalQuestionPending": false,
    "question": "Quelle pièce de Rostand met en scène un nez célèbre ?",
    "bonusRolls": 0,
    "hintAvailable": true,
    "hintRequested": false,
    "hint": null,
    "canRoll": false,
    "rollRefusal": "Repondez d'abord a la question de votre case.",
    "rollsRemainingToday": 1,
    "rollsPerDay": 1,
    "inPuits": false,
    "inPrison": false,
    "blockedDaysLeft": 0,
    "nextRollAllowedDay": "2027-01-15",
    "totalRolls": 3,
    "wrongAnswers": 2,
    "overshootCount": 0,
    "finishedAt": null,
    "finishRank": null
  },
  "events": [
    {
      "eventId": "uuid",
      "type": "case_speciale",
      "teamId": "uuid",
      "teamName": "Les Orcades",
      "occurredAt": "2027-01-15T09:12:03.000Z",
      "message": "Les Orcades tombent dans le puits en case 31"
    }
  ]
}
```

**Ce que la réponse ne contient jamais** :
- la question d'une autre case que celle où se tient l'équipe (`board.squares`
  ne porte qu'un booléen `hasQuestion`) ;
- les réponses acceptées, sur aucune case ;
- l'indice d'une case du souffleur tant qu'il n'a pas été demandé ;
- les questions et les réponses des autres équipes.

`status` vaut `question_en_attente`, `question_finale`, `relance_oie`,
`peut_lancer`, `quota_epuise`, `tour_passe`, `dans_le_puits` ou `arrivee`.
L'ordre de priorité est celui de `rollRefusal` : arrivée, question (finale ou
non), lancer dû par une oie, pénalité en cours, quota.

- `question_finale` : l'équipe est en case 63 et doit répondre à la question
  finale ; c'est sa réponse, pas l'arrivée, qui emporte l'intrigue.
- `relance_oie` : l'équipe est tombée sur une oie et a `bonusRolls > 0`. Ce
  lancer ne coûte rien au quota du jour (`rollsRemainingToday` n'en tient pas
  compte) et passe outre le quota épuisé.
- `dans_le_puits` : pénalité de trois jours en cours (`blockedDaysLeft`), levée
  plus tôt si une autre équipe tombe à son tour dans le puits.
- `arrivee` : question finale répondue, `finishedAt` et `finishRank` posés.

`rollRefusal`, pendant une pénalité, donne le **jour de reprise** (« vous
pourrez relancer le mercredi 29 octobre ») et non un nombre de jours :
`blockedDaysLeft` compte les jours jusqu'à la reprise, aujourd'hui compris, et
vaut donc 4 le jour de la chute dans le puits, qui ne coûte que trois tours.

`events` ne contient que ce qui bouge sur le plateau (`lancer`, `deplacement`,
`case_speciale`, `liberation`, `arrivee`, `reinitialisation`), les 100 plus
récents. Les réponses et les appels au souffleur restent au journal mais n'y
figurent plus : ils chassaient du fil les déplacements des autres équipes.

Les équipes de test sont exclues de `teams`, comme partout ailleurs, sauf
lorsqu'il s'agit de l'équipe appelante.

**Errors**: `401` non authentifié, `403` sans équipe ou équipe non payée.

### POST /oie/answer

**Purpose**: Répondre à la question de la case où se tient l'équipe. Tant que la
réponse n'est pas bonne, l'équipe ne peut pas relancer.

**Request**:
```json
{ "answer": "Cyrano de Bergerac" }
```

**Response** (200): `{ "correct": boolean, "finished": boolean, "message": string, ...GET /oie }`

La réponse embarque le plateau complet, dans la forme de `GET /oie` : l'interface
n'a pas à recharger.

Les tentatives sont **illimitées** et toutes journalisées. La comparaison ignore
la casse, les accents, les ligatures, les espaces et la ponctuation, exactement
comme les mots de passe d'énigme.

**Question finale (case 63)** : quand l'équipe est en case 63, la question en
attente est la question finale. Une bonne réponse pose `finishedAt` et
`finishRank`, marque l'intrigue associée (`enigmaId` du plateau) comme résolue
dans `TeamEnigmaProgress` et incrémente `solvedEnigmasCount` : c'est désormais
ici, et non plus au lancer, que la partie se gagne. `finished` vaut alors
`true`. Les tentatives restent illimitées, et chacune est journalisée avec
`detail.finalQuestion = true`.

**Errors**:
- `400` réponse vide, aucune question en attente, ou équipe ayant déjà gagné
- `409` la case n'a pas encore de question configurée
- `409` une autre écriture a eu lieu entre-temps (deux membres simultanés)

### POST /oie/roll

**Purpose**: Lancer deux dés à six faces. **Les dés sont tirés par le serveur.**

**Request**: aucun corps.

**Response** (200):
```json
{
  "dice": [1, 3],
  "total": 4,
  "from": 5,
  "to": 9,
  "reachedFinish": false,
  "awaitsFinalQuestion": false,
  "finished": false,
  "bonusRoll": true,
  "effects": [
    { "kind": "avance", "from": 5, "to": 9 },
    { "kind": "oie", "at": 9 }
  ],
  "journal": ["Les Bachibouzouks tombent sur l'acteur et son oie en case 9 et relance les dés"],
  "releases": [],
  "...": "puis tout le contenu de GET /oie"
}
```

`kind` vaut `avance`, `oie`, `pont`, `rebond`, `metteur_en_scene`, `mort`, `puits`,
`prison`, `loge`, `souffleur` ou `arrivee`. Un lancer produit **une seule
avance** (ou un rebond), puis l'effet de la case atteinte : plus aucun
enchaînement.

- **Oie** (9, 18, 27, 36, 45, 54) : l'équipe s'arrête sur l'oie, sans question,
  et gagne un lancer gratuit (`bonusRoll: true`, `me.bonusRolls` incrémenté).
  Le lancer suivant consomme ce bonus au lieu du quota du jour. L'ancienne
  règle (rejouer le même total) et son correctif du premier neuf (6-3 → 26,
  5-4 → 53) sont supprimés. L'effet `oie` ne porte plus de champ `total`.
- **Pont** (6, 23, 47) : on ne s'y arrête pas, l'équipe passe directement en
  face (12, 30, 53), dont la question l'attend. `to` est la case d'en face ;
  l'effet `pont` suit l'`avance`. Une équipe qui recule sur un pont (case
  occupée) le traverse aussi, depuis le 2026-11-29 (voir « Case occupée »).
- **Puits** (31) : trois jours sans lancer (`nextRollAllowedDay` = J+4), levés
  plus tôt si une autre équipe y tombe. Il ne bloque plus sans échéance.
- **Rebond** : l'effet porte `manques`, le nombre d'essais manqués au 63 celui-ci
  compris. Chaque dépassement compte, y compris un rebond bien avant la fin :
  au troisième, c'est `metteur_en_scene` au lieu d'un rebond.
- **Case occupée** (revu le 2026-11-11 et le 2026-11-29) : si une ou plusieurs
  équipes se trouvent sur la case d'arrivée finale (`to`), chacune **recule
  d'une case** et **subit l'effet de cette case**, exactement comme après un
  lancer : loge (un tour, J+2), puits (trois tours, J+4), prison (deux tours,
  J+3), répétition (retour en 0), oie (un lancer gratuit, `bonusRolls` = 1),
  pont (passage en 12, 30 ou 53). Si la case où elle finit est occupée à son
  tour, ses occupantes reculent aussi d'une case, et ainsi de suite, jusqu'à
  une case libre ou la case 0, partagée, sous laquelle on ne descend jamais ;
  après un pont, la chaîne repart de la case d'en face. Les équipes reculées
  doivent répondre à la question de la case où elles finissent, perdent un
  lancer d'oie en attente, et sont libérées de toute pénalité liée à la case
  quittée (c'est ainsi qu'une équipe sort du puits ou de la prison) avant que
  la nouvelle case n'impose la sienne. Chaque équipe est déplacée au plus une
  fois par lancer, celle qui lance comprise : si un pont ramène la chaîne sur
  une équipe déjà déplacée, elle n'est pas repoussée et partage la case. Ni la
  case 0 ni la case 63 ne poussent personne, une équipe ayant gagné n'est
  jamais poussée, et un rebond qui ramène l'équipe sur sa propre case ne
  pousse personne. Toute la chaîne, effets et ponts compris, est écrite en une
  seule transaction. `releases` raconte chaque recul, dans l'ordre de la
  chaîne, suivi de l'effet subi s'il y en a un, en phrases prêtes à afficher
  (« A arrive en case 20 : B recule en case 19 », « B recule en case 19 : la
  loge, elle passe un tour », « B arrive en case 19 : C recule en case 18
  (recul en chaîne n° 2) ») ; chacune est un événement distinct du journal.
  Le recul : `deplacement`, ou `liberation` pour une équipe tirée du puits ou
  de la prison, `detail` =
  `{ kind: 'recul', dislodgedBy, pushedBy: string[], from, to, rang, position }`
  (`position` : case où l'équipe finit, après pont ou répétition). L'effet :
  `case_speciale`, `detail` = `{ effect, dislodgedBy, rang }`, `effect` ayant
  la forme des `effects` d'un lancer (`loge`, `puits`, `prison`, `mort`, `oie`,
  `pont`).
- **Case 63** : `reachedFinish: true`. Si la case 63 porte une question
  (le cas normal), `awaitsFinalQuestion: true`, `finished: false`, et la
  question finale passe en attente : voir `POST /oie/answer`. Sur un plateau
  sans question finale configurée, `finished: true` et l'intrigue est résolue
  dès l'arrivée, comme avant. Les lancers dus par une oie sont remis à zéro.

**Errors** (`400`, le message dit lequel) : question en attente (ou question
finale), quota du jour épuisé, tour passé (loge, prison ou puits), équipe ayant
déjà gagné. `409` si un autre membre de l'équipe a lancé au même instant.

### POST /oie/prompter

**Purpose**: Demander l'indice du souffleur sur la case courante. Gratuit, mais
enregistré.

**Request**: aucun corps.

**Response** (200):
```json
{ "squareNumber": 14, "hint": "Le héros écrit des lettres d'amour pour un autre.", "firstTime": true }
```

**Errors**: `404` si la case n'est pas une case du souffleur ou n'a pas d'indice.

### GET /admin/oie/board

**Purpose**: Configuration complète du plateau, questions, réponses acceptées et
indices compris.

**Auth**: administrateur (`requireAdmin`).

**Response** (200): `{ "board": OieBoardConfig }` (voir DATA_MODELS.md).

### PUT /admin/oie/board

**Purpose**: Remplacer la configuration du plateau.

**Request**:
```json
{
  "rollsPerDay": 1,
  "enigmaId": "uuid de l'énigme du jeu de l'oie",
  "squares": [
    {
      "squareNumber": 2,
      "question": "Quel auteur a écrit Le Malade imaginaire ?",
      "acceptedAnswers": ["Molière", "Jean-Baptiste Poquelin"],
      "hint": "seulement sur une case du souffleur",
      "flavor": "texte d'ambiance, facultatif"
    }
  ]
}
```

Le `type` d'une case n'est jamais lu dans la charge utile : il découle de son
numéro. Une case absente du tableau est conservée vide. C'est aussi le format du
fichier d'import et d'export de la page `/admin/oie`, et celui que lit
`backend/scripts/seed-oie-board.js`.

**Response** (200): `{ "board": OieBoardConfig }`

**Errors**: `400` `squares` absent, numéro de case hors de 0..63, `rollsPerDay`
hors de 1..20. `403` sans droits d'administration.

### GET /admin/oie/teams

**Purpose**: État de toutes les équipes sur le plateau.

**Response** (200):
```json
{
  "teams": [
    {
      "teamId": "uuid",
      "teamName": "Les Orcades",
      "isTestTeam": false,
      "position": 31,
      "status": "dans_le_puits",
      "questionPending": true,
      "inPuits": true,
      "inPrison": false,
      "nextRollAllowedDay": "2027-01-15",
      "rollsRemainingToday": 1,
      "bonusRolls": 0,
      "totalRolls": 7,
      "wrongAnswers": 4,
      "hintsUsed": 1,
      "overshootCount": 0,
      "finishedAt": null,
      "finishRank": null,
      "updatedAt": "ISO 8601"
    }
  ],
  "count": 1,
  "rollsPerDay": 1,
  "today": "2027-01-15"
}
```

### POST /admin/oie/teams/{teamId}/reset

**Purpose**: Remettre une équipe en case 0, pour un test ou après un incident.
L'opération est tracée dans le journal du plateau.

**Response** (200): `{ "teamId": string, "teamName": string, "message": string }`

---

## Change Log

| Date | Endpoint | Change | Type | Impact |
|------|----------|--------|------|--------|
| 2026-12-06 | GET /admin/stats/password-attempts-timeline, GET /admin/stats/overview | Les tentatives sur les préliminaires comptent de nouveau, comme les autres, dans le graphique des tentatives et dans `totalAttempts` / `successfulAttempts` de la vue d'ensemble (seules les équipes de test restent exclues). `totalEnigmas` exclut toujours les préliminaires. Les Scans sont paginés (`LastEvaluatedKey`) : plus de troncature à 1 Mo | Bug Fix | Aucun changement de forme ; les comptes de tentatives augmentent. Score, progression, grille, difficulté et classement inchangés (préliminaires toujours exclues) |
| 2026-11-29 | POST /admin/teams/{teamId}/reset, GET /admin/teams, GET /admin/teams/{teamId} | Nouvelle route de réinitialisation d'une équipe (progression, tournées, indices, tentatives, plateau de l'oie, compteurs ; garde paiement et membres), événement de la fonction `adminTeams` (448 → 451 ressources) ; droit IAM `dynamodb:BatchWriteItem` ajouté. Les listes d'équipes admin renvoient en plus `completedParcoursCount` et `hintsRequestedCount`, calculés sur des lectures déjà faites. Page admin « Équipes » en tableau dense avec bouton « Réinitialiser » | Feature | Additif. Irréversible côté données : la confirmation de l'admin rappelle ce qui est effacé et conservé |
| 2026-11-29 | POST /oie/roll | Case occupée : l'équipe qui recule subit l'effet de sa case d'arrivée, comme après un lancer (loge, puits, prison, répétition, oie, pont) ; après un pont, la chaîne repart de la case d'en face ; chaque équipe est déplacée au plus une fois par lancer | Feature | Forme de la réponse inchangée ; `releases` contient, après chaque phrase de recul, la phrase de l'effet subi s'il y en a un ; nouveaux événements `case_speciale` avec `detail: { effect, dislodgedBy, rang }` ; `detail` des reculs gagne `position` (case où l'équipe finit) |
| 2026-11-13 | DELETE /admin/enigmas/{enigmaId}, DELETE /enigmas/{enigmaId} | Suppression d'intrigue retirée, seule la dépublication est possible (`isActive: false` via `PUT /admin/enigmas/{enigmaId}`). Les deux routes DELETE et la fonction `deleteEnigma` disparaissent ; le préflight CORS de `/admin/enigmas/{enigmaId}` annonce de nouveau `OPTIONS,PUT`. Le bouton « Supprimer l'intrigue » et `adminEnigmasAPI.delete` sont retirés de l'admin | **Breaking** | Un DELETE sur ces chemins n'a plus de route (403 d'API Gateway). Supprimer une intrigue résolue faussait compteurs, classement et accès aux tournées ; dépubliée, elle disparaît pour les équipes et les résultats acquis restent cohérents (DECISIONS.md) |
| 2026-11-12 | DELETE /admin/enigmas/{enigmaId}, DELETE /enigmas/{enigmaId} | Nouvelle route `DELETE /admin/enigmas/{enigmaId}`, servie par la fonction `deleteEnigma` (pas de nouvelle fonction : 452 → 453 ressources, une Method). Le bouton « Supprimer l'intrigue » de l'admin l'appelait depuis le début sans qu'elle existe. Une erreur DynamoDB répond désormais 500 au lieu de 400. Le frontend retire `adminEnigmasAPI.getById` et `adminParcoursAPI.getById`, qui visaient des routes inexistantes (`GET /admin/enigmas/{id}`, `GET /admin/parcours/{id}`) et ne servaient nulle part | Bug Fix | La suppression ne touche que l'intrigue : progression, tentatives, demandes d'indices et `solvedEnigmasCount` restent. L'admin le signale dans la confirmation (équipes qui l'ont résolue, tournées qui l'exigent) |
| 2026-11-11 | GET /enigmas/by-difficulty, GET /admin/users/all, GET /admin/teams, GET /admin/teams/{id}, GET /admin/teams/{id}/progress | Avant le lancement, `GET /enigmas/by-difficulty` rend une liste vide sans lire le cache (les titres des vraies intrigues fuyaient). Les tentatives et la progression sur les préliminaires sortent aussi du compte de tentatives par joueur, du nombre de tentatives par équipe et de la progression d'équipe admin | Bug Fix | Seuls les journaux (`/admin/attempts`, `/admin/attempts/team/{id}`, `/admin/attempts/enigma/{id}`) et `GET /admin/enigmas` (statistiques par intrigue, badge « préliminaire ») montrent encore les préliminaires |
| 2026-11-11 | GET /game/status, GET /admin/game/status, POST /admin/game/start, POST /admin/game/reset, GET /enigmas, GET /enigmas/{id}, POST /progress/attempt, GET /progress, GET /hints/{id}, POST /hints/{id}/request, GET /parcours, GET /parcours/{id}, GET /parcours/{id}/access, POST /parcours/{id}/attempt, GET /progress/parcours, /oie, POST et PUT /enigmas, PUT /admin/enigmas/{id}, POST et PUT /parcours, GET /teams/stats, routes de statistiques admin | **Phase du jeu et intrigues préliminaires** (tâches 6 et 15). La phase (`avant-lancement` / `lance`) est calculée par le serveur : lancé si l'orga l'a lancé ou si `launchAt` (21/12/2026 21 h 50 par défaut) est passé ; équipes bêta toujours lancées. `GET /game/status` rend `phase`, `launchAt`, `themeOfficiel`. Nouveau champ `isPreliminary` sur l'intrigue. Avant le lancement : `/enigmas` ne rend que les préliminaires publiées (sans indice), `/progress/attempt` refuse une vraie intrigue (403), aucune tournée (listes vides, 404 / 403 sinon), plateau de l'oie fermé (403), indices refusés. Après : préliminaires 404 / 403. Une préliminaire résolue pose `Team.themeUnlockedAt` et la réponse porte `themeOfficiel: true` ; elle n'incrémente pas `solvedEnigmasCount`, ne touche pas `lastActivityAt`, n'ouvre aucune tournée, et sort de `totalSolved`, `/teams/stats`, de la difficulté, de la grille, de la vue d'ensemble, de la chronologie et des comptes d'équipes admin (ses tentatives restent journalisées). `requiredEnigmaIds` qui contient une préliminaire : 400 ; une intrigue requise par une tournée ne peut pas devenir préliminaire (400). Nouvelles routes `GET /admin/game/status`, `POST /admin/game/reset` | Feature + **Breaking** | **Breaking** : un joueur non bêta ne voit plus aucune vraie intrigue ni tournée avant le lancement (le serveur ne contrôlait rien jusqu'ici) ; `isStarted` de `GET /game/status` reflète désormais aussi l'heure de lancement. Sur test, `isStarted` vaut `true` : rien ne change tant que l'orga ne revient pas en avant-lancement. Le bloc `caching` de `GET /enigmas` et `GET /parcours` (sans effet faute de plugin) est retiré |
| 2026-11-11 | GET /parcours/{id}/access, GET /progress/parcours, POST /parcours/{id}/attempt | Une tournée s'ouvre dès que l'équipe a résolu **une** des intrigues requises encore existantes (et non plus toutes) ; `requiredEnigmasCount` n'est plus que le nombre d'intrigues cochées. Messages de `POST /parcours/{id}/attempt` neutres (sans « tournée ») ; corps invalide en 400 « Corps invalide ». `GET /parcours/{id}` renvoie 404 pour une tournée non publiée ; `GET /admin/parcours` renvoie `hasPassword` | **Breaking** | Des tournées verrouillées s'ouvrent pour les équipes qui ont résolu une partie de leurs intrigues ; `isUnlocked` ne se déduit plus de `requiredEnigmas.every(solved)` mais de `some(solved)` |
| 2026-11-11 | POST /enigmas (= POST /admin/enigmas), PUT /enigmas/{id}, PUT /admin/enigmas/{id}, GET /admin/enigmas, POST /progress/attempt, GET /admin/attempts | « Presques bons » mots de passe par intrigue : champ `nearMisses` (`{ password, message }[]`, sans limite de nombre) saisi dans l'admin. Une saisie qui en égale un (même normalisation que le vrai mot de passe) reçoit le message de l'orga avec `nearMiss: true`, sans résoudre l'intrigue ; la tentative est journalisée `success: false, nearMiss: true` | Feature | Aucun changement pour les autres réponses. `nearMisses` n'est jamais renvoyé par `GET /enigmas` ni `GET /enigmas/{id}`. Validation en 400 : vide, trop long (100 / 500), égal au vrai mot de passe, doublon. Absent d'une mise à jour, il est conservé |
| 2026-11-11 | GET /enigmas, GET /enigmas/{enigmaId}, GET /hints/{enigmaId} | Les intrigues non publiées disparaissent côté joueur : `GET /enigmas` ne les liste plus, `GET /enigmas/{id}` et `GET /hints/{id}` répondent 404. `hintsAvailableFrom` est retiré des réponses joueur | Bug Fix + Breaking | **Breaking** : un client qui comptait sur les intrigues non publiées dans `GET /enigmas` ne les voit plus (le frontend joueur les filtrait déjà, l'admin passe par `/admin/enigmas`). Côté worker, une demande en attente sur une intrigue dont les indices ont été fermés entre-temps est conclue `failed` (« Indices fermés ») |
| 2026-11-11 | GET/PUT/DELETE /admin/settings/wrong-password-messages, POST /progress/attempt | Messages de mauvais mot de passe modifiables par l'orga : la liste est stockée en base (item `settings#wrong-password-messages` de la table game-status), les 20 messages historiques restent la liste par défaut | Feature | Aucun changement de forme pour `POST /progress/attempt` : `message` est tiré de la liste configurée. Nouvelle page admin « Mauvais mots de passe » |
| 2026-11-11 | POST /parcours/{parcoursId}/attempt, POST et DELETE /parcours/{parcoursId}/complete, GET /parcours, GET /parcours/{id}, GET /progress/parcours, GET/POST/PUT /admin/parcours | Tournées validées par un mot de passe de fin de tournée (`correctPassword`, saisi dans l'admin, comparé comme celui des intrigues) ; nouvelle route `POST /parcours/{id}/attempt` ; `hasPassword` dans les réponses joueurs ; tentatives journalisées dans la nouvelle table `ParcoursAttempts` | Feature + **Breaking** | **Breaking** : `POST` et `DELETE /parcours/{id}/complete` sont supprimés, le joueur ne peut plus marquer ni démarquer une tournée à la main (les tournées déjà réalisées le restent). `correctPassword` n'est jamais renvoyé aux joueurs |
| 2026-11-11 | GET /parcours, GET /parcours/{id}, GET /parcours/{id}/access, GET /progress/parcours, POST/PUT /admin/parcours | Tournées débloquées par des intrigues : toutes les intrigues requises encore existantes, recalculé à chaque lecture ; `requiredEnigmaIds` facultatif à la création (vide = libre) ; numéro automatique ; le PDF n'est plus donné que pour une tournée ouverte ; une intrigue requise non publiée est titrée « Intrigue à venir » ; la mise à jour retire sans erreur les intrigues supprimées | Feature + **Breaking** | **Breaking** : `pdfUrl` disparaît de `GET /parcours` et `GET /parcours/{id}` ; `GET /progress/parcours` liste toutes les tournées dans `parcours`, avec `isUnlocked` et `requiredEnigmas` ; `GET /parcours/{id}/access` renvoie 404 pour une tournée non publiée |
| 2026-11-11 | GET /hints/{enigmaId}, POST /hints/{enigmaId}/request, POST /enigmas, PUT /enigmas/{id}, PUT /admin/enigmas/{id} | Ouverture des indices par énigme : deux champs sur l'énigme, `hintsEnabled` (booléen, fermé par défaut) et `hintsAvailableFrom` (AAAA-MM-JJ, jour de Paris, `null` ou `""` pour l'effacer). `GET /hints` renvoie `hintsAvailable` ; la demande d'indice répond 403 tant que c'est fermé | Feature + Breaking | **Breaking** : une énigme sans réglage n'offre plus d'indice. Les énigmes existantes doivent être ouvertes depuis l'admin. Une date mal formée est refusée en 400 |
| 2026-09-12 | GET /oie, POST /oie/answer, POST /oie/roll, POST /oie/prompter | Énigme du jeu de l'oie : plateau partagé par toutes les équipes (édition 2027) | Feature | Une des vingt énigmes se joue sur un plateau commun ; arriver en case 63 marque l'énigme résolue dans `TeamEnigmaProgress`, donc le classement existant la compte |
| 2026-09-12 | GET/PUT /admin/oie/board, GET /admin/oie/teams, POST /admin/oie/teams/{teamId}/reset | Administration du plateau : 63 questions, quota de lancers, état des équipes | Feature | Le quota `rollsPerDay` est modifiable à tout moment, sans déploiement |
| 2026-10-10 | GET /oie, POST /oie/roll, POST /oie/answer, GET /admin/oie/teams | Règles v2 après les essais des organisateurs : l'oie fait relancer les dés (lancer gratuit, `bonusRolls`), règle du premier neuf supprimée, puits à trois tours, question finale en case 63 | **Breaking** | Effet `oie` sans `total` ; `finished` d'un lancer ne signifie plus « en 63 » mais « intrigue gagnée » (voir `reachedFinish`, `awaitsFinalQuestion`) ; la victoire passe par `POST /oie/answer` ; nouveaux statuts `question_finale` et `relance_oie` |
| 2026-10-25 | GET /oie, POST /oie/roll | Deuxième série d'essais : règle de la case occupée, fil limité aux mouvements (100 lignes), jour de reprise dans les messages de pénalité, compte des essais manqués au 63 | Feature | Effet `rebond` avec `manques` ; `releases` couvre désormais tous les délogements, pas seulement puits et prison |
| 2026-10-25 | GET /oie, POST /oie/roll | Les ponts : 6 vers 12, 23 vers 30, 47 vers 53 | Feature | Nouveau type de case `pont` et nouvel effet `pont` ; les cases 6, 23 et 47 ne portent plus de question |
| 2026-11-11 | POST /oie/roll | Case occupée : l'occupant recule d'une case, en chaîne, sans effet de case | Feature | Forme de la réponse inchangée ; `releases` contient une phrase par recul, sans phrases d'effet de case ; `detail` des événements de recul : `kind: 'recul'`, `pushedBy`, `rang` |
| 2026-09-12 | POST /hints/{enigmaId}/request, GET /hints/{enigmaId} | Mode `queue` : la demande part en attente (202) et un worker extérieur la traite via `claude -p`, faute de clé d'API pour l'essai. Ajout de `status` et `failureReason` aux demandes. Le coût en points passe à 0 et n'affecte plus `totalPoints` | Feature + Breaking | **Breaking** : `POST /hints/.../request` peut désormais répondre 202 sans indice ; le client doit lire `status` et interroger `GET /hints/{enigmaId}`. `hintsPenalty` disparaît de GET /teams/stats |
| 2026-09-12 | POST /hints/{enigmaId}/request, GET /hints/{enigmaId}, GET /admin/hints/requests | Nouvelle récupération d'indices : l'équipe décrit son avancement, un modèle choisit l'indice pré-écrit adapté. Remplace POST /hints/{enigmaId}/use et GET /admin/hints/usage, supprimés | Feature + Breaking | **Breaking** : les deux anciens endpoints n'existent plus ; `hintPdfUrl` et `hasHint` disparaissent de l'énigme au profit de `hintsCount`, `hintUsed`/`hintUsedAt` de la progression au profit de `hintsRequested`/`lastHintAt`. La pénalité de points, jusqu'ici annoncée mais jamais appliquée, est désormais déduite de `totalPoints` dans GET /teams/stats |
| 2026-01-02 | GET /admin/attempts | Fixed pagination bug (Scan → Query) + added stats object + removed legacy count/total fields | Bug Fix + Breaking | **Critical fix**: Now returns ALL attempts (not just 1MB), shows correct success counts; **Breaking**: Removed `count` and `total` root fields - use `stats.totalAttempts` instead; **Frontend must use stats object for all statistics** |
| 2024-12-24 | GET /enigmas/by-difficulty, GET /admin/enigmas/by-difficulty | Updated algorithm: removed A (abandonment), E now based on active teams only, T now from first attempt; sorting easiest→hardest; fixed enigma titles bug | Breaking | More accurate difficulty scores, better reflects actual challenge; **frontend must handle 3 metrics instead of 4** |
| 2024-12-24 | GET /enigmas/by-difficulty | Added difficulty-sorted enigmas list with 24h cache | Feature | Users can see enigmas ranked by actual difficulty (0-10 scale based on team behavior) |
| 2024-12-24 | GET /admin/enigmas/by-difficulty | Added difficulty analytics with full metrics breakdown | Feature | Admins can analyze enigma difficulty components and force refresh cache |
| 2025-12-23 | GET /admin/stats/password-attempts-timeline | Added optimized hourly password attempts timeline for last 48h | Feature | Admin can visualize activity patterns and success rates over time with chart-ready data |
| 2025-12-23 | GET /admin/teams/overview | Removed redundant endpoint (replaced by /admin/teams/progress-grid) | Cleanup | /progress-grid provides correct logic (completed vs hasAccess) and better data format for grids |
| 2025-12-12 | GET /teams | Increased default limit from 50 to 200 | Enhancement | Users can now browse all teams without pagination (55 teams currently registered) |
| 2025-12-07 | GET /admin/users/all | Added comprehensive user management endpoint with team status and activity metrics | Feature | Admin can view all users with full details including password attempts and team info |
| 2025-12-06 | POST /admin/upload/generate-url | Added PDF upload endpoint with presigned URLs | Feature | Secure PDF uploads with non-guessable filenames |
| 2025-12-06 | GET /admin/users | Added admin endpoint to list users without teams | Feature | Admin can see players who haven't joined any team |
| 2025-12-02 | POST /teams | Added unique team name validation | Enhancement | Prevents duplicate team names (409 error) |
| 2025-12-02 | GET /game/status | Added public endpoint to check if game has started | Feature | Frontend can display waiting state |
| 2025-12-02 | POST /admin/game/start | Added admin endpoint to start the game | Feature | Admin can control game start time |
| 2025-11-29 | PUT /admin/enigmas/{enigmaId} | Created admin-specific endpoint with CORS + enigmaNumber support | Feature | Admin drag-and-drop reordering now works |
| 2025-11-29 | PUT /enigmas/{enigmaId} | Fixed CORS preflight + added enigmaNumber field | Enhancement | Improved CORS support |
| 2025-11-24 | POST /payments/create-checkout | Any team member can now initiate payment (not just leader) | Enhancement | All team members can pay registration fees |
| 2025-11-24 | POST /auth/signup | Added password validation cleanup - orphaned users are deleted if password setting fails | Bug Fix | Prevents orphaned Cognito users |
| 2025-11-23 | POST /auth/forgot-password | Added forgot password endpoint for users | Feature | Users can reset forgotten passwords |
| 2025-12-23 | GET /admin/teams/progress-grid | Added highly optimized progress grid endpoint - 68 requests → 1 request | Feature | Critical performance improvement for admin grid (68x reduction in API calls) |
| 2025-12-23 | POST /auth/refresh | Added token refresh endpoint | Feature | Allows frontend to refresh expired access tokens |
| 2025-12-23 | POST /admin/auth/refresh | Added admin token refresh endpoint | Feature | Allows admin frontend to refresh expired access tokens |
| 2025-12-23 | Cognito token validity | Extended access/ID token validity to 24 hours, refresh token to 90 days | Enhancement | Reduced disconnection frequency |
| 2025-11-23 | POST /auth/reset-password | Added reset password endpoint for users | Feature | Complete password reset with verification code |
| 2025-11-23 | POST /admin/auth/forgot-password | Added forgot password endpoint for admins | Feature | Admins can reset forgotten passwords |
| 2025-11-23 | POST /admin/auth/reset-password | Added reset password endpoint for admins | Feature | Complete admin password reset |
| 2025-11-22 | POST /admin/auth/login | Added admin login with role verification | Feature | Admin panel authentication |
| 2025-11-22 | GET /admin/auth/verify | Added admin token verification | Feature | Admin session validation |
| 2025-11-22 | GET /admin/stats/overview | Added admin dashboard statistics | Feature | Admin overview |
| 2025-11-22 | GET /admin/teams | Added team listing with progress stats | Feature | Admin team management |
| 2025-11-22 | GET /admin/teams/{teamId} | Added detailed team view | Feature | Admin team details |
| 2025-11-22 | GET /admin/teams/{teamId}/progress | Added team progress tracking | Feature | Admin progress monitoring |
| 2025-11-22 | GET /admin/enigmas | Added enigmas list with stats | Feature | Admin enigma management |
| 2025-11-22 | GET /admin/parcours | Added parcours list with stats | Feature | Admin parcours management |
| 2025-11-22 | PUT /parcours/{parcoursId} | Added parcours update endpoint | Feature | Admin can modify parcours |
| 2025-11-22 | DELETE /parcours/{parcoursId} | Added parcours deletion endpoint | Feature | Admin can remove parcours |
| 2025-11-22 | GET /admin/attempts | Added attempts filtering with pagination | Feature | Admin attempts monitoring |
| 2025-11-22 | POST /enigmas, PUT /enigmas/{enigmaId}, DELETE /enigmas/{enigmaId} | Added admin role enforcement | Security | Only admins can modify enigmas |
| 2025-11-22 | POST /parcours | Added admin role enforcement | Security | Only admins can create parcours |
| 2025-11-22 | GET /admin/leaderboard, /admin/attempts/* | Added admin role enforcement | Security | Only admins can access admin data |
| 2025-11-22 | User model | Added isAdmin field to User interface | Schema | Supports admin role checks |
| 2025-11-22 | Users table | Added email-index GSI | Infrastructure | Enables admin login by email |
| 2025-11-22 | POST /parcours/{parcoursId}/complete | Added endpoint to mark parcours as completed | Feature | Frontend can track completion |
| 2025-11-22 | GET /progress/parcours | Now includes `completed` and `completedAt` fields | Enhancement | Frontend gets completion status |
| 2025-11-22 | POST /progress/attempt | Removed points system - no longer returns `points` or `totalTeamPoints` | Breaking | Frontend should not expect points fields |
| 2025-11-16 | GET /progress/parcours | All parcours now accessible without conditions | Breaking | Frontend can remove lock UI |
| 2025-11-16 | GET /parcours/{parcoursId}/access | Always returns `hasAccess: true` | Breaking | Frontend can remove lock checks |
| 2025-11-16 | POST /progress/attempt | Added random funny error messages (20 variants in French) | Enhancement | Better UX for incorrect attempts |
| 2025-11-16 | All game endpoints | Added enigma/parcours/progress APIs | Feature | New game functionality |
| 2025-11-16 | /auth/* | Removed Google OAuth | Breaking | OAuth no longer supported |
| 2025-11-16 | /teams/{teamId}/approve/{userId} | Added approval endpoint | Feature | New functionality |
| 2025-11-16 | /teams/{teamId}/reject/{userId} | Added rejection endpoint | Feature | New functionality |
| 2025-11-16 | /users/pending-requests | Added pending requests endpoint | Feature | New functionality |
| 2025-11-15 | All endpoints | Initial API deployment | - | - |

---

## Notes for Frontend

- All timestamps are ISO 8601 format
- All IDs are UUIDs (v4)
- Store accessToken, refreshToken, idToken in localStorage
- Include `Authorization: Bearer {accessToken}` header on all requests
- Team must have `hasPaid: true` to access game content
- Password attempts require team payment status
- Parcours auto-unlock when enigma requirements are met

### Performance & Caching Strategy

**Backend Caching (API Gateway):**
- `GET /enigmas` and `GET /parcours` are cached server-side for **5 minutes**
- Reduces response time from ~800ms (cold start) to <10ms when cached
- Cache automatically invalidates after 5 minutes

**Recommended Frontend Caching:**

For optimal performance, implement client-side caching for semi-static data:

```typescript
// Example: localStorage cache with TTL
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCachedData(key: string) {
  const cached = localStorage.getItem(key);
  if (!cached) return null;

  const { data, timestamp } = JSON.parse(cached);
  if (Date.now() - timestamp > CACHE_TTL) {
    localStorage.removeItem(key);
    return null;
  }

  return data;
}

function setCachedData(key: string, data: any) {
  localStorage.setItem(key, JSON.stringify({
    data,
    timestamp: Date.now()
  }));
}

// Usage for enigmas
async function fetchEnigmas() {
  const cached = getCachedData('enigmas');
  if (cached) return cached;

  const response = await api.get('/enigmas');
  setCachedData('enigmas', response.data);
  return response.data;
}
```

**Endpoints recommended for frontend caching (5 min TTL):**
- `GET /enigmas` - Enigmas list (changes rarely)
- `GET /parcours` - Parcours list (changes rarely)
- `GET /game/status` - Game status (changes once at game start)

**Endpoints that should NOT be cached:**
- `GET /progress` - Team progress (changes frequently)
- `GET /teams/{teamId}` - Team details (membership changes)
- `POST /progress/attempt` - Password attempts (always fresh)
- Any mutation endpoints (POST, PUT, DELETE)

**Cache invalidation:**
- Clear `enigmas` cache when admin modifies enigmas
- Clear `parcours` cache when admin modifies parcours
- Clear on user logout
- Automatic expiration after 5 minutes
