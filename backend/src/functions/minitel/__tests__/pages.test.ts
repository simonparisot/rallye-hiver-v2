import { e, urlSure } from '../html';
import { pageEnigmes, pageEquipe, pageTournees, pageAccueil, Contexte, dateParis } from '../pages';
import { vocabulaire } from '../vocabulaire';

// Rendu pur des pages du minitel : échappement, vocabulaire, aucun script.

const MALVEILLANT = '<script>alert("x")</script>&\'`';

function ctx(themeOfficiel: boolean): Contexte {
  return {
    base: '/test/minitel',
    sitePrincipal: 'https://test.rallyehiver.fr',
    v: vocabulaire(themeOfficiel),
    csrf: 'jeton"csrf',
    nomAffiche: MALVEILLANT,
  };
}

const MOTS_DU_THEME = /intrigue|tournée|troupe|souffleur|théâtre/i;

function sansScript(html: string) {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/\son[a-z]+=/i);
  expect(html).not.toMatch(/javascript:/i);
}

describe('échappement', () => {
  test('e() neutralise les caractères HTML', () => {
    expect(e(MALVEILLANT)).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;&#96;');
    expect(e(null)).toBe('');
    expect(e(3)).toBe('3');
  });

  test('urlSure() ne garde que http(s)', () => {
    expect(urlSure('https://rallyehiver-enigmas.s3.amazonaws.com/2027/a.pdf')).toBe(
      'https://rallyehiver-enigmas.s3.amazonaws.com/2027/a.pdf'
    );
    expect(urlSure('javascript:alert(1)')).toBeNull();
    expect(urlSure(' data:text/html,x')).toBeNull();
    expect(urlSure(undefined)).toBeNull();
  });

  test('noms d\'équipe, de membres et titres échappés partout', () => {
    const html = pageEquipe(ctx(false), {
      equipe: {
        teamId: 't"1',
        teamName: MALVEILLANT,
        hasPaid: false,
        leaderId: 'u1',
        membres: [{ userId: 'u1', displayName: MALVEILLANT }],
        demandes: [{ userId: 'u"2', displayName: MALVEILLANT }],
      },
      demandesEnvoyees: [],
      equipesOuvertes: [],
      message: { type: 'ko', texte: MALVEILLANT },
    });
    sansScript(html);
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('value="u&quot;2"');
    expect(html).toContain('value="jeton&quot;csrf"');

    const enigmes = pageEnigmes(ctx(false), {
      acces: true,
      avantLancement: false,
      launchAt: '2026-12-21T21:50:00+01:00',
      enigmes: [
        { id: 'e1', numero: 1, titre: MALVEILLANT, resolue: false, pdfUrl: 'javascript:alert(1)', preliminaire: false, oie: false },
      ],
      resultat: { id: 'e1', succes: false, presque: false, message: MALVEILLANT },
    });
    sansScript(enigmes);
    expect(enigmes).not.toContain('Ouvrir l\'énoncé');
  });
});

describe('vocabulaire', () => {
  const donneesEnigmes = {
    acces: true,
    avantLancement: true,
    launchAt: '2026-12-21T21:50:00+01:00',
    enigmes: [
      { id: 'p1', numero: 1, titre: 'Première', resolue: true, pdfUrl: 'https://x/p.pdf', preliminaire: true, oie: false },
    ],
  };

  test('habillage neutre : aucun mot du thème', () => {
    const pages = [
      pageEnigmes(ctx(false), donneesEnigmes),
      pageAccueil(ctx(false), {
        avantLancement: true,
        launchAt: '2026-12-21T21:50:00+01:00',
        equipe: { teamName: 'Les Nuls', hasPaid: true },
        demandesEnvoyees: [],
      }),
      pageTournees(ctx(false), { acces: true, avantLancement: true, launchAt: '2026-12-21T21:50:00+01:00', tournees: [] }),
      pageEquipe(ctx(false), { equipe: null, demandesEnvoyees: [], equipesOuvertes: [] }),
    ];
    for (const html of pages) {
      expect(html).not.toMatch(MOTS_DU_THEME);
      sansScript(html);
    }
    expect(pages[0]).toContain('Énigmes');
    expect(pages[0]).toContain('résolue');
    expect(pages[1]).toContain('lundi 21 décembre 2026 à 21 h 50');
    expect(pages[3]).toContain('Mon équipe');
  });

  test('thème officiel : intrigues, tournées, troupe', () => {
    const html = pageEnigmes(ctx(true), donneesEnigmes);
    expect(html).toContain('Intrigues');
    expect(html).toContain('Tournées');
    expect(html).toContain('Ma troupe');
  });

  test('date de lancement en heure de Paris', () => {
    expect(dateParis('2026-12-21T20:50:00Z')).toBe('lundi 21 décembre 2026 à 21 h 50');
  });
});

describe('énigmes et parcours', () => {
  test('lien PDF, formulaire, intrigue du jeu de l\'oie', () => {
    const html = pageEnigmes(ctx(true), {
      acces: true,
      avantLancement: false,
      launchAt: '2026-12-21T21:50:00+01:00',
      enigmes: [
        { id: 'e1', numero: 1, titre: 'Un', resolue: false, pdfUrl: 'https://s3/e1.pdf', preliminaire: false, oie: false },
        { id: 'e2', numero: 2, titre: 'Oie', resolue: false, pdfUrl: 'https://s3/e2.pdf', preliminaire: false, oie: true },
      ],
      resultat: { id: 'e1', succes: false, presque: true, message: 'Vous chauffez' },
    });
    expect(html).toContain('href="https://s3/e1.pdf"');
    expect(html).toContain('action="/test/minitel/enigmes#e-e1"');
    expect(html).toContain('name="enigmaId" value="e1"');
    expect(html).toContain('class="presque"');
    expect(html).toContain('href="https://test.rallyehiver.fr/oie"');
    // Pas de formulaire pour l'intrigue du plateau.
    expect(html).not.toContain('name="enigmaId" value="e2"');
  });

  test('sans accès : ni PDF ni formulaire', () => {
    const html = pageEnigmes(ctx(false), {
      acces: false,
      avantLancement: false,
      launchAt: '2026-12-21T21:50:00+01:00',
      enigmes: [{ id: 'e1', numero: 1, titre: 'Un', resolue: false, pdfUrl: 'https://s3/e1.pdf', preliminaire: false, oie: false }],
    });
    expect(html).not.toContain('https://s3/e1.pdf');
    expect(html).not.toContain('<form method="post" action="/test/minitel/enigmes');
    expect(html).toContain('rejoignez ou créez');
  });

  test('tournée verrouillée, débloquée, validée', () => {
    const html = pageTournees(ctx(true), {
      acces: true,
      avantLancement: false,
      launchAt: '2026-12-21T21:50:00+01:00',
      tournees: [
        {
          id: 'p1', numero: 1, titre: 'Fermée', debloquee: false, validee: false, hasPassword: true,
          requises: [{ numero: 3, titre: 'Trois', resolue: false }, { numero: 5, titre: 'Intrigue à venir', resolue: false }],
        },
        { id: 'p2', numero: 2, titre: 'Ouverte', debloquee: true, validee: false, hasPassword: true, pdfUrl: 'https://s3/p2.pdf', requises: [] },
        { id: 'p3', numero: 3, titre: 'Finie', debloquee: true, validee: true, hasPassword: true, pdfUrl: 'https://s3/p3.pdf', requises: [] },
      ],
    });
    expect(html).toContain('verrouillée');
    expect(html).toContain('n° 3 Trois');
    expect(html).toContain('au moins une');
    expect(html).not.toContain('name="parcoursId" value="p1"');
    expect(html).toContain('href="https://s3/p2.pdf"');
    expect(html).toContain('name="parcoursId" value="p2"');
    expect(html).toContain('validée');
    expect(html).not.toContain('name="parcoursId" value="p3"');
  });
});
