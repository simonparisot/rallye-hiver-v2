import type { Page } from '@playwright/test';
import { test, expect, environment } from './fixtures.js';
import { config } from '../config/test-config.js';

/**
 * Simule, pour la seule durée d'un test, l'inscription d'un compte sans
 * équipe : inscription, connexion automatique et lecture du compte sont
 * servies par le navigateur, si bien qu'aucun compte n'est créé sur
 * l'environnement. Le reste (statut du jeu, aperçus publics) part au vrai
 * serveur, sans jeton.
 */
async function simulerNouvelInscrit(page: Page) {
  const api = environment().apiUrl;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jeton = `${b64({ alg: 'none' })}.${b64({ sub: 'e2e-nouvel-inscrit', exp: Math.floor(Date.now() / 1000) + 3600 })}.x`;
  const user = { userId: 'e2e-nouvel-inscrit', email: 'e2e-nouvel-inscrit@rallyehiver.fr', displayName: 'Nouvel Inscrit', teamId: null, role: null };
  // L'API est sur un autre domaine que le site : les réponses simulées portent
  // les en-têtes CORS que le navigateur exige.
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const json = (body: unknown, status = 200) => ({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route(`${api}/**`, async (route) => {
    // Préfixe de l'API sans « / » final : « /test » sur test, « » en local.
    const prefixe = new URL(api).pathname.replace(/\/$/, '');
    const chemin = new URL(route.request().url()).pathname.slice(prefixe.length);
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (chemin === '/auth/signup') return route.fulfill(json({ message: 'User created successfully', user }, 201));
    if (chemin === '/auth/login' || chemin === '/auth/refresh') {
      return route.fulfill(json({ accessToken: jeton, idToken: jeton, refreshToken: 'r', user }));
    }
    if (chemin === '/auth/me') return route.fulfill(json(user));
    if (chemin === '/users/pending-requests') return route.fulfill(json({ pendingRequests: [] }));
    if (chemin === '/teams') return route.fulfill(json({ teams: [] }));
    const entetes = { ...route.request().headers() };
    delete entetes.authorization;
    return route.continue({ headers: entetes });
  });
}

/**
 * Scénario 1 — authentification, par l'interface.
 *
 * C'est le seul endroit où le formulaire est réellement exercé : les autres
 * scénarios réutilisent une session ouverte par l'API, pour ne pas dépendre de
 * l'habillage du formulaire, qui changera en 2027.
 */
test.describe('Authentification', () => {
  // Ces tests partent nécessairement d'un navigateur sans session.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('un visiteur voit le formulaire de connexion', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByTestId('auth-panel')).toBeVisible();
    await expect(page.getByTestId('auth-email-input')).toBeVisible();
    await expect(page.getByTestId('auth-password-input')).toBeVisible();
    await expect(page.getByTestId('auth-submit')).toBeVisible();
  });

  test('le mot de passe n\'est pas affiché en clair', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByTestId('auth-password-input')).toHaveAttribute('type', 'password');
  });

  test('un membre se connecte et accède au jeu', async ({ page }) => {
    await page.goto('/');

    await page.getByTestId('auth-email-input').fill(config.fixtureUsers.leader.email);
    await page.getByTestId('auth-password-input').fill(config.fixtureUsers.leader.password!);
    await page.getByTestId('auth-submit').click();

    // Le panneau d'authentification cède la place au jeu. Depuis la refonte,
    // une seule section est affichée à la fois : les énigmes à l'arrivée, les
    // autres accessibles par la barre de navigation.
    await expect(page.getByTestId('enigma-panel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('nav-vers-parcours')).toBeVisible();
    await expect(page.getByTestId('nav-vers-equipe')).toBeVisible();
    await expect(page.getByTestId('auth-panel')).toHaveCount(0);
  });

  test('[défaut connu] un mot de passe erroné affiche un message d\'erreur', async ({ page }) => {
    // Constaté : l'API répond bien 401, mais aucun message n'apparaît et le
    // formulaire se vide. Le catch de AuthPanel appelle pourtant setError() —
    // le composant est remonté, ce qui réinitialise champs et message.
    // Pour un participant, se tromper de mot de passe est donc indiscernable
    // d'une panne. Ce test passera au vert une fois le défaut corrigé.
    test.fail();

    await page.goto('/');

    await page.getByTestId('auth-email-input').fill(config.fixtureUsers.leader.email);
    await page.getByTestId('auth-password-input').fill('MauvaisMotDePasse!9');
    await page.getByTestId('auth-submit').click();

    await expect(page.getByTestId('auth-error')).toBeVisible({ timeout: 10_000 });
  });

  test('un mot de passe erroné n\'ouvre pas le jeu', async ({ page }) => {
    await page.goto('/');

    await page.getByTestId('auth-email-input').fill(config.fixtureUsers.leader.email);
    await page.getByTestId('auth-password-input').fill('MauvaisMotDePasse!9');
    await page.getByTestId('auth-submit').click();
    await page.waitForTimeout(3000);

    // Ce qui compte pour la sécurité reste vrai : le jeu ne s'ouvre pas.
    await expect(page.getByTestId('enigma-panel')).toHaveCount(0);
    await expect(page.getByTestId('auth-panel')).toBeVisible();
  });

  test('l\'inscription est accessible depuis la connexion', async ({ page }) => {
    await page.goto('/');

    await page.getByTestId('auth-signup-tab').click();

    // L'inscription demande un nom affiché, contrairement à la connexion.
    await expect(page.getByTestId('auth-displayname-input')).toBeVisible();
    await expect(page.getByTestId('auth-email-input')).toBeVisible();
  });

  test('un nouvel inscrit arrive directement sur « Mon équipe »', async ({ page }) => {
    // Sans équipe, rien d'autre n'est jouable : l'inscription doit mener à
    // l'écran qui permet d'en créer ou d'en rejoindre une, sur bureau comme
    // dans le tiroir du téléphone, et y revenir au rechargement.
    await simulerNouvelInscrit(page);
    await page.goto('/');

    await page.getByTestId('auth-signup-tab').click();
    await page.getByTestId('auth-displayname-input').fill('Nouvel Inscrit');
    await page.getByTestId('auth-email-input').fill('e2e-nouvel-inscrit@rallyehiver.fr');
    await page.getByTestId('auth-password-input').fill('MotDePasse1');
    await page.getByTestId('auth-submit').click();

    await expect(page.getByTestId('nav-panel-stats')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('nav-panel-enigmas')).toBeHidden();
    await expect(page.getByTestId('auth-panel')).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('nav-panel-stats')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('nav-panel-enigmas')).toBeHidden();
  });

  test('la session est conservée après rechargement', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auth-email-input').fill(config.fixtureUsers.leader.email);
    await page.getByTestId('auth-password-input').fill(config.fixtureUsers.leader.password!);
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('enigma-panel')).toBeVisible({ timeout: 20_000 });

    await page.reload({ waitUntil: 'networkidle' });

    await expect(page.getByTestId('enigma-panel')).toBeVisible();
    await expect(page.getByTestId('auth-panel')).toHaveCount(0);
  });
});
