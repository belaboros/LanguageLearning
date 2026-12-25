# Deploying Wordmates to AWS

How to put the app online safely from your own computer. Sections 1 to 4 are done once. For later updates, only [section 7](#7-deploy-an-update) is needed.

| | Step | Where |
|---|---|---|
| 1 | [Prepare the AWS account](#1-prepare-the-aws-account) | AWS console |
| 2 | [Install the tools](#2-install-the-tools) | Your computer |
| 3 | [Prepare Google sign-in](#3-prepare-google-sign-in) | Google console |
| 4 | [Get the code](#4-get-the-code) | Your computer |
| 5 | [Fill in the settings](#5-fill-in-the-settings) | Your computer |
| 6 | [Deploy for the first time](#6-deploy-for-the-first-time) | Your computer, then Google console |
| 7 | [Deploy an update](#7-deploy-an-update) | Your computer |

**Rules that keep this safe**

- Use the AWS root user only for section 1.
- Create no AWS access keys. You don't need any: `aws login` gives you temporary ones.
- Never commit or share `.env`, `terraform.tfvars` or `terraform.tfstate`. They can contain the Google client secret. Git ignores all three.

## 1. Prepare the AWS account

### 1.1 Register the account

Skip this if you already have an account with a root user.

1. Open the [AWS sign-up page](https://signin.aws.amazon.com/signup?request_type=register). The email address and password you enter become the **root user**. Use a long password that you use nowhere else.
2. Choose the **free** account plan. It ends after 6 months, or earlier if the credits run out. You then have 90 days to upgrade to the paid plan before AWS deletes the account and its data.
3. Enter a payment method and confirm your phone number. Activation usually takes minutes, but can take up to 24 hours.

AWS describes each screen in [Sign up for AWS](https://docs.aws.amazon.com/accounts/latest/reference/getting-started.html).

### 1.2 Protect the root user

The root user can do anything, including closing the account.

1. Sign in to the [AWS console](https://console.aws.amazon.com/) as root.
2. Click the account name at the top right, then **Security credentials**.
3. Add an **MFA device**, such as an authenticator app or a passkey.
4. Under **Access keys**, make sure there are none. Delete any you find.

### 1.3 Create a user for deploying

Still signed in as root:

1. Go to **IAM > Policies > Create policy > JSON** and create two policies. Replace the text with the contents of the file each time. The names must match exactly:

   | Name | File | Purpose |
   |---|---|---|
   | `wordmates-boundary` | [`aws/boundary-policy.json`](../../aws/boundary-policy.json) | The most that the app itself can ever be allowed to do |
   | `wordmates-deploy` | [`aws/deploy-policy.json`](../../aws/deploy-policy.json) | What the deploy user may do |
2. Go to **IAM > Users > Create user**. Name it `wordmates-deployer` and give it access to the AWS Management Console with its own password.
3. Choose **Attach policies directly** and select these two:
   - `wordmates-deploy`, which you just created (not `wordmates-boundary`)
   - `SignInLocalDevelopmentAccess`, which comes from AWS and allows `aws login`
4. Open the new user's **Security credentials** tab and add an **MFA device**.
5. Write down the 12-digit **account ID** from the menu at the top right. This user needs it to sign in.
6. Sign out of root.

The user can manage only this app's buckets, function, logs and role, plus everything in API Gateway, CloudFront and budgets, where names can't be limited in advance. It can't give the app, or itself, more rights than `wordmates-boundary` allows, and can't change that policy. It can still run code and cause costs, so always use MFA for it.

### 1.4 What you don't need

- **Sub-accounts:** AWS calls these member accounts. They need AWS Organizations, which [ends the free plan](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html). One account with a separate user is enough for one app.
- **AWS keys:** Terraform uses the temporary sign-in from `aws login`. It is refreshed automatically and lasts at most 12 hours. The app itself gets its permissions through a role, also without keys.

## 2. Install the tools

| Tool | Version | macOS | Other systems |
|---|---|---|---|
| Git | any recent | `xcode-select --install` | [git-scm.com](https://git-scm.com/downloads) |
| Node.js | 20.12 or newer; the current LTS is best | installer from [nodejs.org](https://nodejs.org/en/download) | [nodejs.org](https://nodejs.org/en/download) |
| AWS CLI | 2.32 or newer | [AWSCLIV2.pkg](https://awscli.amazonaws.com/AWSCLIV2.pkg) | [AWS instructions](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) |
| Terraform | 1.9 or newer | `brew tap hashicorp/tap`, then `brew install hashicorp/tap/terraform` | [HashiCorp instructions](https://developer.hashicorp.com/terraform/install) |

The Terraform commands for macOS need [Homebrew](https://brew.sh). Without it, use the download on HashiCorp's page.

Check that all four work, in a new terminal window:

```sh
git --version
node --version
aws --version
terraform version
```

## 3. Prepare Google sign-in

The app needs a *client* at Google, so that people can sign in with their Google account.

1. Open the [Google Auth Platform](https://console.cloud.google.com/auth/clients) and sign in with the Google account that should own this setup. Create a project if asked, for example `wordmates`.
2. Click **Get started** if it appears. Enter an app name and your email address, and choose the audience **External**.
3. Under **Clients**, click **Create client** and choose **Web application**.
4. Under **Authorized redirect URIs**, add the address for running the app on your own computer:

   ```
   http://localhost:3000/auth/google/callback
   ```

   The address for AWS isn't known yet. You add it in [section 6.4](#64-tell-google-the-address).
5. Click **Create**, then copy the **client ID** and **client secret** into a password manager. Google shows the secret only once.
6. Leave the app's status on "Testing" under **Audience**. You don't need **Publish app**, and it doesn't matter if that button is disabled. The app asks Google only for name, email and profile, and [for those Google doesn't require people to be listed as test users](https://support.google.com/cloud/answer/15549945). Only people you invite can join the app itself. If Google still blocks someone, add their address under **Audience** > **Test users**.

## 4. Get the code

The first time:

```sh
git clone https://github.com/belaboros/LanguageLearning.git
cd LanguageLearning
```

If you already have the folder, open a terminal in it and run `git status` first. If it lists changed files that you want to keep, commit them before you continue.

Then get the version to deploy:

```sh
git fetch
git switch main
git pull
npm ci
```

Optionally, check the code before you deploy it. The tests need no AWS account:

```sh
npm test
```

## 5. Fill in the settings

There are two settings files, because your computer and AWS use different values. Each has a commented example:

| Runs on | Copy this example | To this file | Needed for deploying |
|---|---|---|---|
| AWS | [`terraform/terraform.tfvars.example`](../../terraform/terraform.tfvars.example) | `terraform/terraform.tfvars` | **yes** |
| Your computer | [`.env.example`](../../.env.example) | `.env` | no, only for `npm start` and `npm run dev` |

The deployment doesn't read `.env`. If you already have one, the same values go here:

| In `.env` | In `terraform.tfvars` |
|---|---|
| `ADMIN_EMAILS=a@example.com,b@example.com` | `admin_emails = ["a@example.com", "b@example.com"]` |
| `GOOGLE_CLIENT_ID=…` | `google_client_id = "…"` |
| `GOOGLE_CLIENT_SECRET=…` | `google_client_secret = "…"` |
| `PUBLIC_URL=…` | not needed, because the hosted app finds its own address |

Create the file, then open it in an editor and fill it in:

```sh
cp terraform/terraform.tfvars.example terraform/terraform.tfvars
```

The first address in `admin_emails` gets an email when a month's AWS costs pass 1, 5 and 10 dollars. Set `budget_emails` to send these to other people, up to 10. Passing 5 dollars also **switches the app off**. Set `monthly_cost_limit` to choose another amount. [Section 9](#9-if-the-app-was-switched-off-or-you-get-an-alarm) explains how to switch it on again.

```
budget_emails = ["a@example.com", "b@example.com"]
```

If the app is already deployed, put the address that gets these emails now first. It then stays confirmed. If another one comes first, AWS asks both to confirm again. If you used the older setting `budget_email`, move its address to the front of `budget_emails` and delete the old line. As long as `budget_email` is there, its address gets the emails too.

The app answers at most **20 requests a minute, for everyone together**. After that, people see "Too many people are using the app right now" until a minute has passed since the earlier requests. Opening a screen takes 2 or 3 requests, signing in about 6, and a daily challenge 16, so 20 is enough for about one person at a time. Set `max_requests_per_minute` to allow more, up to 600. Messages in live games don't count and have their own limit.

To limit costs further, you can set `max_parallel_runs`, the number of copies of the app that may run at once, for example to `20`. New AWS accounts often allow only 10 in total. AWS then refuses any number here, and that limit protects you already. To see yours, open **Lambda** in the AWS console and look for **Full account concurrency** on the dashboard.

## 6. Deploy for the first time

### 6.1 Sign in to AWS

```sh
aws login
```

If it asks for a region, enter `eu-central-1` (Frankfurt). In the browser, sign in as an **IAM user** with your account ID and `wordmates-deployer`, not as root.

Check who you are:

```sh
aws sts get-caller-identity
```

The `Arn` must end in `user/wordmates-deployer`. Terraform refuses to run as root.

### 6.2 Create everything

```sh
cd terraform
terraform init
terraform apply
```

`terraform apply` first lists what it will do and changes nothing until you type `yes`. The first time, the summary should say `0 to change, 0 to destroy`. Creating everything takes several minutes.

At the end it prints:

| Output | Meaning |
|---|---|
| `app_url` | The address of your app |
| `google_redirect_uri` | Goes into the Google client, see 6.4 |
| `data_bucket` | Where players, lists and points are saved |

To see them again, run `terraform output`.

### 6.3 Optional: bring your local players and lists

Skip this step if you haven't used the app on your computer, or don't need the players and lists from there. The hosted app then starts with only the starter lists.

The app saves its data in `data/db.json`, inside the folder you ran it from. The file isn't part of the downloaded code, so a fresh clone doesn't have it. If you ran the app from another folder, use the path to that folder's `data/db.json` in the command below.

Do this before anyone signs in to the hosted app. It never replaces data that is already there.

If you used `npm run dev` on a shared network, anyone there could have added players. Everyone in this file can sign in to the hosted app, so check the **Members** page afterwards and remove people you don't know.

In the `terraform` folder:

```sh
aws s3api put-object --bucket "$(terraform output -raw data_bucket)" --key db.json --body ../data/db.json --if-none-match '*'
```

If it fails, nothing was changed:

- `Blob values must be a path to a file` means that there is no file at the path after `--body`. Correct the path, or skip this step.
- `PreconditionFailed` means that the hosted app already has data.

### 6.4 Tell Google the address

1. Open your client in the [Google Auth Platform](https://console.cloud.google.com/auth/clients).
2. Under **Authorized redirect URIs**, add the `google_redirect_uri` from 6.2, exactly as printed. Keep the `localhost` one.
3. Save. Google says a change can take from 5 minutes to a few hours to work.

### 6.5 Check that it works

1. Open `app_url` and sign in with an administrator's Google account.
2. On the **Members** page, create an invitation and open its link in a private window with another Google account.
3. Start a live game with both players.

### 6.6 Confirm the alarm emails

AWS sends an email with the subject **AWS Notification - Subscription Confirmation** to the first address in `admin_emails`, or to each address in `budget_emails`. Click **Confirm subscription** in every one of them. An address that isn't confirmed gets no alarms and no email when the app is switched off.

If you add an address later, run `terraform apply` and confirm the new address in the same way.

### 6.7 Try the emergency stop

Do this once, at a time when nobody is using the app. It really switches the app off. In the `LanguageLearning` folder:

```sh
script/90_stop.sh
```

[The script](../../script/90_stop.sh) signs you in with `aws login` and starts the function `wordmates-stop`. It should end with "The app is switched off", and you should get the email "Wordmates was switched off". If the script or the email says that stopping failed, compare the policy `wordmates-boundary` in AWS with [`aws/boundary-policy.json`](../../aws/boundary-policy.json).

Then run `terraform apply` to switch the app on again. This takes several minutes.

### 6.8 Make backups

Some files aren't on GitHub. The most important one is `terraform/terraform.tfstate`, where Terraform records what it created. Without it, Terraform can't update or remove the app, so always deploy from the same computer.

In the `LanguageLearning` folder:

```sh
script/10_backupGitHub.sh
script/11_backupAws.sh
```

| Script | What it saves | When to run it |
|---|---|---|
| [`10_backupGitHub.sh`](../../script/10_backupGitHub.sh) | The Terraform state, `terraform.tfvars`, `.env` and `data/db.json`, if they exist, in `backup-<time>-git.zip.enc` | After each `terraform apply` or change of settings |
| [`11_backupAws.sh`](../../script/11_backupAws.sh) | The players, points and lists of the hosted app, in `backup-<time>-aws.zip.enc`. It signs you in with `aws login` first. | Regularly, once people use the app |

The backups go into the folder that contains `LanguageLearning`. To choose another one, name it: `script/10_backupGitHub.sh ~/Backups`.

Each script asks for a password and encrypts the backup with it. **Keep the password in your password manager.** Without it, nobody can open the backup, including you. Delete older backups that end in `.zip`, because they aren't encrypted.

To open a backup, give its file name to [`20_unzip_backup.sh`](../../script/20_unzip_backup.sh):

```sh
script/20_unzip_backup.sh ../backup-<time>-git.zip.enc
```

It asks for the password and puts the files in a new folder, `backup_restored`, next to the backup. To restore a `-git` backup, copy the files you need from there to the same places in the `LanguageLearning` folder. **Don't replace a newer `terraform.tfstate` with an old one,** or Terraform loses track of later changes. Delete `backup_restored` when you're done, because its files aren't encrypted.

The original files on your computer aren't encrypted by this, so also turn on FileVault on a Mac (**System Settings > Privacy & Security**), or your system's disk encryption.

AWS also keeps replaced versions of the hosted data for 30 days.

## 7. Deploy an update

**If a file in the table below changed since you last deployed,** update AWS first. Otherwise `terraform apply` stops with `AccessDenied` or `NoSuchEntity`, the emergency stop doesn't work, or the app doesn't start. Sign in to the AWS console as root and go to **IAM > Policies**. Open each policy, click **Edit**, and replace its text with the whole file. If a policy doesn't exist yet, create it as in [section 1.3](#13-create-a-user-for-deploying). Then sign out of root.

| Policy in AWS | File | Last changed |
|---|---|---|
| `wordmates-boundary` | [`aws/boundary-policy.json`](../../aws/boundary-policy.json) | 25 December 2026, for the encrypted Google secret |
| `wordmates-deploy` | [`aws/deploy-policy.json`](../../aws/deploy-policy.json) | 25 December 2026, for the encrypted Google secret |

If the emergency stop is new for you, also do sections [6.6](#66-confirm-the-alarm-emails) and [6.7](#67-try-the-emergency-stop) after deploying.

In the `LanguageLearning` folder, run:

```sh
script/00_redeploy.sh
```

[The script](../../script/00_redeploy.sh) runs the commands below, waits for a key after each one, and stops if one fails. You can also run them yourself:

```sh
git fetch
git switch main
git pull
npm ci
aws login
cd terraform
terraform init
terraform apply
```

Read the summary of `terraform apply` before you type `yes`. **If it says that `aws_s3_bucket.data` will be destroyed or replaced, type `no`.** That bucket holds the players and points.

After changing only `terraform.tfvars`, `aws login` and `terraform apply` are enough.

**To go back to an earlier version,** find it with `git log --oneline`, run `git switch --detach <version>` and `npm ci`, and apply again. Players and points stay as they are. Versions from before `wordmates-boundary` can't be applied any more, because the deploy user may not remove that limit.

When you're done, `aws logout` ends the sign-in on your computer.

## 8. If something goes wrong

| Message | What to do |
|---|---|
| `You are signed in as the root user` | Run `aws logout`, then `aws login` as `wordmates-deployer`. |
| `No valid credential sources found` or an expired session | Run `aws login` again. |
| `AccessDenied` or `not authorized` | Compare the policies `wordmates-deploy` and `wordmates-boundary` in AWS with the files in [`aws/`](../../aws). If they match, the file lacks a permission. Don't switch to root. |
| `Run "npm ci" in the main folder first` | Do that, then apply again. |
| Google shows `redirect_uri_mismatch` | Compare the URI in the Google client with `terraform output google_redirect_uri`. If it is right, wait for Google's change to take effect. |
| The app says "Signing in did not work" | Check the client ID and secret in `terraform.tfvars` and apply again. |
| `terraform apply` stopped halfway | Fix the cause and run it again. It continues where it stopped. |

Errors inside the app are in the AWS console under **CloudWatch > Log groups > `/aws/lambda/wordmates-app`**, for 60 days. `wordmates-deployer` can read them.

Before you paste an error anywhere, remove secrets from it.

## 9. If the app was switched off, or you get an alarm

### The app was switched off

This happens when

- the month's AWS costs pass `monthly_cost_limit`, 5 dollars by default,
- the pages send more than 10 GB or get more than 500,000 requests in an hour. A class needs a tiny part of that, or
- there is a critical security problem. The [emergency stop](../security/emergency-stop.md) explains when, and how to allow it.

The costs are those of the whole AWS account, before credits. **The limit isn't exact.** AWS updates costs only about once a day, so an attack can cost more before the app stops, by a rough estimate about 10 dollars a day.

To switch the app on again:

1. Find out why it was stopped. The email names the reason. For costs, open **Billing and Cost Management > Cost Explorer** in the AWS console as root. For a security problem, merge the fix before you continue.
2. If the costs passed the limit, set a higher `monthly_cost_limit` in `terraform/terraform.tfvars`. AWS reports each limit only once a month, so without a new one, nothing would stop the app again this month.
3. Run `aws login` and `terraform apply`. This takes several minutes.

Any `terraform apply` switches the app on again, also one for another reason. A new month alone doesn't.

### If you get an alarm

These emails don't stop anything:

| Alarm | Meaning | What to do |
|---|---|---|
| `wordmates-traffic` | Unusually many requests | Check whether a big group is playing. If not, watch the costs. To stop the app at once, use the script in [6.7](#67-try-the-emergency-stop). |
| `wordmates-refused` | Many refused requests or sign-ins | Look at the log below. On the **Members** page, remove anyone you don't know. |
| `wordmates-errors` | The app fails often | Look at the log below. |

- **The app's log** is in **CloudWatch > Log groups > `/aws/lambda/wordmates-app`**. Lines with `"event"` show sign-ins, refused requests and administrators' changes, with the sender's internet address.
- **Who read the players' data** is in the bucket `wordmates-logs-…`. Amazon adds the lines within a few hours.

Both are deleted after 60 days.

## 10. Take the app offline

In the `LanguageLearning` folder you deployed from:

```sh
script/91_undeploy.sh
```

[The script](../../script/91_undeploy.sh) makes both backups from [section 6.8](#68-make-backups) first. If one of them fails, it removes nothing. Then it runs `terraform destroy`, which lists what it will remove and asks you to type `yes`.

**The bucket with players, points and lists stays on AWS,** so a `BucketNotEmpty` error for that one bucket is expected. If you keep `terraform/terraform.tfstate`, a new deployment uses the same bucket and everyone's data is back. The app then gets a new address, which you add to Google as in [section 6.4](#64-tell-google-the-address).

If something else is left, or if nobody has ever signed in to the hosted app, so that there is no data to back up, finish by hand:

```sh
aws login
cd terraform
terraform destroy
```

If you no longer want the data, sign in to the S3 console as root, then empty and delete the bucket. The deploy user can't see the list of buckets there. The cost emails also end when the app is removed. The weekly AWS scan is separate; [its guide](../security/automatic-scans.md) explains it.
