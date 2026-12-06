#!/bin/bash
# Construit et publie le frontend sur un environnement.
#
#   ./scripts/deploy-frontend.sh test
#   ./scripts/deploy-frontend.sh prod --confirmer
#   ./scripts/deploy-frontend.sh archive-2026 --confirmer   (pas utilisé pour l'instant)
#
# prod          : l'édition 2027 sur https://rallyehiver.fr (domaine nu). Le
#                 bucket est celui qui servait le site vitrine : son contenu
#                 est REMPLACÉ (sync --delete). La vitrine a été sauvegardée
#                 avant la bascule ; c'est voulu.
# archive-2026  : reconstruit l'édition 2026 à l'identique (REACT_APP_EDITION
#                 =2026) sur 2026.rallyehiver.fr. Attention : elle appelle la
#                 même API que la production, qui sert désormais 2027, et
#                 l'origine CORS de l'API n'autorise que rallyehiver.fr. À ne
#                 lancer qu'une fois une API d'archive décidée.
#
# Les cibles de production exigent --confirmer : c'est un geste délibéré, pas
# un utilitaire qu'on lance de mémoire.

set -euo pipefail

# Sans cela, un échec de publication passe inaperçu dès que la sortie est
# filtrée par un grep : le code de retour est celui du dernier maillon du tube.
# C'est arrivé — une session AWS expirée a laissé croire à un déploiement réussi.

ENVIRONNEMENT="${1:-}"
CONFIRMATION="${2:-}"

exiger_confirmation() {
  if [ "$CONFIRMATION" != "--confirmer" ]; then
    echo "Refus : la cible « $ENVIRONNEMENT » est en production. Relancer avec --confirmer." >&2
    exit 1
  fi
}

case "$ENVIRONNEMENT" in
  test)
    PROFIL="rallye-test"
    COMPTE="516341735006"
    BUCKET="test.rallyehiver.fr"
    DISTRIBUTION="E104E5O2KDVFJN"
    SITE="https://test.rallyehiver.fr"
    EDITION="2027"
    API_URL="https://010h0tev7c.execute-api.eu-west-1.amazonaws.com/test"
    POOL_ID="eu-west-1_Sxj76KSAf"
    CLIENT_ID="76s9a0gtb59bem03urs771tovt"
    # Énigme jouée sur le plateau du jeu de l'oie. Sans cet identifiant, le
    # plateau reste accessible par son adresse mais l'entrée correspondante de
    # la liste ouvre un PDF au lieu d'y mener.
    OIE_ENIGMA_ID="86d2f910-bc4f-4cf7-9444-eaa0885f4297"
    ;;
  prod)
    exiger_confirmation
    PROFIL="rallye"
    COMPTE="388660028527"
    # Bucket servi par la distribution E2BGPNXDN8XXQX (origine site web S3,
    # sans OAC), qui porte rallyehiver.fr, www., home. et archives.
    BUCKET="home.rallyehiver.fr"
    DISTRIBUTION="E2BGPNXDN8XXQX"
    SITE="https://rallyehiver.fr"
    EDITION="2027"
    API_URL="https://rpg0alko8b.execute-api.eu-west-1.amazonaws.com/prod"
    POOL_ID="eu-west-1_cRMw8lhM3"
    CLIENT_ID="150sbtrvqtc885mpvp8i1sjck"
    # L'identifiant de l'énigme du jeu de l'oie dépend de l'import du contenu :
    # variable d'environnement d'abord, sinon le paramètre SSM ci-dessous.
    if [ -z "${OIE_ENIGMA_ID:-}" ]; then
      OIE_ENIGMA_ID="$(AWS_PROFILE="$PROFIL" aws ssm get-parameter \
        --region eu-west-1 --name /rallye-hiver/prod/oie-enigma-id \
        --query Parameter.Value --output text 2>/dev/null || true)"
    fi
    ;;
  archive-2026)
    exiger_confirmation
    PROFIL="rallye"
    COMPTE="388660028527"
    # Nom historique : ce bucket sert l'application de jeu 2026.
    BUCKET="proto.rallyehiver.fr"
    DISTRIBUTION="E2M1D4SPTNMDIK"
    SITE="https://2026.rallyehiver.fr"
    EDITION="2026"
    API_URL="${ARCHIVE_API_URL:-https://rpg0alko8b.execute-api.eu-west-1.amazonaws.com/prod}"
    POOL_ID="eu-west-1_cRMw8lhM3"
    CLIENT_ID="150sbtrvqtc885mpvp8i1sjck"
    # 2026 n'avait pas de jeu de l'oie.
    OIE_ENIGMA_ID="aucun"
    ;;
  *)
    echo "Usage : $0 test | prod --confirmer | archive-2026 --confirmer" >&2
    exit 1
    ;;
esac

if [ -z "${OIE_ENIGMA_ID:-}" ] || [ "$OIE_ENIGMA_ID" = "None" ]; then
  echo "Refus : OIE_ENIGMA_ID inconnu pour « $ENVIRONNEMENT »." >&2
  echo "  Le passer en variable (OIE_ENIGMA_ID=<uuid> $0 ...) ou créer le" >&2
  echo "  paramètre SSM /rallye-hiver/prod/oie-enigma-id après l'import du contenu." >&2
  exit 1
fi
[ "$OIE_ENIGMA_ID" = "aucun" ] && OIE_ENIGMA_ID=""

# Garde-fou : la session AWS doit être celle du compte attendu. Un profil mal
# réglé publierait sinon sur le mauvais compte, ou échouerait au milieu.
COMPTE_ACTIF="$(AWS_PROFILE="$PROFIL" aws sts get-caller-identity --query Account --output text)"
if [ "$COMPTE_ACTIF" != "$COMPTE" ]; then
  echo "Refus : le profil $PROFIL pointe sur le compte $COMPTE_ACTIF, pas $COMPTE." >&2
  exit 1
fi

if [ "$PROFIL" = "rallye" ]; then
  echo "⚠  Publication en PRODUCTION sur $SITE (s3://$BUCKET, édition $EDITION)"
fi

RACINE="$(cd "$(dirname "$0")/.." && pwd)"

cd "$RACINE/frontend"

# Réinstallation stricte depuis le fichier de verrouillage : sans elle, un
# npm install antérieur peut avoir fait glisser des versions, et le bundle
# publié ne correspondrait plus à ce que décrit le dépôt.
echo "→ Installation des dépendances (npm ci)"
npm ci --silent

echo "→ Construction du frontend pour « $ENVIRONNEMENT » (édition $EDITION)"
REACT_APP_EDITION="$EDITION" \
REACT_APP_API_URL="$API_URL" \
REACT_APP_COGNITO_USER_POOL_ID="$POOL_ID" \
REACT_APP_COGNITO_CLIENT_ID="$CLIENT_ID" \
REACT_APP_COGNITO_REGION="eu-west-1" \
REACT_APP_OIE_ENIGMA_ID="$OIE_ENIGMA_ID" \
CI=false \
npm run build

echo "→ Publication sur s3://$BUCKET"
# Les fichiers empreintés sont mis en cache longuement ; index.html ne l'est
# jamais, sans quoi les visiteurs resteraient sur l'ancienne version.
# --delete : tout ce qui n'est pas dans le build disparaît du bucket.
AWS_PROFILE="$PROFIL" aws s3 sync build/ "s3://$BUCKET" \
  --delete \
  --exclude "index.html" \
  --cache-control "public,max-age=31536000,immutable"

AWS_PROFILE="$PROFIL" aws s3 cp build/index.html "s3://$BUCKET/index.html" \
  --cache-control "no-cache,no-store,must-revalidate"

echo "→ Invalidation du cache CloudFront"
AWS_PROFILE="$PROFIL" aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION" \
  --paths "/*" \
  --query 'Invalidation.Id' --output text

echo "✓ Publié sur $SITE"
