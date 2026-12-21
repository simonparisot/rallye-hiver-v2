import React, { useCallback, useRef, useState } from 'react';
import { Enigma, Parcours } from '../types';
import { useEdition } from '../editions';
import './TelechargerTout.css';

/**
 * « Tout télécharger (PDF) » : les intrigues et les tournées ouvertes, en un
 * seul fichier.
 *
 * L'état vit dans un crochet, partagé entre le bouton de la page et l'entrée
 * du menu du téléphone : un seul assemblage à la fois, quel que soit le
 * bouton pressé. Le bouton n'est jamais grisé ; pendant la préparation, un
 * nouveau clic ne relance rien.
 */

type Etat =
  | { phase: 'repos' }
  | { phase: 'preparation'; faits: number; total: number }
  | { phase: 'pret'; documents: number; echecs: number }
  | { phase: 'vide' }
  | { phase: 'erreur' };

export interface TelechargementTout {
  etat: Etat;
  lancer: () => void;
  libelle: string;
  /** Phrase d'état après coup (prêt, échecs), ou null. */
  message: string | null;
  enCours: boolean;
}

export function useTelechargementTout(
  enigmas: Enigma[],
  parcours: Parcours[],
  avecParcours: boolean
): TelechargementTout {
  const edition = useEdition();
  const v = edition.vocabulaire;
  const [etat, setEtat] = useState<Etat>({ phase: 'repos' });
  // Le verrou est une référence : un double clic arrive avant le rendu.
  const enCours = useRef(false);

  // Les listes du moment du clic, sans recréer `lancer` à chaque rendu.
  const donnees = useRef({ enigmas, parcours, avecParcours, v, annee: edition.year });
  donnees.current = { enigmas, parcours, avecParcours, v, annee: edition.year };

  const lancer = useCallback(() => {
    if (enCours.current) return;
    enCours.current = true;
    (async () => {
      try {
        const d = donnees.current;
        const outils = await import('../utils/pdfUnique');
        const documents = outils.listerDocuments(d.enigmas, d.parcours, d.v, { avecParcours: d.avecParcours });
        if (documents.length === 0) {
          setEtat({ phase: 'vide' });
          return;
        }
        setEtat({ phase: 'preparation', faits: 0, total: documents.length });
        const nom = outils.nomDeFichier(d.annee, d.v);
        const resultat = await outils.assemblerPdf(documents, {
          titre: nom.replace(/\.pdf$/, ''),
          onProgression: (faits, total) => setEtat({ phase: 'preparation', faits, total }),
        });
        outils.proposerTelechargement(resultat.octets, nom);
        setEtat({ phase: 'pret', documents: documents.length, echecs: resultat.echecs.length });
      } catch {
        setEtat({ phase: 'erreur' });
      } finally {
        enCours.current = false;
      }
    })();
  }, []);

  const libelle =
    etat.phase === 'preparation'
      ? `Préparation… ${etat.faits}/${etat.total}`
      : 'Tout télécharger (PDF)';

  let message: string | null = null;
  if (etat.phase === 'pret') {
    message = etat.echecs === 0
      ? `PDF prêt : ${etat.documents} document${etat.documents > 1 ? "s" : ""}.`
      : `PDF prêt, mais ${etat.echecs} document${etat.echecs > 1 ? 's' : ''} sur ${etat.documents} `
        + `${etat.echecs > 1 ? 'sont indisponibles' : 'est indisponible'} (page de remplacement dans le fichier).`;
  } else if (etat.phase === 'vide') {
    message = 'Aucun document à télécharger pour le moment.';
  } else if (etat.phase === 'erreur') {
    message = "Le PDF n'a pas pu être préparé. Réessayez dans un instant.";
  }

  return { etat, lancer, libelle, message, enCours: etat.phase === 'preparation' };
}

interface BoutonProps {
  telechargement: TelechargementTout;
  className?: string;
  testId?: string;
}

/** Le bouton et sa ligne d'état. */
export const BoutonTelechargerTout: React.FC<BoutonProps> = ({ telechargement, className = '', testId = 'telecharger-tout' }) => {
  const v = useEdition().vocabulaire;
  const { lancer, libelle, message, enCours, etat } = telechargement;
  return (
    <div className={`telecharger-tout ${className}`}>
      <button
        type="button"
        className="telecharger-tout-bouton"
        data-testid={testId}
        aria-busy={enCours}
        title={`${v.enigme.Pluriel} et ${v.parcours.pluriel} accessibles, en un seul PDF`}
        onClick={lancer}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 15l-5-5h3V4h4v6h3l-5 5z" /><path d="M5 18h14v2H5z" />
        </svg>
        <span>{libelle}</span>
      </button>
      {message && (
        <p
          className={`telecharger-tout-message ${etat.phase === 'erreur' || (etat.phase === 'pret' && etat.echecs > 0) ? 'telecharger-tout-alerte' : ''}`}
          data-testid={`${testId}-message`}
          role="status"
        >
          {message}
        </p>
      )}
    </div>
  );
};
