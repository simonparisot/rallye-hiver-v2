#!/usr/bin/env bash
#
# Purge des journaux CloudWatch qui contiennent des secrets en clair
# (mots de passe des corps de requête, jetons Bearer des en-têtes), écrits
# avant le correctif fix/journaux-sans-secrets.
#
# Usage :
#   scripts/purger-journaux-sensibles.sh <prod|test> --avant AAAA-MM-JJ[THH:MM:SSZ] [--appliquer] [--sans-comptes]
#
# Trois étapes, par groupe /aws/lambda/rallye-hiver-backend-prod-<fonction>
# (en test : /aws/lambda/rallye-hiver-backend-test-test-<fonction>) :
#   1. Comptes (LECTURE SEULE) : nombre d'événements contenant « password »
#      ou « Bearer » avant la date. Seuls des nombres sont affichés, jamais
#      de contenu. --sans-comptes saute cette étape (lente sur l'authorizer).
#   2. Flux : nombre de flux dont le dernier événement est antérieur à la
#      date ; supprimés (delete-log-stream) seulement avec --appliquer.
#      Un flux qui chevauche la date est conservé : la rétention l'effacera.
#   3. Rétention : 30 jours sur TOUS les groupes de l'environnement ;
#      appliquée seulement avec --appliquer.
#
# Sans --appliquer, le script n'écrit rien (mode à blanc).
# La date à passer est celle du déploiement du correctif : tout flux
# antérieur ne contient que des journaux de l'ancien code.
#
set -euo pipefail

REGION="eu-west-1"
RETENTION_JOURS=30

# Fonctions qui journalisaient l'événement brut (corps, en-têtes) ou un
# objet d'erreur susceptible d'embarquer la requête ou un jeton.
FONCTIONS_CONCERNEES=(
  authorizer login signup getMe refresh forgotPassword resetPassword
  adminLogin adminVerify adminRefresh adminForgotPassword adminResetPassword
  getGameStatus
  getPendingRequests createTeam listTeams getTeam joinTeam approveRequest
  rejectRequest removeMember cancelJoinRequest
  createCheckout stripeWebhook
  checkAccess getEnigma
)

usage() {
  sed -n '6,8p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

ENV_CIBLE="${1:-}"; shift || true
AVANT=""
APPLIQUER=0
COMPTES=1
while [ $# -gt 0 ]; do
  case "$1" in
    --avant) AVANT="${2:-}"; shift 2 ;;
    --appliquer) APPLIQUER=1; shift ;;
    --sans-comptes) COMPTES=0; shift ;;
    *) usage ;;
  esac
done

case "$ENV_CIBLE" in
  # Groupes /aws/lambda/<service>-<stage>-<fonction> : en test, le service
  # s'appelle rallye-hiver-backend-test et le stage test.
  prod) PROFIL="${AWS_PROFILE_PROD:-rallye}"
        PREFIXE="/aws/lambda/rallye-hiver-backend-prod-" ;;
  test) PROFIL="${AWS_PROFILE_TEST:-rallye-test}"
        PREFIXE="/aws/lambda/rallye-hiver-backend-test-test-" ;;
  *) usage ;;
esac
[ -n "$AVANT" ] || usage

# Date -> millisecondes epoch (date GNU ou BSD).
if AVANT_S=$(date -u -d "$AVANT" +%s 2>/dev/null); then :;
elif AVANT_S=$(date -j -u -f "%Y-%m-%dT%H:%M:%SZ" "$AVANT" +%s 2>/dev/null); then :;
elif AVANT_S=$(date -j -u -f "%Y-%m-%d %H:%M:%S" "$AVANT 00:00:00" +%s 2>/dev/null); then :;
else echo "Date illisible : $AVANT" >&2; exit 2; fi
AVANT_MS=$((AVANT_S * 1000))

AWS=(aws --profile "$PROFIL" --region "$REGION")

"${AWS[@]}" sts get-caller-identity >/dev/null \
  || { echo "Session AWS invalide : aws sso login --profile $PROFIL" >&2; exit 1; }

echo "Environnement : $ENV_CIBLE (profil $PROFIL)"
echo "Avant        : $AVANT ($AVANT_MS ms)"
if [ "$APPLIQUER" -eq 1 ]; then echo "Mode         : APPLICATION (suppression + rétention)"; else echo "Mode         : à blanc (rien n'est écrit)"; fi
echo

GROUPES_RETENTION=$("${AWS[@]}" logs describe-log-groups --log-group-name-prefix "$PREFIXE" \
  --query 'logGroups[].[logGroupName,retentionInDays]' --output text)
GROUPES_EXISTANTS=$(cut -f1 <<<"$GROUPES_RETENTION")

compter() { # groupe motif -> nombre d'événements (aucun contenu affiché)
  # La CLI pagine et applique --query page par page : on additionne.
  # Un échec (session SSO expirée…) arrête tout plutôt que d'afficher un faux zéro.
  local pages
  pages=$("${AWS[@]}" logs filter-log-events --log-group-name "$1" \
    --start-time 0 --end-time "$AVANT_MS" --filter-pattern "$2" \
    --query 'length(events)' --output text) || { echo "Échec de filter-log-events sur $1, arrêt." >&2; return 1; }
  awk '{ s += $1 } END { print s + 0 }' <<<"$pages"
}

printf '%-32s %10s %10s %8s\n' "Fonction" "password" "Bearer" "flux<date"
TOTAL_FLUX=0
for f in "${FONCTIONS_CONCERNEES[@]}"; do
  groupe="${PREFIXE}${f}"
  if ! grep -qxF "$groupe" <<<"$GROUPES_EXISTANTS"; then
    printf '%-32s %10s %10s %8s\n' "$f" "-" "-" "absent"
    continue
  fi

  n_pwd="-"; n_bearer="-"
  if [ "$COMPTES" -eq 1 ]; then
    n_pwd=$(compter "$groupe" '"password"') || exit 1
    n_bearer=$(compter "$groupe" '"Bearer"') || exit 1
  fi

  brut=$("${AWS[@]}" logs describe-log-streams --log-group-name "$groupe" \
    --query "logStreams[?(lastEventTimestamp || creationTime) < \`${AVANT_MS}\`].logStreamName" \
    --output text) || { echo "Échec de describe-log-streams sur $groupe, arrêt." >&2; exit 1; }
  flux=$(tr '\t' '\n' <<<"$brut" | grep -v '^None$' | grep -v '^$' || true)
  n_flux=$(printf '%s' "$flux" | grep -c . || true)
  TOTAL_FLUX=$((TOTAL_FLUX + n_flux))
  printf '%-32s %10s %10s %8s\n' "$f" "$n_pwd" "$n_bearer" "$n_flux"

  if [ "$APPLIQUER" -eq 1 ] && [ "$n_flux" -gt 0 ]; then
    while IFS= read -r s; do
      [ -n "$s" ] || continue
      "${AWS[@]}" logs delete-log-stream --log-group-name "$groupe" --log-stream-name "$s"
    done <<<"$flux"
  fi
done
echo
echo "Flux antérieurs à la date, tous groupes concernés : $TOTAL_FLUX"
echo

echo "Rétention ${RETENTION_JOURS} jours, tous les groupes ${PREFIXE}* :"
N_GROUPES=0; N_A_CHANGER=0
while IFS=$'\t' read -r groupe actuelle; do
  [ -n "$groupe" ] || continue
  N_GROUPES=$((N_GROUPES + 1))
  if [ "$actuelle" != "$RETENTION_JOURS" ]; then
    N_A_CHANGER=$((N_A_CHANGER + 1))
    if [ "$APPLIQUER" -eq 1 ]; then
      "${AWS[@]}" logs put-retention-policy --log-group-name "$groupe" --retention-in-days "$RETENTION_JOURS"
    fi
  fi
done <<<"$GROUPES_RETENTION"
echo "  groupes : $N_GROUPES, à passer à ${RETENTION_JOURS} j : $N_A_CHANGER"
[ "$APPLIQUER" -eq 1 ] || echo "  (à blanc : relancer avec --appliquer pour écrire)"
