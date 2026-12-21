import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { CognitoIdentityProviderClient, RevokeTokenCommand } from '@aws-sdk/client-cognito-identity-provider';
import { rafraichirJetons } from '../auth/refresh';

/**
 * Session du minitel : les jetons Cognito eux-mêmes, dans deux cookies.
 *
 * - `__Host-mt_a` : le jeton d'accès (une heure), vérifié à chaque requête
 *   (signature RS256 de Cognito, émetteur, client, `token_use = access`),
 *   comme le fait l'authorizer de l'API JSON. Aucun secret propre au minitel.
 * - `__Host-mt_r` : le jeton de rafraîchissement (30 jours). Quand le jeton
 *   d'accès a expiré, le minitel en redemande un à Cognito
 *   (REFRESH_TOKEN_AUTH, comme POST /auth/refresh) et repose le cookie.
 *
 * Les deux sont `HttpOnly; Secure; SameSite=Lax; Path=/`, sans `Domain` : le
 * préfixe `__Host-` l'impose, et le cookie reste attaché à l'hôte vu par le
 * navigateur (minitel.rallyehiver.fr derrière CloudFront).
 *
 * Jeton anti-CSRF : HMAC-SHA256 d'une constante, avec le jeton de
 * rafraîchissement pour clé. Il est donc lié à la session, ne se devine pas
 * sans le cookie (HttpOnly, illisible d'un autre site) et ne demande aucun
 * stockage. Avant connexion (formulaires de connexion, d'inscription et de
 * mot de passe oublié), un cookie aléatoire `__Host-mt_pre` sert de jeton en
 * double soumission.
 */

export const COOKIE_ACCES = '__Host-mt_a';
export const COOKIE_RAFRAICHISSEMENT = '__Host-mt_r';
export const COOKIE_PRE = '__Host-mt_pre';

/** Durée des cookies : celle, par défaut, du jeton de rafraîchissement Cognito. */
const DUREE_SESSION = 30 * 24 * 3600;

export function lireCookies(event: APIGatewayProxyEvent): Record<string, string> {
  const entetes = event.headers || {};
  const brut =
    entetes.Cookie ||
    entetes.cookie ||
    (event.multiValueHeaders?.Cookie || event.multiValueHeaders?.cookie || []).join('; ') ||
    '';
  const cookies: Record<string, string> = {};
  brut.split(';').forEach((morceau) => {
    const i = morceau.indexOf('=');
    if (i <= 0) return;
    const nom = morceau.slice(0, i).trim();
    const valeur = morceau.slice(i + 1).trim();
    if (!(nom in cookies)) {
      try {
        cookies[nom] = decodeURIComponent(valeur);
      } catch {
        cookies[nom] = valeur;
      }
    }
  });
  return cookies;
}

/** En-tête Set-Cookie d'un cookie de session (valeur vide et 0 : effacement). */
export function cookie(nom: string, valeur: string, maxAge: number = DUREE_SESSION): string {
  return `${nom}=${encodeURIComponent(valeur)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function effacerCookiesSession(): string[] {
  return [cookie(COOKIE_ACCES, '', 0), cookie(COOKIE_RAFRAICHISSEMENT, '', 0)];
}

export function cookiesSession(accessToken: string, refreshToken: string): string[] {
  return [cookie(COOKIE_ACCES, accessToken), cookie(COOKIE_RAFRAICHISSEMENT, refreshToken)];
}

// ---------------------------------------------------------------------------
// Cognito. Regroupé dans un objet pour que les tests le remplacent.
// ---------------------------------------------------------------------------

let verifieur: { verify: (jeton: string) => Promise<{ sub: string }> } | null = null;
let clientCognito: CognitoIdentityProviderClient | null = null;

export const cognitoMinitel = {
  /** Le `sub` du jeton d'accès s'il est valide, sinon une exception. */
  async verifierAcces(jeton: string): Promise<string> {
    if (!verifieur) {
      verifieur = CognitoJwtVerifier.create({
        userPoolId: process.env.COGNITO_USER_POOL_ID || '',
        tokenUse: 'access',
        clientId: process.env.COGNITO_CLIENT_ID || '',
      }) as any;
    }
    const charge = await verifieur!.verify(jeton);
    return charge.sub as string;
  },

  /** Nouveau jeton d'accès (et de rafraîchissement si Cognito le fait tourner). */
  async rafraichir(refreshToken: string): Promise<{ accessToken: string; refreshToken?: string } | null> {
    const resultat = await rafraichirJetons(refreshToken);
    if (!resultat?.AccessToken) return null;
    return { accessToken: resultat.AccessToken, refreshToken: resultat.RefreshToken };
  },

  /** Révoque le jeton de rafraîchissement à la déconnexion (au mieux). */
  async revoquer(refreshToken: string): Promise<void> {
    if (!clientCognito) {
      clientCognito = new CognitoIdentityProviderClient({ region: process.env.COGNITO_REGION || 'eu-west-1' });
    }
    await clientCognito.send(
      new RevokeTokenCommand({ Token: refreshToken, ClientId: process.env.COGNITO_CLIENT_ID || '' })
    );
  },
};

export interface Session {
  /** Identifiant Cognito du compte. */
  sub: string;
  refreshToken: string;
  /** Jeton anti-CSRF à mettre dans chaque formulaire POST. */
  csrf: string;
}

/**
 * La session portée par les cookies, s'il y en a une valide. `setCookies`
 * reçoit les cookies à poser : jeton d'accès rafraîchi, ou effacement d'une
 * session morte.
 */
export async function ouvrirSession(
  cookies: Record<string, string>,
  setCookies: string[]
): Promise<Session | null> {
  const acces = cookies[COOKIE_ACCES];
  const rafraichissement = cookies[COOKIE_RAFRAICHISSEMENT];
  if (!rafraichissement) {
    if (acces) setCookies.push(...effacerCookiesSession());
    return null;
  }

  if (acces) {
    try {
      const sub = await cognitoMinitel.verifierAcces(acces);
      return { sub, refreshToken: rafraichissement, csrf: jetonCsrf(rafraichissement) };
    } catch {
      // Expiré ou invalide : on tente le rafraîchissement.
    }
  }

  try {
    const nouveaux = await cognitoMinitel.rafraichir(rafraichissement);
    if (nouveaux) {
      const sub = await cognitoMinitel.verifierAcces(nouveaux.accessToken);
      const refreshToken = nouveaux.refreshToken || rafraichissement;
      setCookies.push(...cookiesSession(nouveaux.accessToken, refreshToken));
      // Le jeton CSRF reste celui de la requête : un formulaire envoyé juste
      // au moment du rafraîchissement doit passer.
      return { sub, refreshToken, csrf: jetonCsrf(rafraichissement) };
    }
  } catch (err: any) {
    console.log('Minitel : rafraîchissement refusé', err?.name || err);
  }

  setCookies.push(...effacerCookiesSession());
  return null;
}

// ---------------------------------------------------------------------------
// CSRF
// ---------------------------------------------------------------------------

export function jetonCsrf(refreshToken: string): string {
  return createHmac('sha256', refreshToken).update('minitel-csrf-v1').digest('base64url');
}

/** Comparaison à temps constant ; une valeur absente ne correspond à rien. */
export function memeJeton(attendu: string | undefined, recu: unknown): boolean {
  if (!attendu || typeof recu !== 'string' || recu === '') return false;
  const a = Buffer.from(attendu);
  const b = Buffer.from(recu);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Valeur aléatoire du cookie de double soumission avant connexion. */
export function nouveauJetonPre(): string {
  return randomBytes(24).toString('base64url');
}
