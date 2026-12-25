# Wordmates

Learn foreign words with your classmates: a daily challenge, solo games, and live multiplayer games.

## Try it on your computer

You need [Node.js](https://nodejs.org) 20.12 or newer.

```sh
npm install
cp .env.example .env    # then set ADMIN_EMAILS
npm run dev
```

Open <http://localhost:3000>. `npm run dev` uses a **test login**: you sign in by typing any email address, without a password. Only addresses in `ADMIN_EMAILS` and invited people get in, but anyone who can open the address can pretend to be them, so never put this on the internet. Phones on the same Wi-Fi can join through the network address that the server prints.

To try multiplayer alone, open a second player in a private browser window. Two normal tabs count as the same player.

## Sign in with Google

1. Open the [Google Auth Platform](https://console.cloud.google.com/auth/clients), create a project if asked, and register the app as **External**.
2. Create a client of type **Web application**. Under **Authorized redirect URIs**, add `http://localhost:3000/auth/google/callback`, and later the same path on your hosted address.
3. Copy the client ID and secret into `.env`. Google shows the secret only once.
4. Leave the app's status on "Testing" on the **Audience** page. The app asks Google only for name, email and profile, so [people don't need to be listed as test users](https://support.google.com/cloud/answer/15549945).
5. Run `npm start`, and open the app at exactly the address in `PUBLIC_URL`.

Google accepts plain `http` only for `localhost`, so phones can't use Google login until the app is hosted with `https`. Use `npm run dev` for them until then.

## Who can join

- **Administrators** are the Google accounts in `ADMIN_EMAILS`. Only they can invite people, see the members and remove access, on the **Members** page.
- **Everyone else needs an invitation link.** It is shown only once, works once and for 14 days, and can be limited to one Google account.
- **Signing in again** is needed after 7 days for administrators and 90 days for everyone else. The profile page can sign out all devices.

## What's in it

- **Daily challenge:** 10 questions, the same for everyone, one try a day. The server marks the answers.
- **Practice:** pick the answer, listen, type it, find the pairs. Missed words come back in the same round (except in pairs).
- **Local copy:** the login and Practice screens can download the practice games as one HTML file that needs no server or internet. It holds only the starter lists. Users paste or open their own words in it, which stay in that browser. It gives no points.
- **Live rooms** for 2 to 8 players, joined with a 4-letter code or a link:
  - *Race:* same question for everyone, and faster right answers score more.
  - *Team:* clear one board together. One player picks a word, and a different player has to find its meaning.
- **Languages:** Spanish, German and English from Hungarian, and Spanish and German from English, each with a starter list. Lists in other languages can be added too.
- **Word lists:** paste your school words from the clipboard, or open or drop a `.txt`, `.csv` or `.tsv` file, one pair per line. Bullets are removed. The Words screen shows everyone's lists with date, name, languages and title, and anyone can practise any of them. Only the person who added a list can change it.
- **Pronunciation** after each solved task, using the voices installed on the device.
- **Points, levels, streaks, badges,** and a weekly and all-time ranking.

Up to 7 of the 10 daily questions come from lists added in the last week. Today's challenge is fixed when the first player starts it, so words added after that appear from tomorrow.

### How word lists are read

Typed answers allow for the way teachers write lists:

| In the list | Accepted answers include |
|---|---|
| `Pase por (la) caja.` | pase por la caja, pase por caja |
| `Tenga la vuelta / el cambio.` | tenga la vuelta, tenga el cambio |
| `Aquí lo(s)/la(s) tiene.` | aquí lo tiene, aquí las tiene |

## Put it on AWS

[Terraform](https://developer.hashicorp.com/terraform) puts the app on AWS with an `https` address, so classmates can join from anywhere:

| Part | AWS service |
|---|---|
| Pages | S3, delivered by CloudFront |
| Login, word lists, daily challenge, ranking | Lambda, behind an API Gateway HTTP API |
| Live games | The same Lambda function, behind an API Gateway WebSocket API |
| Players, lists and points | A private S3 bucket that keeps older versions for a month |

**[How to deploy it, step by step](docs/install/00_deployment.md)**, from creating the AWS account to updating and removing the app.

**Costs.** New AWS customers get a free plan for 6 months. After that, the account has to be upgraded to a paid one within 90 days or AWS deletes it with everything in it. A few classmates should then cost well under a dollar a month. The first address in `admin_emails`, or every address in `budget_emails` if set, gets an email when a month's costs pass 1, 5 and 10 dollars. Above 5 dollars the app switches itself off. AWS updates costs only about once a day, so an attack can cost more before that.

`npm run aws:try` runs the AWS version on your computer, without an AWS account and with the test login. It forgets everything when stopped.

## Security scans

GitHub checks the code on every change, and the AWS account every week. A deeper review runs every month.

- **[How to start them by hand](docs/security_scanning.md)**
- **[How to set them up and read the results](docs/security/automatic-scans.md)**

## Settings

For the app on your computer, set these in `.env`, which is never committed, or as environment variables. The settings of the hosted app are in `terraform/terraform.tfvars`.

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_EMAILS` | none | Google accounts of the administrators, separated by commas |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | none | From Google, needed for `npm start` |
| `PUBLIC_URL` | `http://localhost:3000` | The address people use |
| `PORT` | `3000` | Port to listen on |
| `DATA_FILE` | `data/db.json` | Where players, lists and points are saved |

To start from scratch, stop the server and delete `data/db.json`.

## Code

- `server/`: HTTP API, daily challenge, live rooms, and `store.js`, the only code that touches saved data
- `server/auth.js`: Google login, sessions and invitations
- `aws/`: the same routes and games run by Lambda
- `terraform/`: the AWS setup, explained in `docs/install/`
- `security/`: the weekly scan of the AWS account
- `public/`: the browser app, plain JavaScript with no build step
- `public/shared/`: question building and answer checking, used by both sides
- `npm test` runs the tests

The save file holds the members' email addresses. Keep it private. Classmates see names and pictures only; administrators also see email addresses. Players from before there were logins keep their points and lists when they first sign in from the same browser.
