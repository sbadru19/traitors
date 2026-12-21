# Traitors

A party game of Traitors for a living room. Every guest plays on their own phone, the room watches one TV, and the host runs the night from a phone or tablet. Three to six rounds of missions, Round Tables, murders, and breakfasts, then the Fire of Truth.

The hosted copy runs at [traitors.mithani.site](https://traitors.mithani.site). Anyone can create a game there: no account, nothing to install, free. This repository is the same app, for anyone who wants to run their own.

## How a night works

1. **Create a game.** The setup wizard asks for the game's name and address, how guests get in, which missions to offer, which secret missions the Traitors get, the trivia categories, and the rules. It hands back a **host PIN**: the host screen lives at `/<name>/host` and the PIN opens it on any phone. The TV lives at `/<name>/tv` and needs no sign-in.
2. **Get everyone in.** Two ways, chosen in the wizard. **Guests sign themselves in:** the TV shows a QR code, anyone who wants to play scans it and types their name, and the host closes sign-ups when the room is ready; the host screen then suggests the Traitors, murders, and banishments for that headcount. **The host lists the guests:** every guest gets a five-character code, and the TV lobby shows each name with its code until that guest is in; the host can also text the codes or print cards.
3. **Play.** The host screen has a script to read aloud, one big button for whatever comes next, and Undo. The TV shows only what the room may see. Phones hold everything secret: roles, votes, night choices, Shields, the Dagger, and the Traitors' notes.
4. **Done.** Start a second game with the same guests and codes, or close the game. Games close on their own a week after the host's last action.

## Missions

The host picks any mix, in any order, and none repeats within a game.

| Mission | Where | Needs |
| --- | --- | --- |
| Trivia Sprint | Phones | Nothing. Ten questions drawn from the trivia categories the host picked, fifteen seconds each. |
| Flip Cup | Room | A long table and a plastic cup per player. |
| Charades Relay | Room and TV | Space in front of the TV. Three teams act out well-known films and shows. |
| Heads Up | Room and TV | Space in front of the TV. Three teams describe everyday words. |
| Name That Tune | Room | A speaker and Spotify. The host screen links the playlist and cues each song. |

**Murder in Plain Sight** gives one Traitor a secret task each round from round 2: the sticker, the toast, the high five, or the errand. The host names a watcher for the ones that need one.

**Trivia** draws from a bank of 210 questions in fifteen categories, written for a mixed-age table. Edit `lib/trivia-bank.ts` to add your own.

## Run your own copy

The app is Next.js with a Redis store. The free tiers of Vercel and Upstash cover a few game nights a month.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsbadru19%2Ftraitors&project-name=traitors&env=SESSION_SECRET&envDescription=Any%20random%20string%20of%2032%20characters%20or%20more)

1. Click the button, or fork this repository and import it into [Vercel](https://vercel.com). When it asks for `SESSION_SECRET`, paste any random string of 32 characters or more. On a Mac, `openssl rand -hex 32` makes one.
2. In the Vercel project, open **Storage** and create an **Upstash for Redis** database. It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you.
3. Redeploy. Open the site and create a game.

To run it on your own computer for development:

```bash
npm install
npm run dev
```

With no Redis variables set, the app keeps games in memory and forgets them on restart. `npm test` runs the unit tests and `npm run e2e` drives a whole room through real browsers.

## The game log

The site keeps a permanent record of every game created on it, for the site's owner: who hosted (the name typed in the setup wizard), when the game was made, how guests got in, the most players it had, when it started and finished, when the host was last active, and when the host closed it. It never records a guest's name, only how many there were. Guests and the TV never see the host's name.

The record lives in one Redis hash, `traitors:gamelog`, with no expiry. Each game run is one field, `<slug>:<created time>`, so starting a game over from the host screen adds a new row.

To read it, open `/admin`. Nothing links to the page and search engines are told to skip it.

1. Set `ADMIN_KEY` in the Vercel project to a random string of 16 characters or more. On a Mac, `openssl rand -hex 24` makes one. Without it, or with a shorter one, `/admin` says the log isn't set up and its API answers 404.
2. Redeploy, open `/admin`, and type the key. The device stays signed in for a week, or until you tap **Sign out** or change the key.
3. To add games that were already running before the log existed, tap **Add games that are already running**. It's safe to tap twice. A game also adds itself the next time its host does anything.

After five wrong keys from one address, that address must wait an hour.

### Other game sites

Below the game log, `/admin` shows **Other game sites**: what the owner's other party sites were used for, one row per site per day, newest first. Each row shows the site, the day, the first and last activity, what was played with counts, and where it was played from, by city and region. A line above the rows counts the sites used in the last 30 days. The page shows the 120 most recent site-days and says so when there are more.

The other sites write this themselves, into the same Redis database, under a shared contract with no expiry:

- `usage:index` is a hash with one field, `<site>:<day>`, for every site-day with activity. The day is `YYYY-MM-DD` in America/Chicago.
- `usage:<site>:<day>` is a hash with `first` and `last` (server time in ms), `e:<event>` counts, and `p:<City, Region>` counts.

The page treats everything in these hashes as untrusted text. It reads only those four kinds of field, shows a missing or broken hash as empty, and shows at most 12 events and 8 places a row, each cut to 60 characters.

Sites that can't write to Redis themselves, such as static pages, send a count to `POST /api/usage` with `navigator.sendBeacon`, as a JSON body like `{"site":"demo-quiz","event":"quiz-start"}`. The endpoint counts a request only when `USAGE_SITES` lists that site, the request's `Origin` is one of the site's `origins`, and the event is in the site's `accept` list. It reads at most 200 bytes, allows 60 counts an hour from one address and 3,000 a day in total, and stores the place from Vercel's location headers, never the address. Every request gets an empty 204 answer, whether or not it was counted.

#### The site table: `USAGE_SITES`

Set `USAGE_SITES` in the Vercel project to a JSON object with one entry per site. The server reads it; nothing in it reaches the browser except the names and labels on `/admin`.

```json
{
  "demo-quiz": {
    "name": "Demo Quiz",
    "events": { "quiz-start": "Quizzes started", "quiz-end": "Quizzes finished" },
    "origins": ["https://quiz.example.com"],
    "accept": ["quiz-start"]
  },
  "demo-cards": {
    "name": "Demo Cards",
    "events": { "deal-start": "Deals" }
  }
}
```

- `name` and `events` are the labels `/admin` shows. A site with no entry shows as its id, and an event with no label shows as its event id.
- `origins` and `accept` are optional and only matter to `POST /api/usage`. A site without both is shown on `/admin` but never counted by the endpoint, like `demo-cards` above.
- Site and event ids are 1 to 32 characters of `a-z`, `0-9`, and `-`. Each origin must be an `https://` address with no path, such as `https://quiz.example.com`. Labels are cut to 60 characters, and the table holds at most 40 sites.
- A bad entry is skipped and the rest still work. If the variable is unset or isn't valid JSON, `/admin` still lists every site by its id and the endpoint counts nothing.

## Where things live

- `lib/engine.ts`: the rules. Every host and player action, pure functions over the game state.
- `lib/service.ts`: storage. One game per slug, codes unique across games, a week's expiry, and the game log.
- `lib/gamelog.ts`, `lib/admin.ts`, `app/admin`: the game log's record, the admin sign-in, and the private page.
- `lib/usage.ts`, `app/api/usage`: the `USAGE_SITES` table, reading the other game sites' usage, and the collector static sites call.
- `lib/content.ts`, `lib/trivia-bank.ts`, `lib/charades.ts`, `lib/headsup.ts`, `lib/script.ts`: the missions, the questions, the decks, and the host's script.
- `app/new`: the setup wizard. `app/[game]/host`, `app/[game]/tv`, `app/play`: the three screens.
- `SPEC.md`: the full rules, screen by screen.
