#!/usr/bin/env bash
#
# Backs up the players, points and word lists of the app on AWS.
#
#   script/01_backupAws.sh [TARGET_DIR]
#
# Signs in with "aws login", downloads db.json from the data bucket, and creates
# backup-YYYYMMDDHHMMSS-aws.zip.enc in TARGET_DIR, which is the folder that contains the
# repository unless you name another one. Nothing on AWS is changed.
#
# It asks for a password and encrypts the zip, which holds players' names and email addresses.
# The deployment guide explains how to open it.

set -euo pipefail
umask 077 # only you can read the backup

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

# The password is asked twice. Without it, nobody can open the backup, including you.
backup="$target/backup-$(date +%Y%m%d%H%M%S)-aws.zip.enc"
echo "Choose a password for this backup and keep it in your password manager."
(cd "$work" && zip -q - db.json) | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -out "$backup" || {
  rm -f "$backup"
  fail "Nothing was saved."
}
echo "Saved $backup"
