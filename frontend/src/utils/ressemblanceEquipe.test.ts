import { cleDuNom, distanceLevenshtein, equipesProches, nomsProches, normaliserNom } from './ressemblanceEquipe';

/** Les noms d'équipes présents en production le 6 décembre 2026. */
const NOMS_PROD = [
  'Les bachibouzouks', 'Les Bretzels', 'Nopanic', 'Les Orcades', 'divertimento',
  'Les Sherlocks', 'Les Kekseksa', 'WHOAREYOU', 'Les Villepreusiens',
  'les malcomprenants', 'Les chats', 'Le club des cinq', 'Turandot', 'Les tortues',
  'Mal comprenants', 'Les Romanevsky', 'Malcomprenants', 'BOTW', 'City Zen',
];

/** Les seules paires proches attendues parmi les noms de production. */
const PAIRES_PROCHES = [
  ['les malcomprenants', 'Mal comprenants'],
  ['les malcomprenants', 'Malcomprenants'],
  ['Mal comprenants', 'Malcomprenants'],
].map((p) => p.slice().sort().join(' | '));

describe('normaliserNom', () => {
  test.each([
    ['les malcomprenants', 'malcomprenant'],
    ['Mal comprenants', 'malcomprenant'],
    ['Malcomprenants', 'malcomprenant'],
    ['Le club des cinq', 'clubdecinq'],
    ["L'Équipe d'été !", 'ete'],
    ['Les amis de Lucie', 'lucie'],
    ['Équipe Martin', 'martin'],
    ['Team Rocket', 'rocket'],
    ['Équipe', 'equipe'],
    ['LES MALCOMPRENANTS !', 'malcomprenant'],
    ['Les mal-comprenants', 'malcomprenant'],
    ['malcomprenants 2027', 'malcomprenant'],
    ['The Avengers', 'avenger'],
    ['WHOAREYOU', 'whoareyou'],
    ['City Zen', 'cityzen'],
    ['BOTW', 'botw'],
    // Un article seul n'est pas retiré : le nom resterait vide.
    ['Les', 'le'],
    ['  !!  ', ''],
  ])('%s → %s', (nom, attendu) => {
    expect(normaliserNom(nom)).toBe(attendu);
  });
});

describe('cleDuNom : marqueurs', () => {
  test.each([
    ['Équipe 1', { lettres: 'equipe', marqueurs: '1' }],
    ['Rallye 12', { lettres: 'rallye', marqueurs: '12' }],
    ['Team A', { lettres: 'team', marqueurs: 'a' }],
    ['malcomprenants 2027', { lettres: 'malcomprenant', marqueurs: '2027' }],
    ['2027', { lettres: '', marqueurs: '2027' }],
    ['Les Bretzels', { lettres: 'bretzel', marqueurs: '' }],
  ])('%s', (nom, attendu) => {
    expect(cleDuNom(nom)).toEqual(attendu);
  });
});

describe('distanceLevenshtein', () => {
  test.each([
    ['', '', 0], ['abc', '', 3], ['chat', 'chats', 1], ['chat', 'chaton', 2],
    ['kitten', 'sitting', 3], ['nopanic', 'nopanik', 1],
  ] as const)('%s / %s = %i', (a, b, d) => {
    expect(distanceLevenshtein(a, b)).toBe(d);
    expect(distanceLevenshtein(b, a)).toBe(d);
  });
});

describe('noms de production', () => {
  const paires: string[] = [];
  for (let i = 0; i < NOMS_PROD.length; i++) {
    for (let j = i + 1; j < NOMS_PROD.length; j++) {
      paires.push([NOMS_PROD[i], NOMS_PROD[j]].sort().join(' | '));
    }
  }

  test.each(paires)('%s', (paire) => {
    const [a, b] = paire.split(' | ');
    expect(nomsProches(a, b)).toBe(PAIRES_PROCHES.includes(paire));
    expect(nomsProches(b, a)).toBe(PAIRES_PROCHES.includes(paire));
  });
});

describe('cas limites', () => {
  test.each([
    // Fautes de frappe, pluriels, articles, accents, casse : proches.
    ['Les Bretzel', 'Les Bretzels', true],
    ['bretzels', 'Les Bretzels', true],
    ['Nopanik', 'Nopanic', true],
    ['No panic', 'Nopanic', true],
    ['Les Sherlok', 'Les Sherlocks', true],
    ["L'Orcade", 'Les Orcades', true],
    ['Divertimiento', 'divertimento', true],
    ['Les Villeprusiens', 'Les Villepreusiens', true], // 2 lettres d'écart, nom long
    ['Les tortues ninja', 'Les tortues', true], // inclusion
    ['Turandot', 'Turandots', true],
    ['Les Chats', 'les chats', true],
    ['Le chat', 'Les chats', true],
    // Noms distincts : pas proches.
    ['Les chats', 'Les chatons', false], // « chat » trop court pour l'inclusion
    ['Les chats', 'Les rats', false], // 1 lettre d'écart mais « rat » trop court
    ['BOTW', 'BOT', false],
    ['Les Orcades', 'Les Arcades', true], // 1 lettre sur 6 : on préfère avertir
    ['Nopanic', 'Panique', false],
    ['Le club des cinq', 'Le club des six', false],
    ['Les Romanevsky', 'Les Romanov', false],
    // Vrais doublons, malgré casse, ponctuation, tiret ou millésime.
    ['LES MALCOMPRENANTS !', 'les malcomprenants', true],
    ['malcomprenants 2027', 'les malcomprenants', true],
    ['Les mal-comprenants', 'les malcomprenants', true],
    ['Nopanik', 'Nopanic', true],
    ['Équipe 1', 'Équipe 1', true],
    ['2027', '2027', true],
    ['Les amis de Lucie', 'Lucie', true],
    ["L'équipe des Bretzels", 'Les Bretzels', true],
    // Noms numérotés ou lettrés exprès : pas proches.
    ['Équipe 1', 'Équipe 2', false],
    ['Rallye 12', 'Rallye 13', false],
    ['Team A', 'Team B', false],
    ['Les Bretzels A', 'Les Bretzels B', false],
    ['malcomprenants 2026', 'malcomprenants 2027', false],
    ['2027', '2028', false],
    // Mot générique retiré avant le seuil : « martin » / « morin », seuil 1.
    ['Équipe Martin', 'Équipe Morin', false],
    ['Famille Martin', 'Famille Morin', false],
    ['Les amis de Martin', 'Les amis de Morin', false],
    ['Équipe Martin', 'Équipe Martine', true],
  ] as const)('%s / %s → %s', (a, b, attendu) => {
    expect(nomsProches(a, b)).toBe(attendu);
  });
});

describe('equipesProches', () => {
  const equipes = NOMS_PROD.map((teamName, i) => ({ teamId: `t${i}`, teamName, memberCount: 1 }));
  equipes[9].memberCount = 3; // les malcomprenants

  test('nouvelle « Mal comprenant » : les trois malcomprenants, la plus nombreuse en tête', () => {
    expect(equipesProches('Mal comprenant', equipes).map((e) => e.teamName)).toEqual([
      'les malcomprenants', 'Mal comprenants', 'Malcomprenants',
    ]);
  });

  test('égalité avant faute de frappe, et 3 au maximum', () => {
    const liste = [
      { teamName: 'Les tortues ninja', memberCount: 5 },
      { teamName: 'Tortue', memberCount: 1 },
      { teamName: 'Les tortuez', memberCount: 2 },
      { teamName: 'Les Tortues', memberCount: 4 },
    ];
    expect(equipesProches('les tortues', liste).map((e) => e.teamName)).toEqual([
      'Les Tortues', 'Tortue', 'Les tortuez',
    ]);
  });

  test('nom unique ou vide : aucune', () => {
    expect(equipesProches('Les Zigotos', equipes)).toEqual([]);
    expect(equipesProches('  ', equipes)).toEqual([]);
  });
});
