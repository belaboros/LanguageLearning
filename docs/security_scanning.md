# Starting the security checks

There are three separate checks. All of them also run by themselves, and you can start each one by hand at any time.

| Check | Looks at | Runs by itself |
|---|---|---|
| [Deep review](#deep-review) | Code, login, invitations and the AWS setup, including attempts to break in to a local copy | On the 5th of each month |
| [Code checks](#code-checks) | Common flaws in the code, leaked keys, vulnerable packages | Mondays, on every pull request, and on every change of `main` |
| [AWS scan](#aws-scan) | The settings of the real AWS account | Mondays |

Run all three before a big release, and after changes to login, invitations or the AWS setup.

## Deep review

1. Open the app's [Claude project](https://claude.ai/code/project/chan_01DwbFykoMjEaSEmj2CKZc38). Only its owner can.
2. Write `run the security review`.

**Results:** in the project, showing what is new, still open or fixed. Keep the findings out of this repository, its issues and its pull requests, because all of them are public.

## Code checks

1. Open [Code checks](https://github.com/belaboros/LanguageLearning/actions/workflows/code-checks.yml) on GitHub, signed in.
2. Click **Run workflow**, keep the branch `main`, and click the green **Run workflow**.

**Results:**
- **Flaws in the code:** in [Code scanning](https://github.com/belaboros/LanguageLearning/security/code-scanning). The run stays green even if there are some, so look there.
- **Leaked keys and vulnerable packages:** on the run's page. The run turns red if there are any.

## AWS scan

This needs its [one-time setup](security/automatic-scans.md#set-up-the-aws-scan) first. Without it, the run is green but shows the warning "Nothing was scanned".

1. Open [AWS scan](https://github.com/belaboros/LanguageLearning/actions/workflows/aws-scan.yml) on GitHub, signed in.
2. Click **Run workflow**, keep the branch `main`, and click the green **Run workflow**. Other branches are skipped.

**Results:** by email, a few minutes later. A green run means only that the scan ran, not that it found nothing. [How to read the results](security/automatic-scans.md#read-the-results)

## More

[Automatic security scans](security/automatic-scans.md) explains how to set up the code checks and the AWS scan, what the scan can see, and what to do if one fails.
