import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { privatePaths } from "./private-paths.mjs";

test("a path with somebody's name is found in text, in a program and in a package; examples and addresses are not", () => {
  const wide = t => Buffer.concat([Buffer.from([7]), Buffer.from(t, "utf16le")]);
  for (const [bytes, path] of [[Buffer.from("x\0/home/anna/.cargo/registry"), "/home/anna"], [Buffer.from('"C:\\\\Users\\\\anna\\\\x"'), "C:\\\\Users\\\\anna"], [wide("C:\\Users\\Anna.B\\x"), "C:\\Users\\Anna.B"], [gzipSync(Buffer.from("a /Users/anna/x")), "/Users/anna"]]) assert.deepEqual(privatePaths(bytes), [path]);
  for (const t of ["/home/", "C:\\Users\\Public\\x", "/home/me/x.wav", "https://api.example/Users/anna", "/cargo/registry/src", "~/.cargo", "/home/${name}"]) assert.deepEqual(privatePaths(Buffer.from(t)), [], t);
});
