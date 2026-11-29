import React, { useState } from 'react';
import { accorder, majuscule, useEdition, type Edition } from '../editions';
import FenetreLecture from './FenetreLecture';
import { useStatutJeu, phaseParDefaut } from '../services/statutJeu';
import ReglesOrga2027 from '../editions/regles-2027';
import './ReglesDuJeu.css';

/**
 * Les règles du jeu, dans une fenêtre qu'on ouvre depuis le panneau de
 * l'équipe et depuis le menu du téléphone.
 *
 * Le texte suit l'habillage affiché : sous l'habillage neutre, il ne doit
 * rien laisser deviner du thème. Tous les mots du jeu (énigme, parcours,
 * équipe, aide) passent donc par `useEdition().vocabulaire`, avec leurs
 * accords, et les dates viennent de l'édition. Rien ici ne doit être écrit
 * avec le vocabulaire d'un thème particulier.
 *
 * Exception : sous son thème officiel, une édition peut fournir le texte de
 * l'orga, écrit avec le vocabulaire du thème (REGLES_OFFICIELLES). Il ne
 * s'affiche qu'avec ce thème : la clé de l'habillage neutre (« 2027-neutre »)
 * n'y figure pas, et la fenêtre ouverte change de texte à chaud quand
 * l'habillage bascule.
 *
 * La fenêtre elle-même (plein écran sur téléphone, focus au texte, Échap,
 * piège à focus, retour du focus) est la coquille commune FenetreLecture.
 */

const FUSEAU = 'Europe/Paris';

/** « lundi 21 décembre 2026 à 21 h 50 », ou sans l'heure si l'édition n'en donne pas. */
function dateLongue(iso: string): string {
  const d = new Date(iso);
  const jour = d.toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSEAU,
  });
  if (!iso.includes('T')) return jour;
  const parties = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: FUSEAU,
  }).formatToParts(d);
  const heure = Number(parties.find((p) => p.type === 'hour')?.value);
  const minute = parties.find((p) => p.type === 'minute')?.value;
  return `${jour} à ${heure}\u00a0h\u00a0${minute}`;
}

/** « trois mois », arrondi au mois. */
function duree(edition: Edition): string {
  const jours = (new Date(edition.endsAt).getTime() - new Date(edition.startsAt).getTime()) / 86400000;
  const mois = Math.max(1, Math.round(jours / 30.4));
  const enLettres = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six'][mois] ?? String(mois);
  return `${enLettres} mois`;
}

/**
 * Le texte de l'orga, par clé de thème (`edition.theme.key`). Seules les clés
 * des thèmes officiels y figurent, jamais celle d'un habillage neutre.
 */
const REGLES_OFFICIELLES: Record<string, React.FC> = {
  '2027': ReglesOrga2027,
};

/** Le texte générique, qui suit le vocabulaire de l'habillage affiché. */
const ReglesGeneriques: React.FC = () => {
  const edition = useEdition();
  const v = edition.vocabulaire;
  const { enigme: E, parcours: P, equipe: T } = v;
  const S = v.souffleur;
  // Phase lue sur le serveur (GET /game/status) : la phrase sur les
  // préliminaires disparaît au lancement.
  const { data: statut } = useStatutJeu();
  const avantLancement = (statut?.phase ?? phaseParDefaut()) === 'avant-lancement';

  return (
    <>
      <section className="regles-section">
        <h3>Le principe</h3>
        <p>
          Chaque hiver, le Rallye d'Hiver vous fait découvrir Paris à travers un thème gardé
          secret jusqu'au lancement. Pendant {duree(edition)}, votre {T.singulier} résout
          des {E.pluriel} depuis chez {accorder(T, 'elle', 'lui')}, et part à la découverte
          de lieux de Paris en rapport avec le thème, en suivant des {P.pluriel}.
        </p>
        {avantLancement && (
          <p data-testid="regles-preliminaires">
            Avant le lancement, deux {E.pluriel} préliminaires vous attendent. Leur solution
            vous donnera un avant-goût du thème.
          </p>
        )}
        <p>
          Le {edition.label} se joue du {dateLongue(edition.startsAt)} (solstice d'hiver)
          au {dateLongue(edition.endsAt)} (équinoxe de printemps). Rien ne presse : avancez à
          votre rythme, les soirs, les week-ends, entre amis ou en famille.
        </p>
      </section>

      <section className="regles-section">
        <h3>Votre {T.singulier}</h3>
        <ul>
          <li>{majuscule(T.un)} compte en général de 2 à 7 personnes, sans limite stricte.</li>
          <li>
            Chacun s'inscrit avec sa propre adresse e-mail, puis crée {T.un} ou demande à en
            rejoindre {accorder(T, 'une', 'un')}. Le chef {T.du} accepte ou refuse les demandes
            depuis l'onglet « {v.monEquipe} ».
          </li>
          <li>
            La participation coûte 29 € par {T.singulier}, quel que soit le nombre de membres.
            Un seul paiement ouvre le jeu à tous les membres pour toute la durée du Rallye.
          </li>
          <li>
            Tout ce que fait un membre (mot de passe trouvé, {P.singulier}{' '}
            {accorder(P, 'validée', 'validé')}, indice obtenu) vaut pour toute {T.le}.
          </li>
        </ul>
      </section>

      <section className="regles-section">
        <h3>{majuscule(E.les)}</h3>
        <ul>
          <li>
            Le Rallye compte une vingtaine {E.dePluriel}, à télécharger en PDF depuis
            l'onglet « {E.Pluriel} ». {accorder(E, 'Elles', 'Ils')} se résolvent depuis chez
            vous, sans connaissance pointue : de la logique, de l'observation, de la
            communication entre vous, et une bonne dose de « et si j'essayais ça ? ».
          </li>
          <li>
            Chaque {E.singulier} mène à un mot de passe. Saisissez-le sous l'énoncé : le site
            vous dit aussitôt s'il est juste.
          </li>
          <li>
            Les majuscules, les accents, les espaces et la ponctuation ne comptent pas :
            « Hôtel de Ville », « hoteldeville » et « HÔTEL-DE-VILLE ! » sont équivalents.
          </li>
          <li>Les essais sont illimités.</li>
          <li>
            {majuscule(E.les)} sont de difficulté variable, et ne sont pas à résoudre dans
            l'ordre.
          </li>
        </ul>
      </section>

      <section className="regles-section">
        <h3>{majuscule(P.les)}</h3>
        <ul>
          <li>
            Une dizaine de lieux sont à visiter, dans Paris ou tout près : parcs, quartiers,
            musées, monuments… Chaque lieu se découvre en suivant {P.un}, un document à
            télécharger et à imprimer depuis l'onglet « {P.Pluriel} ».
          </li>
          <li>
            {majuscule(P.le)} vous donne le nom du lieu, guide votre marche et pose des
            questions en chemin.
          </li>
          <li>
            {accorder(P, 'Certaines', 'Certains')} {P.pluriel} s'ouvrent dès le début ;
            d'autres se débloquent dès que votre {T.singulier} a résolu{' '}
            {accorder(E, "l'une", "l'un")} des {E.pluriel} qui leur sont{' '}
            {accorder(E, 'associées', 'associés')}. {majuscule(P.un)}{' '}
            {accorder(P, 'verrouillée', 'verrouillé')} affiche la liste de ces {E.pluriel}.
          </li>
          <li>
            Au bout {P.du}, vous trouverez un mot de passe. Saisissez-le dans l'onglet
            « {P.Pluriel} » pour valider que votre {T.singulier} a bien fait {P.le}.
          </li>
        </ul>
      </section>

      <section className="regles-section">
        <h3>{majuscule(S.le)}</h3>
        <ul>
          <li>
            Bloqués sur {E.un} ? Sur {accorder(E, 'certaines', 'certains')} {E.pluriel},{' '}
            {S.le} peut vous débloquer. Décrivez-lui où vous en êtes : ce que vous avez
            essayé, trouvé, ce qui vous bloque. {accorder(S, 'Elle', 'Il')} choisit, parmi
            les indices préparés par les organisateurs, celui qui vous fera avancer sans tout
            dévoiler.
          </li>
          <li>Les indices obtenus restent affichés sous {E.le}.</li>
          <li>
            {majuscule(S.le)} n'est pas disponible sur {accorder(E, 'toutes', 'tous')}{' '}
            {E.les}, ni forcément dès le premier jour : les organisateurs l'ouvrent{' '}
            {E.singulier} par {E.singulier}.
          </li>
          <li>Les indices ne coûtent aucun point.</li>
        </ul>
      </section>

      <section className="regles-section">
        <h3>L'esprit du jeu</h3>
        <ul>
          <li>
            Le plaisir du Rallye, c'est de chercher. Ne partagez pas les mots de passe ni les
            solutions avec d'autres {T.pluriel}, et ne les publiez pas.
          </li>
          <li>
            Lors des {P.pluriel}, respectez les lieux, leurs horaires et les personnes qui y
            travaillent ou y vivent.
          </li>
        </ul>
      </section>
    </>
  );
};

const ReglesContenu: React.FC = () => {
  const ReglesOfficielles = REGLES_OFFICIELLES[useEdition().theme.key];
  return ReglesOfficielles ? <ReglesOfficielles /> : <ReglesGeneriques />;
};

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

const ReglesDuJeu: React.FC<ReglesDuJeuProps> = ({ ouverte, onFermer, retourFocus }) => (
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
    <ReglesContenu />
  </FenetreLecture>
);

/** Le bouton du panneau de l'équipe, avec sa fenêtre. */
export const BoutonReglesDuJeu: React.FC = () => {
  const [ouverte, setOuverte] = useState(false);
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
      <ReglesDuJeu ouverte={ouverte} onFermer={() => setOuverte(false)} />
    </>
  );
};

export default ReglesDuJeu;
