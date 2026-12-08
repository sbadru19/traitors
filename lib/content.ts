import type { Settings } from "./types";

export interface Mission {
  id: string;
  name: string;
  mins: number;
  reward: string;
  how: string;
  /** True when the mission runs on phones rather than in the room. */
  phones?: boolean;
  /** One line for the setup wizard: what the host needs in the room. */
  needs: string;
}

const TEAM_REWARD = "Everyone on the winning team gets a Shield. One player on the runner-up team gets the Dagger.";

/** Every mission the game can run. A game offers the ones in `settings.missions`; the host picks the order; none repeats. */
export const ALL_MISSIONS: Mission[] = [
  {
    id: "trivia",
    name: "Trivia Sprint",
    mins: 5,
    phones: true,
    reward: "The top three scorers each get a Shield. One player from fourth to tenth place gets the Dagger.",
    how: "Ten questions, fifteen seconds each, four answers on your phone. Right and fast scores more.",
    needs: "Nothing but phones. You pick the trivia categories below.",
  },
  {
    id: "flipcup",
    name: "Flip Cup",
    mins: 8,
    reward: TEAM_REWARD,
    how: "Teams race down the table: drink, then flip your cup from the edge until it lands face down. Ghosts referee.",
    needs: "A long table, a plastic cup per player, and something to drink from them.",
  },
  {
    id: "charades",
    name: "Charades Relay",
    mins: 10,
    reward: TEAM_REWARD,
    how: "Three teams take turns. Your guesser stands with their back to the TV while the rest of you act out the title on screen, without words. Most titles wins.",
    needs: "Room to act in front of the TV. The titles are well-known movies and shows, Hollywood and Bollywood.",
  },
  {
    id: "headsup",
    name: "Heads Up",
    mins: 10,
    reward: TEAM_REWARD,
    how: "Three teams take turns. Your guesser stands with their back to the TV while the rest of you describe the word on screen until they say it. No saying the word, no rhymes, no spelling. Most words wins.",
    needs: "Room in front of the TV. The words are everyday things, places, and people.",
  },
  {
    id: "tune",
    name: "Name That Tune",
    mins: 10,
    reward: "The top three scores each get a Shield, and everyone tied for first does too. One more player gets the Dagger.",
    how: "Three names on the TV, one song on the speaker. First of the three to shout it scores. Everyone goes four times. Last cycle counts double.",
    needs: "A speaker and Spotify. The host screen links the playlist and cues each song.",
  },
];

export const missionById = (id: string) => ALL_MISSIONS.find((m) => m.id === id) ?? null;

/** The first game's missions, for a game that never touches the setting. */
export const DEFAULT_MISSIONS = ["trivia", "flipcup", "charades"];

export interface Song {
  title: string;
  artist?: string;
}

/** The house playlist for Name That Tune, in play order. The host plays it from Spotify; the app never plays audio. */
export const TUNE_PLAYLIST_URL = "https://open.spotify.com/playlist/70MuP5OdwvdBMWF2cFk3fb";

/** Name That Tune's songs, in play order: easy in the first cycle, hard by the last. Matches the house playlist. */
export const SONGS: Song[] = [
  { title: "Mr. Brightside", artist: "The Killers" },
  { title: "Kal Ho Naa Ho (title track)" },
  { title: "Crazy in Love", artist: "Beyoncé" },
  { title: "Kuch Kuch Hota Hai (title track)" },
  { title: "Uptown Funk", artist: "Mark Ronson and Bruno Mars" },
  { title: "Desi Girl (Dostana)" },
  { title: "Hey Ya!", artist: "OutKast" },
  { title: "Chaiyya Chaiyya (Dil Se)" },
  { title: "Hips Don't Lie", artist: "Shakira" },
  { title: "Bole Chudiyan (Kabhi Khushi Kabhie Gham)" },
  { title: "Yeah!", artist: "Usher" },
  { title: "Kajra Re (Bunty Aur Babli)" },
  { title: "Shake It Off", artist: "Taylor Swift" },
  { title: "Tum Hi Ho (Aashiqui 2)" },
  { title: "Umbrella", artist: "Rihanna" },
  { title: "Badtameez Dil (Yeh Jawaani Hai Deewani)" },
  { title: "Seven Nation Army", artist: "The White Stripes" },
  { title: "Pehla Nasha (Jo Jeeta Wohi Sikandar)" },
  { title: "Toxic", artist: "Britney Spears" },
  { title: "Naatu Naatu (RRR)" },
  { title: "Mundian To Bach Ke", artist: "Panjabi MC" },
  { title: "Chammak Challo (Ra.One)" },
  { title: "Blinding Lights", artist: "The Weeknd" },
  { title: "Tunak Tunak Tun", artist: "Daler Mehndi" },
];

/** The playlist this game plays from: the host's own, or the house one. */
export const playlistFor = (settings: Pick<Settings, "playlistUrl">) => settings.playlistUrl || TUNE_PLAYLIST_URL;

/**
 * The host's cue for a song by its index: "Song 1: Mr. Brightside, The Killers". On the host's own
 * playlist, and past the end of the house list, the host picks.
 */
export function songCue(i: number, settings?: Pick<Settings, "playlistUrl">): string {
  const song = settings?.playlistUrl ? undefined : SONGS[i];
  return `Song ${i + 1}: ${song ? (song.artist ? `${song.title}, ${song.artist}` : song.title) : "your pick"}`;
}

/** Charades Relay: food-themed films and shows. The acting player reads them off the host's phone. */
export const CHARADES_TITLES = [
  "Ratatouille",
  "Chocolat",
  "Julie & Julia",
  "Cloudy with a Chance of Meatballs",
  "Charlie and the Chocolate Factory",
  "The Great British Bake Off",
  "Chef",
  "Waitress",
  "No Reservations",
  "Fried Green Tomatoes",
  "Eat Pray Love",
  "The Bear",
  "Top Chef",
  "Hell's Kitchen",
  "Good Burger",
  "Mystic Pizza",
  "Harold & Kumar Go to White Castle",
  "James and the Giant Peach",
  "Chicken Run",
  "The Hundred-Foot Journey",
  "Nailed It!",
  "Soul Food",
  "Big Night",
  "Like Water for Chocolate",
];

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];

/** The breakfast reveal the host taps next, as the host's bar and script cue name it: "the second murder". */
export function nextMurderLabel(revealed: number, total: number) {
  return total === 1 ? "the murder" : `the ${ORDINALS[revealed] ?? "next"} murder`;
}

export const LINES = {
  welcome: () => "Welcome to the castle. Look at your phone, and trust no one.",
  murder: (n: string, plural: boolean) => `Good morning. Last night, while the house slept, the Traitors met in secret. ${n} will not be joining us for breakfast. ${plural ? "They were" : "They were"} Faithful.`,
  saved: () => "Nobody was murdered. A Shield held.",
  recruit: () => "Nobody was murdered last night. The Traitors had other plans. A sealed letter is on its way to one of you.",
  quiet: () => "Somehow, everyone survived the night.",
  banish: (n: string) => `${n}, the Round Table has spoken. Before you leave, tell us who you really are.`,
  wasTraitor: (n: string) => `${n} was a Traitor. The Faithful have caught one.`,
  wasFaithful: (n: string) => `${n} was Faithful. The Faithful have banished one of their own.`,
  night: () => "Night falls. Everyone, look at your phone. Faithful, name who you suspect. Traitors, choose your victim.",
  fire: () => "The fire is lit. If you believe every Traitor is gone, vote to end the game. If you have the slightest doubt, vote to banish again.",
  sticker: (n: string) => `Murdered in plain sight: ${n}.`,
  winF: () => "The Faithful have won. Every Traitor has been found.",
  winT: (n: string) => `The Traitors have won. ${n} fooled you all.`,
};

/** The TV's welcome briefing, shown between the role reveal and round 1. */
export const welcomeTitle = (title: string) => `Welcome to ${title}`;
export const WELCOME_FIRE = "Everyone left votes: end the game, or banish one more. When most vote to end, every card turns, and the side still standing wins.";

export const DEFAULT_TITLE = "Traitors";
/** A name typed at the door: a first name, with room for a last initial. It has to fit a tile on the TV. */
export const SIGNUP_NAME_MAX = 16;
/** The round-2 and round-3 side missions a game plays unless the host changes them. */
export const DEFAULT_SIDE_MISSIONS = ["sticker", "toast"];

export const DEFAULT_SETTINGS: Settings = {
  traitors: 3, murders: 2, endgameAt: 6, recruitment: false, discussion: 10, banishments: 2, rounds: 3,
  missions: DEFAULT_MISSIONS, sideMissions: DEFAULT_SIDE_MISSIONS, watcher: "", triviaCategories: [], title: DEFAULT_TITLE, playlistUrl: "", selfJoin: false,
};

/** A sensible Traitor count for a room: about one in five, at least one, always fewer than half. */
export const suggestTraitors = (players: number) => Math.max(1, Math.min(Math.floor((players - 1) / 2), Math.round(players / 5)));

/**
 * The rules that suit a room of this size, for a host who learns the headcount only once everyone
 * has signed up. A small room loses one player at each table and each night so three rounds still
 * leave a game; a big one loses two. The Fire of Truth waits for a smaller table in a smaller room.
 */
export function suggestRules(players: number): Pick<Settings, "traitors" | "murders" | "banishments" | "endgameAt"> {
  const pace = players <= 12 ? 1 : 2;
  const endgameAt = players <= 8 ? 3 : players <= 12 ? 4 : players <= 17 ? 5 : 6;
  return { traitors: suggestTraitors(players), murders: pace, banishments: pace, endgameAt };
}

/**
 * Murder in Plain Sight: one side mission a round, each handed to one alive Traitor when that
 * round's breakfast opens. The texts name the watcher: whoever the host asked to keep an eye out,
 * or the host when nobody was named.
 */
export interface SideMission {
  id: string;
  /** The round whose breakfast opens it. It runs, in secret, until that round's Round Table opens voting. */
  round: number;
  name: string;
  /** The assigned Traitor's card. The host sees it word for word. */
  traitorText: string;
  /** The other alive Traitors' card: who has it, what they are doing, and to stay out of it. */
  forOthers: (name: string) => string;
  /** What the host does at the Round Table, before discussion. */
  hostText: string;
  /** Read with the Round Table opener: the room hears about the mission for the first time here. */
  tableLine: string;
}

export interface SideMissionDef {
  id: string;
  name: string;
  /** One line for the setup wizard: what the Traitor has to pull off. */
  blurb: string;
  /** What the host sets up in the room beforehand, if anything. */
  prep: string | null;
  /** True when someone has to be watching the room for it to work. */
  needsWatcher: boolean;
  build: (round: number, watcher: string) => SideMission;
}

const SECRET = "Murder in plain sight. This is yours alone. Nobody else in the room knows this is happening, and it stays that way.";
const OTHERS = (name: string) => `This is ${name}'s alone.`;
const NOTHING = "Act like you know nothing, because as far as the room knows, nothing is happening.";
const FOUND_ONE = "Found one: Somebody at this table was murdered in plain sight tonight. [Name], it was you. You're out. Sit down as a ghost, and think about every person you talked to in the last hour, because one of those conversations was the murder.";
const FOUND_NONE = "Found none: Nothing. The Traitor never found the nerve, or never found the moment. Somebody in this room spent the last hour trying to get close to you.";

/** The watcher's name in a sentence about watching, or "the host" when nobody was named. */
const who = (watcher: string) => watcher.trim() || "the host";
const Who = (watcher: string) => {
  const w = who(watcher);
  return w === "the host" ? "The host" : w;
};
/** "Sam tells the host when it's done." becomes nothing when the host is the watcher. */
const tells = (watcher: string) => (watcher.trim() ? ` ${watcher.trim()} tells the host when it's done.` : "");
/** The host's card: who knows the victim. */
const knows = (watcher: string, what: string) => (watcher.trim() ? `${watcher.trim()} knows ${what}.` : `You saw ${what}.`);
/** The table line's "Sam was watching" clause. */
const watching = (watcher: string) => (watcher.trim() ? `${watcher.trim()} was watching, and it's done.` : "I was watching, and it's done.");

export const SIDE_MISSION_DEFS: SideMissionDef[] = [
  {
    id: "sticker",
    name: "The sticker",
    blurb: "The Traitor gets a sticker onto one Faithful's glass without being seen. The host checks every glass at the Round Table.",
    prep: "Leave a sheet of small stickers near the drinks before round 2, and don't mention it.",
    needsWatcher: false,
    build: (round) => ({
      id: "sticker",
      round,
      name: "The sticker",
      traitorText: `${SECRET} There's a sheet of stickers near the drinks. Take one. Before the Round Table opens, put it on one Faithful's glass, one only, without anyone seeing you do it. When the host checks every glass at the table, whoever has your sticker is out, and the room finds out this was a thing. If someone sees you put it on, say nothing and leave it. If they call it out, you lose the murder. Don't get caught.`,
      forOthers: (name) =>
        `${name} has a secret mission this round: murder in plain sight. ${name} is trying to get a sticker onto one Faithful's glass before the Round Table, without being seen. ${OTHERS(name)} Don't help, don't cover, don't watch ${name} work. ${NOTHING}`,
      hostText: "Nobody has heard about this yet. Read the table line, then walk the room and look at every glass. If you find a sticker, choose the victim below.",
      tableLine:
        "Before we start, something you didn't know. Since breakfast, one Traitor has been on a secret mission. They had a sticker, and their job was to get it onto a Faithful's glass without anyone noticing. So: glasses, please. Hold them up. All of them. (Found one: There it is. Somebody at this table reached past you, smiled, and took you out with a piece of stationery, and not one of you saw it. You're out. Sit down as a ghost, and think very hard about who was standing near you tonight. Found none: Nothing. Either the Traitor lost their nerve, or they never got close enough. Remember that. Somebody in this room spent the last hour trying to get near your glass.)",
    }),
  },
  {
    id: "toast",
    name: "The toast",
    blurb: "The Traitor clinks glasses with one Faithful and says \"to the Faithful\" out loud, where the watcher can hear it.",
    prep: null,
    needsWatcher: true,
    build: (round, watcher) => ({
      id: "toast",
      round,
      name: "The toast",
      traitorText: `${SECRET} Before the Round Table opens, clink glasses with one Faithful and say the words "to the Faithful" out loud. Make sure ${who(watcher)} hears it.${tells(watcher)} If they clink back, they're out, and the room finds out at the table. Make it casual. A toast nobody remembers is a toast that worked.`,
      forOthers: (name) =>
        `${name} has a secret mission this round: murder in plain sight. ${name} is trying to toast one Faithful with the words "to the Faithful" before the Round Table. ${OTHERS(name)} Don't help, don't set it up, don't react when you hear it. ${NOTHING}`,
      hostText: `Nobody has heard about this yet. ${knows(watcher, "who was toasted")} Read the table line, then choose that person below. Never say what the mission was: the room would work out who made the toast.`,
      tableLine: `Before we start, another one you didn't know about. Since breakfast, one Traitor has had another secret mission. I'm not telling you what it was, because the second I do, you'll know exactly who did it, and that's not how this works. What I will tell you: ${watching(watcher)} (${FOUND_ONE} ${FOUND_NONE})`,
    }),
  },
  {
    id: "highfive",
    name: "The high five",
    blurb: "The Traitor earns a high five from one Faithful without asking for it, where the watcher can see it.",
    prep: null,
    needsWatcher: true,
    build: (round, watcher) => ({
      id: "highfive",
      round,
      name: "The high five",
      traitorText: `${SECRET} Before the Round Table is called, get one Faithful to high-five you. You can't ask for it outright, so earn it: a win, a good joke, a "nice one." ${Who(watcher)} has to see it land.${tells(watcher)} Whoever slaps your hand is out, and the room finds out at the table.`,
      forOthers: (name) =>
        `${name} has a secret mission this round: murder in plain sight. ${name} is trying to get a high five from one Faithful before the Round Table. ${OTHERS(name)} Don't set one up, don't high-five anyone yourself, don't react when it lands. ${NOTHING}`,
      hostText: `Nobody has heard about this yet. ${knows(watcher, "who high-fived the Traitor")} Read the table line, then choose that person below. Never say what the mission was: the room would work out who got the high five.`,
      tableLine: `Before we start, something you didn't know. Since breakfast, one Traitor has been on a secret mission, and I'm not telling you what it was, because the second I do, you'll know exactly who did it. What I will tell you: ${watching(watcher)} (Found one: Somebody at this table was murdered in plain sight tonight. [Name], it was you. You're out. Sit down as a ghost, and think about who you were standing next to in the last hour. ${FOUND_NONE})`,
    }),
  },
  {
    id: "errand",
    name: "The errand",
    blurb: "The Traitor gets one Faithful to leave the room with them, alone, for thirty seconds. The watcher keeps an eye on the door.",
    prep: null,
    needsWatcher: true,
    build: (round, watcher) => ({
      id: "errand",
      round,
      name: "The errand",
      traitorText: `${SECRET} Before the Round Table opens, get one Faithful to leave the room with you, just the two of you, for at least thirty seconds. "Help me grab the dessert." "Come see something in the garage." Anything. ${Who(watcher)} is watching the door.${tells(watcher)} Whoever walks out with you is out, and the room finds out at the table.`,
      forOthers: (name) =>
        `${name} has a secret mission this round: murder in plain sight. ${name} is trying to get one Faithful to leave the room with them before the Round Table. ${OTHERS(name)} Don't go with them, don't send anyone, don't watch the door. ${NOTHING}`,
      hostText: `Nobody has heard about this yet. ${knows(watcher, "who left the room with the Traitor")} Read the table line, then choose that person below. Never say what the mission was.`,
      tableLine: `Before we start, another one you didn't know about. Since breakfast, one Traitor has had another secret mission, and again, I'm not telling you what it was. ${watching(watcher)} (Found one: Somebody at this table was murdered in plain sight tonight. [Name], it was you. You're out. Sit down as a ghost, and think hard about the last hour. ${FOUND_NONE})`,
    }),
  },
];

export const sideMissionDef = (id: string) => SIDE_MISSION_DEFS.find((d) => d.id === id) ?? null;
