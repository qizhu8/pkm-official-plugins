#!/usr/bin/env node
// In place of the eye for Windows (../../eye): says what it is told in `$PKM_TEST_EYE.log`, and "clicks" when `$PKM_TEST_EYE.click` appears.
import fs from "node:fs";
const at = process.env.PKM_TEST_EYE, note = line => fs.appendFileSync(`${at}.log`, `${line}\n`);
note(`open ${JSON.stringify(process.argv.slice(2))}`);
setInterval(() => { if (fs.existsSync(`${at}.click`)) { fs.rmSync(`${at}.click`); process.stdout.write("control\n"); } }, 30);
process.stdin.setEncoding("utf8").on("data", d => note(d.trim())).on("end", () => { note("end"); process.exit(0); });
