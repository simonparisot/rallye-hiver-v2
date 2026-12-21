# Minitel : interface HTML minimale

Dernière mise à jour : 2026-12-21 (branche `feat/minitel`).

## Pourquoi

Le site React ne fonctionne pas sur certains vieux navigateurs (Safari 14 sous
macOS 10.14, par exemple). Le minitel sert la même partie, sur le même backend,
en pages HTML générées côté serveur : **aucun JavaScript**, un petit CSS en ligne,
pas de police web, pas d'image. Les pages restent lisibles sans CSS.

Adresse visée : `https://minitel.rallyehiver.fr` (CloudFront devant API Gateway).

## Architecture

- Une seule fonction Lambda, `minitel` (`backend/src/functions/minitel/handler.ts`),
  derrière deux routes API Gateway `ANY /minitel` et `ANY /minitel/{proxy+}`,
  **sans authorizer** : la fonction gère sa session par cookie. Pas de CORS.
- Coût CloudFormation : **7 ressources** (fonction, groupe de journaux,
  permission, deux `AWS::ApiGateway::Resource`, deux `AWS::ApiGateway::Method`).
  La pile passe de 451 à **458** ressources (`serverless package`, limite 500).
- Le routage interne se fait sur `pathParameters.proxy` (le routeur
  `utils/routeur.ts` aiguille sur `event.resource`, qui vaut toujours
  `/minitel/{proxy+}` ici).
- Aucune règle du jeu n'est réécrite : les tentatives, l'accès aux tournées, les
  équipes, le paiement, la connexion appellent les fonctions exportées par les
  handlers JSON (voir « Logique partagée »). Une tentative faite sur le minitel
  compte exactement comme sur le site principal.

| Fichier | Rôle |
|---|---|
| `minitel/handler.ts` | point d'entrée, routes, chargement des données, réponses |
| `minitel/session.ts` | cookies, vérification et rafraîchissement des jetons Cognito, CSRF |
| `minitel/pages.ts` | rendu des pages (fonctions pures) et traduction des messages d'erreur |
| `minitel/html.ts` | échappement (`e()`), filtre d'URL (`urlSure()`), gabarit, CSS |
| `minitel/vocabulaire.ts` | vocabulaire neutre / officiel, copie de `frontend/src/editions/` |
| `utils/resultat.ts` | type `Resultat` des fonctions partagées, et sa conversion JSON |

## Pages

| Chemin | Contenu |
|---|---|
| `/connexion` | e-mail + mot de passe (Cognito, comme `POST /auth/login`) |
| `/inscription` | création de compte (comme `POST /auth/signup`), connexion automatique |
| `/mot-de-passe-oublie`, `/reinitialiser` | code par e-mail puis nouveau mot de passe |
| `POST /deconnexion` | révocation du jeton de rafraîchissement, effacement des cookies |
| `/` | accueil : phase du jeu (date de lancement ou « lancé »), équipe, paiement |
| `/enigmes` | liste numérotée, état résolue ou non, lien direct vers le PDF (`pdfUrl`), formulaire de mot de passe par énigme ; résultat juste / faux / presque bon avec les messages configurés. Avant le lancement : les préliminaires, renumérotées 1, 2… comme sur le site principal. Intrigue du jeu de l'oie : son PDF et un lien vers `<site principal>/oie`, pas de formulaire. |
| `/parcours` | verrouillé (avec les énigmes requises, « au moins une »), débloqué (PDF + mot de passe de fin) ou validé. Rien avant le lancement. |
| `/equipe` | son équipe et ses membres ; demandes reçues (accepter / refuser) ; sans équipe : créer, demander à rejoindre (liste), voir et annuler sa demande ; bouton « Payer » si l'inscription n'est pas réglée |

PDF et formulaires ne s'affichent qu'à une équipe payée, comme sur le site
principal. Les indices (souffleur) et le classement renvoient au site principal.

Vocabulaire : neutre (énigme, parcours, équipe) tant que
`themeOfficielDebloque(phase, équipe)` est faux, officiel (intrigue, tournée,
troupe) ensuite, comme le site principal.

Un mot de passe envoyé est affiché dans la page de réponse au POST (pas de
redirection) : recharger cette page renvoie la tentative, ce qui compte comme
une tentative de plus.

## Logique partagée avec les handlers JSON

Extraite sans changer le comportement des handlers (mêmes statuts, mêmes
messages, tests jest inchangés et verts) :

| Fonction | Handler JSON |
|---|---|
| `tenterMotDePasseIntrigue` | `progress/submitAttempt.ts` (normalisation, presque-bons, messages de refus, journal, progression, préliminaires et thème, déblocage des tournées) |
| `tenterMotDePasseTournee` | `parcours/submitAttempt.ts` |
| `intriguesPourJoueurs` | `enigmas/list.ts` (phase, préliminaires, champs secrets retirés) |
| `tourneesPourEquipe` | `progress/getAccessibleParcours.ts` (règle « au moins une », PDF seulement si débloquée) |
| `creerEquipe`, `demanderAdhesion`, `approuverDemande`, `refuserDemande`, `annulerDemande`, `vueEquipe` | `teams/create`, `join`, `approve`, `reject`, `cancelJoin`, `get` |
| `creerSessionPaiement(userId, teamId, urls?)` | `payments/createCheckout.ts` ; sans `urls`, retour vers le site principal comme avant ; le minitel passe `<MINITEL_BASE_URL>/equipe?paiement=succes|annule`. Le webhook ne lit que `metadata.teamId` : il est commun. |
| `authentifier`, `rafraichirJetons`, `creerCompte`, `envoyerCodeReinitialisation`, `faiblesseMotDePasse`, `confirmerReinitialisation` | `auth/login`, `refresh`, `signup`, `forgotPassword`, `resetPassword` |

S'y ajoutent, appelés directement : `utils/gamePhase`, `utils/equipeDuCompte`,
`utils/testTeams` (équipes de test masquées), `oie/store.getBoard()` (identifiant
de l'intrigue du jeu de l'oie).

## Sécurité

- **Session** : les jetons Cognito eux-mêmes, dans deux cookies
  `__Host-mt_a` (jeton d'accès) et `__Host-mt_r` (jeton de rafraîchissement),
  `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`, **sans `Domain`**
  (le préfixe `__Host-` l'interdit). Le jeton d'accès est vérifié à chaque
  requête (`aws-jwt-verify` : signature Cognito, pool, client, `token_use=access`) ;
  expiré, il est renouvelé par `REFRESH_TOKEN_AUTH` et le cookie reposé. Un
  rafraîchissement refusé efface les cookies. Aucun secret propre au minitel.
- **CSRF** : tout POST d'un utilisateur connecté porte un champ `csrf` égal à
  `HMAC-SHA256(clé = jeton de rafraîchissement, "minitel-csrf-v1")`, comparé à
  temps constant ; sinon 403 et rien n'est fait. Avant connexion (connexion,
  inscription, mot de passe oublié), double soumission d'un cookie aléatoire
  `__Host-mt_pre`. En plus de `SameSite=Lax`.
- **Échappement** : toute donnée (noms d'équipe et de membres, titres, messages
  de l'orga, identifiants dans les attributs) passe par `e()`. Les liens PDF ne
  sont rendus que pour des URL `http(s)`.
- **En-têtes** : `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; base-uri 'none'`,
  `Cache-Control: no-store, private`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`.
- Les erreurs inattendues donnent une page générique ; le corps des requêtes
  (mots de passe) n'est jamais journalisé par le minitel.

## Configuration

`serverless.yml` et `serverless-test.yml`, fonction `minitel` :

- `MINITEL_BASE_URL` = `${ssm:/rallye-hiver/<stage>/minitel-base-url, ''}`. Adresse
  publique du minitel, **sans** barre finale. Vide : la base est déduite de la
  requête (accès direct `https://<api>/<stage>/minitel/`), ce qui suffit en test.
- Site principal (liens de repli, plateau du jeu de l'oie) : `CORS_ORIGIN`, déjà
  dans SSM (`https://rallyehiver.fr`, `https://test.rallyehiver.fr`).
- Le paramètre SSM est lu **au déploiement** : le créer avant de déployer.

## Infra à créer (non faite, commandes prêtes)

### 1. Pourquoi CloudFront ne transmet pas `Host`

API Gateway (point de terminaison régional `*.execute-api.*`) refuse une requête
dont l'en-tête `Host` n'est pas le sien (403). On transmet donc **tous les
en-têtes sauf `Host`** (politique gérée `AllViewerExceptHostHeader`), et le
minitel connaît son adresse publique par `MINITEL_BASE_URL` au lieu de la lire
dans `Host`. Les cookies et la query string sont transmis ; rien n'est mis en
cache (TTL 0, politique gérée `CachingDisabled`). Les `Set-Cookie` des réponses
passent tels quels ; sans attribut `Domain`, le navigateur les rattache à
`minitel.rallyehiver.fr`.

### 2. Commandes (prod)

```bash
export AWS_PROFILE=<profil prod> REGION=eu-west-1
API_ID=$(aws apigateway get-rest-apis --region $REGION \
  --query "items[?name=='rallye-hiver-backend-prod'].id" --output text)
echo $API_ID

# 0. Vérifier la route en direct (doit répondre 303 vers .../connexion, puis 200)
curl -si "https://$API_ID.execute-api.$REGION.amazonaws.com/prod/minitel/" | head -5
curl -si "https://$API_ID.execute-api.$REGION.amazonaws.com/prod/minitel/connexion" | head -5

# 1. Certificat (us-east-1 obligatoire pour CloudFront), validation DNS
aws acm request-certificate --region us-east-1 \
  --domain-name minitel.rallyehiver.fr --validation-method DNS
#    -> créer l'enregistrement CNAME de validation indiqué par :
aws acm describe-certificate --region us-east-1 --certificate-arn <ARN> \
  --query 'Certificate.DomainValidationOptions[0].ResourceRecord'

# 2. Distribution
cat > /tmp/minitel-cf.json <<EOF
{
  "CallerReference": "minitel-$(date +%s)",
  "Comment": "Rallye d'Hiver - minitel",
  "Enabled": true,
  "Aliases": { "Quantity": 1, "Items": ["minitel.rallyehiver.fr"] },
  "PriceClass": "PriceClass_100",
  "HttpVersion": "http2",
  "IsIPV6Enabled": true,
  "Origins": { "Quantity": 1, "Items": [{
    "Id": "api-minitel",
    "DomainName": "$API_ID.execute-api.$REGION.amazonaws.com",
    "OriginPath": "/prod/minitel",
    "CustomOriginConfig": {
      "HTTPPort": 80, "HTTPSPort": 443,
      "OriginProtocolPolicy": "https-only",
      "OriginSslProtocols": { "Quantity": 1, "Items": ["TLSv1.2"] }
    }
  }]},
  "DefaultCacheBehavior": {
    "TargetOriginId": "api-minitel",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": { "Quantity": 7,
      "Items": ["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],
      "CachedMethods": { "Quantity": 2, "Items": ["GET","HEAD"] } },
    "CachePolicyId": "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
    "OriginRequestPolicyId": "b689b0a8-53d0-40ab-baf2-68738e2966ac",
    "Compress": true
  },
  "ViewerCertificate": {
    "ACMCertificateArn": "<ARN du certificat us-east-1>",
    "SSLSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2019"
  }
}
EOF
aws cloudfront create-distribution --distribution-config file:///tmp/minitel-cf.json \
  --query 'Distribution.[Id,DomainName]'

# 3. DNS : CNAME minitel.rallyehiver.fr -> <dxxxx>.cloudfront.net
#    (chez l'hébergeur DNS de rallyehiver.fr ; en Route 53, un alias A/AAAA
#    vers la zone Z2FDTNDATAQYW2).

# 4. Adresse publique, puis déploiement (lu au déploiement)
aws ssm put-parameter --region $REGION --type String \
  --name /rallye-hiver/prod/minitel-base-url --value https://minitel.rallyehiver.fr
```

`4135ea2d-…` = `Managed-CachingDisabled` ; `b689b0a8-…` =
`Managed-AllViewerExceptHostHeader` (en-têtes sauf Host, tous les cookies, toute
la query string). `MinimumProtocolVersion` : Safari 14 parle TLS 1.2 et 1.3.

Avec `OriginPath = /prod/minitel`, `https://minitel.rallyehiver.fr/enigmes`
arrive à API Gateway en `/prod/minitel/enigmes`. Pour la racine,
`/prod/minitel/` doit être servie par la route `/minitel` (API Gateway ignore la
barre finale) : c'est ce que vérifie l'étape 0. Si ce n'était pas le cas,
mettre `OriginPath = /prod` et `MINITEL_BASE_URL = https://minitel.rallyehiver.fr/minitel`
(les pages vivent alors sous `/minitel/`).

### 3. Test

Rien à créer : le minitel répond en direct sur
`https://<api test>.execute-api.eu-west-1.amazonaws.com/test/minitel/`, sans
paramètre SSM. Pour un domaine de test, mêmes commandes avec `test`,
`/test/minitel` et `/rallye-hiver/test/minitel-base-url`.

## Tests

- `backend/src/functions/minitel/__tests__/pages.test.ts` : échappement, filtre
  d'URL, aucun script, vocabulaire neutre / officiel, date en heure de Paris,
  PDF et formulaires, jeu de l'oie, tournées verrouillées / débloquées / validées.
- `backend/src/functions/minitel/__tests__/handler.test.ts` : redirection sans
  session, cookies (attributs), connexion, mauvais mot de passe, rafraîchissement
  et son échec, déconnexion, `MINITEL_BASE_URL`, CSRF refusé sur chaque POST,
  tentatives (juste, presque bon, faux, équipe non payée, préliminaires avant le
  lancement) par la logique partagée, tournées par la vraie règle d'accès,
  adhésion, approbation, refus, nom d'équipe déjà pris, paiement Stripe et 303.
