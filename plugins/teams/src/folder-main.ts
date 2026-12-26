import fs from "node:fs";
import { work } from "./folder-helper.js";

try { process.stdout.write(JSON.stringify(work(JSON.parse(fs.readFileSync(0, "utf8"))))); }
catch (error) {
  // The code only: a message could name files.
  process.stdout.write(JSON.stringify({ failed: String((error as NodeJS.ErrnoException).code ?? (error as Error).message).slice(0, 200) }));
}
