import React from 'react';
import { edition2027 } from './2027';

/*
 * Les règles du jeu de l'édition 2027, telles que l'orga les a écrites
 * (didascalies_final.docx, novembre 2026). Elles ne s'affichent que sous le
 * thème officiel : le texte révèle le thème dès sa première phrase. Sous
 * l'habillage neutre, il n'y a pas de règles du jeu du tout (ReglesDuJeu).
 *
 * Le texte est repris mot pour mot. Seules ont été corrigées la typographie
 * (espaces insécables, apostrophes, guillemets), les majuscules accentuées
 * des titres et quelques coquilles évidentes. Le fond ne se touche pas ici :
 * une modification de règle se demande à l'orga.
 *
 * Un seul écart de fond, décidé par Simon pour coller au site : le document
 * disait « Le chef de la troupe accepte ou refuse les demandes » ; sur le
 * site, tout membre peut le faire.
 *
 * Ce fichier vit dans src/editions/ parce que le texte appartient à
 * l'édition 2027 ; c'est aussi ce qui le soustrait au contrôle du
 * vocabulaire (scripts/verifier-vocabulaire.mjs), dont il emploie forcément
 * tous les mots.
 */

/**
 * Lien d'invitation au serveur Discord du foyer, porté par « ICI » comme dans
 * le document. L'URL vit dans editions/2027.ts (`lienDiscord`), partagée avec
 * le tableau de bord. Vide, « ICI » s'afficherait sans lien.
 */
export const LIEN_DISCORD = edition2027.lienDiscord ?? '';

/**
 * Date de la seconde épreuve de rapidité, insérée telle quelle après
 * « sera organisée » (la phrase ne contient pas de « le » en dur).
 * Tant que la date n'est pas fixée : « à une date communiquée plus tard, en mars 2027 ».
 * Pour annoncer la vraie date, remplacer la valeur par exemple par
 * « le mardi 16 mars 2027 » (avec le « le »).
 */
export const DATE_SECONDE_EPREUVE = 'à une date communiquée plus tard, en mars 2027';

const EMAIL_ORGA = 'rallyehiver2027@gmail.com';

/**
 * Typographie française : espace insécable avant « : ; ? ! » et à
 * l'intérieur des guillemets, pour qu'aucune ponctuation ne parte seule à la
 * ligne. Le texte du fichier s'écrit donc avec des espaces ordinaires.
 */
function fr(texte: string): string {
  return texte
    .replace(/ ([:;?!»])/g, ' $1')
    .replace(/« /g, '« ');
}

const LienDiscord: React.FC = () =>
  LIEN_DISCORD ? (
    <a href={LIEN_DISCORD} target="_blank" rel="noopener noreferrer">ICI</a>
  ) : (
    <>ICI</>
  );

const ReglesOrga2027: React.FC = () => (
  <div className="regles-orga" data-testid="regles-orga-2027">
    <section className="regles-section">
      <h3>LE PRINCIPE</h3>
      <p>
        {fr('Chaque hiver, le Rallye d’Hiver vous fait découvrir Paris à travers un thème gardé secret jusqu’au lancement. Cette année, ce sera le théâtre ! Pendant trois mois, votre troupe résoudra des intrigues depuis chez elle, et partira en tournée dans Paris, découvrir des lieux en rapport avec le théâtre.')}
      </p>
      <p>
        {fr('Nous frapperons les trois coups pour ouvrir le Rallye d’Hiver 2027 le lundi 21 décembre 2026 à 21h50 (solstice d’hiver, mais aussi et surtout la date anniversaire de la naissance de Jean Racine, en 1639) et le rideau tombera le samedi 20 mars 2027 à 21h24 (équinoxe de printemps, mais aussi et surtout la journée mondiale du théâtre pour l’enfance et la jeunesse). Rien ne presse : avancez à votre rythme, les soirs, les week-ends, entre amis ou en famille.')}
      </p>
    </section>

    <section className="regles-section">
      <h3>VOTRE TROUPE</h3>
      <p>{fr('Une troupe compte en général de 2 à 7 personnes, sans limite stricte.')}</p>
      <p>
        {fr('Chacun s’inscrit avec sa propre adresse e-mail, puis crée une troupe ou demande à en rejoindre une. Tout membre de la troupe peut accepter ou refuser les demandes depuis l’onglet « Ma troupe ».')}
      </p>
      <p>
        {fr('La participation coûte 29 € par troupe, quel que soit le nombre de membres. Un seul paiement ouvre le jeu à tous les membres pour toute la durée du Rallye.')}
      </p>
      <p>
        {fr('Tout ce que fait un membre (mot de passe trouvé pour une intrigue ou pour une tournée, indice demandé et obtenu) vaut pour toute la troupe.')}
      </p>
    </section>

    <section className="regles-section">
      <h3>LES INTRIGUES</h3>
      <p>
        {fr('Le Rallye compte une vingtaine d’intrigues, à télécharger en PDF depuis l’onglet « Intrigues » (sauf la 9, voir ci-dessous). Elles se résolvent depuis chez vous, sans connaissance pointue : de la logique, de l’observation, de la recherche sur internet (l’IA n’étant pas contrôlable, elle est autorisée), de la communication entre vous, et une bonne dose de « Et si c’était ça ? ».')}
      </p>
      <p>
        {fr('Cette année, une intrigue spécifique le « jeu de l’oie » (intrigue 9) vous permet d’interagir avec les autres équipes sur un même plateau ... elle introduit donc une notion temporelle un peu inhabituelle, et - nous l’espérons - une dynamique qui vous amusera.')}
      </p>
      <p>
        {fr('L’intrigue mystère : une 21')}<sup>ème</sup>
        {fr(' intrigue se cache sur scène ou dans les coulisses du rallye. À vous de la débusquer pour la résoudre !')}
      </p>
      <p>
        {fr('Chaque intrigue mène à un mot de passe. Saisissez-le sous l’énoncé : le site vous dit aussitôt s’il est juste. Parfois, il vous précisera simplement que vous êtes sur la bonne piste et vous relancera dans vos recherches. Les majuscules, les accents, les espaces et la ponctuation ne comptent pas : « Hôtel de Ville », « hoteldeville » et « HÔTEL-DE-VILLE ! » sont équivalents.')}
      </p>
      <p>{fr('Les essais de mots de passe sont illimités et sans impact sur le classement.')}</p>
      <p>
        {fr('Les intrigues sont de difficulté variable (indiquée en haut de l’intrigue par un symbole : le nombre de projecteurs éclairant le fauteuil reflète le degré de difficulté), et ne sont pas à résoudre dans l’ordre.')}
      </p>
      <p>
        {fr('Si vous trouvez la raison qui nous a fait retenir le numéro attribué à chaque intrigue, écrivez-le dans votre dossier réponses, pour un petit bonus.')}
      </p>
      {/* Le document laisse ici une ligne vide : les épreuves de rapidité forment un bloc à part. */}
      <p className="regles-orga-pause">
        {fr('Deux épreuves de rapidité seront ouvertes en cours de rallye. La première sera organisée le mardi 2 Février 2027. A 20h précises, une intrigue spécifique vous sera proposée. Comme elle est particulièrement intrigante, sa résolution s’effectuera logiquement en 5 actes… Chaque fois qu’une équipe pensera avoir ouvert un tiroir et trouvé un mot clé au fond de ce tiroir, elle pourra choisir de le tester sur le site, comme elle le fait pour un mot de passe. Si elle le fait et que le mot clé est valide, l’équipe en question gagnera un bonus de 15% du montant total attribué à l’épreuve, et le mot clé découvert sera indiqué à l’ensemble des équipes. La première équipe qui entrera le mot de passe final gagnera le montant total attribué à l’épreuve, dont on déduira toutefois les montants déjà attribués à des mots de passe intermédiaires. A chacun de choisir donc de prendre ses gains au fur et à mesure, quitte à remettre les autres équipes dans la course, ou à continuer de faire cavalier seul jusqu’à la résolution complète, avec le risque de voir une autre équipe empocher les bonus intermédiaires. Dévoiler ou ne pas dévoiler, telle sera la question !')}
      </p>
      <p>
        {fr(`Une seconde épreuve de rapidité sera organisée ${DATE_SECONDE_EPREUVE}. A 20h précises, une nouvelle intrigue spécifique sera proposée, et permettra aux équipes de profiter de ce rallye jusqu’au dernier moment.`)}
      </p>
    </section>

    <section className="regles-section">
      <h3>LES TOURNÉES</h3>
      <p>
        {fr('Neuf lieux sont à visiter dans Paris ou tout à côté : parcs, quartiers, musées, monuments… Chaque lieu se découvre en suivant une tournée, à laquelle nous avons attribué une lettre et une couleur.')}
      </p>
      <p>
        {fr('Un document pour chaque tournée est à télécharger et à imprimer depuis l’onglet « Tournées ». Ce document comprend dans la moitié des cas un plan qui vous aidera dans votre tournée. Il vous donne le nom du lieu, guide votre marche et pose des questions en chemin. Certaines sont doubles de par leur durée, c’est pourquoi il n’y en a que neuf.')}
      </p>
      <p>
        {fr('Trois tournées seront accessibles sur le site dès le début de l’hiver ; d’autres se débloqueront dès que votre troupe aura résolu l’une des intrigues qui leur sont associées. Une tournée verrouillée affiche la liste des intrigues associées.')}
      </p>
      <p>
        {fr('Au cours de la tournée, vous devrez découvrir un mot de passe. Saisissez-le dans l’onglet « Tournées » pour valider que votre troupe a bien fait la tournée.')}
      </p>
      <p>
        {fr('Si vous trouvez la raison qui nous a fait retenir la lettre attribuée à chaque tournée, écrivez-le dans votre dossier réponses, pour un petit bonus.')}
      </p>
      <p>
        {fr('Pour la majorité des questions, les réponses se trouvent sur place. Seules les réponses observables sur le terrain seront considérées comme exactes, même si ces réponses paraissent contestables au regard de ce qui est indiqué dans les ouvrages ou sur internet. Les réponses de certaines questions se trouvent uniquement sur internet ; ces questions sont signalées par le symbole @ (mais notez bien que pour y répondre elles nécessitent la plupart du temps un élément à observer sur le terrain).')}
      </p>
      <p>
        {fr('Nous vous recommandons de lire les questionnaires avant de vous rendre sur le terrain pour préparer votre visite (recherche de vocabulaire, d’éléments de culture générale…).')}
      </p>
      <p>
        {fr('Toutes les tournées ont été vérifiées avant le lancement du Rallye. Malgré nos soins, il est possible que certains éléments des tournées qui font l’objet d’une question disparaissent, soient cachés par des travaux ou soient modifiés. Si tel est le cas, merci de nous en avertir par mail ou sur le serveur Discord (cf. plus loin). Le cas échéant, après vérification, les questions concernées seront annulées ou modifiées. Les participants seront tous avertis par mail et dans le fil Discord associé de ces éventuels changements. Un numéro de version du fichier parcours vous permettra aussi de vous assurer que vous avez toujours la version la plus à jour …')}
      </p>
    </section>

    <section className="regles-section">
      <h3>LE SOUFFLEUR</h3>
      <p>
        {fr('Un trou de mémoire ou de logique sur une intrigue ? Sur certaines intrigues, le souffleur peut vous débloquer. Décrivez-lui où vous en êtes : ce que vous avez essayé, trouvé, ce qui vous bloque. Il répond immédiatement en choisissant, parmi les indices préparés par les organisateurs, celui qui vous fera avancer sans tout dévoiler.')}
      </p>
      <p>
        {fr('Les 3 premiers indices (à concurrence de 1 maximum par énigme) sont gratuits, comme promis à la fin du précédent rallye d’hiver, les suivants seront décomptés de votre score final.')}
      </p>
      <p>{fr('Les indices obtenus restent affichés sous l’intrigue pour toute votre troupe.')}</p>
      <p>
        {fr('Attention : le souffleur n’est pas disponible sur toutes les intrigues, ni forcément dès le premier jour : les metteurs en scène l’activent intrigue par intrigue.')}
      </p>
    </section>

    <section className="regles-section">
      <h3>L’ESPRIT DU JEU</h3>
      <p>
        {fr('Le plaisir du Rallye, c’est de chercher. Ne partagez pas les mots de passe ni les solutions avec d’autres troupes, et ne les publiez pas.')}
      </p>
      <p>
        {fr('Lors des tournées, respectez les lieux, leurs horaires et les personnes qui y travaillent ou y vivent. De manière générale, sauf si les didascalies le précisent, ne rentrez pas à l’intérieur des boutiques. Tout peut se voir à travers les vitres.')}
      </p>
    </section>

    <section className="regles-section">
      <h3>LE FOYER</h3>
      <p>
        {fr('Comme dans tous les théâtres, les participants pourront se retrouver et échanger au sein du foyer matérialisé sur le serveur Discord dédié (lien d’invitation : ')}
        <LienDiscord />
        {fr('). Il est structuré en trois catégories elles-mêmes divisées en « salons » :')}
      </p>
      <ul>
        <li>
          {fr('La catégorie PROGRAMME est faite pour vous présenter (salon « présentation des équipes ») afin que nous sachions à quelle équipe vous appartenez, pour discuter de tout (salon « papotages »), pour râler (salon « le coin des râleurs ») ou pour nous contacter en cas de problème (salon « SOS metteurs en scène »).')}
        </li>
        <li>
          {fr('La catégorie INTRIGUES est faite pour discuter entre vous sur les intrigues (un salon par intrigue). Attention : IL EST STRICTEMENT INTERDIT DE COMMUNIQUER LA RÉPONSE D’UNE INTRIGUE (bonne ou mauvaise) ou de donner des indices trop explicites. Tout message allant à l’encontre de ces règles sera immédiatement supprimé, et une pénalité sera donnée à l’équipe responsable.')}
        </li>
        <li>
          {fr('La catégorie TOURNEES est dédiée aux discussions sur les tournées. Pour faciliter la lecture du serveur, merci de respecter les salons (n’allez pas discuter d’une tournée dans un salon dédié à une intrigue !).')}
        </li>
      </ul>
      <p>
        {fr('L’utilisation de Discord est intuitive mais n’hésitez pas à demander de l’aide aux équipes qui connaissent Discord si vous rencontrez des problèmes. Nous serons aussi connectés très souvent sur le serveur et nous pourrons interagir avec vous.')}
      </p>
    </section>

    <section className="regles-section">
      <h3>LA CRITIQUE</h3>
      <p>
        {fr('Nous attendons de vous en fin de rallye un dossier de réponses. Il devra comporter votre critique sur les intrigues et tournées réalisées.')}
      </p>
      <ul>
        <li>
          {fr('Dossier intrigues : vos réponses aux intrigues devront être rédigées dans un fichier au format PDF qui devra comporter les réponses aux intrigues avec dans l’ordre :')}
          <ul className="regles-orga-coches">
            <li>
              {fr('Une couverture indiquant clairement le nom d’équipe, idéalement décorée ou agrémentée d’une œuvre ;')}
            </li>
            <li>
              {fr('La solution des intrigues 1 à 21 en précisant la façon dont vous les avez résolues : indiquez en particulier toutes les étapes ou les réponses intermédiaires (elles comptent dans les points) ;')}
            </li>
            <li>
              {fr('La solution des intrigues 22 et 23, en expliquant là encore les étapes suivies. Pour ces deux intrigues, qui sont des énigmes de rapidité, l’ordre de réponse des troupes sera pris en compte pour le classement.')}
            </li>
          </ul>
        </li>
        <li>
          {fr('Dossier tournées : les réponses aux tournées, c’est-à-dire aux différentes questions des tournées et les mots de passe associés, devront être rendues dans un tableur excel qui vous sera fourni. En option, si vous le souhaitez, vous pourrez aussi les consigner dans votre dossier-réponses à la suite des intrigues. Le dossier-réponses (format pdf) et le fichier Excel devront être envoyés AVANT LE SAMEDI 20 MARS 2027 À 21h24 par voie électronique à : ')}
          <a href={`mailto:${EMAIL_ORGA}`}>{EMAIL_ORGA}</a>.
        </li>
      </ul>
    </section>

    <section className="regles-section">
      <h3>LA CÉRÉMONIE DES MOLIÈRES</h3>
      <p>
        {fr('Nous vous inviterons à vous retrouver tous ensemble pour un diner dans Paris, afin de proclamer les résultats et se remémorer ensemble les scènes les plus marquantes de cette nouvelle représentation du Rallye d’hiver. Ce sera l’occasion d’amuser la galerie, de vous dévoiler l’envers du décor, et de placer les meilleures équipes sous les feux de la rampe.')}
      </p>
      <p>
        {fr('Le classement sera établi sur la base des réponses aux intrigues et aux questionnaires des différentes tournées, ainsi qu’aux questions bonus.')}
      </p>
      <p>{fr('Les metteurs en scène décerneront plusieurs prix spéciaux au moment de la remise des prix.')}</p>
    </section>

    <section className="regles-section">
      <h3>{fr('QUE LE SPECTACLE COMMENCE !')}</h3>
      <p>
        <strong>
          <em>
            {fr('Impatients de brûler les planches ? Maintenant, vous pouvez jouer les divas ou rester en carafe. Préférer avoir le beau rôle ou jouer les accessoires. Au pied levé ou après un travail acharné. Se prendre une veste ou casser la baraque. Si nous vous chauffons la salle, à vous de tenir l’affiche durant tout l’hiver ! Être une bête de scène ou le dindon de la farce…')}
          </em>
        </strong>
      </p>
    </section>
  </div>
);

export default ReglesOrga2027;
