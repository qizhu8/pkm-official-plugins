export default {
  capabilities: {
    "pkm.app-user": {
      app: ({ method, params }, ctx) => ctx.call("pkm.realbrowser.app", method, params ?? {}, { deadlineMs: 60_000 }),
      control: ({ method, params }, ctx) => ctx.call("pkm.realbrowser.control", method, params ?? {}, { deadlineMs: 20_000 }),
      user: ({ method, params }, ctx) => ctx.call("pkm.realbrowser", method, params ?? {}, { deadlineMs: 60_000 }),
    },
  },
};
