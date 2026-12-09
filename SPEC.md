# Traitors, build spec

Source of truth for the build. First settled with Sameer on 2026-11-20 for one family game; made a hosted party edition on 2026-12-01, when friends asked to run their own nights. This file is the build-facing copy of the rules.

## What it is

A web app that runs a living-room game of Traitors for any host. Every guest plays on their own phone. One Next.js app on Vercel with Upstash Redis runs many games at once; each game lives under its own slug and expires a week after the host's last action.

| View | Route | Who | Job |
| --- | --- | --- | --- |
| Front door | `/` | Anyone | Enter a guest code, or create a game. |
| Setup wizard | `/new` | The host | Name and address, players, missions, secret missions and the watcher, trivia categories, rules. Creates the game and hands back the host PIN. |
| Game door | `/<slug>` | Guests | The address on the TV's QR code: the game's title and a name field while the host takes sign-ups, the code boxes otherwise. A phone that already holds a seat is sent back to it. |
| TV | `/<slug>/tv` | Everyone, mirrored to the living-room TV from a laptop | The public stage. Shows one thing per stage, big. Never shows a role, a code, who holds a Shield, or who voted until the host reveals votes. |
| Phone | `/play` | One guest each | The private view. Press-and-hold role reveal, secret ballot, night choices, the Notes panel, phone missions. |
| Host | `/<slug>/host` | The host (and a co-host), on a phone or tablet, neither playing | The control panel. Advances the game, runs missions, marks results, issues Shields and Daggers privately. Shows roles only in its collapsed Allegiances panel. |

**Getting in.** The host signs in at `/<slug>/host` with the game's six-digit host PIN (`hostPin`, shown at the end of the wizard and under Links on the host screen); wrong PINs are limited to 10 a minute per address and 40 in ten minutes per game. The host can set a PIN of their own under Links, **Change the PIN** (`pin.set {pin}`: six digits; never on the undo history; host screens already signed in stay signed in). The TV at `/<slug>/tv` needs no sign-in: its view holds nothing secret, and `/api/tv/state?g=<slug>` serves any game. Guests sign in with a five-letter code, unique across every live game, so `/j/<code>` works from anywhere; the TV's lobby lists every guest's name with its code until that guest is in. The host never plays.

**Content is a setting, not a pack.** `settings.missions` lists the missions on offer in the host's order (any of `trivia`, `flipcup`, `charades`, `headsup`, `tune`; a mission never repeats within a game). `settings.sideMissions` names the Murder in Plain Sight task for round 2, round 3, and so on (`sticker`, `toast`, `highfive`, `errand`, or `""` for none), and `settings.watcher` names who watches the room for them, the host when empty. `settings.triviaCategories` picks the Trivia Sprint's categories; `settings.title` is the game's name on the TV; `settings.playlistUrl` is the host's own Spotify playlist for Name That Tune, the house playlist when empty. Every content lookup goes through `lib/packs.ts` (`missionsFor`, `sideMissionFor`, `sideMissionsFor`); trivia is drawn into the game state when a sprint starts (`lib/trivia.ts`, `drawTrivia`).

## Settled rules

- **Players:** 5 to 40. Either the host enters the names, or guests sign themselves in at the door (`settings.selfJoin`, see Getting in).
- **Roles:** 5 Traitors, the rest Faithful. Roles are dealt by the server. The hosts see them only in a collapsed Allegiances panel; the TV and other phones never do.
- **Every round, same shape:** Breakfast (reveals the murders), Mission, Round Table (**one vote, two banished**), Night with **two murders**. Round 1 has no breakfast.
- **Rounds:** 3 by default (setting `rounds`, 2 to 6); a second game (rematch) starts over at 3 while every other setting carries over. The **Fire of Truth** opens after the Round Table of the last round, instead of night. It opens earlier if **6 or fewer** players remain (setting `endgameAt`, 3 to 15), checked when a Round Table ends and when breakfast ends. The log says which reason lit it.
- **Content:** the missions, side missions, watcher, trivia categories, title, and playlist are settings (see above), chosen in the wizard and editable on the host screen until the deal. A second game keeps them; the host changes them in the new lobby if the night wants fresh ones.
- **Recruitment is OFF** for this game. Keep it in the engine as a setting, default off.
- **There is no money in the game.** Missions award Shields and the Dagger, nothing else.
- **Win conditions:** Faithful win when every Traitor is banished. Traitors win when every Faithful is gone, or if any Traitor survives when the game ends at the Fire of Truth. There is no parity rule: Traitors outnumbering Faithful does not end the game.
- **Fire of Truth vote:** everyone alive votes end or banish. A majority to end ends the game, whoever is left; a tie or a majority to banish opens a one-seat Round Table, and the Fire vote returns after that banishment. This repeats until a majority ends it or the win conditions fire.
- **Second game:** the host can start a new game with the same guests and codes; nobody signs in again.

### Voting (Round Table)

1. Discussion runs on the TV timer (10 minutes default). Phones show "Talk it out."
2. Host opens voting. Every alive phone shows the alive players as cards. Tap one to vote. Can't vote for yourself. Change until voting closes. The TV shows "14 of 20 have voted", never who for.
3. Host closes voting, then reveals votes one at a time on the TV: "Ben voted for Maya". The voter speaks out loud; nothing is typed. A tally builds beside the reveals.
4. The Dagger holder's vote counts twice, shown as "x2, Dagger" when revealed.
5. **One vote per Round Table fills every seat.** The table has `banishments` seats (2; 1 inside the Fire of Truth loop). Sort by votes. Everyone with more votes than the last seat's count is banished. Players level at that count are banished too if they fit the seats left; if they don't, they go to a re-vote for the seats left. Examples with two seats: A5 B5 C2 banishes A and B. A5 B3 C3 D1 banishes A, then B and C re-vote for one seat. A4 B4 C4 sends all three to a re-vote for two seats.
6. A player nobody voted for is never banished. If fewer players than seats got any votes, only they go.
7. Re-vote: the tied players sit out, everyone else chooses between them. A second tie is drawn by lot (host button), as is a tie that leaves nobody to vote. While lots are pending, phones show "Eyes on the TV" and nobody votes.
8. A guest who doesn't vote abstains. If nobody votes at all, the host can close voting anyway: that's a tie among every candidate, and lots fill the seats.
9. The ceremony is one player at a time: name on the TV, then "Reveal allegiance", then Continue to the next banished player. Once every banished player is revealed and any re-vote is settled, the table ends. The win check runs after each reveal.

### Banishment

TV shows the name full screen. Host taps "Reveal allegiance": Faithful (green) or Traitor (red). The banished player's phone flips to ghost mode.

### Night and murder

- All alive phones act at once. Faithful: "Who do you suspect?" (pick one; feeds end-of-game stats). Traitors: "Choose two victims" (pick exactly the murder count, capped by the Faithful without a Shield). Traitors see each other's picks live and can change until the host seals.
- The Traitors' list shows every alive player, but anyone holding a Shield that night is marked "Shield" and can't be picked; the server refuses the pick ("Ben has a Shield tonight."). Only the Traitors' list carries the marks. The Faithful's night screen is the same whoever holds a Shield.
- The night takes the full murder count whenever enough Faithful without a Shield are left. The Traitors' most-picked names go first, ties random; any seat left over goes to a random alive Faithful who holds no Shield. This holds when the host seals with no picks at all, and when every Traitor picks the same name. If no Faithful without a Shield is left, the seat stays empty.
- Host seals the night when everyone has locked in (or force-seals).
- **Murder reveal happens at breakfast on the TV, one victim at a time**, never on the victim's phone first. Each `breakfast.reveal` tap puts the next victim's name on the TV, and that guest's phone flips to ghost mode at that tap. A victim still to come is on no screen (TV or phone) until their own tap. A night with nobody murdered takes a single tap. The host continues once every victim is up; Undo steps back one reveal.
- **The host's script at breakfast:** before the first reveal, the opener alone, with the cue "Then reveal the first murder." While a victim's name is up, that victim's eulogy, with the cue for the next reveal. With the last victim, their eulogy, the Shield line if a Shield held, then the closing line. A night with nobody murdered reads the opener (and the Shield line) before its one reveal.
- Breakfast copy: the murdered names revealed so far, under "Murdered in the night", or "Somehow, everyone survived the night." when nobody was murdered. "Nobody was murdered. A Shield held." (the holder is never named) appears only when a victim the Traitors locked in was handed a Shield before the seal. When a Shield held one seat and another victim died, "A Shield held." shows with the last name.

### Shield and Dagger

- **Shield:** protects its holder from murder that night; expires at breakfast. No limit on how many are out in a round; a player holds at most one. The holder and the Traitors know: the Traitors' night list marks every Shield holder and won't let them pick one, and the night's random fill skips them. Nobody else learns who holds one.
- **Dagger:** doubles the holder's vote at the next Round Table's one vote, then expires when the table ends. Public the moment the vote is revealed ("x2, Dagger"). One Dagger in play at a time, issued at most once a round.
- The app awards both from each mission's result (below). The Dagger never goes to a player holding a Shield when someone else in the pool can take it.
- A holder's phone shows a quiet card saying what they hold and what it does. Nothing appears on the TV. At night, a Shield holder's name is marked on the Traitors' phones only.
- The host's Tokens panel lists every holder, can take a token back, and can give one by hand.

### Missions

The host picks the order; a mission never repeats.

Five missions exist; the host picks which to offer and their order in setup. Charades Relay and Heads Up share one engine and deck shape, so a game that offers both plays two relays on different words.

| Mission | Where | How | Shields | Dagger |
| --- | --- | --- | --- | --- |
| Trivia Sprint | Phones | 10 multiple-choice questions, 15 s each, 4 answers. Faster correct answers score more (1000 base scaled by time remaining, min 500 for a correct answer; 0 for wrong or none). Each question closes on its own when its time and a 1.5 s grace run out; the host taps Next question, then Finish. TV shows the question, a time bar, then per-question results and a top-five board. The final board on the TV and host lists every alive player who answered, in columns. | Ranks 1 to 3 by score (score above 0 only) | One random player from ranks 4 to 10 (score above 0 only; none if nobody qualifies) |
| Flip Cup | Room | App deals the teams. TV shows the teams and a timer. Ghosts referee. Host marks first and second place. | Every alive member of the first-place team | One random alive member of the second-place team |
| Charades Relay (reverse charades) | Room + TV | App deals three teams; each team picks its own guesser. One team at a time, 90 s (host picks 60/90/120). Before each turn (tiebreak turns too) a ready screen: the TV shows "Ready, Team Tower?", the team's members, "Pick your guesser. Guesser: back to the TV. Everyone else: face the TV." and the turn length; that team's phones say "You're up. Pick your guesser."; no title is drawn and no clock runs until the host taps Start the clock. Then the guesser faces away from the TV; the TV shows one title, huge; teammates act in silence (sounds allowed, no words, no spelling); the host taps Got it or Pass. The host can pause the turn's clock and resume it: the time left holds, the TV shows "Paused" under the clock, the title stays up, and Got it and Pass still count. Passed titles return to that team's own pile; no title repeats across teams. No title ever appears on a phone. Tie for first: 30 s tiebreak. Second place: the best of the rest, ties at random. Titles and rules: lib/charades.ts. | Every alive member of the winning team | One random alive member of the second-place team |
| Heads Up | Room + TV | The Charades Relay's engine and screens, with words instead of titles and talking instead of acting: three teams, castle-room names, the same clock choices, ready screen, Got it, Pass, Pause, tiebreak, and scoring. The guesser's back stays to the TV; teammates describe the word on screen until the guesser says it, never saying the word or any part of it, no "rhymes with", no "starts with", no spelling, no pointing at the actual thing. Every label that reads Charades or Charades Relay on the host, TV, and phones reads Heads Up. No word ever appears on a phone. The host picks Heads Up, then starts it with `charades.start`; the relay state carries `mission: "headsup"`. Words and rules: lib/headsup.ts. | Every alive member of the winning team | One random alive member of the second-place team |
| Name That Tune | Room | The music plays from the host's own Spotify on a speaker; the app never plays audio. The host picks Name That Tune, reads its rules, then taps Start Name That Tune. The start draws the whole night from the alive players: four cycles, each a fresh shuffle chunked into groups of three, a remainder of one joining the last group and a remainder of two joining the last two (five alive play as one group), so every alive player is up exactly four times. Each group is one song, in order. The host panel shows "Song N: title, artist" from `SONGS` in lib/content.ts (past the list, "Song N: your pick"), the names up as buttons plus Nobody, Undo last song, and End Name That Tune (two taps). Tapping a name (or Nobody) holds that song's result: the host sees "Name got it." with the points and the next song's cue under a Next song button, and nothing else scores until Next song. Cycles 1 to 3 score 1 a song, cycle 4 scores 2. The TV shows the names up, big, "Song N of M · Cycle c of 4", and the top five scores; after each tap, "Name got it" (or "Nobody got it") with "Song N of M · +p", held until Next song; when it's over, the final board. Phones show "You're up" to the names up and "Eyes on the TV" with the names to everyone else, with the player's own score; while a result is up, "You got it" to the scorer and "Name got it" to the rest. After the last song, the button reads Show the final scores and awards; Undo last song also takes back a result still on the TV; End awards early on what was scored. | Everyone at or above the third-best score among alive players with at least 1 point: the top three, every tie at the cutoff, and everyone tied for first however many | One random alive player without a Shield; none if every alive player holds one |

Ties at rank 3 or rank 10 in Trivia are broken at random.

**Teams:** the app deals random teams from alive players, shown on every phone ("You're on Team Oak with Ben, Carla, Dev") and on the TV. Flip Cup defaults to about four a team (`max(2, round(alive / 4))`: 16 alive make four teams of four, 7 make two); the host can pick another count. Charades and Heads Up always deal three. Team names follow the mission: trees for Flip Cup (Oak, Ash, Elm...) and castle rooms for Charades and Heads Up (Tower, Dungeon, Chapel...).

**Murder in Plain Sight (side missions):** rounds 2 and 3 each carry one side mission, and each goes to exactly one alive Traitor, chosen at random when that round's breakfast opens (the moment the night before is sealed). Round 3's goes to a different Traitor than round 2's whenever more than one Traitor is alive. If the assigned Traitor is signed out before the mission ends, it moves to another alive Traitor.

The room is told nothing when a side mission starts. The host reads nothing at breakfast, the TV shows nothing, and the Faithful phones show nothing. The room hears about it for the first time when the host opens that round's Round Table, in the opener's second line, and the check follows at once.

| Round | Mission | The Traitor's task | The host at the Round Table |
| --- | --- | --- | --- |
| 2 | The sticker | Take a sticker from the drawer under the drink station and put it on one Faithful's glass before the Round Table opens, unseen. | Announces the mission, then checks every glass before discussion. |
| 3 | The toast | Clink glasses with one Faithful and say "to the Faithful" out loud, where the watcher can hear it. The watcher tells the host. | Announces that a secret mission ran, never what it was, since naming the toast would name the Traitor; the watcher names who was toasted. |

Two more run on the same rules. The host never names the method at the table. The default game plays the sticker in round 2 and the toast in round 3; the host can put any of the four in any round from round 2, or none.

| Round | Mission | The Traitor's task | The host at the Round Table |
| --- | --- | --- | --- |
| any | The high five | Get one Faithful to high-five them before the Round Table is called, without asking for it outright, where the watcher can see it. The watcher tells the host. | Announces that a secret mission ran and that the watcher saw it, never what it was; names the person who high-fived. |
| any | The errand | Get one Faithful to leave the room with them, just the two of them, for at least thirty seconds. The watcher watches the door. | Announces that a secret mission ran, never what it was; the watcher names who left the room with the Traitor. |

The missions live in `SIDE_MISSION_DEFS` in `lib/content.ts`; each builds its texts (the Traitor's card, the other Traitors' card, the host's check, the table line) for a round and a watcher's name, and reads "the host" when no watcher is named. From breakfast until that round's Round Table opens voting:

- The assigned Traitor's phone shows the task card: it is theirs alone, nobody else knows, one Faithful only. Every other alive Traitor's phone shows a card naming who has it and what they are doing, with "This is Ben's alone. Don't help." Faithful phones and ghosts show nothing.
- The host screen shows the task word for word, who has it (host only, never the TV or a phone), and what to do now: at breakfast, "Ben has it from now. Nobody else knows. Say nothing until the Round Table."; during the mission, "Ben is on it now. Say nothing."; at the Round Table, the host's check, with the victim select.
- The host taps "Plain sight murder" and chooses the victim: that player is murdered on the spot (out before the vote, their real role shown; the TV says "Murdered in plain sight: Ben."). A Traitor caught in the act simply loses the murder. It's a bonus murder on top of the night's two, once per round. Host action `sticker.murder {pid}`, allowed during the `discuss` stage of any round that carries a side mission.

**Trivia questions:** `lib/trivia-bank.ts` holds 210 questions in fifteen categories, fourteen each, written for a mixed-age room. A sprint draws ten from the game's categories (all of them when none is picked), balanced across the categories, shuffled, and stores them in `trivia.questions`; every screen reads the sprint's own list, so a bank edit never changes a running game. Keep every fact settled: nothing whose answer changes with time.

### Ghosts

Out players stay at the party. Their phone: pick up to five suspected Traitors (shown at the end), see the roster. No voting, no night action, no notes. Ghosts referee in-room missions.

### Game over

TV shows the winner, then every player grouped by side, the winning side first. In each group the players still standing come first, framed in gold with a "Still standing" tag; the rest are dimmed with how and when they went out. Below: the most-suspected players from night picks, the ghosts' predictions, and the Traitors' chat highlights. The host screen shows the same groups.

## Getting in

1. Host enters names in Setup. App generates a five-letter code per guest (alphabet `ABCDEFGHJKMNPQRSTUVWXYZ23456789`).
2. Host screen shows, per guest, a copy-ready text: `Your Traitors code is K7QMX. Tap to join: https://traitors.mithani.site/j/K7QMX`. The host texts these by hand. `/<slug>/host/cards` (host session) lays the same codes out as printable cards: twelve to a letter sheet, black on white, each with the guest's name, the game's address, the code, and dashed cut lines.
3. `/j/[code]` signs the guest in and redirects to `/play`. `/` is the landing page: title, one code field (five boxes), one button, for anyone who lost the text.
4. The TV welcome screen shows a QR code to the game's own door, `https://traitors.mithani.site/<slug>`, "18 of 23 in", and every guest's name with their code until that guest is in (`roll` in the TV view, lobby only). After the deal, codes never appear on the TV.
5. Same code re-signs in on any phone (phone dies, tab closed). Rate-limit wrong codes: 40 a minute per address (an IPv6 /64 counts as one address) and 300 a minute across the room. Right codes never count.
6. The host can rename a guest (same code), or issue a new code, which signs out any phone using the old one.
7. **Sign-ups (`settings.selfJoin`).** The wizard's Players step asks how guests get in. With sign-ups, the game is created with no names. The TV lobby's title is "Welcome to Traitors" in every game, and in a sign-up game it reads "Want to play? Scan this, or go to" with the QR code and "12 in so far"; the door at `/<slug>` asks for a first name (kept to `SIGNUP_NAME_MAX`, 16 characters, so it fits its tile on the TV) and `POST /api/register {game, name}` seats that guest (`signUp` in the engine, `Service.register`, `registerGuest` in `lib/join.ts`): a new player marked `self`, joined at once, with a code of their own for getting back in, shown on their phone in the lobby and under Codes. A name already on the list is refused, whatever the capitals, with what to do next ("If that's someone else, add a last initial. If it's you, see the host."); while sign-ups are open the door shows the name form alone, and a guest on a second phone gets back in with their code at the site's front page or at the door once sign-ups close; the 41st guest is refused; a phone that already holds a live seat in this game gets that seat again instead of a second one. Sign-ups are limited to 80 in ten minutes per address (a party shares one) and 240 per game. Each sign-up waits its turn for the game's lock, up to nine seconds, so a room tapping at once all lands. The host's Sign-ups panel shows open or closed with the count, **Close sign-ups** and **Reopen sign-ups** (`settings.set {selfJoin}`), the rules `suggestRules(players)` gives for that headcount with **Use the suggested rules**, and **Add a guest yourself** (`roster.add {name}`: a listed guest with a code, on the TV until used). The names textarea is hidden in a sign-up game and `roster.set` is refused there, since a saved list could drop a name that landed while the host typed. Closed, the door asks for a code and the TV reads "Sign-ups are closed."; the deal closes them for that game. The view field `signups` is `"open"`, `"closed"`, or null (a host-listed game, and after the deal). In a sign-up lobby the list belongs to the room: `roster.*` actions never go on the undo history, and a host undo puts back the rules and leaves the players and the removed list as they are, so nobody who signed up, was renamed, or was signed out is changed by it. A removed guest stays on the removed list even when the same name signs up again as a new guest. The game lock holds its taker's token and is released only by that taker. A second game keeps the setting, so latecomers can sign up for it; Start over empties the list. On the TV's roll call a guest still to come in shows the name above the code, so the code is never cut short; a guest who is in shows the name, with an ellipsis when it is long, and a tick. The eulogy at each murder and the send-off at each banishment come from `EULOGIES` and `SENDOFFS` in `lib/script.ts`: the game's `k`th reading, starting at a point in the list set by the game's `fireId`, so none repeats in a night.
   `suggestRules`: Traitors about one in five (fewer than half); one murder a night and one banishment a table up to 12 players, two of each from 13; the Fire of Truth at 3 left up to 8 players, 4 up to 12, 5 up to 17, 6 beyond.
8. **Sign out and remove.** Before the deal, it takes the guest off the list and signs their phone out; the Codes list keeps a small "Signed out" group with **Bring back** until the deal. After the deal it is for good: the guest is gone from every roster (TV, phones, host, Allegiances, counts, voters, candidates, teams, trivia boards), never alive, never counted toward a win or the Fire of Truth, and their code no longer signs in. Their phone shows "You've been signed out of this game." A second game leaves them out.

## Screens by stage

### TV (`/tv`)

| Stage | Shows |
| --- | --- |
| Welcome / lobby | Title, QR code, short link, names filling a grid as they join, "18 of 23 in" |
| Role reveal | "Check your phone. Hold the seal." + count who has looked |
| Mission | Mission name, rules, countdown timer. Trivia: question + time bar + results + scoreboard, then the full final board. Team missions: the teams, then first and second place. Charades: the rules, then per team the ready screen, the title with the clock, and the scores. Name That Tune: the four rules, then the names up with the song and cycle and the top five, who got it after each song, then the final board. |
| Round Table, discussion | Timer, alive roster |
| Round Table, voting | "Vote on your phone", how many will be banished, "14 of 20 voted" |
| Round Table, reveal | Votes one at a time, tally building, "x2, Dagger" marked |
| Banishment | Name full screen; on host tap, Faithful (green) or Traitor (red) |
| Night | "Heads down. Phones up." + "12 of 20 locked in" |
| Breakfast | "Good morning", then one murdered name per host tap, added to the list; or "Somehow, everyone survived the night." |
| Fire of Truth | "Vote on your phone" + count, then the verdict |
| Game over | Winner, every role grouped by side with survivors framed, recruits (none this game), chat highlights, ghost predictions |

Narrator line per stage in large type for the host to read. The round number always visible. Alive roster (out players greyed) only during Mission and Round Table.

### Phone (`/play`)

Every phone has the same layout. Always on screen: guest's name, round and stage, a status line. The wax seal (press-and-hold: a ring fills for ~0.8 s, then the role shows; release hides it) stays available all night.

| Stage | The phone asks |
| --- | --- |
| Lobby | "You're in. Keep this page open." |
| Role reveal | Hold the seal. The moment the role shows counts as looked; "I've seen it" stays as a fallback. |
| Mission (room) | Mission name, rules, reward, your team |
| Mission (Trivia) | The question with 4 big answer buttons and a countdown ring; then "correct/wrong" and your score |
| Mission (Name That Tune) | Before the start: "Name That Tune is about to start. Eyes on the TV." Then, per song, "You're up" for the names up, or "Eyes on the TV" with "Up now: A, B and C."; after the host scores it, "You got it" or "Name got it" until Next song; "Your score: n" throughout. Ghosts get the ghost screen |
| Round Table, discussion | "Talk it out. Voting opens soon." |
| Round Table, voting | Grid of alive players as cards; tap to vote; change until closed |
| Round Table, reveal | "Eyes on the TV." |
| Night, Faithful | "Who do you suspect?" pick one, lock in |
| Night, Traitor | "Choose two victims." Shield holders are marked and can't be picked. Sees teammates' picks live. Lock in, can change until sealed. |
| Breakfast | "Look at the TV." (a victim's ghost mode begins at the tap that puts their name on the TV) |
| Fire of Truth | "End the game" / "Banish again". To read the verdict before everyone has voted, the host chooses how the missing votes count; nobody is dropped. |
| Ghost | Pick up to five suspected Traitors; roster |
| Game over | Won or lost, full reveal |

Every alive phone shows a **Notes** panel during play, identical in label ("Notes"), placeholder ("Keep track of who's acting strange"), layout, and styles. For a Traitor it is the shared Traitors' thread; for anyone else it is a private notepad (last 200 lines) that only that guest ever reads, never the TV or host. The phone sends `{type:"note"}` either way and the server routes it, so nothing on the phone (fields, classes, copy, poll version format) says which kind it holds. Notepads clear on a second game or a new game. Shield/Dagger show as a quiet badge and a quiet card ("You hold a Shield...") only on the holder's phone; at night the Traitors' list also marks Shield holders.

### Host (`/host`)

Phone-sized layout, big buttons, the Next/advance button always in the same place at the bottom. Never shows roles.

An **Undo** button sits beside the Next button. One tap shows "Tap again to undo" and names the action; a second tap within 5 s reverts the last host action. The server keeps the last 20 states. Timer taps, sign-outs, new codes, a second game, and a new game are not undoable; undo never brings back a replaced code or a signed-out phone.

Panels: Links (the host screen's address and PIN, the TV's address, the guests' address), Setup (names; the rules, missions, secret missions and watcher, trivia categories, title, and playlist, each saving on its own until the deal), Codes (copy-ready texts, a link to `/<slug>/host/cards`, regenerate a code, signed-out guests to bring back), Lobby (who joined, Deal), Game settings (read-only, collapsed, from the deal to game over: Traitors, murders a night, banishments a table, rounds, Fire at, discussion minutes, recruitment, missions, secret missions, watcher, trivia categories), Murder in Plain Sight (rounds 2 and 3, breakfast until voting opens, secret from the room until the table; names the Traitor who has it), Mission (pick, timer, team dealing, trivia start/next/finish, Name That Tune (start, the song cue, the names up and Nobody, then who got it with Next song or Show the final scores, Undo last song, the scores, End Name That Tune in two taps), mark first and second, count titles; in Charades the bar runs Begin turn, Start the clock, End turn, Next team, and Finish, and the panel holds Got it, Pass, and Pause or Resume during a turn), Tokens (give Shield/Dagger to an alive player, see holders, take back), Round Table (open/close voting, vote count, reveal next/all, banish, draw lots, reveal allegiance, the next banished player and any re-vote flow from Continue), Night (lock-in count by name, seal, seal anyway), Breakfast (the bar reads "Reveal the first murder on the TV", then "Reveal the second murder on the TV", then Continue; "Reveal the murder on the TV" with one victim, "Reveal breakfast on the TV" with none), Fire (count, verdict), Narration (the line to read, big), Safety (sign out and remove a guest, start a second game with the same codes, start over under the same PIN, close the game for good, sign this device out).

## Design direction

Candlelit castle. Dark oak backgrounds, parchment text, brass accent, blood red for Traitor, loch green for Faithful. Fonts: IM Fell English SC (display), IM Fell English (italic), Alegreya Sans (body), via `next/font/google`. One shared token file for all three views. Reduced motion respected everywhere. The TV is designed for ten feet away; the phone for one hand in a dim room; the host screen for speed, with no motion.

Motion moments (one per stage, CSS or Framer Motion): candle flicker at the edges of TV screens; lobby name cards slide in; votes turn over like cards and tally bars grow; banishment seal cracks to green or red; night dims to one candle; dawn rises at breakfast and murdered names fade to ash; embers at the Fire of Truth; game-over cards flip to show roles. Phone: pressure ring on the seal, card raise on vote, "Locked in" stamp, frost on ghost mode.

## Tech

- Next.js 15 App Router, TypeScript, React 19. Already scaffolded. `lib/engine.ts`, `lib/views.ts`, `lib/service.ts`, `lib/store.ts`, `lib/session.ts`, API routes under `app/api`, tests in `tests/` (vitest). Run `npm test` and `npm run typecheck`.
- Upstash Redis via `KV_REST_API_URL` / `KV_REST_API_TOKEN`; `MemoryStore` fallback for local dev and tests.
- Phones poll `/api/me?v=` every 3 s; the host polls `/api/host/state?v=` and the TV `/api/tv/state?v=` every 2 s. Server answers `{same:true}` when nothing changed; an up-to-date phone costs one Redis command. Every state response carries `now` (server ms), and every countdown runs on the server's clock.
- The Traitors' chat has its own version counter, and each notepad has its own, so a Faithful phone's version never moves when the Traitors talk or another guest writes a note. Each phone's poll version carries a per-phone tag for whichever it follows.
- Host actions carry the host view's `rev` as `expectV`; a stale screen gets a 409 instead of acting twice.
- Cookies: `ft_p` (player), `ft_h` (host, carries the game). The TV has none. Same-origin check on every POST. Wrong host PINs are limited to 10 a minute per address and 40 in ten minutes per game; game creation to 6 an hour per address and 120 an hour site-wide.
- Codes, ids, deals and lots use the Web Crypto RNG.
- **After deploying the crypto-RNG change, create a fresh game (Safety, Start over).** Codes made before it came from `Math.random` and are guessable. Every guest needs the new text.
- `qrcode` package for the TV QR code (render to data URL server-side or canvas client-side).
- Deploy target: Vercel, `traitors.mithani.site`. Env: `SESSION_SECRET` and the Upstash Redis vars. There is no host password: the host session comes from the per-game PIN. Every game key expires a week after the host's last action (`GAME_TTL_S`); codes two weeks after creation (`LINK_TTL_S`). The family game's deployment at `play.mithani.site` is the pre-party code on `master` and is left alone.
