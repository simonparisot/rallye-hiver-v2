import React, { useState, useEffect, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import './PDFViewer.css';
import { navigateurAncien } from '../utils/polyfills';
import { useEdition } from '../editions';

// Configure PDF.js worker - using jsdelivr CDN with correct .mjs extension.
// Navigateur ancien (sans Promise.withResolvers ou URL.parse) : build
// « legacy » du worker, à la même version, qui embarque ses rattrapages.
const dossierWorker = navigateurAncien ? 'legacy/build' : 'build';
pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/${dossierWorker}/pdf.worker.min.mjs`;

interface PDFViewerProps {
  pdfUrl: string;
  title?: string;
  /** Ce que contient le document, pour nommer ce qui charge. */
  nature?: 'enigme' | 'parcours';
}

// Au-delà, on suggère de télécharger le PDF plutôt que d'attendre.
export const DELAI_CONNEXION_LENTE = 8000;

/*
 * L'unique indicateur de chargement du document : une roue aux couleurs du
 * thème, ce qui charge, et le pourcentage quand le serveur annonce la taille.
 *
 * Il en existait deux, côte à côte : celui du composant et celui de react-pdf
 * (sa prop `loading`), tous deux dans la même boîte en ligne. Il n'y en a plus
 * qu'un, posé par-dessus la zone du document, jusqu'à ce que la première page
 * soit peinte : avec S3, qui accepte les requêtes partielles, pdf.js ouvre le
 * document bien avant d'avoir de quoi dessiner la page 1. S'arrêter à
 * l'ouverture laisserait la zone blanche le temps qu'elle arrive.
 *
 * Une seule annonce pour les lecteurs d'écran : le libellé, stable. Le
 * pourcentage, qui change sans cesse, est masqué aux technologies
 * d'assistance ; l'aide en cas de lenteur est hors de la zone annoncée.
 */
const IndicateurChargement: React.FC<{
  libelle: string;
  pourcentage: number | null;
  lent: boolean;
  pdfUrl: string;
}> = ({ libelle, pourcentage, lent, pdfUrl }) => (
  <div className="pdf-chargement" data-testid="pdf-chargement">
    <div className="pdf-chargement-statut" role="status" aria-live="polite">
      <span className="pdf-spinner" aria-hidden="true" />
      <span className="pdf-chargement-libelle">{libelle}</span>
    </div>
    {pourcentage !== null && (
      <div className="pdf-chargement-progression" aria-hidden="true" data-testid="pdf-chargement-pourcentage">
        <span className="pdf-chargement-barre">
          <span className="pdf-chargement-barre-remplie" style={{ width: `${pourcentage}%` }} />
        </span>
        <span className="pdf-chargement-pourcentage">{pourcentage} %</span>
      </div>
    )}
    {lent && (
      <p className="pdf-chargement-aide" data-testid="pdf-chargement-aide">
        Connexion lente ? Vous pouvez aussi{' '}
        <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="pdf-download-link">
          télécharger le PDF
        </a>.
      </p>
    )}
  </div>
);

// Page qui n'a pas pu être chargée ou dessinée : un mot en français, et le
// PDF à ouvrir directement (le message anglais de react-pdf sinon).
const erreurPage = (pdfUrl: string) => (
  <p className="pdf-page-erreur" data-testid="pdf-page-erreur">
    Cette page n'a pas pu être affichée.{' '}
    <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="pdf-download-link">
      Télécharger le PDF
    </a>
  </p>
);

// Page pas encore dessinée : un emplacement muet, au plus une petite roue.
const ATTENTE_PAGE = (
  <div className="pdf-page-attente" aria-hidden="true">
    <span className="pdf-spinner pdf-spinner-petit" />
  </div>
);

// Le strict nécessaire du document pdf.js pour connaître le format de chaque
// page sans la dessiner.
interface DocumentPdf {
  numPages: number;
  getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number } }>;
}

// Format A4 portrait, en attendant de connaître celui des pages.
const RATIO_A4 = 842 / 595;

/*
 * Une page de la suite, dessinée seulement quand elle approche de l'écran.
 *
 * Un énoncé de tournée peut compter plusieurs pages lourdes : les dessiner
 * toutes d'un coup, c'est plusieurs canevas plein écran (×3 en densité de
 * pixels) peints d'affilée sur un téléphone. En attendant, l'emplacement
 * réserve la hauteur exacte de la page, pour que rien ne saute quand elle
 * arrive. Une fois dessinée, la page reste : remonter ne la redessine pas.
 */
const PageDifferee: React.FC<{
  numero: number;
  largeur?: number;
  ratio: number;
  immediate: boolean;
  onPeinte?: () => void;
  erreur: React.ReactNode;
}> = ({ numero, largeur, ratio, immediate, onPeinte, erreur }) => {
  const emplacement = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(immediate);

  useEffect(() => {
    if (visible) return;
    const el = emplacement.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    // Un écran d'avance : la page est prête quand on y arrive.
    const obs = new IntersectionObserver(
      (entrees) => {
        if (entrees.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '100% 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visible]);

  const hauteur = largeur ? Math.floor(largeur * ratio) : undefined;

  return (
    <div
      ref={emplacement}
      className="pdf-page-emplacement"
      data-testid={`pdf-page-${numero}`}
      style={{ minHeight: hauteur }}
    >
      {visible && (
        <Page
          pageNumber={numero}
          renderTextLayer={false}
          renderAnnotationLayer={false}
          className="pdf-page"
          width={largeur}
          loading={onPeinte ? null : ATTENTE_PAGE}
          error={erreur}
          onRenderSuccess={onPeinte}
          onRenderError={onPeinte}
          onLoadError={onPeinte}
        />
      )}
    </div>
  );
};

/*
 * Le lecteur est le même partout.
 *
 * Il ne l'était pas : un test d'agent utilisateur renvoyait Safari — donc tout
 * iPhone, Chrome iOS compris, dont l'agent contient « Safari » sans contenir
 * « Chrome » — vers une <iframe> et la visionneuse PDF du système. Celle-ci
 * affiche la page à sa taille naturelle : sur un écran de 390 px, un A4 de
 * 595 pt oblige à défiler de côté, et aucun des calculs de largeur de ce
 * fichier ne s'y appliquait.
 *
 * L'iframe reste, mais en secours : on y bascule si le document échoue
 * vraiment à s'ouvrir, pas parce qu'on a deviné le navigateur.
 */

const PDFViewer: React.FC<PDFViewerProps> = ({ pdfUrl, title, nature }) => {
  const vocabulaire = useEdition().vocabulaire;
  const libelleChargement = nature ? `Chargement ${vocabulaire[nature].du}…` : 'Chargement du document…';

  // Largeur utile de la boîte, suivie en continu : la page doit s'y réinscrire
  // à chaque redimensionnement, y compris quand on tourne le téléphone.
  // On lit contentRect, pas clientWidth : clientWidth compte le padding, et la
  // micro-marge du téléphone serait alors ajoutée à la largeur de la page au
  // lieu de lui être retranchée.
  const boite = useRef<HTMLDivElement>(null);
  const [largeurBoite, setLargeurBoite] = useState(0);

  useEffect(() => {
    const el = boite.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(([entree]) => {
      setLargeurBoite(entree.contentRect.width);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const [numPages, setNumPages] = useState<number>(0);
  // Hauteur / largeur de chaque page, lue dans le document sans rien dessiner :
  // c'est ce qui permet de réserver la place des pages pas encore peintes.
  const [ratios, setRatios] = useState<number[]>([]);
  const [error, setError] = useState<string>('');
  // Progression du téléchargement, en %, quand la taille est connue.
  const [pourcentage, setPourcentage] = useState<number | null>(null);
  const [lent, setLent] = useState<boolean>(false);
  // La première page est à l'écran : l'indicateur s'efface.
  const [premierePeinte, setPremierePeinte] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  // Track if component is mounted to prevent state updates after unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset state when pdfUrl changes
  useEffect(() => {
    setNumPages(0);
    setRatios([]);
    setError('');
    setPourcentage(null);
    setLent(false);
    setPremierePeinte(false);
  }, [pdfUrl]);

  const enAttente = !premierePeinte && !error;

  // Passé un délai sans première page, l'aide « connexion lente » apparaît.
  useEffect(() => {
    if (!enAttente) return;
    const minuteur = setTimeout(() => {
      if (isMountedRef.current) setLent(true);
    }, DELAI_CONNEXION_LENTE);
    return () => clearTimeout(minuteur);
  }, [enAttente, pdfUrl]);

  const onPremierePeinte = () => {
    if (isMountedRef.current) setPremierePeinte(true);
  };

  const onDocumentLoadProgress = ({ loaded, total }: { loaded: number; total: number }) => {
    if (!isMountedRef.current || !total || total <= 0) return;
    const p = Math.max(0, Math.min(100, Math.floor((loaded / total) * 100)));
    setPourcentage((avant) => (avant === p ? avant : p));
  };

  const onDocumentLoadSuccess = (pdf: DocumentPdf) => {
    if (isMountedRef.current) {
      setNumPages(pdf.numPages);
      setError('');
    }
    if (pdf.numPages < 2) return;
    Promise.all(
      Array.from({ length: pdf.numPages }, (_, i) =>
        pdf.getPage(i + 1).then((p) => {
          const v = p.getViewport({ scale: 1 });
          return v.height / v.width;
        })
      )
    )
      .then((r) => {
        if (isMountedRef.current) setRatios(r);
      })
      .catch(() => {
        /* Faute de formats, on réserve un A4 : la page corrigera en arrivant. */
      });
  };

  const onDocumentLoadError = (error: Error) => {
    console.error('PDF loading error:', error);
    if (isMountedRef.current) {
      setError('Erreur lors du chargement du PDF');
    }
  };

  // Repli : le document n'a pas pu être ouvert par le lecteur. Plutôt qu'un
  // message d'erreur seul, on confie l'énoncé au navigateur, qui sait au moins
  // l'afficher — et on propose de l'ouvrir en grand.
  if (error) {
    return (
      <div className="pdf-viewer-container">
        <div className="pdf-safari-viewer">
          <iframe
            src={pdfUrl}
            title={title || 'Énoncé'}
            className="pdf-iframe"
          />
          <div className="pdf-safari-hint">
            <p>
              L'affichage intégré n'a pas fonctionné. Vous pouvez{' '}
              <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="pdf-download-link">
                ouvrir l'énoncé dans un nouvel onglet
              </a>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // La page occupe toute la largeur disponible. Elle débordera souvent en
  // hauteur — un A4 large de 800 px en fait 1130 de haut — et c'est la boîte
  // qui défile : mieux vaut un énoncé lisible qu'un énoncé entier et minuscule.
  const largeurPage = largeurBoite ? Math.floor(largeurBoite) : undefined;

  return (
    <div className="pdf-viewer-container">
      {/* PDF Document */}
      <div className={`pdf-document-wrapper${enAttente ? ' pdf-en-attente' : ''}`} ref={boite}>
        {enAttente && (
          <IndicateurChargement
            libelle={libelleChargement}
            pourcentage={pourcentage}
            lent={lent}
            pdfUrl={pdfUrl}
          />
        )}
        <Document
          key={pdfUrl}
          file={pdfUrl}
          onLoadSuccess={onDocumentLoadSuccess}
          onLoadError={onDocumentLoadError}
          onLoadProgress={onDocumentLoadProgress}
          loading={null}
          className={`pdf-document${numPages > 1 ? ' pdf-pages-continues' : ''}`}
        >
          {/* La largeur vient du conteneur, mesuré. L'ancienne version lisait
              window.innerWidth — sans rapport avec la boîte et jamais
              recalculée ; celle d'après ajustait la page en hauteur, ce qui la
              laissait étroite au milieu d'un conteneur large. */}
          {numPages === 1 && (
            <Page
              pageNumber={1}
              renderTextLayer={false}
              renderAnnotationLayer={false}
              className="pdf-page"
              width={largeurPage}
              loading={null}
              error={erreurPage(pdfUrl)}
              onRenderSuccess={onPremierePeinte}
              onRenderError={onPremierePeinte}
              onLoadError={onPremierePeinte}
            />
          )}
          {/* Plusieurs pages : elles se suivent, dans le défilement de la
              fenêtre, séparées par un filet qui dit où l'on en est. Plus de
              boutons Précédent / Suivant : on lit l'énoncé comme une feuille. */}
          {numPages > 1 &&
            Array.from({ length: numPages }, (_, i) => (
              <React.Fragment key={i + 1}>
                {i > 0 && (
                  <div
                    className="pdf-separateur"
                    role="separator"
                    aria-label={`Page ${i + 1} sur ${numPages}`}
                  >
                    <span className="pdf-separateur-libelle">
                      Page {i + 1} / {numPages}
                    </span>
                  </div>
                )}
                <PageDifferee
                  numero={i + 1}
                  largeur={largeurPage}
                  ratio={ratios[i] ?? ratios[0] ?? RATIO_A4}
                  immediate={i === 0}
                  onPeinte={i === 0 ? onPremierePeinte : undefined}
                  erreur={erreurPage(pdfUrl)}
                />
              </React.Fragment>
            ))}
        </Document>
      </div>
    </div>
  );
};

export default PDFViewer;
