/*
 * Serveur factice pour les tests de session : un adaptateur axios qui répond
 * selon des routes « MÉTHODE /chemin » et note chaque appel. Utilisé par
 * session.test.ts et AuthContext.test.tsx (pas de dépendance supplémentaire).
 */
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { api } from './api';

export type Reponse = { status: number; data?: any } | 'reseau' | 'delai';
export type Gestionnaire = (jeton: string | null, config: InternalAxiosRequestConfig) => Reponse;

export interface Appel {
  route: string;
  jeton: string | null;
}

const BASE = process.env.REACT_APP_API_URL || 'http://localhost:3001';

export function creerServeurFactice() {
  const routes: Record<string, Gestionnaire> = {};
  const appels: Appel[] = [];

  const adaptateur = (config: InternalAxiosRequestConfig) => {
    const url = (config.url || '').replace(BASE, '');
    const route = `${(config.method || 'get').toUpperCase()} ${url}`;
    const entete = (config.headers as any)?.Authorization;
    const jeton = typeof entete === 'string' ? entete.replace(/^Bearer /, '') : null;
    appels.push({ route, jeton });
    const gestionnaire = routes[route];
    const reponse: Reponse = gestionnaire ? gestionnaire(jeton, config) : { status: 404, data: {} };
    return new Promise<any>((resolve, reject) => {
      setTimeout(() => {
        if (reponse === 'reseau') {
          // Ce que voit le navigateur d'une réponse sans en-tête CORS.
          reject(new AxiosError('Network Error', 'ERR_NETWORK', config, {}));
          return;
        }
        if (reponse === 'delai') {
          reject(new AxiosError('timeout exceeded', 'ECONNABORTED', config, {}));
          return;
        }
        const res = { data: reponse.data, status: reponse.status, statusText: '', headers: {}, config, request: {} };
        if (reponse.status >= 200 && reponse.status < 300) resolve(res);
        else reject(new AxiosError(`Request failed with status code ${reponse.status}`, 'ERR_BAD_RESPONSE', config, {}, res as any));
      }, 5);
    });
  };

  const installer = () => {
    axios.defaults.adapter = adaptateur as any;
    api.defaults.adapter = adaptateur as any;
  };

  const appelsA = (route: string) => appels.filter((a) => a.route === route);

  return { routes, appels, installer, appelsA };
}

/** Faux JWT (non signé) avec `exp` à `dansSecondes` d'ici. */
export function fauxJeton(dansSecondes: number, sub = 'utilisateur-1', marque = ''): string {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const exp = Math.floor(Date.now() / 1000) + dansSecondes;
  return `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ sub, exp, marque })}.signature`;
}
