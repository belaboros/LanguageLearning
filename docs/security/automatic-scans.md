# Automatic security scans

Tools from others check the code and the AWS account, so the result doesn't depend on whoever wrote the app.

| Scan | Looks for | Runs | Results |
|---|---|---|---|
| **Code checks**: [CodeQL](https://codeql.github.com/), [Gitleaks](https://github.com/gitleaks/gitleaks), `npm audit` | Flaws in the code, leaked passwords and keys, packages with known flaws | On every pull request, every change of `main`, and Mondays | On GitHub: **Security** for CodeQL, **Actions** for the others |
| **AWS scan**: [Prowler](https://github.com/prowler-cloud/prowler), [IAM Access Analyzer](https://docs.aws.amazon.com/IAM/latest/UserGuide/what-is-access-analyzer.html) | Public storage, excessive permissions, risky settings in the real account | Mondays | By email, with the full report in a private bucket |

**To start one by hand,** open [Code checks](https://github.com/belaboros/LanguageLearning/actions/workflows/code-checks.yml) or [AWS scan](https://github.com/belaboros/LanguageLearning/actions/workflows/aws-scan.yml) and click **Run workflow**. GitHub offers this button, and the Monday runs, only once these files are on `main`.

These tools rarely notice mistakes in rules, such as an invitation that works twice. The deep review is for that.

## Set up GitHub

In [Settings > Advanced Security](https://github.com/belaboros/LanguageLearning/settings/security_analysis), enable:

- **Dependabot alerts** and **Dependabot security updates**. They warn about packages with known flaws, and propose the fix as a pull request.
- **Secret Protection** with **Push protection**, if they are off. They warn about, or block, keys that GitHub recognizes.

Leave the CodeQL **default setup** off. It would replace the one in this repository.

## Set up the AWS scan

You need the user `wordmates-deployer` from the [deployment guide](../install/00_deployment.md).

### 1. Give the scan read-only access

This creates a role that can read the account's settings, and a private bucket and an email topic for the results. No AWS key is created. GitHub proves its identity to AWS at each run, and AWS accepts only this repository's `main` branch.

1. Download [`security/aws-scan.yaml`](../../security/aws-scan.yaml).
2. Sign in to the AWS console as root, because `wordmates-deployer` may not create such roles. Open [CloudFormation in Frankfurt](https://eu-central-1.console.aws.amazon.com/cloudformation/home?region=eu-central-1#/stacks/create).
3. Choose **Upload a template file**, select the file, and click **Next**.
4. Name the stack `scan-wordmates`, enter your **Email**, and leave the rest as it is.
5. Click **Next**, tick the box that says IAM resources will be created, then **Next** and **Submit**.
6. When the status is `CREATE_COMPLETE`, copy **RoleArn** from the **Outputs** tab. Sign out of root.
7. Open the email from AWS Notifications and click **Confirm subscription**. Without this you get no results.

If the stack fails because of `AccessAnalyzer`, your kind of account doesn't have it. Delete the stack and create it again with **AccessAnalyzer** set to `no`. Prowler still runs.

### 2. Tell GitHub the role

[Create a repository secret](https://github.com/belaboros/LanguageLearning/settings/secrets/actions/new) named `AWS_SCAN_ROLE_ARN` with the copied RoleArn. It isn't a password, but it contains your account number.

### 3. Try it

Once this is on `main`, click **Run workflow** as described above. The email should arrive within an hour.

## Read the results

The email lists critical and high findings, new ones first. Not every finding needs a fix: Prowler measures against rules for companies. It says so if the scan did not see the app's storage or function.

A green AWS scan on GitHub means only that the scan **ran**. The findings are only in the email and the report, because anyone can read this repository's Actions logs.

## What the scan role can see

- **Can read:** the settings of everything in the account. These include the settings of the app's function, which contain the **Google client secret**.
- **Can't read:** players, points, word lists and the app's logs.
- **Can't change** anything except its own bucket, and can send mail only to its own topic.

## If something goes wrong

- **A scan failed:** GitHub emails you. For the AWS scan, the log names a file with the details in the private bucket. Read it signed in as root, or as `wordmates-deployer` with `aws s3 cp`.
- **Nothing on Mondays:** GitHub [stops scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) of a public repository after 60 days without activity. Open the workflow and click **Enable workflow**.
- **The repository was renamed or moved:** AWS then refuses the scan. Update the stack with the new **GitHubSubject**.

**To remove the AWS access,** empty the bucket `scan-wordmates-…`, then delete the stack `scan-wordmates`.
