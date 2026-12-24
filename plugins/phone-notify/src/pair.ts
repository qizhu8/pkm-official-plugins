/**
 * Pairing a phone by one scan, with the Bark server as the meeting point. PKM asks the server for a key and puts it in
 * the code: `bark://addServer?address=<server>?device_key=<key>`. The Bark app keeps that address as it is and registers
 * its device token at `<server>/register?device_key=<key>&…`, so the phone ends up under PKM's key. Bark servers accept
 * a key only when they issued it (v2.0.0, api.day.app), so it is claimed first with the placeholder token the app itself
 * uses for a deleted device. A push to a placeholder makes the server mark it invalid; `GET /register/<key>` then answers
 * 200 only once a real phone took the key.
 */
import { addServerLink, isDeviceKey } from "./bark.js";

const PLACEHOLDER = "deleted";
const CANNOT = "this Bark server cannot pair by a code; paste the phone's address instead";

async function ask(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const r = await fetcher(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const text = await r.text();
  try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: null }; }
}

/** Whether a phone registered under `key`. */
export async function paired(server: string, key: string, fetcher: typeof fetch): Promise<boolean> {
  const r = await ask(fetcher, `${server}/register/${key}`);
  return r.status === 200 && r.body?.code === 200;
}

/** A fresh key no phone has yet, and the link that makes the Bark app register under it. */
export async function claimKey(server: string, fetcher: typeof fetch): Promise<{ key: string; link: string }> {
  let claimed;
  try { claimed = await ask(fetcher, `${server}/register?devicetoken=${PLACEHOLDER}&device_type=ios`); }
  catch { throw new Error(`the Bark server ${new URL(server).host} did not answer; check the network and try again`); }
  const key = claimed.body?.data?.key ?? claimed.body?.data?.device_key;
  if (claimed.status !== 200 || !isDeviceKey(key)) throw new Error(CANNOT);
  await ask(fetcher, `${server}/push`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ device_key: key, title: "PKM", body: "PKM" }) });
  if (await paired(server, key, fetcher)) throw new Error(CANNOT);
  return { key, link: addServerLink(`${server}?device_key=${key}`) };
}
