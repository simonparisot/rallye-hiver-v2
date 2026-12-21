/**
 * Un seul PDF pour tout ce que l'équipe peut lire : les intrigues renvoyées
 * par le serveur, puis les tournées ouvertes.
 *
 * L'assemblage se fait dans le navigateur avec pdf-lib, chargé à la demande
 * (import dynamique) : la bibliothèque pèse plus de 150 ko compressés et ne
 * sert qu'au clic sur « Tout télécharger ».
 *
 * Rien n'est contourné : une tournée verrouillée n'a pas d'adresse de PDF dans
 * la réponse du serveur (parcoursAccess.forPlayers), elle ne peut donc pas
 * figurer dans le document.
 */
import type { Enigma, Parcours } from '../types';
import type { Vocabulaire } from '../editions';

export interface DocumentAAssembler {
  /** Titre du signet et de la page d'échec : « Intrigue 5 — Le masque ». */
  titre: string;
  url: string;
}

export interface ResultatAssemblage {
  octets: Uint8Array;
  pages: number;
  /** Titres des documents remplacés par une page « Document indisponible ». */
  echecs: string[];
}

/** Liste ordonnée : intrigues par numéro, puis tournées ouvertes par numéro. */
export function listerDocuments(
  enigmas: Enigma[],
  parcours: Parcours[],
  v: Vocabulaire,
  { avecParcours = true }: { avecParcours?: boolean } = {}
): DocumentAAssembler[] {
  const documentsEnigmes = [...enigmas]
    .filter((e) => !!e.pdfUrl)
    .sort((a, b) => a.order - b.order)
    .map((e) => ({ titre: `${v.enigme.Singulier} ${e.order} — ${e.title}`, url: e.pdfUrl! }));

  // Numérotation identique au menu : le numéro de la tournée, sinon son rang.
  const documentsParcours = avecParcours
    ? [...parcours]
        .sort((a, b) => a.order - b.order)
        .map((p, i) => ({ p, numero: p.order || i + 1 }))
        .filter(({ p }) => p.isUnlocked && !!p.pdfUrl)
        .map(({ p, numero }) => ({ titre: `${v.parcours.Singulier} ${numero} — ${p.title}`, url: p.pdfUrl! }))
    : [];

  return [...documentsEnigmes, ...documentsParcours];
}

/** Télécharge un PDF du bucket (CORS ouvert au site). */
export async function recupererPdf(url: string): Promise<ArrayBuffer> {
  const reponse = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
  return reponse.arrayBuffer();
}

interface OptionsAssemblage {
  recuperer?: (url: string) => Promise<ArrayBuffer>;
  /** Appelé après chaque document traité : (faits, total). */
  onProgression?: (faits: number, total: number) => void;
  /** Téléchargements simultanés au plus. */
  concurrence?: number;
  /** Titre du document (métadonnées). */
  titre?: string;
}

/**
 * Assemble les documents dans l'ordre donné. Un document qui ne se télécharge
 * pas ou que pdf-lib ne sait pas lire (PDF chiffré, abîmé) est remplacé par
 * une page « Document indisponible : <titre> », et l'assemblage continue.
 *
 * Les PDF chiffrés ne sont pas chargés avec `ignoreEncryption` : pdf-lib ne
 * sait pas les déchiffrer, et recopier leurs pages donnerait des pages
 * blanches ou illisibles sans que personne ne s'en aperçoive. Ils comptent
 * donc parmi les échecs.
 */
export async function assemblerPdf(
  documents: DocumentAAssembler[],
  { recuperer = recupererPdf, onProgression, concurrence = 3, titre }: OptionsAssemblage = {}
): Promise<ResultatAssemblage> {
  const { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb } = await import('pdf-lib');

  const sortie = await PDFDocument.create();
  if (titre) sortie.setTitle(titre);
  const police = await sortie.embedFont(StandardFonts.Helvetica);
  const policeGrasse = await sortie.embedFont(StandardFonts.HelveticaBold);
  // Helvetica ne connaît que WinAnsi : tout autre caractère (emoji…) ferait
  // échouer drawText. On le remplace.
  const lisibles = new Set(police.getCharacterSet());
  const encodable = (texte: string) =>
    Array.from(texte).map((c) => (lisibles.has(c.codePointAt(0)!) ? c : '?')).join('');

  const total = documents.length;
  const echecs: string[] = [];
  const signets: { titre: string; page: number }[] = [];

  // Fenêtre glissante : au plus `concurrence` téléchargements en vol, mais
  // l'assemblage suit l'ordre de la liste et libère chaque fichier aussitôt.
  const enVol: Promise<ArrayBuffer>[] = [];
  const lancer = (i: number) => {
    if (i >= total) return;
    const p = recuperer(documents[i].url);
    p.catch(() => {}); // l'erreur est lue plus bas, dans l'ordre
    enVol[i] = p;
  };
  for (let i = 0; i < Math.min(Math.max(1, concurrence), total); i++) lancer(i);

  for (let i = 0; i < total; i++) {
    const doc = documents[i];
    const premierePage = sortie.getPageCount();
    try {
      const octets = await enVol[i];
      const source = await PDFDocument.load(octets, { updateMetadata: false });
      const indices = source.getPageIndices();
      if (indices.length === 0) throw new Error('PDF sans page');
      const pages = await sortie.copyPages(source, indices);
      pages.forEach((page) => sortie.addPage(page));
    } catch {
      echecs.push(doc.titre);
      ajouterPageIndisponible(sortie, doc.titre, encodable, police, policeGrasse, rgb);
    } finally {
      delete enVol[i];
      lancer(i + Math.max(1, concurrence));
    }
    signets.push({ titre: doc.titre, page: premierePage });
    onProgression?.(i + 1, total);
  }

  if (signets.length) ajouterSignets(sortie, signets, PDFHexString, PDFName);

  const octets = await sortie.save();
  return { octets, pages: sortie.getPageCount(), echecs };
}

type PdfLib = typeof import('pdf-lib');

function ajouterPageIndisponible(
  pdf: import('pdf-lib').PDFDocument,
  titre: string,
  encodable: (t: string) => string,
  police: import('pdf-lib').PDFFont,
  policeGrasse: import('pdf-lib').PDFFont,
  rgb: PdfLib['rgb']
) {
  const page = pdf.addPage([595.28, 841.89]); // A4
  const marge = 60;
  const largeur = page.getWidth() - 2 * marge;
  let y = page.getHeight() - 120;

  page.drawText('Document indisponible :', { x: marge, y, size: 22, font: policeGrasse, color: rgb(0.1, 0.1, 0.1) });
  y -= 36;
  for (const ligne of couper(encodable(titre), police, 16, largeur)) {
    page.drawText(ligne, { x: marge, y, size: 16, font: police, color: rgb(0.1, 0.1, 0.1) });
    y -= 22;
  }
  y -= 14;
  for (const ligne of couper(
    'Il n\'a pas pu être ajouté à ce fichier. Ouvrez-le directement sur le site.',
    police, 12, largeur
  )) {
    page.drawText(ligne, { x: marge, y, size: 12, font: police, color: rgb(0.35, 0.35, 0.35) });
    y -= 17;
  }
}

/** Coupe un texte en lignes qui tiennent dans `largeur`. */
function couper(texte: string, police: import('pdf-lib').PDFFont, taille: number, largeur: number): string[] {
  const lignes: string[] = [];
  let courante = '';
  for (const mot of texte.split(/\s+/)) {
    const essai = courante ? `${courante} ${mot}` : mot;
    if (courante && police.widthOfTextAtSize(essai, taille) > largeur) {
      lignes.push(courante);
      courante = mot;
    } else {
      courante = essai;
    }
  }
  if (courante) lignes.push(courante);
  return lignes;
}

/** Un signet (outline) par document, pointant sur sa première page. */
function ajouterSignets(
  pdf: import('pdf-lib').PDFDocument,
  signets: { titre: string; page: number }[],
  PDFHexString: PdfLib['PDFHexString'],
  PDFName: PdfLib['PDFName']
) {
  const contexte = pdf.context;
  const racine = contexte.nextRef();
  const refs = signets.map(() => contexte.nextRef());
  const pages = pdf.getPages();

  signets.forEach((s, i) => {
    const entree = contexte.obj({
      Title: PDFHexString.fromText(s.titre),
      Parent: racine,
      Dest: [pages[s.page].ref, 'Fit'],
    });
    if (i > 0) entree.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < signets.length - 1) entree.set(PDFName.of('Next'), refs[i + 1]);
    contexte.assign(refs[i], entree);
  });

  contexte.assign(racine, contexte.obj({
    Type: 'Outlines',
    First: refs[0],
    Last: refs[refs.length - 1],
    Count: refs.length,
  }));
  pdf.catalog.set(PDFName.of('Outlines'), racine);
  // Le lecteur ouvre le panneau des signets.
  pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

/** « Rallye d'Hiver 2027 – Intrigues et tournées.pdf », sans caractère interdit. */
export function nomDeFichier(annee: number, v: Vocabulaire): string {
  const nom = `Rallye d'Hiver ${annee} – ${v.enigme.Pluriel} et ${v.parcours.pluriel}`;
  // eslint-disable-next-line no-control-regex
  return `${nom.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim()}.pdf`;
}

/** Fait télécharger les octets par le navigateur, puis libère la mémoire. */
export function proposerTelechargement(octets: Uint8Array, nom: string): void {
  const blob = new Blob([octets as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nom;
  lien.rel = 'noopener';
  lien.style.display = 'none';
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  // Safari iOS lit le blob après le clic, dans l'aperçu : on attend avant de
  // le libérer.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
