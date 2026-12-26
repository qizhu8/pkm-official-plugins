// A stand-in for OneDrive, the user's Power Automate flow and the phone: every new file in `Requests` becomes one card in
// `chat` (as the flow's trigger, a file is seen once, whatever happens to it later); a tap writes the output of "Post
// adaptive card and wait for a response" to `Answers`, once per card.
import fs from "node:fs";
import path from "node:path";

export const YU = { objectId: "22222222-2222-2222-2222-222222222222", tenantId: "11111111-1111-1111-1111-111111111111", email: "Yu.Wang8@contoso.com", userPrincipalName: "yuwang8@contoso.com", displayName: "Yu Wang" };
export const OTHER = { ...YU, objectId: "33333333-3333-3333-3333-333333333333", email: "yuwang9@contoso.com", userPrincipalName: "yuwang9@contoso.com" };

/** The chat of two, Yu and the Flow bot, in the form Microsoft documents; what a real flow gives is not proven yet. */
export const CHAT = `19:${YU.objectId}_f1b94dcf-0aa3-4989-bcdf-ef4a5ed00f86@unq.gbl.spaces`;
export const LINK = `https://teams.microsoft.com/l/message/${encodeURIComponent(CHAT)}/1735200000000?context=%7B%22contextType%22%3A%22chat%22%7D`;

export function fakeFlow(folder) {
  const seen = new Set(), chat = [];
  let run = 0;
  const all = (node, out = []) => { if (Array.isArray(node)) node.forEach(n => all(n, out)); else if (node && typeof node === "object") { if (node.type === "Action.Submit") out.push(node); Object.values(node).forEach(n => all(n, out)); } return out; };
  const flow = { chat, folder, link: LINK, files: name => fs.readdirSync(path.join(folder, name)),
    /** OneDrive's trigger looks for new files. */
    poll() {
      const dir = path.join(folder, "Requests");
      for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) if (!seen.has(name)) { seen.add(name); chat.push({ name, card: JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")), waits: true }); }
      return flow;
    },
    write(text, name = `0858${++run}CU12.json`) { fs.writeFileSync(path.join(folder, "Answers", name), text); return name; },
    output: (data, who = YU) => JSON.stringify({ responseTime: "2026-12-26T10:00:00.000Z", responder: who, submitActionId: "Allow once", messageId: "1735200000000", messageLink: flow.link, data }),
    /** The user taps `button` on a card. */
    tap(card, button, { text, who } = {}) {
      if (!card.waits) return;
      const action = all(card.card).find(a => a.title === button);
      if (!action) throw new Error(`no button ${button}`);
      card.waits = false;
      return flow.write(flow.output({ ...action.data, ...(text ? { pkmText: text } : {}) }, who));
    },
    words: card => JSON.stringify(card.card),
  };
  return flow;
}
