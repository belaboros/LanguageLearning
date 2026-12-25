#!/usr/bin/env bash
#
# Backs up the players, points and word lists of the app on AWS.
#
#   script/01_backupAws.sh [TARGET_DIR]
#
# Signs in with "aws login", downloads db.json from the data bucket, and creates
# LanguageLearningAws_YYYYMMDDHHMMSS.zip in TARGET_DIR, which is the folder that contains the
# repository unless you name another one. Nothing on AWS is changed.
#
# The zip isn't encrypted and holds players' names and email addresses. Keep it private.

set -euo pipefail
umask 077 # only you can read the zip

fail() {
  echo "$1" >&2
  exit 1
}

[ $# -le 1 ] || fail "Usage: $0 [TARGET_DIR]"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
target="${1:-$repo/..}"
[ -d "$target" ] || fail "This folder doesn't exist: $target"
target="$(cd "$target" && pwd)"

# Without a deployment, Terraform prints a warning instead of the name and still reports success.
bucket="$(terraform -chdir="$repo/terraform" output -raw data_bucket)" || bucket=
[[ "$bucket" == wordmates-data-* ]] ||
  fail "Terraform doesn't know the data bucket. Run this in the folder you deployed from."

aws login

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
aws s3api get-object --bucket "$bucket" --key db.json "$work/db.json" >/dev/null ||
  fail "The download failed. NoSuchKey means that nobody has signed in to the hosted app yet."

zip_file="$target/LanguageLearningAws_$(date +%Y%m%d%H%M%S).zip"
(cd "$work" && zip -q "$zip_file" db.json)
echo "Saved $zip_file"
