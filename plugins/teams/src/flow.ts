/**
 * The Power Automate flow, as a package the user (or Desktop Control for them) imports: a new file in `Requests` → post it
 * as a card in the user's chat with the Flow bot and wait → write what came back to `Answers`. Standard connectors only
 * (OneDrive for Business, Microsoft Teams).
 *
 * The form is the one Power Automate itself exports (Export › Package): names and parameters were taken from exported
 * flows. The one value PKM cannot know is the trigger's folder: Power Automate names it by an id of the user's drive, so it
 * is chosen after the import, and until then the flow has a folder that does not exist.
 */
import { createHash } from "node:crypto";
import { ANSWERS, REQUESTS } from "./folder-helper.js";

type Json = Record<string, any>;
export const FLOW_NAME = "PKM cards";
/** How long a card waits; the platform ends a run after 30 days. */
export const CARD_DAYS = 7;
export const UPDATE_MESSAGE = "Sent to PKM. If this was already answered or has changed, nothing happens.";
export const CARD_EXPRESSION = "base64ToString(triggerBody()?['$content'])", ANSWER_EXPRESSION = "string(body('Ask'))", NAME_EXPRESSION = "concat(workflow()?['run']?['name'], '.json')";
export const CHOOSE = "choose-the-Requests-folder";

const ONEDRIVE = "shared_onedriveforbusiness", TEAMS = "shared_teams", api = (name: string) => `/providers/Microsoft.PowerApps/apis/${name}`;
const call = (name: string, operationId: string, parameters: Json) => ({ host: { apiId: api(name), connectionName: name, operationId }, parameters, authentication: "@parameters('$authentication')" });

export function definition(cloudFolder: string, email: string): Json {
  return {
    $schema: "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#", contentVersion: "1.0.0.0",
    parameters: { $connections: { defaultValue: {}, type: "Object" }, $authentication: { defaultValue: {}, type: "SecureObject" } },
    triggers: { When_a_file_is_created: { recurrence: { interval: 1, frequency: "Minute" }, type: "OpenApiConnection",
      // Not inferred: the file then always comes as `$content`, whatever its ending means to the connector.
      inputs: call(ONEDRIVE, "OnNewFileV2", { folderId: CHOOSE, includeSubfolders: false, inferContentType: false }) } },
    actions: {
      Ask: { runAfter: {}, limit: { timeout: `P${CARD_DAYS}D` }, type: "OpenApiConnectionWebhook", inputs: call(TEAMS, "PostCardAndWaitForResponse", { poster: "Flow bot", location: "Chat with Flow bot",
        "body/body/messageBody": `@${CARD_EXPRESSION}`, "body/body/updateMessage": UPDATE_MESSAGE, "body/body/recipient/to": email }) },
      Answer: { runAfter: { Ask: ["Succeeded"] }, type: "OpenApiConnection", inputs: call(ONEDRIVE, "CreateFile", { folderPath: `${cloudFolder}/${ANSWERS}`, name: `@${NAME_EXPRESSION}`, body: `@${ANSWER_EXPRESSION}` }) },
      // Nobody answered: not an error. Power Automate turns off a flow that only fails.
      Not_answered: { runAfter: { Ask: ["TimedOut"] }, type: "Terminate", inputs: { runStatus: "Succeeded" } },
    },
    outputs: {},
  };
}

/** The same input gives the same ids, so a second import can be recognized as the same flow. */
const guid = (text: string) => { const h = createHash("sha256").update(`pkm.teams ${text}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export function packageFiles(cloudFolder: string, email: string, now: Date): Record<string, string> {
  const flow = guid(`flow ${cloudFolder} ${email}`), apis: Json = {}, connections: Json = {}, resources: Json = {};
  const names: Array<[string, string]> = [[ONEDRIVE, "OneDrive for Business"], [TEAMS, "Microsoft Teams"]];
  for (const [name, displayName] of names) {
    apis[name] = guid(`api ${name}`); connections[name] = guid(`connection ${name}`);
    resources[apis[name]] = { id: api(name), name, type: "Microsoft.PowerApps/apis", suggestedCreationType: "Existing", details: { displayName }, configurableBy: "System", hierarchy: "Child", dependsOn: [] };
    resources[connections[name]] = { type: "Microsoft.PowerApps/apis/connections", suggestedCreationType: "Existing", creationType: "Existing", details: { displayName: email }, configurableBy: "User", hierarchy: "Child", dependsOn: [apis[name]] };
  }
  const manifest = { schema: "1.0", details: { displayName: FLOW_NAME, description: "", createdTime: now.toISOString(), packageTelemetryId: guid(`package ${now.getTime()}`), creator: "N/A", sourceEnvironment: "" },
    resources: { [flow]: { type: "Microsoft.Flow/flows", suggestedCreationType: "New", creationType: "Existing, New, Update", details: { displayName: FLOW_NAME }, configurableBy: "User", hierarchy: "Root",
      dependsOn: names.flatMap(([n]) => [apis[n], connections[n]]) }, ...resources } };
  const dir = `Microsoft.Flow/flows/${flow}`, name = guid(`name ${flow}`);
  const body = { name, id: `/providers/Microsoft.Flow/flows/${name}`, type: "Microsoft.Flow/flows", properties: { apiId: api("shared_logicflows"), displayName: FLOW_NAME, definition: definition(cloudFolder, email),
    connectionReferences: Object.fromEntries(names.map(([n]) => [n, { connectionName: n, source: "Embedded", id: api(n), tier: "NotSpecified" }])), flowFailureAlertSubscribed: false, isManaged: false } };
  return Object.fromEntries(Object.entries({ "manifest.json": manifest, "Microsoft.Flow/flows/manifest.json": { packageSchemaVersion: "1.0", flowAssets: { assetPaths: [flow] } },
    [`${dir}/definition.json`]: body, [`${dir}/apisMap.json`]: apis, [`${dir}/connectionsMap.json`]: connections }).map(([k, v]) => [k, JSON.stringify(v)]));
}

export const flowPackage = (cloudFolder: string, email: string, now = new Date()) => zip(packageFiles(cloudFolder, email, now));
export { REQUESTS };

// ---- zip (stored, no compression) ------------------------------------------------------------------------------------

function crc32(data: Buffer): number {
  let c = ~0;
  for (const byte of data) { c ^= byte; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); }
  return ~c >>> 0;
}
export function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text), same = Buffer.alloc(26);
    // version 2.0, UTF-8 names, stored, 1 January 1980
    same.writeUInt16LE(20, 0); same.writeUInt16LE(0x800, 2); same.writeUInt16LE(0x21, 8);
    same.writeUInt32LE(crc32(data), 10); same.writeUInt32LE(data.length, 14); same.writeUInt32LE(data.length, 18); same.writeUInt16LE(n.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), same, n, data]), rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), same, rest, n]));
    parts.push(local);
    offset += local.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(parts.length, 8); end.writeUInt16LE(parts.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}
