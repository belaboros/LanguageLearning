# Emergency stop

The function `wordmates-stop` switches the app off. Players, points and word lists are kept. These things start it:

| Reason | Who starts it | How fast |
|---|---|---|
| The month's AWS costs pass `monthly_cost_limit`, 5 dollars by default | AWS, by itself | About a day late, because AWS updates costs only about once a day |
| Extreme page traffic: more than 10 GB or 500,000 requests in an hour | AWS, by itself | Within about an hour |
| A confirmed critical security problem | Claude, or you, with the GitHub workflow **Stop Wordmates** | A few minutes after it is found |

The first two come with the [deployment](../install/00_deployment.md#9-if-the-app-was-switched-off-or-you-get-an-alarm). The costs are those of the whole AWS account, so other things in the account count too. The third needs the setup below.

## When Claude stops the app

Only if all of these are true:

- The problem is real. Claude checked it in the code or the settings, and doesn't rely on an email or a tool's rating alone.
- Someone could use it now to read or change players' data, take over an account or the app, get at its secrets, or cause high costs.
- Switching the app off helps. For a problem elsewhere in the AWS account, Claude tells you at once instead.

## Set it up once

You need the stack `scan-wordmates` from the [AWS scan](automatic-scans.md#set-up-the-aws-scan). This adds a role that can start `wordmates-stop` and do nothing else. It can't read data, change settings or switch the app on. AWS accepts it only from this workflow on this repository's `main` branch.

1. Download [`security/stop-app.yaml`](../../security/stop-app.yaml).
2. Sign in to the AWS console as root, because `wordmates-deployer` may not create such roles. Open [CloudFormation in Frankfurt](https://eu-central-1.console.aws.amazon.com/cloudformation/home?region=eu-central-1#/stacks/create).
3. Choose **Upload a template file**, select the file, and click **Next**.
4. Name the stack `stop-wordmates` and leave the rest as it is.
5. Click **Next**, tick the box that says IAM resources will be created, then **Next** and **Submit**.
6. When the status is `CREATE_COMPLETE`, sign out of root.
7. Test it: open [Stop Wordmates](https://github.com/belaboros/LanguageLearning/actions/workflows/stop.yml), click **Run workflow**, keep **test**, and click the green **Run workflow**. A green run means that the permission works. The app stays on.

The same test runs every Monday, and GitHub emails you if it fails. It doesn't prove that every part of the app really switches off. For that, [try the real stop](../install/00_deployment.md#67-try-the-emergency-stop) once.

## Stop the app yourself

On the computer you deploy from, run this in the `LanguageLearning` folder. It doesn't need the setup above:

```sh
script/90_stop.sh
```

From anywhere else, start the workflow as in step 7, but choose **stop**.

Either way, you get the email "Wordmates was switched off". If the script or the email says that stopping failed, or the run is red, the app may still be on.

The workflow's page is public, so anyone can see that the app was stopped, but not why.

## Switch the app on again

After a security problem, merge the fix first. **Any `terraform apply` switches the app on again, even if the problem is still there.** Then run `script/00_redeploy.sh`.

After a cost stop, follow the [deployment guide](../install/00_deployment.md#the-app-was-switched-off), because you also need a new limit.

## Take the permission away

Delete the stack `stop-wordmates` in CloudFormation. The cost stop keeps working. Also [disable the workflow](https://github.com/belaboros/LanguageLearning/actions/workflows/stop.yml), or its Monday test will fail.
