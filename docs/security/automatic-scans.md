# Automatic security scans

Tools from others check the code and the AWS account, so the result doesn't depend on whoever wrote the app.

| Scan | Looks for | Runs | Results |
|---|---|---|---|
| **Code checks**: [CodeQL](https://codeql.github.com/), [Gitleaks](https://github.com/gitleaks/gitleaks), `npm audit` | Flaws in the code, leaked passwords and keys, packages with known flaws | On every pull request, every change of `main`, and Mondays | On GitHub: **Security** for CodeQL, **Actions** for the others |
| **AWS scan**: [Prowler](https://github.com/prowler-cloud/prowler), [IAM Access Analyzer](https://docs.aws.amazon.com/IAM/latest/UserGuide/what-is-access-analyzer.html) | Public storage, excessive permissions, risky settings in the real account | Mondays | By email, with the full report in a private bucket |

**To start one by hand,** see [Starting the security checks](../security_scanning.md).

These tools rarely notice mistakes in rules, such as an invitation that works twice. The [deep review](../security_scanning.md#deep-review) is for that.

## Set up GitHub

In [Settings > Advanced Security](https://github.com/belaboros/LanguageLearning/settings/security_analysis), enable:

- **Dependabot alerts** and **Dependabot security updates**. They warn about packages with known flaws, and propose the fix as a pull request.
- **Secret Protection** with **Push protection**, if they are off. They warn about, or block, keys that GitHub recognizes.

Leave the CodeQL **default setup** off. It would replace the one in this repository.

## Set up the AWS scan

You need the user `wordmates-deployer` from the [deployment guide](../install/00_deployment.md).

### 1. Give the scan read-only access

This creates a role that can read the account's settings, a private bucket and an email topic for the results, and a [CloudTrail](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-user-guide.html) record of who changed what in the account. The record is kept for a year in a second private bucket, and should cost a few cents a month. No AWS key is created. GitHub proves its identity to AWS at each run, and AWS accepts only this repository's `main` branch.

1. Download [`security/aws-scan.yaml`](../../security/aws-scan.yaml).
2. Sign in to the AWS console as root, because `wordmates-deployer` may not create such roles. Open [CloudFormation in Frankfurt](https://eu-central-1.console.aws.amazon.com/cloudformation/home?region=eu-central-1#/stacks/create).
3. Choose **Upload a template file**, select the file, and click **Next**.
4. Name the stack `scan-wordmates`, enter your **Email**, and leave the rest as it is.
5. Click **Next**, tick the box that says IAM resources will be created, then **Next** and **Submit**.
6. When the status is `CREATE_COMPLETE`, copy **RoleArn** from the **Outputs** tab.
7. While you're signed in as root, open [Block Public Access for this account](https://eu-central-1.console.aws.amazon.com/s3/settings) in S3 and turn on **Block all public access**. The app doesn't need any.
8. Sign out of root.
9. Open the email from AWS Notifications and click **Confirm subscription**. Without this you get no results.

If the stack fails because of `AccessAnalyzer`, your kind of account doesn't have it. Delete the stack and create it again with **AccessAnalyzer** set to `no`. Prowler still runs.

**When `security/aws-scan.yaml` changes later,** sign in as root, select the stack `scan-wordmates`, and choose **Update stack**. Replace the template with the new file, and keep all the settings.

### 2. Tell GitHub the role

[Create a repository secret](https://github.com/belaboros/LanguageLearning/settings/secrets/actions/new) named `AWS_SCAN_ROLE_ARN` with the copied RoleArn. It isn't a password, but it contains your account number.

### 3. Try it

[Start the AWS scan by hand](../security_scanning.md#aws-scan). The email should arrive a few minutes later.

## Read the results

The email lists critical and high findings, new ones first. Prowler measures against rules for companies, so the email leaves out those that don't fit one small app, and a few findings that were looked at and accepted. [`security/report.js`](../../security/report.js) lists both with the reasons, and the full report still contains them. GitHub's intended access to the role for the [emergency stop](emergency-stop.md) is left out too. The email says so if the scan did not see the app's storage or function.

A green AWS scan on GitHub means only that the scan **ran**. The findings are only in the email and the report, because anyone can read this repository's Actions logs.

## What the scan role can see

- **Can read:** the settings of everything in the account.
- **Can't read:** players, points, word lists, the app's logs and the Google client secret.
- **Can't change** anything except its own bucket, and can send mail only to its own topic.

For a confirmed critical problem, the [emergency stop](emergency-stop.md) can switch the app off. It has a role of its own.

## If something goes wrong

- **A scan failed:** GitHub emails you. For the AWS scan, the log names a file with the details in the private bucket. Read it signed in as root, or as `wordmates-deployer` with `aws s3 cp`.
- **Nothing on Mondays:** GitHub [stops scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) of a public repository after 60 days without activity. Open the workflow and click **Enable workflow**.
- **The repository was renamed or moved:** AWS then refuses the scan. Update the stack with the new **GitHubSubject**.

**To remove the AWS access,** empty the buckets `scan-wordmates-…` and `scan-wordmates-trail-…`, then delete the stack `scan-wordmates`.
