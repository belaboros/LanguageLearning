#!/usr/bin/env bash
#
# Backs up the files of this folder that Git ignores, so they aren't on GitHub.
#
#   script/00_backupGitHub.sh [TARGET_DIR]
#
# Creates LanguageLearningGit_YYYYMMDDHHMMSS.zip in TARGET_DIR, which is the folder that
# contains the repository unless you name another one.
#
# The zip isn't encrypted and can hold the Google client secret. Keep it private.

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

zip_file="$target/LanguageLearningGit_$(date +%Y%m%d%H%M%S).zip"
zip -q "$zip_file" "${found[@]}"
echo "Saved $zip_file"
