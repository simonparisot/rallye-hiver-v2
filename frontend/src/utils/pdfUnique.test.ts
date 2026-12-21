import { PDFDocument, PDFDict, PDFName, PDFHexString, PDFNumber } from 'pdf-lib';
import { assemblerPdf, listerDocuments, nomDeFichier } from './pdfUnique';
import { vocabulaireNeutre } from '../editions/vocabulaire';
import type { Enigma, Parcours } from '../types';

/** Un petit PDF de `pages` pages, toutes larges de `largeur` points. */
async function fabriquer(pages: number, largeur: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([largeur, 400]);
  const octets = await doc.save({ useObjectStreams: false });
  return octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer;
}

/** Même PDF, déclaré chiffré dans sa remorque : pdf-lib refuse de le lire. */
async function fabriquerChiffre(): Promise<ArrayBuffer> {
  const texte = Array.from(new Uint8Array(await fabriquer(1, 123)), (o) => String.fromCharCode(o)).join('');
  const chiffre = texte.replace('trailer\n<<', 'trailer\n<<\n/Encrypt 1 0 R');
  const octets = Uint8Array.from(chiffre, (c) => c.charCodeAt(0));
  return octets.buffer as ArrayBuffer;
}

const largeurs = (doc: PDFDocument) => doc.getPages().map((p) => Math.round(p.getWidth()));

describe('assemblerPdf', () => {
  let a: ArrayBuffer, b: ArrayBuffer, c: ArrayBuffer;
  beforeAll(async () => {
    [a, b, c] = await Promise.all([fabriquer(1, 100), fabriquer(2, 200), fabriquer(3, 300)]);
  });

  it('assemble les documents dans l’ordre, avec un signet chacun', async () => {
    const fichiers: Record<string, ArrayBuffer> = { 'a.pdf': a, 'b.pdf': b, 'c.pdf': c };
    const progression: string[] = [];
    const resultat = await assemblerPdf(
      [
        { titre: 'Doc 1 — Alpha', url: 'a.pdf' },
        { titre: 'Doc 2 — Bêta', url: 'b.pdf' },
        { titre: 'Doc 3 — Gamma', url: 'c.pdf' },
      ],
      {
        recuperer: async (url) => fichiers[url],
        onProgression: (faits, total) => progression.push(`${faits}/${total}`),
      }
    );

    expect(resultat.echecs).toEqual([]);
    expect(resultat.pages).toBe(6);
    expect(progression).toEqual(['1/3', '2/3', '3/3']);

    const relu = await PDFDocument.load(resultat.octets);
    expect(largeurs(relu)).toEqual([100, 200, 200, 300, 300, 300]);

    // Signets : trois entrées, dans l'ordre, la deuxième sur la page 2.
    const outlines = relu.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    expect(outlines.lookup(PDFName.of('Count'), PDFNumber).asNumber()).toBe(3);
    const titres: string[] = [];
    let entree: PDFDict | undefined = outlines.lookup(PDFName.of('First'), PDFDict);
    while (entree) {
      titres.push(entree.lookup(PDFName.of('Title'), PDFHexString).decodeText());
      entree = entree.lookupMaybe(PDFName.of('Next'), PDFDict);
    }
    expect(titres).toEqual(['Doc 1 — Alpha', 'Doc 2 — Bêta', 'Doc 3 — Gamma']);
  });

  it('remplace un document en échec par une page et continue', async () => {
    const chiffre = await fabriquerChiffre();
    const resultat = await assemblerPdf(
      [
        { titre: 'Doc 1', url: 'a.pdf' },
        { titre: 'Doc 2 introuvable', url: '404.pdf' },
        { titre: 'Doc 3 chiffré', url: 'chiffre.pdf' },
        { titre: 'Doc 4 abîmé 🎭', url: 'abime.pdf' },
        { titre: 'Doc 5', url: 'c.pdf' },
      ],
      {
        recuperer: async (url) => {
          if (url === 'a.pdf') return a;
          if (url === 'c.pdf') return c;
          if (url === 'chiffre.pdf') return chiffre;
          if (url === 'abime.pdf') return Uint8Array.from('pas un PDF', (ch) => ch.charCodeAt(0)).buffer as ArrayBuffer;
          throw new Error('HTTP 404');
        },
      }
    );

    expect(resultat.echecs).toEqual(['Doc 2 introuvable', 'Doc 3 chiffré', 'Doc 4 abîmé 🎭']);
    const relu = await PDFDocument.load(resultat.octets);
    // 1 page, trois pages A4 de remplacement, puis 3 pages.
    expect(largeurs(relu)).toEqual([100, 595, 595, 595, 300, 300, 300]);
  });

  it('ne lance jamais plus de téléchargements simultanés que demandé', async () => {
    let enVol = 0;
    let maximum = 0;
    const recuperer = async () => {
      enVol++;
      maximum = Math.max(maximum, enVol);
      await new Promise((r) => setTimeout(r, 5));
      enVol--;
      return a;
    };
    const documents = Array.from({ length: 8 }, (_, i) => ({ titre: `D${i}`, url: `${i}.pdf` }));
    const resultat = await assemblerPdf(documents, { recuperer, concurrence: 3 });
    expect(resultat.pages).toBe(8);
    expect(maximum).toBeLessThanOrEqual(3);
  });
});

describe('listerDocuments', () => {
  const enigme = (order: number, pdfUrl?: string) =>
    ({ id: `e${order}`, title: `E${order}`, order, pdfUrl }) as Enigma;
  const tournee = (order: number, isUnlocked: boolean, pdfUrl?: string) =>
    ({ id: `p${order}`, title: `P${order}`, order, isUnlocked, pdfUrl }) as Parcours;

  it('intrigues par numéro puis tournées ouvertes par numéro, jamais une tournée sans PDF', () => {
    const docs = listerDocuments(
      [enigme(3, 'e3.pdf'), enigme(1, 'e1.pdf'), enigme(2)],
      [tournee(2, true, 'p2.pdf'), tournee(1, false), tournee(3, true, 'p3.pdf')],
      vocabulaireNeutre
    );
    expect(docs.map((d) => d.url)).toEqual(['e1.pdf', 'e3.pdf', 'p2.pdf', 'p3.pdf']);
    expect(docs[0].titre).toBe('Énigme 1 — E1');
    expect(docs[2].titre).toBe('Parcours 2 — P2');
  });

  it('sans les tournées avant le lancement', () => {
    const docs = listerDocuments([enigme(1, 'e1.pdf')], [tournee(1, true, 'p1.pdf')], vocabulaireNeutre, { avecParcours: false });
    expect(docs.map((d) => d.url)).toEqual(['e1.pdf']);
  });
});

it('nomDeFichier suit le vocabulaire et retire les caractères interdits', () => {
  expect(nomDeFichier(2027, vocabulaireNeutre)).toBe("Rallye d'Hiver 2027 – Énigmes et parcours.pdf");
  const bizarre = { ...vocabulaireNeutre, enigme: { ...vocabulaireNeutre.enigme, Pluriel: 'A/B:C?' } };
  expect(nomDeFichier(2027, bizarre)).toBe("Rallye d'Hiver 2027 – ABC et parcours.pdf");
});
