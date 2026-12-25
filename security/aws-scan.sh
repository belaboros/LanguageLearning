#!/usr/bin/env bash
#
# Scans the AWS account with Prowler and IAM Access Analyzer. Run by .github/workflows/aws-scan.yml.
#
# The log of that workflow is public. Everything AWS answers goes into $work instead, and from
# there to the private bucket and the email that security/aws-scan.yaml creates.

set -euo pipefail
umask 077

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
log="$work/log.txt"
bucket=
key="reports/$(date -u +%Y-%m-%d-%H%M%S)"
export AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1 AWS_PAGER=

fail() {
  # The log helps to find the cause, but only its place may be shown here.
  if [ -n "$bucket" ] && aws s3 cp "$log" "s3://$bucket/$key-error.txt" >/dev/null 2>&1; then
    echo "::error::$1 Details are in the private bucket, in $key-error.txt."
  else
    echo "::error::$1"
  fi
  exit 1
}
# Prowler's files belong to another user, so deleting them fails here. That must not make a finished
# scan look failed. GitHub deletes the whole machine after the run anyway.
trap 'rm -rf "$work" 2>/dev/null || true' EXIT

if [ -z "${ROLE_ARN:-}" ]; then
  echo "::warning::Nothing was scanned: the secret AWS_SCAN_ROLE_ARN isn't set yet. See docs/security/automatic-scans.md."
  exit 0
fi
[[ "$ROLE_ARN" =~ ^arn:aws:iam::([0-9]{12}):role/[A-Za-z0-9_+=,.@-]+$ ]] ||
  fail "The secret AWS_SCAN_ROLE_ARN isn't the RoleArn from the CloudFormation stack."
account="${BASH_REMATCH[1]}"
echo "::add-mask::$account"

echo "Signing in to AWS"
curl -fsS --retry 3 -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" 2>>"$log" | jq -r .value >"$work/token" ||
  fail "GitHub gave no sign-in token."
aws sts assume-role-with-web-identity --role-arn "$ROLE_ARN" --role-session-name github-scan \
  --duration-seconds 3600 --web-identity-token "file://$work/token" >"$work/session.json" 2>>"$log" ||
  fail "AWS refused the sign-in. Check the secret AWS_SCAN_ROLE_ARN and the CloudFormation stack."
AWS_ACCESS_KEY_ID="$(jq -r .Credentials.AccessKeyId "$work/session.json")"
AWS_SECRET_ACCESS_KEY="$(jq -r .Credentials.SecretAccessKey "$work/session.json")"
AWS_SESSION_TOKEN="$(jq -r .Credentials.SessionToken "$work/session.json")"
echo "::add-mask::$AWS_SECRET_ACCESS_KEY"
echo "::add-mask::$AWS_SESSION_TOKEN"
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
rm "$work/token" "$work/session.json"
bucket="scan-wordmates-$account"

echo "Running Prowler, which takes a while"
image="$(sed -n 's/^FROM //p' "$here/Dockerfile")"
docker pull --quiet "$image" >>"$log" 2>&1 || fail "Prowler could not be downloaded."
mkdir "$work/out"
chmod 711 "$work"
chmod 777 "$work/out" # Prowler runs as another user
# The session ends after an hour. Stop before that, while the error can still be saved.
timeout 50m docker run --rm ${SCAN_DOCKER_ARGS:-} --volume "$work/out:/out" \
  --env AWS_ACCESS_KEY_ID --env AWS_SECRET_ACCESS_KEY --env AWS_SESSION_TOKEN --env AWS_REGION \
  "$image" aws --output-formats html json-ocsf --output-directory /out --output-filename prowler \
  --ignore-exit-code-3 --no-banner --no-color ${SCAN_PROWLER_ARGS:-} >>"$log" 2>&1 ||
  fail "Prowler stopped with an error."

echo "Reading Access Analyzer"
# Not every AWS account has it. The report says so if it can't be read.
{
  analyzer="$(aws accessanalyzer list-analyzers --type ACCOUNT --query 'analyzers[0].arn' --output text)" &&
    [[ "$analyzer" == arn:* ]] &&
    aws accessanalyzer list-findings --analyzer-arn "$analyzer" \
      --filter '{"status":{"eq":["ACTIVE"]}}' >"$work/access.json"
} 2>>"$log" || rm -f "$work/access.json"

echo "Saving and sending the results"
aws s3 cp "s3://$bucket/last.json" "$work/last.json" >/dev/null 2>>"$log" || rm -f "$work/last.json"
REPORT="s3://$bucket/$key.html" node "$here/report.js" "$work" >>"$log" 2>&1 ||
  fail "The results could not be read."
aws s3 cp "$work/out/prowler.html" "s3://$bucket/$key.html" >>"$log" 2>&1 &&
  aws s3 cp "$work/email.txt" "s3://$bucket/$key.txt" >>"$log" 2>&1 ||
  fail "The results could not be saved."
aws sns publish --topic-arn "arn:aws:sns:$AWS_REGION:$account:scan-wordmates" \
  --subject "Wordmates: weekly AWS security scan" --message "file://$work/email.txt" >>"$log" 2>&1 ||
  fail "The email could not be sent."
# Last, so that a finding counts as new until an email about it went out.
aws s3 cp "$work/next.json" "s3://$bucket/last.json" >>"$log" 2>&1 ||
  fail "The list for the next comparison could not be saved."
echo "Done. The results are in the email and the private bucket."
