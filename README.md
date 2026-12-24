# Wordmates

Learn foreign words with your classmates: a daily challenge, solo games, and live multiplayer games.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm start
```

Open <http://localhost:3000>. Phones and computers on the same Wi-Fi can join through the network address that the server prints.

To try multiplayer alone, open a second player in a private browser window. Two normal tabs count as the same player.

## What's in it

- **Daily challenge:** 10 questions, the same for everyone, one try a day. The server marks the answers.
- **Practice:** pick the answer, listen, type it, find the pairs. Missed words come back in the same round (except in pairs).
- **Live rooms** for 2 to 8 players, joined with a 4-letter code or a link:
  - *Race:* same question for everyone, and faster right answers score more.
  - *Team:* clear one board together. One player picks a word, and a different player has to find its meaning.
- **Word lists:** paste from the clipboard, or open or drop a `.txt`, `.csv` or `.tsv` file, one pair per line. Everyone can play with every list; only the person who added a list can change it.
- **Pronunciation** after each solved task, using the voices installed on the device.
- **Points, levels, streaks, badges,** and a weekly and all-time ranking.

Today's challenge is fixed when someone first opens it, so words added later appear from tomorrow.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `DATA_FILE` | `data/db.json` | Where players, lists and points are saved |

To start from scratch, stop the server and delete `data/db.json`.

## Code

- `server/`: HTTP API, daily challenge, live rooms, and `store.js`, the only code that touches saved data
- `public/`: the browser app, plain JavaScript with no build step
- `public/shared/`: question building and answer checking, used by both sides
- `npm test` runs the tests

Players are recognised by a secret kept in their browser. There are no passwords, and clearing the browser's data starts a new player.
