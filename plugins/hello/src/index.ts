import { definePlugin } from "@pkm/sdk";
import fs from "node:fs";
import path from "node:path";

const greet = (name: unknown) => `Hello, ${typeof name === "string" && name.trim() ? name.trim() : "world"}!`;

/** Counts greetings in this plugin's own data directory to show durable, plugin-owned state. */
function remember(dataDir: string): number {
  const file = path.join(dataDir, "count.json");
  const count = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).count : 0) + 1;
  fs.writeFileSync(file, JSON.stringify({ count }));
  return count;
}

export default definePlugin({
  activate(context) {
    context.log.info("hello activated");
  },
  commands: {
    greet: (args, context) => ({ message: greet(args?.name), count: remember(context.dataDir) }),
  },
  tools: {
    greet: args => ({ content: [{ type: "text", text: greet(args?.name) }] }),
  },
  capabilities: {
    "example.greeting": {
      greet: (params, _context, call) => ({ message: greet(params?.name), caller: call.caller }),
    },
  },
});
