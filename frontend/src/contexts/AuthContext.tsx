import React, { createContext, useCallback, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { GameStatus, User } from '../types';
import { authAPI } from '../services/api';
import { oublierThemeMemorise, setThemeOfficiel } from '../editions';
import {
  assurerJetonFrais,
  delaiMinuterie,
  ecouterSession,
  effacerJetons,
  enregistrerJetons,
  delaiAvantRenouvellement,
  FRAICHEUR_MIN_MS,
  lireJetonAcces,
  lireJetonRafraichissement,
  SessionExpiree,
} from '../services/session';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Relecture du compte après un échec passager au chargement (réseau coupé,
 * 5XX) : les jetons sont gardés et on réessaie à ces délais, puis toutes les
 * 30 s, ainsi qu'au retour au premier plan et au retour du réseau.
 */
export const DELAIS_RELECTURE_MS = [1000, 3000, 10000, 30000];

/** Le chargement s'affiche au plus ce temps pendant les relectures. */
export const ATTENTE_MAX_CHARGEMENT_MS = 8000;

/** Vérification périodique de la fraîcheur du jeton (onglet ouvert). */
export const VERIFICATION_PERIODIQUE_MS = 60 * 1000;

/** Nouvel essai de renouvellement après un échec passager. */
export const RELANCE_APRES_ECHEC_MS = 30 * 1000;

const sessionPresente = () => !!(lireJetonAcces() || lireJetonRafraichissement());

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  // Nettoyage local de la session (jetons, thème, état React).
  const terminerSession = useCallback(() => {
    // Avant le lancement, le thème officiel n'appartient qu'aux équipes qui
    // l'ont débloqué : il quitte l'écran avec elles, sans attendre la relecture
    // du statut. Après le lancement, il est à tous et reste.
    const statut = queryClient.getQueryData<GameStatus>(['gameStatus']);
    if (statut?.phase !== 'lance') setThemeOfficiel(false);
    oublierThemeMemorise();
    effacerJetons();
    setUser(null);

    // Invalidate game status cache on logout
    // Ensures logged-out users see the real game status (not beta access)
    queryClient.invalidateQueries({ queryKey: ['gameStatus'] });
  }, [queryClient]);

  // Le jeton de rafraîchissement a été refusé (dans un intercepteur ou un
  // renouvellement planifié) : la session est terminée.
  useEffect(
    () =>
      ecouterSession((evenement) => {
        if (evenement === 'expiree') terminerSession();
      }),
    [terminerSession]
  );

  // Chargement du compte, avec relectures si l'échec est passager.
  useEffect(() => {
    let annule = false;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    let finChargement: ReturnType<typeof setTimeout> | undefined;
    let tentative = 0;
    let enCours = false;

    const finir = () => {
      if (finChargement) clearTimeout(finChargement);
      if (!annule) setLoading(false);
    };

    const charger = async () => {
      if (annule || enCours) return;
      if (minuterie) clearTimeout(minuterie);
      if (!sessionPresente()) {
        finir();
        return;
      }
      enCours = true;
      let etat: Awaited<ReturnType<typeof assurerJetonFrais>> | null = null;
      try {
        // Jeton d'accès expiré ou proche de l'expiration : on le renouvelle
        // AVANT /auth/me. Un refus explicite efface la session.
        etat = await assurerJetonFrais();
        if (etat === 'expiree' || !sessionPresente()) {
          finir();
          return;
        }
        const userData = await authAPI.getMe();
        if (annule) return;
        setUser(userData);
        finir();

        // Invalidate game status cache to ensure beta teams get correct status
        // This handles the case where user was already logged in on page load
        queryClient.invalidateQueries({ queryKey: ['gameStatus'] });
        detacher();
      } catch (error) {
        if (annule) return;
        if (error instanceof SessionExpiree || !sessionPresente()) {
          finir();
          return;
        }
        // 401 lisible alors que le jeton a pu être renouvelé (compte absent de
        // la base, par exemple) : inutile d'insister. Les jetons restent :
        // seul un refus explicite de /auth/refresh les efface.
        // Si le renouvellement a échoué pour une raison passagère, ce 401 ne
        // dit rien du compte : on réessaie comme pour une erreur réseau.
        const renouvellementPassager =
          etat === 'echec-passager' || (error as any)?.renouvellementPassager === true;
        if (axios.isAxiosError(error) && error.response?.status === 401 && !renouvellementPassager) {
          finir();
          return;
        }
        // Échec passager (réseau, 5XX, délai) : la session est gardée.
        console.warn('Lecture du compte reportée (échec passager)');
        const delai = DELAIS_RELECTURE_MS[Math.min(tentative, DELAIS_RELECTURE_MS.length - 1)];
        tentative += 1;
        minuterie = setTimeout(charger, delai);
      } finally {
        enCours = false;
      }
    };

    const relancerSiVisible = () => {
      if (document.visibilityState === 'visible' && !userRef.current) charger();
    };
    const detacher = () => {
      document.removeEventListener('visibilitychange', relancerSiVisible);
      window.removeEventListener('online', relancerSiVisible);
    };
    document.addEventListener('visibilitychange', relancerSiVisible);
    window.addEventListener('online', relancerSiVisible);

    // Le chargement ne bloque pas l'écran indéfiniment si le réseau manque.
    finChargement = setTimeout(finir, ATTENTE_MAX_CHARGEMENT_MS);
    charger();

    return () => {
      annule = true;
      if (minuterie) clearTimeout(minuterie);
      if (finChargement) clearTimeout(finChargement);
      detacher();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Renouvellement proactif tant qu'un compte est chargé : minuterie calée sur
  // le `exp` du jeton (bornée à 2^31 - 1 ms), vérification au retour au
  // premier plan, au retour du réseau et toutes les minutes. Les minuteries
  // sont gelées en arrière-plan ou en veille : le retour au premier plan
  // rattrape.
  const connecte = !!user;
  useEffect(() => {
    if (!connecte) return;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    let arrete = false;

    // Jamais moins de FRAICHEUR_MIN_MS entre deux vérifications planifiées :
    // même si le jeton paraît toujours expiré (horloge faussée), pas de boucle.
    const planifier = (delaiMin = FRAICHEUR_MIN_MS) => {
      if (minuterie) clearTimeout(minuterie);
      if (arrete) return;
      const reste = delaiAvantRenouvellement(lireJetonAcces());
      if (reste === null) return;
      minuterie = setTimeout(verifier, delaiMinuterie(Math.max(reste, delaiMin)));
    };

    const verifier = async () => {
      if (arrete) return;
      const etat = await assurerJetonFrais();
      if (etat === 'expiree' || etat === 'sans-session') return;
      // Après un échec passager, on réessaie dans 30 s.
      planifier(etat === 'echec-passager' ? RELANCE_APRES_ECHEC_MS : FRAICHEUR_MIN_MS);
    };

    const siVisible = () => {
      if (document.visibilityState === 'visible') verifier();
    };

    const desabonner = ecouterSession((evenement) => {
      if (evenement === 'renouvelee') planifier(FRAICHEUR_MIN_MS);
    });
    const periodique = setInterval(siVisible, VERIFICATION_PERIODIQUE_MS);
    document.addEventListener('visibilitychange', siVisible);
    window.addEventListener('online', siVisible);
    window.addEventListener('pageshow', siVisible);
    // Premier passage : si le jeton est déjà dans sa marge, on vérifie tout de suite.
    planifier(0);

    return () => {
      arrete = true;
      if (minuterie) clearTimeout(minuterie);
      clearInterval(periodique);
      desabonner();
      document.removeEventListener('visibilitychange', siVisible);
      window.removeEventListener('online', siVisible);
      window.removeEventListener('pageshow', siVisible);
    };
  }, [connecte]);

  const login = async (email: string, password: string) => {
    const response = await authAPI.login(email, password);

    // Store tokens
    enregistrerJetons({
      accessToken: response.accessToken,
      refreshToken: response.refreshToken,
      idToken: response.idToken,
    });

    // Set user
    setUser(response.user);
    setLoading(false);

    // CRITICAL: Invalidate game status cache after login
    // This forces React Query to refetch game status WITH the new auth token
    // Allows beta teams to get isStarted: true even before official launch
    queryClient.invalidateQueries({ queryKey: ['gameStatus'] });
  };

  const signup = async (email: string, password: string, displayName: string) => {
    await authAPI.signup(email, password, displayName);
    // After signup, automatically log in
    await login(email, password);
  };

  const logout = () => {
    terminerSession();
  };

  const refreshUser = async () => {
    try {
      const userData = await authAPI.getMe();
      setUser(userData);
    } catch (error) {
      console.error('Failed to refresh user:', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, signup, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
};
