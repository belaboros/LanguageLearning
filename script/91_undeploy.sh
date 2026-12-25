#!/usr/bin/env bash
#
# Takes the app off AWS, after making both backups.
#
#   script/91_undeploy.sh [TARGET_DIR]
#
# The backups go to TARGET_DIR, as in 10_backupGitHub.sh and 11_backupAws.sh. If one of them fails,
# nothing is removed. "terraform destroy" lists what it will remove and asks before it starts.
#
# The bucket with players, points and lists stays on AWS. As long as you keep
# terraform/terraform.tfstate, deploying again uses the same bucket, so everyone's data is back.

set -euo pipefail

fail() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

[ $# -le 1 ] || fail "Usage: $0 [TARGET_DIR]"
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"$script/10_backupGitHub.sh" "${1:-}" || fail "Nothing was removed, because the first backup failed."
"$script/11_backupAws.sh" "${1:-}" || fail "Nothing was removed, because the second backup failed."

cd "$script/../terraform"
terraform init || fail "Nothing was removed, because Terraform couldn't start."

cat <<'TEXT'

Next, Terraform lists what it will remove and asks you to type "yes".
The error BucketNotEmpty at the end is expected: it keeps the players' data from being deleted.

TEXT
status=0
terraform destroy || status=$?

# The error for the data bucket makes Terraform report a failure even if all went well, so look at
# what is left instead.
left="$(terraform state list)" || fail "Terraform can't tell what is left. Read its messages above."
left="$(grep -Ev '(^|\.)data\.' <<<"$left" || true)"
case "$left" in
  '')
    printf '\nThe app is off AWS, and nothing is left of it.\n'
    ;;
  aws_s3_bucket.data)
    printf '\nThe app is off AWS. Only the bucket with players, points and lists is left, as intended.\n'
    printf 'Keep terraform/terraform.tfstate, so that a new deployment finds this bucket.\n'
    ;;
  *)
    printf '\nThese parts are still on AWS:\n%s\n' "$left" >&2
    [ "$status" -ne 0 ] || status=1
    printf '\nIf you typed "yes", fix the error above and run "terraform destroy" in the terraform folder.\n' >&2
    exit "$status"
    ;;
esac
