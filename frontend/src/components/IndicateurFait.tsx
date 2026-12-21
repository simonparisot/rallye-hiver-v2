import React from 'react';
import './IndicateurFait.css';

/**
 * Le seul signe qu'une intrigue est résolue, ou une tournée réalisée, dans les
 * listes : une petite étiquette en capitales sur ordinateur, une coche sous le
 * seuil du téléphone. L'entrée elle-même s'affiche exactement comme les autres.
 *
 * Le libellé reste dans le document à toutes les largeurs (masqué visuellement
 * sur téléphone) : c'est lui que lisent les lecteurs d'écran.
 */
const IndicateurFait: React.FC<{ libelle: string; testId?: string }> = ({ libelle, testId }) => (
  <span className="indicateur-fait" data-testid={testId}>
    <span className="indicateur-fait-libelle">{libelle}</span>
    <span className="indicateur-fait-coche" aria-hidden="true">✓</span>
  </span>
);

export default IndicateurFait;
