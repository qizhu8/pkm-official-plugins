import { copilot } from "./bench/model.mjs";
const c = await copilot(); console.log("ok", Object.keys(c)); await (c.dispose ?? c.close ?? (() => {}))(); process.exit(0);
