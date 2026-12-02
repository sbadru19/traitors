import { CHARADES_SECONDS } from "./charades";

/**
 * Heads Up words, for game pack 2. The relay is the Charades Relay's: one word on the TV, the
 * team's guesser facing away, the rest of the team talking. Phones never see a word.
 */
export const HEADSUP_WORDS: string[] = [
  "Turkey", "Black Friday", "Leftovers", "Pumpkin spice", "Elf on the Shelf", "Potluck", "Group chat", "Selfie",
  "Airport security", "Jet lag", "Minivan", "Diaper", "Toddler", "Bedtime", "Snooze button", "Thermostat",
  "Air fryer", "Roomba", "Costco", "Whataburger", "Buc-ee's", "H-E-B", "Six Flags", "Dallas Cowboys",
  "Super Bowl", "Fantasy football", "Pickleball", "Cricket", "IPL", "Bollywood", "Shah Rukh Khan", "Biryani",
  "Chai", "Samosa", "Mango", "Mehndi", "Wedding", "Honeymoon", "Mortgage", "Dentist",
  "Parking ticket", "Road trip", "Passport", "Uber", "WhatsApp", "Netflix", "Instagram", "TikTok",
  "iPhone", "Password", "WiFi", "Bluetooth", "Alexa", "ChatGPT", "Zoom call", "Mute button",
  "Karaoke", "Yoga", "Taylor Swift", "Taco Tuesday",
];

/** Read by the host once at the start, and shown on the TV before each team's turn. */
export const HEADSUP_RULES: string[] = [
  "The guesser's back stays to the TV. Everyone else on the team faces it and talks.",
  "Describe the word any way you like, except: never say the word or any part of it. No \"rhymes with\". No \"starts with\". No spelling. No pointing at the actual thing.",
  "The guesser can guess as much as they want. The first time they say the word, or close enough that the host accepts it, the host taps Got it.",
  "Pass anytime. The word goes to the back of the pile and a new one comes up.",
  "A peek at the TV costs the word.",
  "Everyone not on the team watches in silence. No helping, no groaning the answer.",
  "90 seconds per team. Most words wins. A tie gets a 30-second tiebreak.",
];

/** The rules as read aloud and shown on the TV, with the turn length the host picked. */
export function headsUpRules(seconds: number = CHARADES_SECONDS): string[] {
  return HEADSUP_RULES.map((line) => line.replace(/^\d+ seconds per team\./, `${seconds} seconds per team.`));
}
