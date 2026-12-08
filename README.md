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

## Where things live

- `lib/engine.ts`: the rules. Every host and player action, pure functions over the game state.
- `lib/service.ts`: storage. One game per slug, codes unique across games, a week's expiry.
- `lib/content.ts`, `lib/trivia-bank.ts`, `lib/charades.ts`, `lib/headsup.ts`, `lib/script.ts`: the missions, the questions, the decks, and the host's script.
- `app/new`: the setup wizard. `app/[game]/host`, `app/[game]/tv`, `app/play`: the three screens.
- `SPEC.md`: the full rules, screen by screen.
