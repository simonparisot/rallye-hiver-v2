import React, { useRef, useState } from 'react';
import './SaisieMotDePasse.css';

/**
 * Le champ de mot de passe et son bouton, communs aux intrigues (préliminaires
 * comprises) et aux tournées.
 *
 * Le bouton n'est jamais grisé : un bouton désactivé ne dit pas pourquoi il
 * l'est, et sur téléphone on le prenait pour un bouton cassé. Un clic (ou
 * Entrée) sur un champ vide n'envoie rien : le champ passe en erreur, avec un
 * message sous lui, et le focus y revient. Pendant l'envoi, le bouton garde son
 * aspect, change de libellé et se déclare occupé ; c'est le code qui bloque le
 * double envoi.
 *
 * Sur téléphone et tablette, champ et bouton sont empilés, de même largeur et
 * de même hauteur ; sur ordinateur, ils restent côte à côte, à la même hauteur.
 * Même police pour les deux, seul le bouton est en gras.
 */
interface SaisieMotDePasseProps {
  id: string;
  valeur: string;
  onChange: (valeur: string) => void;
  /** Appelé avec le mot de passe sans espaces autour, jamais avec un champ vide. */
  onEnvoyer: (motDePasse: string) => void;
  enCours: boolean;
  libelleBouton: string;
  placeholder: string;
  testIdChamp: string;
  testIdBouton: string;
  autoCapitalize?: string;
  /** Rendu après le bouton, hors de la colonne champ + bouton (le souffleur). */
  apres?: React.ReactNode;
  className?: string;
  testIdFormulaire?: string;
  /** Rendu avant le champ, dans le formulaire (un libellé). */
  avant?: React.ReactNode;
}

export const MESSAGE_CHAMP_VIDE = 'Saisissez un mot de passe.';

const SaisieMotDePasse: React.FC<SaisieMotDePasseProps> = ({
  id, valeur, onChange, onEnvoyer, enCours, libelleBouton, placeholder,
  testIdChamp, testIdBouton, autoCapitalize, apres, className, testIdFormulaire, avant,
}) => {
  const champ = useRef<HTMLInputElement>(null);
  const [vide, setVide] = useState(false);
  const idMessage = `${id}-erreur`;

  const envoyer = (e: React.FormEvent) => {
    e.preventDefault();
    if (enCours) return;
    const motDePasse = valeur.trim();
    if (!motDePasse) {
      setVide(true);
      champ.current?.focus();
      return;
    }
    onEnvoyer(motDePasse);
  };

  return (
    <form className={`saisie-mdp ${className ?? ''}`} data-testid={testIdFormulaire} onSubmit={envoyer} noValidate>
      {avant}
      <div className="saisie-mdp-ligne">
        <div className="saisie-mdp-colonne-champ">
          <input
            ref={champ}
            id={id}
            type="text"
            className="saisie-mdp-champ"
            data-testid={testIdChamp}
            placeholder={placeholder}
            value={valeur}
            onChange={(e) => {
              if (vide) setVide(false);
              onChange(e.target.value);
            }}
            readOnly={enCours}
            autoComplete="off"
            autoCapitalize={autoCapitalize}
            aria-invalid={vide ? true : undefined}
            aria-describedby={vide ? idMessage : undefined}
          />
          {vide && (
            <p id={idMessage} className="saisie-mdp-erreur" data-testid={`${testIdChamp}-erreur`}>
              {MESSAGE_CHAMP_VIDE}
            </p>
          )}
        </div>
        <button
          type="submit"
          className="saisie-mdp-bouton"
          data-testid={testIdBouton}
          aria-busy={enCours || undefined}
        >
          {enCours ? 'Vérification…' : libelleBouton}
        </button>
      </div>
      {apres}
    </form>
  );
};

export default SaisieMotDePasse;
