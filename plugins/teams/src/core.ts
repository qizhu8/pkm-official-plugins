/**
 * The parts of pkm.teams that do not depend on how a card reaches Teams:
 * - `requests.ts`: which of PKM's requests are sent, what of them, and which answers are possible away from the computer;
 * - `answers.ts`: one card per request and version, an answer applied once, cards of ended requests closed;
 * - `card.ts`: the Adaptive Card (the only file that knows Teams).
 */
export * from "./requests.js";
export * from "./answers.js";
export * from "./card.js";
