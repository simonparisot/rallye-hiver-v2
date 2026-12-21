import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  getUserByCognitoSub,
  getAllEnigmas,
  getAllParcours,
  getAllTeamProgress,
  getAllTeams,
  getTeamsWithPendingRequest,
} from '../../utils/dynamodb';
import { resoudreEquipeDuCompte } from '../../utils/equipeDuCompte';
import { lireEtatJeu, phasePourEquipe, themeOfficielDebloque, estPreliminaire, GamePhase } from '../../utils/gamePhase';
import { excludeTestTeams } from '../../utils/testTeams';
import { forPlayers } from '../../utils/parcoursAccess';
import { tenterMotDePasseIntrigue } from '../progress/submitAttempt';
import { tenterMotDePasseTournee } from '../parcours/submitAttempt';
import { intriguesPourJoueurs } from '../enigmas/list';
import { tourneesPourEquipe } from '../progress/getAccessibleParcours';
import { creerEquipe } from '../teams/create';
import { demanderAdhesion } from '../teams/join';
import { approuverDemande } from '../teams/approve';
import { refuserDemande } from '../teams/reject';
import { annulerDemande } from '../teams/cancelJoin';
import { vueEquipe } from '../teams/get';
import { creerSessionPaiement } from '../payments/createCheckout';
import { authentifier } from '../auth/login';
import { creerCompte } from '../auth/signup';
import { envoyerCodeReinitialisation } from '../auth/forgotPassword';
import { faiblesseMotDePasse, confirmerReinitialisation } from '../auth/resetPassword';
import { getBoard } from '../oie/store';
import {
  lireCookies,
  ouvrirSession,
  cookiesSession,
  effacerCookiesSession,
  cookie,
  memeJeton,
  nouveauJetonPre,
  cognitoMinitel,
  Session,
  COOKIE_PRE,
} from './session';
import { urlSure } from './html';
import { vocabulaire, Vocabulaire } from './vocabulaire';
import {
  Contexte,
  ContexteAnonyme,
  EnigmeVue,
  TourneeVue,
  ResultatTentative,
  DonneesEquipe,
  pageConnexion,
  pageInscription,
  pageMotDePasseOublie,
  pageReinitialiser,
  pageAccueil,
  pageEnigmes,
  pageTournees,
  pageEquipe,
  pageErreur,
  traduireErreur,
} from './pages';

/**
 * Le minitel : une interface HTML minimale du rallye, sans JavaScript, pour
 * les navigateurs où le site React ne fonctionne pas (Safari 14 sous
 * macOS 10.14...). Une seule fonction Lambda sert toutes les pages, derrière
 * les routes API Gateway `ANY /minitel` et `ANY /minitel/{proxy+}`, sans
 * authorizer : la session est gérée ici, par cookie (voir session.ts).
 *
 * Aucune règle du jeu n'est écrite ici : les tentatives, les équipes et le
 * paiement passent par les mêmes fonctions que l'API JSON (exportées par les
 * handlers), si bien qu'une tentative faite sur le minitel compte exactement
 * comme sur le site principal. Voir docs/minitel.md.
 */

// ---------------------------------------------------------------------------
// Requête, configuration, réponses
// ---------------------------------------------------------------------------

interface Requete {
  event: APIGatewayProxyEvent;
  methode: 'GET' | 'POST';
  /** Chemin relatif au minitel : '/', '/enigmes'... */
  chemin: string;
  /** Préfixe des liens internes. */
  base: string;
  /** Adresse absolue du minitel, pour Stripe. */
  baseAbsolue: string;
  sitePrincipal: string;
  cookies: Record<string, string>;
  setCookies: string[];
  form: Record<string, string>;
  query: Record<string, string>;
}

function sansSlashFinal(s: string): string {
  return s.replace(/\/+$/, '');
}

function sitePrincipal(): string {
  const brut = process.env.MINITEL_SITE_PRINCIPAL_URL || process.env.CORS_ORIGIN || '';
  return /^https?:\/\//.test(brut) ? sansSlashFinal(brut) : 'https://rallyehiver.fr';
}

/**
 * Base du minitel. MINITEL_BASE_URL (SSM) quand le minitel est servi par
 * CloudFront sous son propre domaine : API Gateway ne voit alors ni l'hôte ni
 * le chemin du navigateur. Sinon, accès direct à API Gateway : la base se
 * déduit du chemin de la requête (`/test/minitel`).
 */
function bases(event: APIGatewayProxyEvent): { base: string; baseAbsolue: string } {
  const configuree = (process.env.MINITEL_BASE_URL || '').trim();
  if (/^https?:\/\//.test(configuree)) {
    const absolue = sansSlashFinal(configuree);
    let chemin = '';
    try {
      chemin = sansSlashFinal(new URL(absolue).pathname);
    } catch {
      chemin = '';
    }
    return { base: chemin, baseAbsolue: absolue };
  }
  const proxy = event.pathParameters?.proxy || '';
  const complet = event.requestContext?.path || event.path || '/minitel';
  let base = complet;
  if (proxy && base.endsWith(`/${proxy}`)) base = base.slice(0, -(proxy.length + 1));
  base = sansSlashFinal(base);
  const hote = event.headers?.Host || event.headers?.host || '';
  return { base, baseAbsolue: hote ? `https://${hote}${base}` : base };
}

function lireFormulaire(event: APIGatewayProxyEvent): Record<string, string> {
  if (!event.body) return {};
  const brut = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  const form: Record<string, string> = {};
  new URLSearchParams(brut).forEach((valeur, cle) => {
    if (!(cle in form)) form[cle] = valeur;
  });
  return form;
}

const ENTETES_HTML = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store, private',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

function html(r: Requete, corps: string, statusCode: number = 200): APIGatewayProxyResult {
  return {
    statusCode,
    headers: { ...ENTETES_HTML },
    ...(r.setCookies.length ? { multiValueHeaders: { 'Set-Cookie': [...r.setCookies] } } : {}),
    body: corps,
  };
}

function redirection(r: Requete, location: string): APIGatewayProxyResult {
  return {
    statusCode: 303,
    headers: { ...ENTETES_HTML, Location: location },
    ...(r.setCookies.length ? { multiValueHeaders: { 'Set-Cookie': [...r.setCookies] } } : {}),
    body: '',
  };
}

const ERREUR_GENERIQUE = 'Une erreur est survenue. Réessayez dans un instant.';

// ---------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  const { base, baseAbsolue } = bases(event);
  const methodeBrute = (event.httpMethod || 'GET').toUpperCase();
  const r: Requete = {
    event,
    methode: methodeBrute === 'POST' ? 'POST' : 'GET',
    chemin: '/' + sansSlashFinal((event.pathParameters?.proxy || '').replace(/^\/+/, '')),
    base,
    baseAbsolue,
    sitePrincipal: sitePrincipal(),
    cookies: lireCookies(event),
    setCookies: [],
    form: methodeBrute === 'POST' ? lireFormulaire(event) : {},
    query: (event.queryStringParameters || {}) as Record<string, string>,
  };

  if (!['GET', 'HEAD', 'POST'].includes(methodeBrute)) {
    return html(r, pageErreur(null, 'Méthode refusée', 'Méthode non prise en charge.', r), 405);
  }

  try {
    return await router(r);
  } catch (err: any) {
    console.error('Minitel : erreur', r.methode, r.chemin, err?.name, err?.message);
    return html(r, pageErreur(null, 'Erreur', ERREUR_GENERIQUE, r), 500);
  }
};

async function router(r: Requete): Promise<APIGatewayProxyResult> {
  const cle = `${r.methode} ${r.chemin}`;
  switch (cle) {
    case 'GET /connexion':
    case 'POST /connexion':
      return connexion(r);
    case 'GET /inscription':
    case 'POST /inscription':
      return inscription(r);
    case 'GET /mot-de-passe-oublie':
    case 'POST /mot-de-passe-oublie':
      return motDePasseOublie(r);
    case 'GET /reinitialiser':
    case 'POST /reinitialiser':
      return reinitialiser(r);
    case 'POST /deconnexion':
      return deconnexion(r);
    default:
      break;
  }

  const routes: Record<string, (r: Requete, c: Connecte) => Promise<APIGatewayProxyResult>> = {
    'GET /': accueil,
    'GET /enigmes': enigmes,
    'POST /enigmes': enigmes,
    'GET /parcours': tournees,
    'POST /parcours': tournees,
    'GET /equipe': equipe,
    'POST /equipe/creer': equipe,
    'POST /equipe/rejoindre': equipe,
    'POST /equipe/annuler': equipe,
    'POST /equipe/approuver': equipe,
    'POST /equipe/refuser': equipe,
    'POST /equipe/payer': equipe,
  };
  const route = routes[cle];
  if (!route) {
    return html(r, pageErreur(null, 'Page introuvable', "Cette page n'existe pas.", r), 404);
  }

  const connecte = await connecter(r);
  if (!connecte) return redirection(r, `${r.base}/connexion`);
  if (r.methode === 'POST' && !memeJeton(connecte.session.csrf, r.form.csrf)) {
    return html(
      r,
      pageErreur(
        null,
        'Formulaire expiré',
        'Ce formulaire a expiré ou ne vient pas du minitel. Rechargez la page et recommencez.',
        r
      ),
      403
    );
  }
  return route(r, connecte);
}

// ---------------------------------------------------------------------------
// Utilisateur connecté
// ---------------------------------------------------------------------------

interface Connecte {
  session: Session;
  /** Le compte (table users), avec son teamId tel qu'en base. */
  compte: any;
}

interface Etat {
  user: any;
  team: any | null;
  phase: GamePhase;
  launchAt: string;
  v: Vocabulaire;
  ctx: Contexte;
}

async function connecter(r: Requete): Promise<Connecte | null> {
  const session = await ouvrirSession(r.cookies, r.setCookies);
  if (!session) return null;
  const compte = await getUserByCognitoSub(session.sub);
  if (!compte) {
    r.setCookies.push(...effacerCookiesSession());
    return null;
  }
  return { session, compte };
}

/** L'équipe, la phase et le vocabulaire, relus après toute action. */
async function etat(r: Requete, c: Connecte): Promise<Etat> {
  const { user, team } = await resoudreEquipeDuCompte(c.compte);
  const jeu = await lireEtatJeu();
  const phase = phasePourEquipe(jeu.phase, team);
  const v = vocabulaire(themeOfficielDebloque(phase, team));
  return {
    user,
    team,
    phase,
    launchAt: jeu.launchAt,
    v,
    ctx: { base: r.base, sitePrincipal: r.sitePrincipal, v, csrf: c.session.csrf, nomAffiche: user.displayName },
  };
}

function ip(r: Requete): string | undefined {
  return r.event.requestContext?.identity?.sourceIp;
}

// ---------------------------------------------------------------------------
// Pages anonymes : connexion, inscription, mot de passe oublié
// ---------------------------------------------------------------------------

/** Contexte des formulaires d'avant connexion, avec leur jeton de double soumission. */
function anonyme(r: Requete): ContexteAnonyme {
  let pre = r.cookies[COOKIE_PRE];
  if (!pre || pre.length < 16) {
    pre = nouveauJetonPre();
    r.setCookies.push(cookie(COOKIE_PRE, pre, 24 * 3600));
  }
  return { base: r.base, sitePrincipal: r.sitePrincipal, pre };
}

function preValide(r: Requete): boolean {
  return memeJeton(r.cookies[COOKIE_PRE], r.form.pre);
}

const FORMULAIRE_EXPIRE = 'Le formulaire a expiré. Recommencez.';

async function connexion(r: Requete): Promise<APIGatewayProxyResult> {
  if (r.methode === 'GET') {
    if (await ouvrirSession(r.cookies, r.setCookies)) return redirection(r, `${r.base}/`);
    const info =
      r.query.ok === 'mdp' ? 'Mot de passe changé : vous pouvez vous connecter.' : undefined;
    return html(r, pageConnexion(anonyme(r), { info }));
  }

  const ctx = anonyme(r);
  const email = (r.form.email || '').trim();
  const motDePasse = r.form.motDePasse || '';
  if (!preValide(r)) return html(r, pageConnexion(ctx, { erreur: FORMULAIRE_EXPIRE, email }));
  if (!email || !motDePasse) {
    return html(r, pageConnexion(ctx, { erreur: "L'e-mail et le mot de passe sont obligatoires.", email }));
  }

  try {
    const resultat = await authentifier(email, motDePasse);
    if (!resultat.ok || !resultat.donnees.accessToken || !resultat.donnees.refreshToken) {
      return html(r, pageConnexion(ctx, { erreur: 'Compte introuvable.', email }));
    }
    r.setCookies.push(...cookiesSession(resultat.donnees.accessToken, resultat.donnees.refreshToken));
    return redirection(r, `${r.base}/`);
  } catch (err: any) {
    if (err?.name === 'NotAuthorizedException' || err?.name === 'UserNotFoundException') {
      return html(r, pageConnexion(ctx, { erreur: 'E-mail ou mot de passe incorrect.', email }));
    }
    console.error('Minitel : connexion impossible', err?.name);
    return html(r, pageConnexion(ctx, { erreur: ERREUR_GENERIQUE, email }));
  }
}

async function inscription(r: Requete): Promise<APIGatewayProxyResult> {
  const ctx = anonyme(r);
  if (r.methode === 'GET') return html(r, pageInscription(ctx));

  const email = (r.form.email || '').trim();
  const nom = (r.form.nom || '').trim();
  const motDePasse = r.form.motDePasse || '';
  const valeurs = { email, nom };
  if (!preValide(r)) return html(r, pageInscription(ctx, { ...valeurs, erreur: FORMULAIRE_EXPIRE }));
  if (!email || !nom || !motDePasse) {
    return html(r, pageInscription(ctx, { ...valeurs, erreur: 'Tous les champs sont obligatoires.' }));
  }

  try {
    await creerCompte(email, motDePasse, nom);
  } catch (err: any) {
    const erreur =
      err?.name === 'UsernameExistsException'
        ? 'Un compte existe déjà avec cette adresse.'
        : err?.name === 'InvalidParameterException'
          ? 'Adresse e-mail ou mot de passe invalide.'
          : typeof err?.message === 'string' && err.message.startsWith('Le mot de passe')
            ? err.message
            : ERREUR_GENERIQUE;
    if (erreur === ERREUR_GENERIQUE) console.error('Minitel : inscription impossible', err?.name);
    return html(r, pageInscription(ctx, { ...valeurs, erreur }));
  }

  // Compte créé : on connecte tout de suite, direction l'équipe.
  try {
    const resultat = await authentifier(email, motDePasse);
    if (resultat.ok && resultat.donnees.accessToken && resultat.donnees.refreshToken) {
      r.setCookies.push(...cookiesSession(resultat.donnees.accessToken, resultat.donnees.refreshToken));
      return redirection(r, `${r.base}/equipe`);
    }
  } catch (err: any) {
    console.error('Minitel : connexion après inscription impossible', err?.name);
  }
  return redirection(r, `${r.base}/connexion`);
}

async function motDePasseOublie(r: Requete): Promise<APIGatewayProxyResult> {
  const ctx = anonyme(r);
  if (r.methode === 'GET') return html(r, pageMotDePasseOublie(ctx));

  const email = (r.form.email || '').trim();
  if (!preValide(r)) return html(r, pageMotDePasseOublie(ctx, { email, erreur: FORMULAIRE_EXPIRE }));
  if (!email) return html(r, pageMotDePasseOublie(ctx, { erreur: "L'adresse e-mail est obligatoire." }));

  try {
    await envoyerCodeReinitialisation(email);
  } catch (err: any) {
    // Comme l'API JSON : ne pas révéler si le compte existe.
    if (err?.name !== 'UserNotFoundException') {
      const erreur =
        err?.name === 'LimitExceededException'
          ? 'Trop de demandes. Réessayez plus tard.'
          : err?.name === 'InvalidParameterException'
            ? 'Adresse e-mail invalide.'
            : ERREUR_GENERIQUE;
      return html(r, pageMotDePasseOublie(ctx, { email, erreur }));
    }
  }
  return html(
    r,
    pageReinitialiser(ctx, { email, info: 'Si un compte existe avec cette adresse, un code vient de lui être envoyé.' })
  );
}

async function reinitialiser(r: Requete): Promise<APIGatewayProxyResult> {
  const ctx = anonyme(r);
  if (r.methode === 'GET') return html(r, pageReinitialiser(ctx));

  const email = (r.form.email || '').trim();
  const code = (r.form.code || '').trim();
  const motDePasse = r.form.motDePasse || '';
  if (!preValide(r)) return html(r, pageReinitialiser(ctx, { email, erreur: FORMULAIRE_EXPIRE }));
  if (!email || !code || !motDePasse) {
    return html(r, pageReinitialiser(ctx, { email, erreur: 'Tous les champs sont obligatoires.' }));
  }
  const faiblesse = faiblesseMotDePasse(motDePasse);
  if (faiblesse) return html(r, pageReinitialiser(ctx, { email, erreur: traduireErreur(faiblesse) }));

  try {
    await confirmerReinitialisation(email, code, motDePasse);
  } catch (err: any) {
    const erreurs: Record<string, string> = {
      CodeMismatchException: 'Code incorrect.',
      ExpiredCodeException: 'Ce code a expiré : demandez-en un nouveau.',
      InvalidPasswordException: "Ce mot de passe n'est pas accepté.",
      UserNotFoundException: 'Compte introuvable.',
      LimitExceededException: 'Trop de tentatives. Réessayez plus tard.',
    };
    return html(r, pageReinitialiser(ctx, { email, erreur: erreurs[err?.name] ?? ERREUR_GENERIQUE }));
  }
  return redirection(r, `${r.base}/connexion?ok=mdp`);
}

async function deconnexion(r: Requete): Promise<APIGatewayProxyResult> {
  const session = await ouvrirSession(r.cookies, r.setCookies);
  if (session) {
    if (!memeJeton(session.csrf, r.form.csrf)) {
      return html(r, pageErreur(null, 'Formulaire expiré', 'Rechargez la page et recommencez.', r), 403);
    }
    try {
      await cognitoMinitel.revoquer(session.refreshToken);
    } catch (err: any) {
      console.log('Minitel : révocation impossible', err?.name);
    }
  }
  r.setCookies.length = 0;
  r.setCookies.push(...effacerCookiesSession());
  return redirection(r, `${r.base}/connexion`);
}

// ---------------------------------------------------------------------------
// Accueil
// ---------------------------------------------------------------------------

async function accueil(r: Requete, c: Connecte): Promise<APIGatewayProxyResult> {
  const s = await etat(r, c);
  const demandes = s.team ? [] : (await getTeamsWithPendingRequest(s.user.userId)).map((t: any) => t.teamName);
  return html(
    r,
    pageAccueil(s.ctx, {
      avantLancement: s.phase !== 'lance',
      launchAt: s.launchAt,
      equipe: s.team ? { teamName: s.team.teamName, hasPaid: !!s.team.hasPaid } : null,
      demandesEnvoyees: demandes,
    })
  );
}

// ---------------------------------------------------------------------------
// Énigmes
// ---------------------------------------------------------------------------

async function idEnigmeOie(): Promise<string | null> {
  try {
    const board = await getBoard();
    return board.enigmaId || null;
  } catch {
    return null;
  }
}

async function enigmes(r: Requete, c: Connecte): Promise<APIGatewayProxyResult> {
  let resultat: ResultatTentative | undefined;
  let erreur: { id: string; message: string } | undefined;

  if (r.methode === 'POST') {
    const enigmaId = (r.form.enigmaId || '').trim();
    const motDePasse = (r.form.motDePasse || '').trim();
    if (enigmaId && !motDePasse) {
      erreur = { id: enigmaId, message: 'Saisissez un mot de passe.' };
    } else if (enigmaId) {
      const reponse = await tenterMotDePasseIntrigue({
        userId: c.compte.userId,
        enigmaId,
        password: motDePasse,
        ipAddress: ip(r),
      });
      if (reponse.ok) {
        resultat = {
          id: enigmaId,
          succes: reponse.donnees.success,
          presque: reponse.donnees.nearMiss === true,
          message: reponse.donnees.message,
        };
      } else {
        erreur = { id: enigmaId, message: reponse.erreur };
      }
    }
  }

  // Relu après la tentative : une préliminaire résolue débloque le thème.
  const s = await etat(r, c);
  if (erreur) erreur.message = traduireErreur(erreur.message, s.v);
  const acces = !!s.team && !!s.team.hasPaid;
  const [toutes, progression, oie] = await Promise.all([
    getAllEnigmas(),
    s.team ? getAllTeamProgress(s.team.teamId) : Promise.resolve([]),
    idEnigmeOie(),
  ]);
  const resolues = new Set(progression.filter((p: any) => p.solved).map((p: any) => p.enigmaId));

  // Comme le site principal : les préliminaires sont renumérotées 1, 2...
  // (leur vrai numéro trahirait le nombre d'intrigues du rallye).
  let rang = 0;
  const vues: EnigmeVue[] = intriguesPourJoueurs(toutes, s.phase)
    .filter((en: any) => en.isActive)
    .map((en: any) => {
      const preliminaire = estPreliminaire(en);
      return {
        id: en.enigmaId,
        numero: preliminaire ? ++rang : en.enigmaNumber,
        titre: en.title,
        resolue: resolues.has(en.enigmaId),
        pdfUrl: en.pdfUrl,
        preliminaire,
        oie: !!oie && en.enigmaId === oie,
      };
    });

  return html(
    r,
    pageEnigmes(s.ctx, {
      acces,
      avantLancement: s.phase !== 'lance',
      launchAt: s.launchAt,
      enigmes: vues,
      resultat,
      erreur,
    })
  );
}

// ---------------------------------------------------------------------------
// Parcours (tournées)
// ---------------------------------------------------------------------------

async function tournees(r: Requete, c: Connecte): Promise<APIGatewayProxyResult> {
  let resultat: ResultatTentative | undefined;
  let erreur: { id: string; message: string } | undefined;

  if (r.methode === 'POST') {
    const parcoursId = (r.form.parcoursId || '').trim();
    const motDePasse = (r.form.motDePasse || '').trim();
    if (parcoursId && !motDePasse) {
      erreur = { id: parcoursId, message: 'Saisissez un mot de passe.' };
    } else if (parcoursId) {
      const reponse = await tenterMotDePasseTournee({
        userId: c.compte.userId,
        parcoursId,
        password: motDePasse,
        ipAddress: ip(r),
      });
      if (reponse.ok) {
        resultat = { id: parcoursId, succes: reponse.donnees.success, presque: false, message: reponse.donnees.message };
      } else {
        erreur = { id: parcoursId, message: reponse.erreur };
      }
    }
  }

  const s = await etat(r, c);
  if (erreur) erreur.message = traduireErreur(erreur.message, s.v);
  const acces = !!s.team && !!s.team.hasPaid;
  const avantLancement = s.phase !== 'lance';

  let vues: TourneeVue[] = [];
  if (!avantLancement) {
    if (acces) {
      vues = (await tourneesPourEquipe(s.team.teamId))
        .filter((p: any) => p.isActive)
        .map((p: any) => ({
          id: p.parcoursId,
          numero: p.parcoursNumber,
          titre: p.title,
          debloquee: p.isUnlocked,
          validee: !!p.completed,
          pdfUrl: p.pdfUrl,
          hasPassword: !!p.hasPassword,
          requises: (p.requiredEnigmas || []).map((q: any) => ({
            numero: q.enigmaNumber,
            titre: q.title,
            resolue: !!q.solved,
          })),
        }));
    } else {
      vues = (await getAllParcours())
        .filter((p: any) => p.isActive)
        .sort((a: any, b: any) => a.parcoursNumber - b.parcoursNumber)
        .map((p: any) => forPlayers(p))
        .map((p: any) => ({
          id: p.parcoursId,
          numero: p.parcoursNumber,
          titre: p.title,
          debloquee: false,
          validee: false,
          hasPassword: false,
          requises: [],
        }));
    }
  }

  return html(r, pageTournees(s.ctx, { acces, avantLancement, launchAt: s.launchAt, tournees: vues, resultat, erreur }));
}

// ---------------------------------------------------------------------------
// Équipe (troupe)
// ---------------------------------------------------------------------------

const MESSAGES_EQUIPE: Record<string, (v: Vocabulaire) => string> = {
  creee: (v) => `${v.equipe.Singulier} ${v.equipe.feminin ? 'créée' : 'créé'}.`,
  demande: () => 'Demande envoyée. Un membre doit maintenant l\'accepter.',
  annulee: () => 'Demande annulée.',
  acceptee: () => 'Demande acceptée.',
  refusee: () => 'Demande refusée.',
};

async function toutesLesEquipes(): Promise<any[]> {
  const equipes: any[] = [];
  let suite: any;
  for (let page = 0; page < 20; page += 1) {
    const { items, lastKey } = await getAllTeams(200, suite);
    equipes.push(...items);
    if (!lastKey) break;
    suite = lastKey;
  }
  return equipes;
}

async function equipe(r: Requete, c: Connecte): Promise<APIGatewayProxyResult> {
  const userId: string = c.compte.userId;
  let message: DonneesEquipe['message'];
  let nomSaisi: string | undefined;

  if (r.methode === 'POST') {
    // L'équipe est relue ici, avant l'action : c'est elle qui est visée.
    const avant = await resoudreEquipeDuCompte(c.compte);
    const monEquipe: string | null = avant.team ? avant.team.teamId : null;
    let resultat: { ok: boolean; erreur?: string } | null = null;
    let ok = '';

    switch (r.chemin) {
      case '/equipe/creer':
        nomSaisi = r.form.nom || '';
        resultat = await creerEquipe(userId, nomSaisi);
        ok = 'creee';
        break;
      case '/equipe/rejoindre':
        resultat = r.form.teamId ? await demanderAdhesion(userId, r.form.teamId) : null;
        ok = 'demande';
        break;
      case '/equipe/annuler':
        resultat = r.form.teamId ? await annulerDemande(userId, r.form.teamId) : null;
        ok = 'annulee';
        break;
      case '/equipe/approuver':
        resultat = monEquipe && r.form.userId ? await approuverDemande(userId, monEquipe, r.form.userId) : null;
        ok = 'acceptee';
        break;
      case '/equipe/refuser':
        resultat = monEquipe && r.form.userId ? await refuserDemande(userId, monEquipe, r.form.userId) : null;
        ok = 'refusee';
        break;
      case '/equipe/payer': {
        if (!monEquipe) {
          resultat = null;
          break;
        }
        const paiement = await creerSessionPaiement(userId, monEquipe, {
          successUrl: `${r.baseAbsolue}/equipe?paiement=succes`,
          cancelUrl: `${r.baseAbsolue}/equipe?paiement=annule`,
        });
        if (paiement.ok) {
          const vers = urlSure(paiement.donnees.checkoutUrl);
          if (vers) return redirection(r, vers);
          resultat = { ok: false, erreur: ERREUR_GENERIQUE };
        } else {
          resultat = paiement;
        }
        break;
      }
      default:
        break;
    }

    if (resultat && resultat.ok) {
      return redirection(r, `${r.base}/equipe?ok=${ok}`);
    }
    message = { type: 'ko', texte: resultat?.erreur ?? 'Demande incomplète.' };
  }

  const s = await etat(r, c);
  if (message) message.texte = traduireErreur(message.texte, s.v);
  else if (r.query.ok && MESSAGES_EQUIPE[r.query.ok]) message = { type: 'ok', texte: MESSAGES_EQUIPE[r.query.ok](s.v) };
  else if (r.query.paiement === 'succes') {
    message = {
      type: 'ok',
      texte: s.team?.hasPaid
        ? 'Paiement reçu : votre inscription est réglée.'
        : 'Paiement reçu. Il est pris en compte dans un instant : rechargez la page si l\'inscription apparaît encore non payée.',
    };
  } else if (r.query.paiement === 'annule') {
    message = { type: 'info', texte: 'Paiement annulé : rien n\'a été prélevé.' };
  }

  let donnees: DonneesEquipe;
  if (s.team) {
    const vue = await vueEquipe(s.team.teamId, userId);
    const t: any = vue.ok ? vue.donnees : { members: [], pendingRequests: [] };
    donnees = {
      equipe: {
        teamId: s.team.teamId,
        teamName: s.team.teamName,
        hasPaid: !!s.team.hasPaid,
        leaderId: s.team.leaderId,
        membres: t.members || [],
        demandes: t.pendingRequests || [],
      },
      demandesEnvoyees: [],
      equipesOuvertes: [],
      message,
    };
  } else {
    const [envoyees, toutes] = await Promise.all([getTeamsWithPendingRequest(userId), toutesLesEquipes()]);
    const dejaDemandees = new Set(envoyees.map((t: any) => t.teamId));
    donnees = {
      equipe: null,
      demandesEnvoyees: envoyees.map((t: any) => ({ teamId: t.teamId, teamName: t.teamName })),
      equipesOuvertes: excludeTestTeams(toutes)
        .filter((t: any) => !dejaDemandees.has(t.teamId))
        .map((t: any) => ({ teamId: t.teamId, teamName: t.teamName, memberCount: t.members?.length || 0 }))
        .sort((a, b) => String(a.teamName).localeCompare(String(b.teamName), 'fr')),
      message,
      nomSaisi,
    };
  }
  return html(r, pageEquipe(s.ctx, donnees));
}
