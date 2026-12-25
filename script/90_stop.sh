#!/usr/bin/env bash
#
# Switches the app off at once. It doesn't ask first.
#
#   script/90_stop.sh
#
# Signs in with "aws login" and starts the function wordmates-stop, see aws/stop.js. Players, points
# and lists are kept, and nothing is removed from AWS. script/00_redeploy.sh switches the app on
# again.

set -euo pipefail

fail() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

[ $# -eq 0 ] || fail "Usage: $0"

aws login || fail "Nothing was switched off, because the sign-in failed."

printf '\nSwitching the app off. This can take a minute.\n'
answer="$(aws lambda invoke --function-name wordmates-stop --region eu-central-1 --output json \
  --cli-read-timeout 90 /dev/stdout)" ||
  fail "THE APP MAY STILL BE ON, because AWS didn't complete the command. Fix the error above and run this again."
printf '%s\n' "$answer"

# AWS reports success even if the function failed, and mentions the failure only in its answer.
case "$answer" in
  *'"FunctionError"'*)
    fail "THE APP MAY STILL BE ON. The answer above, or the email from AWS, names what could not be stopped. Run this again."
    ;;
  *'"StatusCode": 200'*) ;;
  *) fail "THE APP MAY STILL BE ON, because AWS gave an unexpected answer." ;;
esac

printf '\nThe app is switched off. To switch it on again, run script/00_redeploy.sh.\n'
