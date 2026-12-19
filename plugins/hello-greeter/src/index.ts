import { definePlugin } from "@pkm/sdk";

export default definePlugin({
  commands: {
    "greet-twice": async (args, context) => {
      const reply = await context.call("example.greeting", "greet", { name: (args as { name?: string } | undefined)?.name }) as { message: string };
      return { messages: [reply.message, reply.message] };
    },
  },
});
