/**
 * The host's script. Read aloud from the host phone BEFORE each reveal; the TV shows nothing
 * personal. Written for a living room of friends or family who mostly haven't played before.
 *
 * Register: clear first, funny second. A reality-show host who takes the game seriously and
 * the players less so. Every rule said plainly before any joke about it. The game is always
 * "the castle", never "the app". Never say how many Traitors there are. Never cruel.
 */

/** Lines that rotate so the host never reads the same one twice in a night. `n` is the round. */
export const OPENERS = {
  breakfastBefore: [
    "Good morning. It's not morning, and you already ate, but in this game the next day starts at breakfast, and breakfast is when we find out what the Traitors did last night. Whoever they picked is out. They stay at the party as a ghost, they can't vote, and they can't tell you anything.",
    "Good morning. Last night the Traitors met and made a choice. They weren't quick about it, and they weren't kind. Before the names go up, let's remember who's about to be missing.",
    "Good morning. Look around the room. Count. Somebody's number came up last night, and at least one of the people who picked it just said good morning to you.",
    "Good morning. Breakfast is served, and it's short a plate or two. Let's see who isn't eating.",
  ],
  breakfastAfterPlural: [
    "Two chairs. One night. The Traitors are not pacing themselves.",
    "Both Faithful. Both trusted someone at this table. Learn from them, because they can't help you now.",
  ],
  breakfastAfterSingle: [
    "One chair. Faithful to the end, which came sooner than they expected.",
    "Faithful. They trusted the wrong person. So, almost certainly, do you.",
  ],
  shieldHeld: [
    "The Traitors chose a victim last night, and they chose well. They chose someone with a Shield. Nobody went out. Somewhere at this table a Traitor is furious, and somewhere else a Faithful is trying very hard not to smile.",
    "A Shield held. The Traitors reached for someone in the dark and came away with nothing. Watch for the one who looks relieved. Then watch for the one who looks robbed.",
  ],
  roundTable: [
    "Welcome to the Round Table. Here's what happens now. You get ten minutes to talk. You can accuse anyone, you can defend anyone, you can say nothing but it could be suspicious. When time's up, everyone votes on their phone, one name each, and you can change it until I close the vote. We reveal the votes. The two people with the most votes leave the game, and each one enters the Circle of Truth and shares if they were Faithful or Traitor, on the way out. Ten minutes. Go.",
    "The Round Table. The Traitors are sitting here, obviously. They ate with you, played the mission with you, laughed in all the right places. And in a minute one of them is going to tell you, very sincerely, exactly who to vote for. Ten minutes.",
    "Take your seats. The Faithful have a vote and the Traitors have a plan, and only one of those is about to work. Ten minutes on the clock. Make them count.",
    "The table, again. You've voted people out before tonight, and you've been wrong before tonight. Try to be a little less wrong. Ten minutes.",
    "Fewer chairs. Same number of liars, give or take. Say what you saw. Say who you suspect. Say it to their face, because in ten minutes their face is on that screen.",
    "Here we are. The candles are lower, the accusations are louder, and somebody at this table has been very, very good at this all night. Ten minutes to find them.",
  ],
  banishBefore: [
    "The votes are counted. The group has decided. There's no appeal, no recount, and no Shield for this. Before the name goes up, remember: whoever it is, somebody at this table put them there on purpose.",
    "The Round Table has spoken. It isn't always right. It is always final.",
    "Two names tonight. We take them one at a time, because everyone deserves their moment. If you voted for them, look at them now. If you didn't, look at who did.",
  ],
  banishRevealCue: [
    "Stand up. You get one final sentence. Make it good, because nobody's listening to the second one. Then tell us who you are.",
    "You can speak. Keep it short. Then tell the room what you really were.",
  ],
  wasTraitorAfter: [
    "Traitor. That's one. I'm still not telling you how many are left. But somebody at this table just got a lot more nervous, and it isn't the person who's smiling.",
    "Traitor. Well done. Now look around and notice who seems disappointed, and ask yourself whether it's about losing a friend.",
  ],
  wasFaithfulAfter: [
    "Faithful. You got that one wrong. Everyone who voted for them just did the Traitors' job for them, and the Traitors are sitting right here saying nothing. Smart.",
    "Faithful. The Traitors didn't lift a finger tonight. They let you do it for them.",
  ],
  night: [
    "It's night. Here's what that means. Everyone, phones out, heads down. Faithful, your phone asks you who you suspect. Pick someone, and we will keep track of how right your suspicions were. Traitors, your phone asks you who doesn't make it to breakfast. Pick someone. Nobody look up until I say.",
    "The candles are going out. Phones up, eyes down. Every one of you is doing something on that screen. A few of you are doing something unforgivable, with a straight face.",
    "Night. The Traitors are meeting right now, which means they're tapping a name and trying not to smile. Heads down, all of you. I can see you, Faithful, and I can see you trying to see them.",
    "It's night. Same screen for everyone, very different choice. Lock it in. And keep your eyes off your neighbor's thumb.",
  ],
  fire: [
    "This is the Fire of Truth, and it's the last part of the game. Here's how it ends. Look at who's left. Everyone votes on their phone: end the game, or banish one more person. If most of you vote to end, we turn every card. If every Traitor is gone, the Faithful win. If even one Traitor is still sitting here, the Traitors win. All of them. If most of you vote to banish, we go around the table once more, you each vote one name, and the most votes goes. Then we ask the question again. The Traitors want you confident. Be sure.",
    "The fire. This is the moment the Traitors have been playing for all night. They want you certain. Vote to end, and if one of them is still sitting here, they take everything. Vote to banish, and we go around the table once more. Choose carefully. Choose slowly. Choose on your phone.",
  ],
  winFaithful: [
    "Every Traitor is out. The Faithful win. Look around the table: these are the people who didn't lie to you. Tonight, anyway. Now look at the screen, and see who did. To the Traitors: you lied to your friends for three hours and almost got away with it. Please never do that again.",
  ],
  winTraitors: [
    "The Faithful didn't find them all. The Traitors win. Traitors, stand up. These people sat at this table, ate your food, voted with you, agreed with you, and were lying the entire time. Look at them. They were never going to tell you. They didn't have to. Think about that on the drive home.",
  ],
};

/** The welcome speech and the rules, read in the lobby once everyone has joined, before the deal. */
/** The "how to get in" line for a room that signed up at the door: everyone is in already. */
export const WELCOME_SIGNED_UP =
  "Your phone. You scanned the code and typed your name, so the game is open on your phone with your name on it. That's your private screen for the whole night. Don't share it, don't show it, don't hand your phone to anyone for any reason. If the page closes, open the address on the TV and type the code your phone showed you, or come find me. If your phone dies, come find me. If you lose it, honestly, same.";

export const WELCOME: string[] = [
  "Welcome, everyone. Thank you for coming, and welcome to Traitors.",
  "Most of you have never seen this game, so I'm going to explain the whole damn thing from the top. It takes about five minutes. Stay with me, because once we start, nobody gets to say \"wait, what are we doing.\"",
  "How to get in. Each of you has a code from me, in a text or on a card. Tap the link in the text, or open the address on the TV and type the code in. The game opens on your phone with your name on it. That's your private screen for the whole night. Don't share it, don't show it, don't hand your phone to anyone for any reason. If your phone dies, come find me. If you lose it, honestly, same.",
  "Two screens. This TV is the main screen. Everything public happens there: who's out, who's voting for who, what game we're playing. Your phone is where everything secret happens: who you are, who you vote for, what you do at night. One rule covers both: eyes on your own phone. If I catch you looking at your spouse's screen, I'm telling the whole room.",
  "The game. In a minute, the castle secretly gives every one of you a role. Most of you will be Faithful. A few of you will be Traitors. The Traitors were picked at random, so nobody in this room is a Traitor because they deserve it. Yet.",
  "The Traitors have one job: make it to the end of the night without getting caught. Every night, they secretly pick who to take out, and those people are out of the game by morning.",
  "The Faithful have one job too: figure out who the hell the Traitors are. Every day, we all sit down at this table, which we're calling the Round Table, you talk for ten minutes, and then you vote on your phone. The two people with the most votes leave the game, and each one shows the room what they really were.",
  "How a day goes. Look at the TV. Every day is the same shape. First, a mission, which is a party game, and winning it gets you protection. Then the Round Table, where you talk and vote and two people go. Then night, where the Traitors take two more. Then breakfast, where we find out who. Then we do it again.",
  "When you're out. You're not done. You stay at the party as a ghost. Ghosts eat, ghosts drink, ghosts referee the games, and ghosts shut the hell up. You don't vote, and you don't tell anyone anything, not who you suspect, not who you saw. If I see a ghost mouthing a name across the room, that ghost is doing dishes.",
  "How it ends. This is the part people get wrong, so listen. Toward the end of the night, when only a handful of you are left, we light what we call the Fire of Truth. Everyone still in the game votes on their phone: end the game now, or banish one more person. If most of you vote to end, we flip every card. If every Traitor is already out, the Faithful win. If even one Traitor is still sitting at this table, the Traitors win. All of them. Even the ones you caught. If most of you vote to banish, you each vote one name, the most votes goes, and we ask the question again. You keep going until most of you are sure, or until there's nobody left to be sure about.",
  "There's no prize. There's just the look on your friends' faces when they find out what you did. I promise you, it's enough.",
  "A few more things, and then we start.",
  "Shields and Daggers. Before every vote there's a mission. Win it, and the castle might give you one of two things. A Shield means the Traitors can't take you that night. They'll see you have it, they can't touch you, and they'll hate it. A Dagger makes your next vote at the Round Table count twice, and nobody knows you have it until you use it. If you get either one, keep your face still.",
  "Talking. You can accuse anyone, you can defend anyone, you can lie, you can tell the truth, you can make shit up about your best friend. Everyone who talks a lot gets remembered. Everyone who says nothing gets remembered more.",
  "Last rule, and it's the only one that matters. Everyone in this room is about to tell you they're Faithful. Most of them are telling the truth. That's what makes it hard.",
];

/** Dealing the roles: read after tapping Deal roles, then the last line once everyone has looked. */
export const DEAL: string[] = [
  "Pick up your phone. You'll see a seal. Press it and hold it. Keep holding. When it opens, you'll see one word, and don't react at all. Stone cold faces.",
  "Some of you are about to read the word Faithful and feel relieved. Hide it. Some of you are about to read the word Traitor and you may start. Hide that too. Look at your own phone. Not at your neighbor. Not at your spouse. Your phone only.",
  "Everybody has seen it. Everybody now knows exactly who they are. Now phones down.",
  "Look around the table. Some of these faces are going to be lying to you the rest of the night. Everyone ready? Let's play.",
];

/** Read before any mission, then the mission's own lines. */
export const MISSION_INTRO: string[] = [
  "Time for a mission. Here's why it matters: the winners get protection, and the Traitors want that protection as much as you do. So play to win, and watch who doesn't.",
  "And Traitors, a word. You might be tempted to lose on purpose and stay out of the spotlight. Remember that everybody is watching, and this room holds a grudge longer than anything else.",
];

/** Each mission's lines, by mission id. */
export const MISSION_LINES: Record<string, string[]> = {
  trivia: [
    "Ten questions. Fifteen seconds each. Four answers on your phone, one of them right, which is already more honesty than some of you have shown tonight.",
    "Fast and right scores the most. Slow and right scores a little. Kahoot-style. Wrong scores nothing.",
    "When it's over, the three highest scorers each get a Shield. And somewhere below them, in the respectable middle of the pack, one person quietly gets the Dagger. Only that person will know and you will see it on your phone. I won't say who. You'll find out at the Round Table when their vote shows up twice.",
    "Phones up. Eyes on the TV. Try not to look smart. It makes people suspicious.",
  ],
  flipcup: [
    "Flip Cup. Teams picked by the castle, so don't blame me if you don't like yours.",
    "One at a time down the line. Flip your empty cup over right side up, and when it's your turn, set it on the edge of the table, and flip it with one finger until it lands face down. Only then can the next person start. First team to finish wins. Ghosts referee.",
    "The winning team: a Shield for every one of you. The team that comes second: one of you, picked at random by the castle, gets the Dagger. Second place has its consolations, so keep playing through the end. Don't stop when the winning team is done.",
  ],
  charades: [
    "Charades, but backwards, because nothing in this house is done the easy way. Three teams.",
    "Each team picks one guesser. The guesser stands with their back to the TV. The TV shows a title to everyone else, a movie or a show you all know, and the rest of the team acts it out. No talking. You can hum, you can moo, you can howl. You cannot say a word, in any language.",
    "No mouthing. No spelling. No writing in the air. You can hold up fingers for the number of words, and that's it. The guesser can talk all they want. When they get it, I'll say so. Stuck? Pass, and the title goes to the bottom of your pile. If the guesser turns around, that title is gone.",
    "Everyone not on the team watches in silence. If I hear the answer from the couch, the couch is in trouble.",
    "Ninety seconds a team. Most titles wins. The winning team gets a Shield each. The runners-up: one of you gets the Dagger, and nobody else knows which.",
  ],
  headsup: [
    "Heads Up. Same relay as Charades, except this time you're allowed to talk, and you're going to wish you weren't.",
    "Each team picks one guesser. Back to the TV. The TV shows a word to everyone else, and your job is to describe it until your guesser says it. You can't say the word, or any part of it. No rhymes with. No starts with. No spelling. No pointing at the actual thing.",
    "Everyone not on the team watches in silence. If I hear the answer from the couch, the couch is in trouble.",
    "Ninety seconds a team. Most words wins. The winning team gets a Shield each. The runners-up: one of you gets the Dagger, and nobody else knows which.",
  ],
  tune: [
    "Name That Tune. I play a song on the speaker. Three names go up on the TV, and those three are the only people playing. Everyone else keeps their mouth shut, even if you know it. Especially if you know it.",
    "First of the three to shout the song gets the point. Shout a wrong one and you're out of that song, and the other two keep going. If nobody has it in 17 seconds, we move on and nobody scores.",
    "Everybody goes four times. The first three times around, a song is worth one point. The last time around it counts double, so if you're behind, you're not out of it yet.",
    "Phones down. Ears up.",
  ],
};

/** Name That Tune's close, read once the awards go out, before the usual awards line. */
export const TUNE_CLOSE =
  "That's the music. The top three scores each get a Shield, and if you tied for first, you all get one. No tiebreak, no arguing. One more of you gets the Dagger, picked by the castle. Only their phones know who they are.";

/** Read once, straight-faced, after the castle sends out the Shields and the Dagger. */
export const AWARDS_OUT =
  "The awards are out. Some of you have a Shield. One of you has a Dagger. Check your phone, quietly, then put it down and fix your face. Nobody at this table needs to know what you got. Not yet.";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const word = (n: number) => WORDS[n] ?? String(n);

/**
 * The script is written for the default night: two banished a table, two murdered a night, ten
 * minutes of talk. A game on other numbers reads the same lines with its own counts in them.
 * With the defaults every line comes back unchanged.
 */
export function withCounts(line: string, s: { banishments: number; murders: number; discussion: number }): string {
  const b = s.banishments;
  const m = s.murders;
  const t = s.discussion;
  return line
    .replace("The two people with the most votes leave the game, and each one", b === 1 ? "The person with the most votes leaves the game, and" : `The ${word(b)} people with the most votes leave the game, and each one`)
    .replace("where you talk and vote and two people go", b === 1 ? "where you talk and vote and one person goes" : `where you talk and vote and ${word(b)} people go`)
    .replace("Two names tonight. We take them one at a time, because everyone deserves their moment.", b === 1 ? "One name tonight." : `${word(b).charAt(0).toUpperCase() + word(b).slice(1)} names tonight. We take them one at a time, because everyone deserves their moment.`)
    .replace("where the Traitors take two more", m === 1 ? "where the Traitors take one more" : `where the Traitors take ${word(m)} more`)
    .replace(/You get ten minutes to talk/g, `You get ${word(t)} minutes to talk`)
    .replace(/you talk for ten minutes/g, `you talk for ${word(t)} minutes`)
    .replace(/Ten minutes\. Go\./, `${word(t).charAt(0).toUpperCase() + word(t).slice(1)} minutes. Go.`)
    .replace(/ Ten minutes\.$/, ` ${word(t).charAt(0).toUpperCase() + word(t).slice(1)} minutes.`)
    .replace(/Ten minutes on the clock/, `${word(t).charAt(0).toUpperCase() + word(t).slice(1)} minutes on the clock`)
    .replace(/in ten minutes their face/, `in ${word(t)} minutes their face`)
    .replace(/Ten minutes to find them/, `${word(t).charAt(0).toUpperCase() + word(t).slice(1)} minutes to find them`);
}

/** Pick a rotating line by round so a night's readings don't repeat. */
export function pick(list: string[], n: number): string {
  return list[((n % list.length) + list.length) % list.length];
}

type NameLine = (n: string) => string;

/**
 * The eulogies read at breakfast, one per victim, while that name is on the TV. They know nothing
 * about the guest but the name, so they work in any room. A victim is always Faithful. Short, and
 * never cruel. The lines marked 2026 lean on that year's headlines: swap them when they go stale.
 */
export const EULOGIES: NameLine[] = [
  (n) => `${n}. Spain went the whole World Cup and let in one goal. ${n} went one night and let in the Traitors. Faithful to the end.`, // 2026
  (n) => `${n}. Removed from the group chat, permanently, by someone who is still in it. They were Faithful.`,
  (n) => `${n}. Taylor and Travis got Madison Square Garden this year. ${n} gets a moment of silence and a seat by the snacks.`, // 2026
  (n) => `${n}. Their last words were probably "I trust everyone here." Let that be a lesson to the rest of you.`,
  (n) => `${n}. Stranger Things took ten years to finish. The Traitors finished ${n} in one night.`, // 2026
  (n) => `${n}. They asked AI who the Traitors were. It said "great question," and then this happened.`,
  (n) => `${n}. Toy Story 5 made a billion dollars on "you've got a friend in me." ${n} would like a refund.`, // 2026
  (n) => `${n}. Canceled after one season, like every show you ever loved. Faithful, and gone before the good part.`,
  (n) => `${n}. Even Spider-Man had a good year. ${n} had a good evening, right up until this.`, // 2026
  (n) => `${n}. They have a strong theory about who did this. As a ghost, they get to keep it to themselves.`,
  (n) => `${n}. No Shield, no warning, and no free returns. Faithful, trusting, and asleep at exactly the wrong moment.`,
  (n) => `${n}. Somebody at this table hugged them hello tonight and then did this. Enjoy your breakfast.`,
  (n) => `${n}. Their Wrapped for tonight: one night, a lot of trust, top genre betrayal.`,
  (n) => `${n}. Delivered to the afterlife faster than anything you ordered this week. They were Faithful.`,
];

/**
 * The send-offs read at the Round Table before a banished guest shows what they were. Nobody knows
 * yet whether this is a Traitor, so no line may guess. The cue to stand and speak follows each one.
 */
export const SENDOFFS: NameLine[] = [
  (n) => `${n}. The votes are in, and unlike the World Cup final, there is no extra time.`, // 2026
  (n) => `${n}. The group chat took a poll. You are the poll.`,
  (n) => `${n}. Think of this as your exit interview. One sentence, and nobody is writing it down.`,
  (n) => `${n}. Even Messi lost a final this year. You're in good company.`, // 2026
  (n) => `${n}. You've been voted off the island, out of the villa, and away from this table, all at once.`,
  (n) => `${n}. The table picked you with total confidence and almost no evidence. That's the game.`,
  (n) => `${n}. Unlike GTA 6, this could not be delayed.`, // 2026
  (n) => `${n}. You can't appeal, you can't recount, and it's too late to ask AI to write your defense.`,
  (n) => `${n}. Every great show writes somebody out. Tonight the writers are your friends.`,
  (n) => `${n}. You're being traded. Same party, worse seat, and no say in anything from here on.`,
  (n) => `${n}. Somewhere a reality show producer is nodding. This is good television.`,
  (n) => `${n}. The people who voted for you will say it wasn't personal. A few of them are lying, which is the whole game.`,
];

const hash = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};

/**
 * The `k`th reading of a game from a list of name lines. Each game starts somewhere different in
 * the list (by `seed`), and no line comes round again until every other one has been read.
 */
const nth = (list: NameLine[], name: string, seed: string, k: number) => list[(hash(seed) + Math.max(0, k)) % list.length](name);

/** The eulogy for a game's `k`th murder victim, counting from zero. */
export const eulogy = (name: string, seed: string, k: number) => nth(EULOGIES, name, seed, k);
/** The send-off for a game's `k`th banished guest, counting from zero. */
export const sendoff = (name: string, seed: string, k: number) => nth(SENDOFFS, name, seed, k);
