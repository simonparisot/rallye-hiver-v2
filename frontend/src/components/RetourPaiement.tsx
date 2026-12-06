import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEdition } from '../editions';
import { Team, User } from '../types';

/**
 * Retour de Stripe Checkout.
 *
 * Le serveur (createCheckout) renvoie le joueur sur
 * `/team/<id>?payment=success` ou `?payment=cancelled` — des adresses de
 * l'ancienne navigation par routes. On les garde telles quelles : la route
 * attrape-tout sert GamePanels, qui lit ici le paramètre.
 *
 * Au retour d'un paiement réussi, l'équipe n'est pas forcément encore marquée
 * payée : c'est le webhook de Stripe qui le fait, parfois quelques secondes
 * après. On relit donc l'équipe à intervalles croissants, un nombre limité de
 * fois, jusqu'à voir `hasPaid`. L'adresse est ensuite nettoyée, pour qu'un
 * rechargement ne rejoue pas le message.
 */
export type IssuePaiement = 'success' | 'cancelled';
export type EtatRetourPaiement = 'attente' | 'confirme' | 'tarde' | 'annule';

/** Délais entre deux relectures de l'équipe : environ 20 s en tout. */
export const DELAIS_RELECTURE = [1500, 2000, 3000, 4000, 5000, 5000];

function lireIssue(): IssuePaiement | null {
  const p = new URLSearchParams(window.location.search).get('payment');
  return p === 'success' || p === 'cancelled' ? p : null;
}

/** Retire `payment` de l'adresse ; `/team/<id>` n'existe plus, on revient à la racine. */
function nettoyerAdresse() {
  const url = new URL(window.location.href);
  url.searchParams.delete('payment');
  const chemin = url.pathname.startsWith('/team/') ? '/' : url.pathname;
  window.history.replaceState(window.history.state, '', chemin + url.search + url.hash);
}

export function useRetourPaiement(user: User | null, team: Team | undefined, equipeEnAttente: boolean) {
  const [issue, setIssue] = useState<IssuePaiement | null>(lireIssue);
  const [tentatives, setTentatives] = useState(0);
  const queryClient = useQueryClient();
  const teamId = user?.teamId ?? null;

  let etat: EtatRetourPaiement | null = null;
  if (issue === 'cancelled') etat = 'annule';
  else if (issue === 'success') {
    if (team?.hasPaid) etat = 'confirme';
    else if (!teamId || tentatives >= DELAIS_RELECTURE.length) etat = 'tarde';
    else etat = 'attente';
  }

  // Relecture : seulement une fois la première lecture de l'équipe terminée.
  const relire = !!user && etat === 'attente' && !equipeEnAttente;
  useEffect(() => {
    if (!relire) return;
    const minuterie = window.setTimeout(() => {
      setTentatives((n) => n + 1);
      // Invalide la clé partagée : GamePanels et StatsPanel relisent ensemble.
      queryClient.invalidateQueries({ queryKey: ['team', teamId] });
    }, DELAIS_RELECTURE[tentatives]);
    return () => window.clearTimeout(minuterie);
  }, [relire, tentatives, teamId, queryClient]);

  // Adresse nettoyée une fois l'issue établie, pour un joueur connecté.
  const nettoyee = useRef(false);
  useEffect(() => {
    if (nettoyee.current || !user || !etat || etat === 'attente') return;
    nettoyee.current = true;
    nettoyerAdresse();
  }, [user, etat]);

  return {
    /** Un retour de paiement est en cours d'affichage. */
    actif: issue !== null,
    etat,
    fermer: () => setIssue(null),
  };
}

const MessageRetourPaiement: React.FC<{ etat: EtatRetourPaiement; onFermer: () => void }> = ({ etat, onFermer }) => {
  const v = useEdition().vocabulaire;
  const texte = {
    attente: `Paiement reçu, merci ! Nous confirmons l'inscription de votre ${v.equipe.singulier}…`,
    confirme: `Paiement reçu, merci ! L'inscription de votre ${v.equipe.singulier} est confirmée : le jeu vous est ouvert.`,
    tarde: `Paiement reçu, merci ! Sa confirmation tarde un peu : rechargez la page dans une minute. Si rien ne change, écrivez aux organisateurs.`,
    annule: `Paiement annulé. Rien n'a été débité : vous pourrez régler l'inscription quand vous le souhaitez, ci-dessous.`,
  }[etat];
  return (
    <div data-testid="retour-paiement" data-etat={etat}
      className={`retour-paiement retour-paiement--${etat}`} role="status" aria-live="polite">
      <p>{texte}</p>
      {etat !== 'attente' && (
        <button type="button" className="retour-paiement-fermer" onClick={onFermer} aria-label="Fermer le message">
          ×
        </button>
      )}
    </div>
  );
};

export default MessageRetourPaiement;
