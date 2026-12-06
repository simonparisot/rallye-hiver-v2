/**
 * Détrompeur à la création d'une équipe : repère les équipes existantes dont
 * le nom ressemble à celui qu'on s'apprête à créer, pour proposer de les
 * rejoindre plutôt que d'en ouvrir une nouvelle (cas réel : « les
 * malcomprenants », puis « Mal comprenants » et « Malcomprenants »).
 *
 * Fonctions pures, sans dépendance : testées dans ressemblanceEquipe.test.ts.
 *
 * Normalisation (normaliserNom) :
 * - minuscules, accents retirés ;
 * - découpage en mots sur tout ce qui n'est ni lettre ni chiffre (espaces,
 *   ponctuation, apostrophe : « l'équipe » donne « l » puis « equipe ») ;
 * - un article en tête retiré (le, la, les, l', the, un, une, des), sauf s'il
 *   est le seul mot ;
 * - le « s » final de chaque mot de plus de 2 lettres retiré (pluriels) ;
 * - mots recollés, sans espace.
 *
 * Deux noms normalisés a et b sont proches si :
 * - ils sont égaux ;
 * - ou leur distance de Levenshtein vaut au plus 1 quand le plus court fait
 *   de 4 à 8 caractères, au plus 2 quand il en fait plus de 8. En dessous de 4
 *   caractères, seule l'égalité compte : « botw » / « bot » ou « abc » / « abd »
 *   sont trop courts pour qu'une lettre de différence soit une faute de frappe
 *   plutôt qu'un autre nom ;
 * - ou l'un contient l'autre, les deux faisant au moins 5 caractères
 *   (« tortue » dans « tortueninja »). À 4 caractères, « chat » serait dans
 *   « chaton » : « Les chats » et « Les chatons » ne se ressemblent pas.
 */

const ARTICLES = new Set(['le', 'la', 'les', 'l', 'the', 'un', 'une', 'des']);

/** Le seuil de Levenshtein bascule de 1 à 2 au-delà de cette longueur. */
const LONGUEUR_NOM_LONG = 8;
/** En dessous, seule l'égalité rend deux noms proches. */
const LONGUEUR_MIN_DISTANCE = 4;
/** Longueur minimale des deux noms pour l'inclusion de l'un dans l'autre. */
const LONGUEUR_MIN_INCLUSION = 5;

export function normaliserNom(nom: string): string {
  const mots = nom
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (mots.length > 1 && ARTICLES.has(mots[0])) mots.shift();
  return mots
    .map((m) => (m.length > 2 && m.endsWith('s') ? m.slice(0, -1) : m))
    .join('');
}

/** Distance de Levenshtein (insertion, suppression, substitution). */
export function distanceLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let precedente = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const courante = [i];
    for (let j = 1; j <= b.length; j++) {
      const cout = a[i - 1] === b[j - 1] ? 0 : 1;
      courante[j] = Math.min(precedente[j] + 1, courante[j - 1] + 1, precedente[j - 1] + cout);
    }
    precedente = courante;
  }
  return precedente[b.length];
}

/**
 * Degré de ressemblance de deux noms déjà normalisés : 0 pour l'égalité,
 * 1 + distance pour une faute de frappe, 10 pour une inclusion, null s'ils
 * ne se ressemblent pas. Plus petit = plus proche.
 */
function ecart(a: string, b: string): number | null {
  if (!a || !b) return null;
  if (a === b) return 0;
  const court = Math.min(a.length, b.length);
  if (court >= LONGUEUR_MIN_DISTANCE) {
    const seuil = court > LONGUEUR_NOM_LONG ? 2 : 1;
    // Inutile de calculer la distance si les longueurs diffèrent trop.
    if (Math.abs(a.length - b.length) <= seuil) {
      const d = distanceLevenshtein(a, b);
      if (d <= seuil) return 1 + d;
    }
  }
  if (court >= LONGUEUR_MIN_INCLUSION && (a.includes(b) || b.includes(a))) return 10;
  return null;
}

export function nomsProches(a: string, b: string): boolean {
  return ecart(normaliserNom(a), normaliserNom(b)) !== null;
}

/**
 * Les équipes dont le nom ressemble à `nom`, de la plus proche à la moins
 * proche (à égalité, la plus nombreuse d'abord), `max` au plus.
 */
export function equipesProches<T extends { teamName: string; memberCount?: number }>(
  nom: string,
  equipes: readonly T[],
  max = 3,
): T[] {
  const cible = normaliserNom(nom);
  if (!cible) return [];
  return equipes
    .map((equipe) => ({ equipe, e: ecart(cible, normaliserNom(equipe.teamName)) }))
    .filter((x): x is { equipe: T; e: number } => x.e !== null)
    .sort((x, y) => x.e - y.e || (y.equipe.memberCount ?? 0) - (x.equipe.memberCount ?? 0))
    .slice(0, max)
    .map((x) => x.equipe);
}
