#!/usr/bin/env bash
#
# Switches the app off by starting the function wordmates-stop (aws/stop.js), or tests whether that
# would work. Run by .github/workflows/stop.yml.
#
#   ACTION=test    asks AWS whether the function may be started, without starting it
#   ACTION=stop    starts it
#
# The log of that workflow is public, so nothing that AWS answers is shown there.

set -euo pipefail
umask 077

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=

fail() {
  echo "::error::$1 See docs/security/emergency-stop.md."
  exit 1
}

[[ "${ACTION:-}" == test || "${ACTION:-}" == stop ]] || fail "ACTION must be test or stop."

# The scan's secret already holds the account number, so this needs no secret of its own.
[[ "${SCAN_ROLE_ARN:-}" =~ ^arn:aws:iam::([0-9]{12}):role/ ]] ||
  fail "The secret AWS_SCAN_ROLE_ARN is missing or isn't a role."
account="${BASH_REMATCH[1]}"
echo "::add-mask::$account"

echo "Signing in to AWS"
curl -fsS --retry 3 -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" 2>/dev/null | jq -r .value >"$work/token" ||
  fail "GitHub gave no sign-in token."
aws sts assume-role-with-web-identity --role-arn "arn:aws:iam::$account:role/stop-wordmates" \
  --role-session-name github-stop --duration-seconds 900 \
  --web-identity-token "file://$work/token" >"$work/session.json" 2>/dev/null ||
  fail "AWS refused the sign-in. Check the CloudFormation stack stop-wordmates."
AWS_ACCESS_KEY_ID="$(jq -r .Credentials.AccessKeyId "$work/session.json")"
AWS_SECRET_ACCESS_KEY="$(jq -r .Credentials.SecretAccessKey "$work/session.json")"
AWS_SESSION_TOKEN="$(jq -r .Credentials.SessionToken "$work/session.json")"
echo "::add-mask::$AWS_SECRET_ACCESS_KEY"
echo "::add-mask::$AWS_SESSION_TOKEN"
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

# Prints the kind of error if the function itself failed, and "None" if it worked.
invoke() {
  aws lambda invoke --function-name wordmates-stop --cli-read-timeout 90 \
    --query FunctionError --output text "$@" "$work/answer" 2>/dev/null
}

if [ "$ACTION" = test ]; then
  invoke --invocation-type DryRun >/dev/null || fail "The emergency stop would not work: AWS refused it."
  echo "The emergency stop would work. The app was not switched off."
  exit 0
fi

# Goes into the email that wordmates-stop sends. Keep it general, because this file is public.
reason='{"reason":"The emergency stop was started on GitHub, by hand or by Claude because of a critical security problem. If it was Claude, the project says why."}'
for attempt in 1 2 3 4; do
  echo "Switching the app off, attempt $attempt"
  if [ "$(invoke --cli-binary-format raw-in-base64-out --payload "$reason")" = None ]; then
    echo "The app is switched off."
    exit 0
  fi
  [ "$attempt" = 4 ] || sleep "${RETRY_SECONDS:-20}"
done
fail "THE APP MAY STILL BE ON. Parts of it could not be stopped."
