#!/usr/bin/env bash
#
# Backs up the files of this folder that Git ignores, so they aren't on GitHub.
#
#   script/10_backupGitHub.sh [TARGET_DIR]
#
# Creates backup-YYYYMMDDHHMMSS-git.zip.enc in TARGET_DIR, which is the folder that
# contains the repository unless you name another one.
#
# It asks for a password and encrypts the zip, which can hold the Google client secret. The
# deployment guide explains how to open it.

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

cd "$repo"
found=()
for file in terraform/terraform.tfstate terraform/terraform.tfvars .env data/db.json; do
  if [ -f "$file" ]; then
    found+=("$file")
    echo "Adding   $file"
  else
    echo "Skipping $file, because it doesn't exist"
  fi
done
[ ${#found[@]} -gt 0 ] || fail "There is nothing to back up in $repo"

# The password is asked twice. Without it, nobody can open the backup, including you.
backup="$target/backup-$(date +%Y%m%d%H%M%S)-git.zip.enc"
echo "Choose a password for this backup and keep it in your password manager."
zip -q - "${found[@]}" | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -out "$backup" || {
  rm -f "$backup"
  fail "Nothing was saved."
}
echo "Saved $backup"
