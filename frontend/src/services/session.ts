/*
 * Session du joueur : jetons Cognito rangés dans localStorage et leur
 * renouvellement.
 *
 * Règles (correctif « sessions longues », décembre 2026) :
 *  - un seul rafraîchissement à la fois : tous les appelants partagent la même
 *    promesse en vol ;
 *  - le jeton d'accès est renouvelé d'après son `exp`, avant qu'il n'expire,
 *    sans dépendre d'une longue minuterie ;
 *  - la session n'est effacée QUE si /auth/refresh répond explicitement que le
 *    jeton de rafraîchissement est refusé (400 ou 401, NotAuthorized côté
 *    Cognito). Une erreur réseau, un 5XX ou un délai dépassé laissent la
 *    session intacte : on réessaiera plus tard.
 */
import axios from 'axios';
import { oublierThemeMemorise } from '../editions';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001';

const CLES_JETONS = ['accessToken', 'refreshToken', 'idToken'] as const;

/** On renouvelle le jeton d'accès quand il lui reste moins que ceci. */
export const MARGE_RENOUVELLEMENT_MS = 5 * 60 * 1000;

/** Délai maximal d'un appel à /auth/refresh. */
export const DELAI_REFRESH_MS = 15 * 1000;

/**
 * Plus grand délai accepté par setTimeout (2^31 - 1 ms, environ 24,8 jours).
 * Au-delà, les navigateurs le ramènent à 0 et la minuterie part aussitôt.
 */
export const DELAI_MAX_MINUTERIE = 2 ** 31 - 1;

/** Le jeton de rafraîchissement est refusé : la session est terminée. */
export class SessionExpiree extends Error {
  constructor(message = 'Session expirée') {
    super(message);
    this.name = 'SessionExpiree';
  }
}

type Evenement = 'renouvelee' | 'expiree';
const abonnes = new Set<(evenement: Evenement) => void>();

/** S'abonne aux renouvellements et à la fin de session. Renvoie le désabonnement. */
export function ecouterSession(rappel: (evenement: Evenement) => void): () => void {
  abonnes.add(rappel);
  return () => {
    abonnes.delete(rappel);
  };
}

/** Prévient les abonnés que la session vient d'être effacée. */
export function signalerSessionExpiree() {
  signaler('expiree');
}

function signaler(evenement: Evenement) {
  abonnes.forEach((rappel) => {
    try {
      rappel(evenement);
    } catch (e) {
      console.error('Abonné de session en échec :', e);
    }
  });
}

function lire(cle: string): string | null {
  try {
    return window.localStorage.getItem(cle);
  } catch {
    return null;
  }
}

export const lireJetonAcces = () => lire('accessToken');
export const lireJetonRafraichissement = () => lire('refreshToken');

/** Range les jetons reçus à la connexion ou au renouvellement. */
export function enregistrerJetons(jetons: { accessToken?: string; idToken?: string; refreshToken?: string }) {
  if (jetons.accessToken) localStorage.setItem('accessToken', jetons.accessToken);
  if (jetons.idToken) localStorage.setItem('idToken', jetons.idToken);
  if (jetons.refreshToken) {
    // Nouvelle connexion : nouvelle session, l'attente après échec ne vaut plus.
    localStorage.setItem('refreshToken', jetons.refreshToken);
    echecPassagerJusqua = 0;
    if (jetons.accessToken) mesurerDecalage(jetons.accessToken);
  }
}

/** Efface les jetons (et la mémoire du thème, qui les suit). */
export function effacerJetons() {
  CLES_JETONS.forEach((cle) => localStorage.removeItem(cle));
  oublierThemeMemorise();
}

/*
 * Décalage de l'horloge de l'appareil par rapport à Cognito, mesuré à chaque
 * renouvellement grâce au `iat` du jeton reçu (positif : l'appareil avance).
 * Sans lui, un appareil qui avance de plus de 55 min verrait tout jeton neuf
 * comme « bientôt expiré » et le renouvellerait sans fin.
 */
const CLE_DECALAGE = 'decalageHorloge';
const SEUIL_DECALAGE_MS = 60 * 1000;
let decalageHorloge: number | null = null;

function lireDecalage(): number {
  if (decalageHorloge === null) {
    const brut = Number(lire(CLE_DECALAGE));
    decalageHorloge = Number.isFinite(brut) ? brut : 0;
  }
  return decalageHorloge;
}

function mesurerDecalage(jeton: string) {
  const iat = champDuJeton(jeton, 'iat');
  if (iat === null) return;
  const mesure = Date.now() - iat * 1000;
  decalageHorloge = Math.abs(mesure) > SEUIL_DECALAGE_MS ? mesure : 0;
  try {
    if (decalageHorloge) localStorage.setItem(CLE_DECALAGE, String(decalageHorloge));
    else localStorage.removeItem(CLE_DECALAGE);
  } catch {
    /* stockage indisponible : le décalage reste en mémoire */
  }
}

/** Heure estimée du serveur (horloge de l'appareil corrigée du décalage mesuré). */
export function maintenantServeur(): number {
  return Date.now() - lireDecalage();
}

function champDuJeton(jeton: string | null | undefined, champ: 'exp' | 'iat'): number | null {
  if (!jeton) return null;
  try {
    const charge = jeton.split('.')[1];
    if (!charge) return null;
    const base64 = charge.replace(/-/g, '+').replace(/_/g, '/');
    const complete = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const valeur = JSON.parse(atob(complete))?.[champ];
    return typeof valeur === 'number' && Number.isFinite(valeur) ? valeur : null;
  } catch {
    return null;
  }
}

/**
 * Délai (ms, horloge de l'appareil) avant que le jeton n'entre dans sa marge
 * de renouvellement. Négatif s'il y est déjà ; null si `exp` est illisible.
 */
export function delaiAvantRenouvellement(jeton: string | null | undefined, marge = MARGE_RENOUVELLEMENT_MS): number | null {
  const exp = expirationDuJeton(jeton);
  return exp === null ? null : exp - marge - maintenantServeur();
}

/** Instant d'expiration (ms) lu dans le `exp` du JWT, sans vérifier la signature. */
export function expirationDuJeton(jeton: string | null | undefined): number | null {
  const exp = champDuJeton(jeton, 'exp');
  return exp === null ? null : exp * 1000;
}

/**
 * Vrai si le jeton expire dans moins de `marge` ms (ou est déjà expiré).
 * Un jeton dont on ne sait pas lire l'expiration n'est pas déclaré expiré :
 * c'est alors le serveur qui tranche.
 */
export function jetonExpireBientot(
  jeton: string | null | undefined,
  marge = MARGE_RENOUVELLEMENT_MS,
  maintenant = maintenantServeur()
): boolean {
  const exp = expirationDuJeton(jeton);
  return exp !== null && exp - marge <= maintenant;
}

/** Ramène un délai dans les bornes de setTimeout (jamais négatif, jamais au-delà de 2^31 - 1). */
export function delaiMinuterie(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(ms, DELAI_MAX_MINUTERIE);
}

/**
 * Refus définitif du jeton de rafraîchissement : réponse lisible (donc avec
 * en-têtes CORS) de /auth/refresh en 400 ou 401. Tout le reste (pas de
 * réponse, 5XX, 429, délai dépassé) est passager.
 */
export function estRefusDefinitif(erreur: unknown): boolean {
  if (!axios.isAxiosError(erreur) || !erreur.response) return false;
  const statut = erreur.response.status;
  return statut === 400 || statut === 401;
}

let enVol: Promise<string> | null = null;

/**
 * Un jeton renouvelé il y a moins que ceci est tenu pour frais, même si son
 * `exp` paraît proche : protège d'une boucle de renouvellements quand
 * l'horloge de l'appareil avance.
 */
export const FRAICHEUR_MIN_MS = 30 * 1000;
let dernierRenouvellement = 0;

/**
 * Après un échec passager de /auth/refresh (réseau, 5XX, délai), on ne
 * rappelle pas le serveur pendant ce délai : pas de rafale pendant une panne.
 */
export const ATTENTE_APRES_ECHEC_MS = 20 * 1000;
let echecPassagerJusqua = 0;

/** Renouvellement non tenté : un échec passager récent impose d'attendre. */
export class RenouvellementReporte extends Error {
  constructor() {
    super('Renouvellement reporté après un échec passager récent');
    this.name = 'RenouvellementReporte';
  }
}

/**
 * Renouvelle le jeton d'accès. Un seul appel réseau à la fois : les appels
 * concurrents reçoivent la même promesse.
 *
 * Résout avec le nouveau jeton d'accès. Rejette avec SessionExpiree si le
 * jeton de rafraîchissement est refusé (la session est alors effacée et les
 * abonnés prévenus), ou avec l'erreur d'origine si l'échec est passager (la
 * session est gardée).
 */
export function rafraichirSession(): Promise<string> {
  if (enVol) return enVol;
  if (Date.now() < echecPassagerJusqua) return Promise.reject(new RenouvellementReporte());
  enVol = (async () => {
    const jetonRafraichissement = lireJetonRafraichissement();
    if (!jetonRafraichissement) {
      throw new SessionExpiree('Aucun jeton de rafraîchissement');
    }
    try {
      const reponse = await axios.post(
        `${API_URL}/auth/refresh`,
        { refreshToken: jetonRafraichissement },
        { timeout: DELAI_REFRESH_MS }
      );
      const { accessToken, idToken } = reponse.data || {};
      if (typeof accessToken !== 'string' || !accessToken) {
        throw new Error('Réponse de /auth/refresh sans jeton d\'accès');
      }
      // Déconnexion ou autre compte pendant l'appel : ne pas réécrire.
      if (lireJetonRafraichissement() !== jetonRafraichissement) {
        throw new SessionExpiree('La session a changé pendant le renouvellement');
      }
      enregistrerJetons({ accessToken, idToken });
      mesurerDecalage(accessToken);
      dernierRenouvellement = Date.now();
      echecPassagerJusqua = 0;
      signaler('renouvelee');
      return accessToken;
    } catch (erreur) {
      if (estRefusDefinitif(erreur)) {
        // On n'efface que la session qu'on a tenté de renouveler.
        if (lireJetonRafraichissement() === jetonRafraichissement) {
          effacerJetons();
          signaler('expiree');
        }
        throw new SessionExpiree();
      }
      if (!(erreur instanceof SessionExpiree)) {
        echecPassagerJusqua = Date.now() + ATTENTE_APRES_ECHEC_MS;
      }
      throw erreur;
    }
  })();
  const promesse = enVol;
  promesse.then(
    () => { if (enVol === promesse) enVol = null; },
    () => { if (enVol === promesse) enVol = null; }
  );
  return promesse;
}

/**
 * Renouvelle le jeton d'accès s'il est absent, expiré ou proche de
 * l'expiration, et qu'un jeton de rafraîchissement est là. Ne rejette jamais
 * pour un échec passager : renvoie alors 'echec-passager'.
 */
export async function assurerJetonFrais(
  marge = MARGE_RENOUVELLEMENT_MS
): Promise<'frais' | 'renouvele' | 'echec-passager' | 'expiree' | 'sans-session'> {
  const jetonRafraichissement = lireJetonRafraichissement();
  const jetonAcces = lireJetonAcces();
  if (!jetonRafraichissement) return jetonAcces ? 'frais' : 'sans-session';
  if (jetonAcces && !jetonExpireBientot(jetonAcces, marge)) return 'frais';
  if (jetonAcces && Date.now() - dernierRenouvellement < FRAICHEUR_MIN_MS) return 'frais';
  try {
    await rafraichirSession();
    return 'renouvele';
  } catch (erreur) {
    if (erreur instanceof SessionExpiree) return 'expiree';
    if (!(erreur instanceof RenouvellementReporte)) {
      console.warn('Renouvellement de session reporté (échec passager)');
    }
    return 'echec-passager';
  }
}

/** Pour les tests : oublie le renouvellement en vol, l'état mémorisé et les abonnés. */
export function _reinitialiserSessionPourTests() {
  enVol = null;
  dernierRenouvellement = 0;
  echecPassagerJusqua = 0;
  decalageHorloge = null;
  abonnes.clear();
}
