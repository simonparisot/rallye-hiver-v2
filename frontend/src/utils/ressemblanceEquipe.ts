/**
 * Détrompeur à la création d'une équipe : repère les équipes existantes dont
 * le nom ressemble à celui qu'on s'apprête à créer, pour proposer de les
 * rejoindre plutôt que d'en ouvrir une nouvelle (cas réel : « les
 * malcomprenants », puis « Mal comprenants » et « Malcomprenants »).
 *
 * Fonctions pures, sans dépendance : testées dans ressemblanceEquipe.test.ts.
 *
 * Clé d'un nom (cleDuNom) :
 * - minuscules, accents retirés ;
 * - découpage en mots, lettres et chiffres séparés (« l'équipe 2 » donne
 *   « l », « equipe », « 2 ») : espaces et ponctuation ne comptent pas ;
 * - les marqueurs mis de côté : les nombres, et une lettre isolée en fin de
 *   nom (« Team A ») ;
 * - un article en tête retiré (le, la, les, l', the, un, une, des), puis un
 *   mot générique (équipe, team, famille, amis, clan, groupe, bande, tribu)
 *   suivi éventuellement de « de », « des », « du »… : « L'équipe des
 *   Martin », « Les amis de Lucie ». Jamais le dernier mot restant ;
 * - le « s » final de chaque mot de plus de 2 lettres retiré (pluriels) ;
 * - mots recollés, sans espace : c'est `lettres`.
 *
 * Deux noms sont proches si :
 * - ils n'ont pas tous deux des marqueurs différents : « Équipe 1 » /
 *   « Équipe 2 », « Rallye 12 » / « Rallye 13 », « Team A » / « Team B » sont
 *   numérotés exprès. Un marqueur d'un seul côté n'empêche rien :
 *   « malcomprenants 2027 » ressemble à « les malcomprenants » ;
 * - et leurs `lettres` sont égales ;
 * - ou à une distance de Levenshtein d'au plus 1 quand la plus courte fait
 *   de 4 à 8 caractères, d'au plus 2 au-delà. Sous 4 caractères, seule
 *   l'égalité compte : « botw » / « bot » ou « chat » / « rat » sont trop
 *   courts pour qu'une lettre d'écart soit une faute de frappe. Le mot
 *   générique étant retiré avant, « Équipe Martin » / « Équipe Morin » se
 *   jugent sur « martin » / « morin » (seuil 1, distance 2) ;
 * - ou l'une contient l'autre, les deux faisant au moins 5 caractères
 *   (« tortue » dans « tortueninja »). À 4 caractères, « chat » serait dans
 *   « chaton » : « Les chats » et « Les chatons » ne se ressemblent pas.
 */

const ARTICLES = new Set(['le', 'la', 'les', 'l', 'the', 'un', 'une', 'des']);
const GENERIQUES = new Set(['equipe', 'team', 'famille', 'ami', 'amis', 'clan', 'groupe', 'bande', 'tribu']);
const LIAISONS = new Set(['de', 'des', 'du', 'd', 'of', 'the', 'le', 'la', 'les', 'l']);

/** Le seuil de Levenshtein bascule de 1 à 2 au-delà de cette longueur. */
const LONGUEUR_NOM_LONG = 8;
/** En dessous, seule l'égalité rend deux noms proches. */
const LONGUEUR_MIN_DISTANCE = 4;
/** Longueur minimale des deux noms pour l'inclusion de l'un dans l'autre. */
const LONGUEUR_MIN_INCLUSION = 5;

export interface CleNom {
  /** Le nom réduit à ses mots significatifs, recollés. */
  lettres: string;
  /** Nombres et lettre finale isolée, dans l'ordre : « 12 », « a ». */
  marqueurs: string;
}

export function cleDuNom(nom: string): CleNom {
  let mots: string[] = [...(nom
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/\p{L}+|\p{N}+/gu) ?? [])];
  const marqueurs = mots.filter((m) => /^\p{N}+$/u.test(m));
  mots = mots.filter((m) => !/^\p{N}+$/u.test(m));
  if (mots.length > 1 && mots[mots.length - 1].length === 1) marqueurs.push(mots.pop()!);
  if (mots.length > 1 && ARTICLES.has(mots[0])) mots.shift();
  if (mots.length > 1 && GENERIQUES.has(mots[0])) {
    mots.shift();
    if (mots.length > 1 && LIAISONS.has(mots[0])) mots.shift();
  }
  return {
    lettres: mots.map((m) => (m.length > 2 && m.endsWith('s') ? m.slice(0, -1) : m)).join(''),
    marqueurs: marqueurs.join(' '),
  };
}

/** Le nom réduit à ses mots significatifs (voir cleDuNom). */
export function normaliserNom(nom: string): string {
  return cleDuNom(nom).lettres;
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
 * Degré de ressemblance de deux clés : 0 pour l'égalité, 1 + distance pour
 * une faute de frappe, 10 pour une inclusion, null s'ils ne se ressemblent
 * pas. Plus petit = plus proche.
 */
function ecart(x: CleNom, y: CleNom): number | null {
  if (x.marqueurs && y.marqueurs && x.marqueurs !== y.marqueurs) return null;
  const a = x.lettres;
  const b = y.lettres;
  // Nom fait seulement de chiffres : égalité stricte.
  if (!a || !b) return !a && !b && x.marqueurs && x.marqueurs === y.marqueurs ? 0 : null;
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
  return ecart(cleDuNom(a), cleDuNom(b)) !== null;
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
  const cible = cleDuNom(nom);
  if (!cible.lettres && !cible.marqueurs) return [];
  return equipes
    .map((equipe) => ({ equipe, e: ecart(cible, cleDuNom(equipe.teamName)) }))
    .filter((x): x is { equipe: T; e: number } => x.e !== null)
    .sort((x, y) => x.e - y.e || (y.equipe.memberCount ?? 0) - (x.equipe.memberCount ?? 0))
    .slice(0, max)
    .map((x) => x.equipe);
}
