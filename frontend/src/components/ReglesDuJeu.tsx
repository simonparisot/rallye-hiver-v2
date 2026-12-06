import React, { useEffect, useState } from 'react';
import { useEdition, useThemeOfficiel } from '../editions';
import FenetreLecture from './FenetreLecture';
import ReglesOrga2027 from '../editions/regles-2027';
import './ReglesDuJeu.css';

/**
 * Les règles du jeu, dans une fenêtre qu'on ouvre depuis le panneau de
 * l'équipe et depuis le menu du téléphone.
 *
 * Le texte est celui de l'orga, propre à chaque édition et écrit avec le
 * vocabulaire de son thème : il le dévoile dès sa première phrase. Il n'existe
 * donc que sous le thème officiel, après le lancement ou une fois une
 * préliminaire résolue (décision de Simon). Sous l'habillage neutre, il n'y a
 * ni bouton, ni entrée de menu, ni fenêtre : `useReglesDuJeu()` vaut null.
 *
 * Tout suit la bascule à chaud de l'habillage : le bouton et l'entrée de menu
 * apparaissent quand le thème se débloque, et disparaissent, fenêtre ouverte
 * comprise, s'il repasse au neutre.
 *
 * La fenêtre elle-même (plein écran sur téléphone, focus au texte, Échap,
 * piège à focus, retour du focus) est la coquille commune FenetreLecture.
 */

/**
 * Le texte de l'orga, par clé de thème (`edition.theme.key`). Seules les clés
 * des thèmes officiels y figurent, jamais celle d'un habillage neutre.
 */
const REGLES_OFFICIELLES: Record<string, React.FC> = {
  '2027': ReglesOrga2027,
};

/**
 * Le texte des règles à afficher maintenant, ou null s'il n'y en a pas :
 * habillage neutre, ou édition sans texte de l'orga. Se met à jour à la
 * bascule de l'habillage.
 */
export function useReglesDuJeu(): React.FC | null {
  const officiel = useThemeOfficiel();
  const cle = useEdition().theme.key;
  return (officiel && REGLES_OFFICIELLES[cle]) || null;
}

interface ReglesDuJeuProps {
  ouverte: boolean;
  onFermer: () => void;
  /**
   * Où rendre le focus à la fermeture, quand ce qui a ouvert la fenêtre a
   * disparu entre-temps (le tiroir du téléphone se referme en l'ouvrant).
   * Par défaut, l'élément qui avait le focus à l'ouverture.
   */
  retourFocus?: React.RefObject<HTMLElement | null>;
}

const ReglesDuJeu: React.FC<ReglesDuJeuProps> = ({ ouverte, onFermer, retourFocus }) => {
  const Regles = useReglesDuJeu();
  // Retour au neutre fenêtre ouverte : on la ferme pour de bon, sans quoi
  // elle se rouvrirait toute seule au prochain déblocage.
  useEffect(() => {
    if (!Regles && ouverte) onFermer();
  }, [Regles, ouverte, onFermer]);
  if (!Regles) return null;
  return (
    <FenetreLecture
      ouverte={ouverte}
      onFermer={onFermer}
      retourFocus={retourFocus}
      titre="Règles du jeu"
      idTitre="regles-titre"
      libelleFermer="Fermer les règles du jeu"
      prefixeTestId="regles"
      testIdFenetre="regles-du-jeu"
    >
      <Regles />
    </FenetreLecture>
  );
};

/**
 * Le bouton du panneau de l'équipe, avec sa fenêtre. Rien sous l'habillage neutre.
 * `retourFocus` : où rendre le focus si la fenêtre se ferme d'elle-même au
 * retour du neutre, le bouton ayant disparu avec elle.
 */
export const BoutonReglesDuJeu: React.FC<{ retourFocus?: React.RefObject<HTMLElement | null> }> = ({ retourFocus }) => {
  const [ouverte, setOuverte] = useState(false);
  const Regles = useReglesDuJeu();
  const fermer = React.useCallback(() => setOuverte(false), []);
  useEffect(() => {
    if (!Regles) setOuverte(false);
  }, [Regles]);
  if (!Regles) return null;
  return (
    <>
      <button
        type="button"
        className="regles-ouvrir"
        data-testid="regles-ouvrir"
        aria-haspopup="dialog"
        onClick={() => setOuverte(true)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5v14z" />
          <path d="M4 19.5A2.5 2.5 0 006.5 22H20v-5" />
        </svg>
        Règles du jeu
      </button>
      <ReglesDuJeu ouverte={ouverte} onFermer={fermer} retourFocus={retourFocus} />
    </>
  );
};

export default ReglesDuJeu;
