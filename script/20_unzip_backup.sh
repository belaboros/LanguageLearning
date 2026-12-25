#!/usr/bin/env bash
#
# Opens a backup made by 10_backupGitHub.sh or 11_backupAws.sh.
#
#   script/20_unzip_backup.sh BACKUP_FILE
#
# Asks for the backup's password and puts its files in a new folder, backup_restored, next to the
# backup. It never changes the files the app uses; copy the ones you need yourself.
#
# The restored files aren't encrypted and can hold the Google client secret. Delete the folder
# when you're done.

set -euo pipefail
umask 077 # only you can read the restored files

fail() {
  echo "$1" >&2
  exit 1
}

[ $# -eq 1 ] || fail "Usage: $0 BACKUP_FILE"
[ -f "$1" ] || fail "This file doesn't exist: $1"
restored="$(cd "$(dirname "$1")" && pwd)/backup_restored"
[ ! -e "$restored" ] || fail "$restored already exists. Delete or rename it first."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# A wrong password can, rarely, give a file that openssl accepts, so check the zip as well.
echo "Enter the password of this backup."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$1" -out "$work/backup.zip" &&
  unzip -tq "$work/backup.zip" >/dev/null ||
  fail "The backup can't be opened. Most likely the password is wrong, or this isn't a .zip.enc backup."

mkdir "$restored"
unzip "$work/backup.zip" -d "$restored"
echo "The files are in $restored. Delete that folder when you're done."
