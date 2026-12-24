import axios from 'axios';
import {
  assurerJetonFrais,
  effacerJetons,
  jetonExpireBientot,
  lireJetonAcces,
  lireJetonRafraichissement,
  rafraichirSession,
  SessionExpiree,
  signalerSessionExpiree,
} from './session';
import {
  User,
  Team,
  TeamListItem,
  EnigmaData,
  PendingRequest,
  EnigmasListResponse,
  BackendEnigma,
  ParcoursListResponse,
  BackendParcours,
  PasswordAttemptResponse,
  TeamProgressResponse,
  AccessibleParcoursResponse,
  ParcoursAccessResponse,
  ParcoursAttemptResponse,
  HintsListResponse,
  HintRequestResponse,
  GameStatus
} from '../types';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001';

// Create axios instance
// Exporte pour que les fonctionnalites hebergees hors de ce fichier (le jeu de
// l'oie de l'edition 2027, dans src/oie/) reutilisent les memes intercepteurs
// d'authentification et de rafraichissement de jeton.
export const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Routes d'authentification publiques : jamais de renouvellement de jeton ni
// de rejeu pour elles (un 401 de /auth/login veut dire « mauvais mot de passe »).
const ROUTES_SANS_RENOUVELLEMENT = [
  '/auth/login',
  '/auth/signup',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
];

function estRouteSansRenouvellement(url?: string): boolean {
  if (!url) return false;
  const chemin = url.startsWith(API_URL) ? url.slice(API_URL.length) : url;
  return ROUTES_SANS_RENOUVELLEMENT.includes(chemin.split('?')[0]);
}

function jetonEnvoye(config: any): string | null {
  const entete = config?.headers?.Authorization ?? config?.headers?.authorization;
  if (typeof entete !== 'string') return null;
  return entete.replace(/^Bearer /i, '') || null;
}

// Avant chaque requête : si le jeton d'accès est expiré ou proche de
// l'expiration, on le renouvelle d'abord (un seul renouvellement partagé). En
// cas d'échec passager, la requête part avec le jeton actuel.
api.interceptors.request.use(async (config) => {
  if (!estRouteSansRenouvellement(config.url)) {
    await assurerJetonFrais();
  }
  const token = lireJetonAcces();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Après un refus d'authentification : renouvellement unique puis rejeu, une
// seule fois par requête. On ne déconnecte jamais sur une erreur passagère :
// seule une réponse explicite de /auth/refresh (jeton de rafraîchissement
// refusé) efface la session, dans rafraichirSession.
//
// Tant que la réponse 401 de l'autorisateur API Gateway n'a pas d'en-têtes
// CORS, le navigateur la présente comme une erreur réseau sans réponse. On
// traite donc aussi comme un 401 une erreur sans réponse dont le jeton envoyé
// est expiré d'après son `exp`.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    if (!originalRequest || originalRequest._retry || estRouteSansRenouvellement(originalRequest.url)) {
      return Promise.reject(error);
    }

    const envoye = jetonEnvoye(originalRequest);
    const refusAuth =
      error.response?.status === 401 ||
      (!error.response &&
        !axios.isCancel(error) &&
        error.code !== 'ECONNABORTED' &&
        !!envoye &&
        jetonExpireBientot(envoye, 0));
    if (!refusAuth) {
      return Promise.reject(error);
    }

    // Sans jeton de rafraîchissement, rien à renouveler : un jeton d'accès
    // refusé sans moyen de le remplacer termine la session.
    if (!lireJetonRafraichissement()) {
      if (envoye && lireJetonAcces() === envoye) {
        effacerJetons();
        signalerSessionExpiree();
      }
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    // Un autre appel a déjà renouvelé le jeton depuis l'envoi : on rejoue avec.
    const actuel = lireJetonAcces();
    let nouveau: string | null =
      actuel && actuel !== envoye && !jetonExpireBientot(actuel, 0) ? actuel : null;

    if (!nouveau) {
      try {
        nouveau = await rafraichirSession();
      } catch (refreshError) {
        // SessionExpiree : la session est déjà effacée et l'AuthProvider
        // prévenu. Échec passager : la session est gardée, la requête échoue.
        if (refreshError instanceof SessionExpiree) return Promise.reject(refreshError);
        // Marque l'erreur : ce 401 n'est pas définitif, le renouvellement
        // n'a simplement pas pu se faire (voir AuthContext).
        error.renouvellementPassager = true;
        return Promise.reject(error);
      }
    }

    originalRequest.headers = originalRequest.headers || {};
    originalRequest.headers.Authorization = `Bearer ${nouveau}`;
    return api(originalRequest);
  }
);

// Auth API
export const authAPI = {
  signup: async (email: string, password: string, displayName: string) => {
    const response = await api.post('/auth/signup', { email, password, displayName });
    return response.data;
  },

  login: async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    return response.data;
  },

  getMe: async (): Promise<User> => {
    const response = await api.get('/auth/me');
    return response.data;
  },

  forgotPassword: async (email: string) => {
    const response = await api.post('/auth/forgot-password', { email });
    return response.data;
  },

  resetPassword: async (email: string, code: string, newPassword: string) => {
    const response = await api.post('/auth/reset-password', { email, code, newPassword });
    return response.data;
  },

  /** Renouvelle le jeton d'accès (renouvellement unique partagé, voir session.ts). */
  refresh: () => rafraichirSession(),
};

// User API
export const userAPI = {
  getPendingRequests: async (): Promise<{ pendingRequests: PendingRequest[] }> => {
    const response = await api.get('/users/pending-requests');
    return response.data;
  },
};

// Team API
export const teamAPI = {
  createTeam: async (teamName: string) => {
    const response = await api.post('/teams', { teamName });
    return response.data;
  },

  listTeams: async (): Promise<{ teams: TeamListItem[] }> => {
    const response = await api.get('/teams');
    return response.data;
  },

  getTeam: async (teamId: string): Promise<Team> => {
    const response = await api.get(`/teams/${teamId}`);
    return response.data;
  },

  joinTeam: async (teamId: string) => {
    const response = await api.post(`/teams/${teamId}/join`);
    return response.data;
  },

  approveRequest: async (teamId: string, userId: string) => {
    const response = await api.post(`/teams/${teamId}/approve/${userId}`);
    return response.data;
  },

  rejectRequest: async (teamId: string, userId: string) => {
    const response = await api.post(`/teams/${teamId}/reject/${userId}`);
    return response.data;
  },

  removeMember: async (teamId: string, userId: string) => {
    const response = await api.delete(`/teams/${teamId}/members/${userId}`);
    return response.data;
  },

  cancelJoinRequest: async (teamId: string) => {
    const response = await api.delete(`/teams/${teamId}/cancel-join`);
    return response.data;
  },

  getStats: async () => {
    const response = await api.get('/teams/stats');
    return response.data;
  },
};

// Payment API
export const paymentAPI = {
  createCheckout: async (teamId: string): Promise<{ checkoutUrl: string }> => {
    const response = await api.post('/payments/create-checkout', { teamId });
    return response.data;
  },
};

// Content API
export const contentAPI = {
  checkAccess: async (): Promise<{ hasAccess: boolean; reason?: string }> => {
    const response = await api.get('/content/check-access');
    return response.data;
  },

  getEnigma: async (): Promise<{ enigmaData: EnigmaData }> => {
    const response = await api.get('/content/enigma');
    return response.data;
  },
};

// Enigma API (Game)
export const enigmaAPI = {
  listEnigmas: async (): Promise<EnigmasListResponse> => {
    const response = await api.get('/enigmas');
    return response.data;
  },

  getEnigma: async (enigmaId: string): Promise<{ enigma: BackendEnigma }> => {
    const response = await api.get(`/enigmas/${enigmaId}`);
    return response.data;
  },
};

// Parcours API (Game)
export const parcoursAPI = {
  listParcours: async (): Promise<ParcoursListResponse> => {
    const response = await api.get('/parcours');
    return response.data;
  },

  getParcours: async (parcoursId: string): Promise<{ parcours: BackendParcours }> => {
    const response = await api.get(`/parcours/${parcoursId}`);
    return response.data;
  },

  checkAccess: async (parcoursId: string): Promise<ParcoursAccessResponse> => {
    const response = await api.get(`/parcours/${parcoursId}/access`);
    return response.data;
  },

  /** Valide la tournée avec le mot de passe trouvé à sa fin. */
  submitAttempt: async (parcoursId: string, password: string): Promise<ParcoursAttemptResponse> => {
    const response = await api.post(`/parcours/${parcoursId}/attempt`, { password });
    return response.data;
  },
};

// Progress API (Game)
export const progressAPI = {
  attemptPassword: async (enigmaId: string, password: string): Promise<PasswordAttemptResponse> => {
    const response = await api.post('/progress/attempt', { enigmaId, password });
    return response.data;
  },

  getTeamProgress: async (): Promise<TeamProgressResponse> => {
    const response = await api.get('/progress');
    return response.data;
  },

  getAccessibleParcours: async (): Promise<AccessibleParcoursResponse> => {
    const response = await api.get('/progress/parcours');
    return response.data;
  },
};

// Hints API (Game)
export const hintsAPI = {
  /** Indices deja obtenus par l'equipe sur cette intrigue, et cout du prochain. */
  listHints: async (enigmaId: string): Promise<HintsListResponse> => {
    const response = await api.get(`/hints/${enigmaId}`);
    return response.data;
  },

  /**
   * Demande un indice. `requestKey` est genere par l'appelant et identifie la
   * demande : un second envoi avec la meme cle (double clic) est refuse cote
   * serveur plutot que facture deux fois.
   */
  requestHint: async (
    enigmaId: string,
    progress: string,
    requestKey: string
  ): Promise<HintRequestResponse> => {
    const response = await api.post(`/hints/${enigmaId}/request`, { progress, requestKey });
    return response.data;
  },
};

// Game Status API (public, mais le jeton est envoyé : la phase d'une équipe
// bêta et le thème débloqué dépendent de l'utilisateur)
export const gameAPI = {
  getStatus: async (): Promise<GameStatus> => {
    const response = await api.get('/game/status');
    return response.data;
  },
};
