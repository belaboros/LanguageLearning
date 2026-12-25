#!/usr/bin/env bash
#
# Deploys the current main branch to AWS, one command at a time.
#
#   script/10_redeploy.sh
#
# After each command, it waits until you press a key. It stops if a command fails. Press Ctrl+C
# to stop it yourself. "terraform apply" shows what it will change and asks before it starts.

set -euo pipefail

run() {
  printf '\n$ %s\n' "$*"
  "$@" || {
    local status=$?
    printf '\nStopped, because this command failed: %s\n' "$*" >&2
    exit "$status"
  }
}

pause() {
  printf '\nPress any key to continue, or Ctrl+C to stop. '
  read -r -s -n 1
  echo
}

# git can replace this file while it runs. Bash reads a whole function before it starts it, and the
# exit at the end keeps it from reading on in the new file.
main() {
  cd "$(dirname "${BASH_SOURCE[0]}")/.."

  run git fetch
  pause
  run git switch main
  pause
  run git pull
  pause
  run npm ci
  pause
  run aws login
  pause
  run cd terraform
  pause
  run terraform init
  pause
  run terraform apply

  printf '\nDone. Now make a backup with script/00_backupGitHub.sh.\n'
  exit
}

main
