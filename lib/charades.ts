/**
 * Charades Relay titles. Reverse charades: the TV shows the title to everyone except the one
 * guesser, who stands with their back to it while their team acts. Every title here is a household
 * name for this crowd and has an obvious thing to act: a gesture, a creature, a scene.
 * Chosen with Sameer on 2026-11-20, trimmed to 41 on 2026-11-23. Edit freely; keep them actable.
 */
export const CHARADES_TITLES: string[] = [
  // Movies everyone knows
  "Titanic",
  "Jaws",
  "The Lion King",
  "Frozen",
  "Spider-Man",
  "Harry Potter",
  "Jurassic Park",
  "Finding Nemo",
  "Rocky",
  "Ghostbusters",
  "The Matrix",
  "Toy Story",
  "Shrek",
  "Star Wars",
  "Top Gun",
  "Forrest Gump",
  "The Wizard of Oz",
  "King Kong",
  "The Hunger Games",
  "Ratatouille",
  "Indiana Jones",
  "Superman",
  "Black Panther",
  "The Grinch",
  "Cars",
  "Aladdin",
  "Tarzan",
  "The Karate Kid",
  // TV
  "Squid Game",
  "Baywatch",
  "The Bachelor",
  "Wednesday",
  "Bluey",
  "The Traitors",
  // Bollywood
  "Dilwale Dulhania Le Jayenge",
  "Kuch Kuch Hota Hai",
  "3 Idiots",
  "Lagaan",
  "Dhoom",
  "Koi... Mil Gaya",
  "Devdas",
];

export const CHARADES_SECONDS = 90;

/** Read by the host once at the start, and shown on the TV before each team's turn. */
export const CHARADES_RULES: string[] = [
  "Actors don't speak. Sounds, humming, singing without lyrics, and acting are all allowed. Words are not, in any language.",
  "Never say, mouth, or spell any part of the title. No letters in the air, no writing.",
  "Holding up fingers for the number of words is fine. That's the only signal.",
  "The guesser can talk as much as they want. The first time they say the full title, or close enough that the host accepts it, the host taps Got it.",
  "Pass anytime. The title goes to the back of the pile and a new one comes up.",
  "The guesser's back stays to the TV. A peek costs the title.",
  "Everyone not on the team watches in silence. No helping, no groaning the answer.",
  "90 seconds per team. Most titles wins. A tie gets a 30-second tiebreak.",
];

/** The rules as read aloud and shown on the TV, with the turn length the host picked. */
export function charadesRules(seconds: number = CHARADES_SECONDS): string[] {
  return CHARADES_RULES.map((line) => line.replace(/^\d+ seconds per team\./, `${seconds} seconds per team.`));
}
