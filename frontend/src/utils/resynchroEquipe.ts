/**
 * Quand la page croit le compte sans équipe alors que le serveur l'y a déjà
 * rangé (demande acceptée pendant que la page était ouverte), les actions
 * d'équipe échouent en boucle : « You are already in a team ». On relit alors
 * le compte et les requêtes d'équipe, et la page se remet d'aplomb seule.
 */
import { useCallback, useEffect, useRef } from 'react';
import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';

/** Intervalle de relecture du compte tant qu'une demande est en attente. */
export const RELECTURE_ADHESION_MS = 30_000;

/**
 * Le serveur refuse l'action parce que le compte a déjà une équipe :
 * « You are already in a team » (create, join, cancelJoin) ou
 * « User is already in a team » (approve).
 */
export function estDejaEnEquipe(err: any): boolean {
  const message = err?.response?.data?.error;
  return err?.response?.status === 400
    && typeof message === 'string'
    && /already in a team/i.test(message);
}

/** Les requêtes qui décrivent l'équipe du compte, ou son absence. */
export function invaliderRequetesEquipe(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['team'] });
  queryClient.invalidateQueries({ queryKey: ['all-teams'] });
  queryClient.invalidateQueries({ queryKey: ['pending-requests'] });
}

/** Relit le compte (/auth/me) puis les requêtes d'équipe. */
export function useResynchroEquipe() {
  const { refreshUser } = useAuth();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await refreshUser();
    invaliderRequetesEquipe(queryClient);
  }, [refreshUser, queryClient]);
}

/**
 * Tant que le compte n'a pas d'équipe mais attend la réponse à une demande,
 * on relit le compte toutes les 30 s (onglet visible seulement) et au retour
 * du focus. Dès qu'un teamId arrive, la relecture s'arrête et les requêtes
 * d'équipe sont invalidées. Sans demande en attente, ou avec une équipe :
 * aucune relecture.
 */
export function useRelectureAdhesion(demandeEnAttente: boolean) {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const actif = !!user && !user.teamId && demandeEnAttente;
  // refreshUser change à chaque rendu du fournisseur : on garde la dernière
  // sans relancer la minuterie.
  const relire = useRef(refreshUser);
  relire.current = refreshUser;
  const attendait = useRef(false);

  useEffect(() => {
    if (!actif) return;
    attendait.current = true;
    const relireSiVisible = () => {
      if (document.visibilityState === 'visible') relire.current();
    };
    const minuterie = window.setInterval(relireSiVisible, RELECTURE_ADHESION_MS);
    window.addEventListener('focus', relireSiVisible);
    return () => {
      window.clearInterval(minuterie);
      window.removeEventListener('focus', relireSiVisible);
    };
  }, [actif]);

  // L'équipe arrive : on relit ce qui la décrit.
  const teamId = user?.teamId;
  useEffect(() => {
    if (teamId && attendait.current) {
      attendait.current = false;
      invaliderRequetesEquipe(queryClient);
    }
  }, [teamId, queryClient]);

  // Déconnexion : rien à invalider pour le compte suivant.
  useEffect(() => {
    if (!user) attendait.current = false;
  }, [user]);
}
