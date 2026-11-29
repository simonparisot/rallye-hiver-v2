// Admin-specific types extending base types
import { BackendEnigma, BackendParcours, Team, TeamEnigmaProgress, EnigmaHint, NearMiss } from '../../types';

export type { EnigmaHint, NearMiss };

export interface AdminUser {
  userId: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

export interface AdminStats {
  totalTeams: number;
  totalPlayers: number;
  totalEnigmas: number;
  totalParcours: number;
  teamsWithPayment: number;
  totalAttempts: number;
  successfulAttempts: number;
}

export interface TeamWithProgress extends Team {
  totalAttempts: number;
  solvedEnigmasCount: number;
  unlockedParcoursCount: number;
  /** Tournées validées par leur mot de passe de fin (ajouté le 2026-11-29). */
  completedParcoursCount?: number;
  /** Indices obtenus sur les intrigues (ajouté le 2026-11-29). */
  hintsRequestedCount?: number;
  isBetaTeam?: boolean;
  lastActivityAt?: string;
}

/** Réponse de POST /admin/teams/{teamId}/reset : lignes effacées par table. */
export interface TeamResetResult {
  teamId: string;
  teamName: string;
  deleted: {
    hintRequests: number;
    passwordAttempts: number;
    parcoursAttempts: number;
    parcoursAccess: number;
    enigmaProgress: number;
    oieTeamState: number;
  };
  countersReset: string[];
  message: string;
}

export interface AttemptRecord {
  attemptId: string;
  teamId: string;
  teamName: string;
  enigmaId: string;
  enigmaTitle: string;
  password: string;
  success: boolean;
  /** Mauvaise tentative qui correspondait à un « presque bon » de l'intrigue. */
  nearMiss?: boolean;
  attemptedAt: string;
  attemptedBy: string;
  attemptedByName: string;
}

export interface EnigmaWithStats extends BackendEnigma {
  /** « Presques bons » mots de passe : renvoyés par /admin/enigmas seulement. */
  nearMisses?: NearMiss[];
  totalAttempts: number;
  successfulAttempts: number;
  teamsSolved: number;
}

export interface ParcoursWithStats extends BackendParcours {
  teamsUnlocked: number;
  /** Calculé par le serveur, avec la même règle que la validation. */
  hasPassword: boolean;
}

export interface CreateEnigmaRequest {
  enigmaNumber: number;
  title: string;
  correctPassword: string;
  pdfUrl: string;  // TODO: Replace with file upload once S3 integration is ready
  solution?: string;      // Demarche de resolution detaillee, fausses pistes comprises
  hints?: EnigmaHint[];   // Indices pre-ecrits, du plus precoce au plus tardif
  hintsEnabled?: boolean;            // Indices ouverts aux équipes
  hintsAvailableFrom?: string | null; // AAAA-MM-JJ ; vide = dès l'ouverture
  /** Liste complète : envoyée, elle remplace l'ancienne ; absente, rien ne change. */
  nearMisses?: NearMiss[];
  isActive: boolean;
  /** Préliminaire : jouable avant le lancement seulement, ne compte nulle part. */
  isPreliminary?: boolean;
}

export interface UpdateEnigmaRequest extends Partial<CreateEnigmaRequest> {
  enigmaId: string;
}

export interface CreateParcoursRequest {
  /** Absent à la création : le serveur place la tournée après la dernière. */
  parcoursNumber?: number;
  title: string;
  pdfUrl: string;
  /** Intrigues à résoudre toutes pour ouvrir la tournée ; vide = tournée libre. */
  requiredEnigmaIds: string[];
  /**
   * Mot de passe que les équipes trouvent à la fin de la tournée et saisissent
   * pour la valider. Vide : la tournée ne peut pas encore être validée.
   */
  correctPassword?: string;
  isActive: boolean;
}

export interface UpdateParcoursRequest extends Partial<CreateParcoursRequest> {
  parcoursId: string;
}
