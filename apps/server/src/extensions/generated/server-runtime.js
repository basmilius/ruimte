// @bun
// Generated from apps/server/src/extensions/server-runtime.ts by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.
// apps/server/src/extensions/server-runtime.ts
import { Console } from "console";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";

// apps/server/src/extensions/server-api.ts
import { AsyncLocalStorage } from "async_hooks";

// packages/contracts/src/base64.ts
var CHUNK = 32768;
function base64Of(bytes) {
  const { toBase64 } = bytes;
  if (typeof toBase64 === "function") {
    return toBase64.call(bytes);
  }
  let binary = "";
  for (let at = 0;at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}
function bytesOfBase64(base64) {
  const { fromBase64 } = Uint8Array;
  if (typeof fromBase64 === "function") {
    return fromBase64.call(Uint8Array, base64);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0;i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// packages/contracts/src/extension-project-calls.ts
var EXTENSION_PROJECT_CALLS = {
  "files.readText": "files.read",
  "files.readBytes": "files.read",
  "files.write": "files.write",
  "files.writeBytes": "files.write",
  "files.list": "files.read",
  "files.find": "files.read",
  "files.search": "files.read",
  "files.createFolder": "files.write",
  "files.rename": "files.write",
  "files.remove": "files.write",
  "files.watch": "files.read",
  "git.status": "git.read",
  "git.repositories": "git.read",
  "git.diff": "git.read",
  "git.log": "git.read",
  "git.refs": "git.read",
  "git.tags": "git.read",
  "git.blob": "git.read",
  "git.compare": "git.read",
  "git.stage": "git.write",
  "git.unstage": "git.write",
  "git.commit": "git.write",
  "git.createBranch": "git.write",
  "git.fetch": "git.write",
  "worktrees.list": "worktrees.read",
  "worktrees.diff": "worktrees.read",
  "worktrees.create": "worktrees.write",
  "canvas.nodes": "context.read",
  "canvas.texts": "context.read",
  "canvas.ownNodes": null,
  "canvas.createNote": "canvas.write",
  "canvas.createFile": "canvas.write",
  "canvas.createBrowser": "canvas.write",
  "canvas.createNode": "canvas.write",
  "canvas.update": "canvas.write",
  "canvas.writeNote": "canvas.write",
  "canvas.arrange": "canvas.write",
  "canvas.group": "canvas.write",
  "canvas.link": "canvas.write",
  "canvas.unlink": "canvas.write",
  "canvas.createText": "canvas.write",
  "canvas.updateText": "canvas.write",
  "canvas.duplicate": "canvas.write",
  "canvas.moveToView": "canvas.write",
  "views.list": "context.read",
  "views.create": "views.write",
  "views.rename": "views.write",
  "views.duplicate": "views.write",
  "views.setIcon": "views.write",
  "drawings.read": "context.read",
  "drawings.edit": "canvas.write",
  "diagrams.read": "context.read",
  "diagrams.write": "canvas.write",
  "chats.list": "chats.read",
  "chats.read": "chats.read",
  "chats.send": "chats.send",
  "chats.inspect": "chats.read",
  "chats.search": "chats.read",
  "chats.turnDiff": "chats.read",
  "chats.stop": "chats.control",
  "chats.unqueue": "chats.control",
  "chats.configure": "chats.control",
  "chats.compact": "chats.control",
  "chats.fork": "chats.control",
  "chats.summarize": "chats.control",
  "plans.list": "chats.read",
  "plans.read": "chats.read",
  "agents.list": "agents.status",
  "agents.run": "agents.run",
  "agents.start": "agents.start",
  "launches.list": "launches.read",
  "launches.read": "launches.read",
  "launches.start": "launches.run",
  "launches.restart": "launches.run",
  "launches.stop": "launches.run",
  "launches.create": "launches.write",
  "launches.edit": "launches.write",
  "routines.list": "routines.read",
  "routines.run": "routines.run",
  "routines.pause": "routines.run",
  "routines.resume": "routines.run",
  "routines.create": "routines.write",
  "routines.edit": "routines.write",
  "artifacts.list": "artifacts.read",
  "artifacts.read": "artifacts.read",
  "artifacts.publish": "artifacts.write",
  "terminals.read": "terminals.read",
  "terminals.open": "terminals.control",
  "terminals.write": "terminals.control",
  "terminals.stop": "terminals.control",
  "terminals.close": "terminals.control",
  "processes.list": "processes.read",
  "processes.alerts": "processes.read",
  "usage.summary": "usage.read",
  "usage.limits": "usage.read",
  "providers.list": null,
  "browser.inspect": "browser.read",
  "browser.navigate": "browser.control",
  "browser.back": "browser.control",
  "browser.forward": "browser.control",
  "browser.reload": "browser.control",
  "browser.stop": "browser.control",
  "browser.screenshot": "browser.read",
  "devices.list": "devices.read",
  "devices.inspect": "devices.read",
  "devices.screenshot": "devices.read",
  "devices.record": "devices.read",
  "devices.start": "devices.control",
  "devices.tap": "devices.control",
  "devices.swipe": "devices.control",
  "devices.button": "devices.control",
  "devices.type": "devices.control",
  "devices.set": "devices.control",
  "devices.open": "devices.control",
  "devices.permission": "devices.control",
  "devices.push": "devices.control",
  "devices.biometric": "devices.control",
  "devices.setClipboard": "devices.control",
  "devices.install": "devices.control",
  "devices.media": "devices.control",
  "devices.launch": "devices.control",
  "devices.terminate": "devices.control",
  "database.connections": "database.read",
  "database.tables": "database.read",
  "database.describe": "database.read",
  "database.query": "database.read",
  "language.diagnostics": "language.read",
  "language.problems": "language.read",
  "language.hover": "language.read",
  "language.definition": "language.read",
  "language.references": "language.read",
  "language.symbols": "language.read",
  "context.read": "context.read"
};
var EXTENSION_PROJECT_CALL_NAMES = Object.keys(EXTENSION_PROJECT_CALLS);
var EXTENSION_SERVER_PROJECT_CALLS = {
  "agents.stream": "agents.run",
  "notifications.send": "notifications.send",
  "problems.report": "problemSources.provide",
  "problems.clear": "problemSources.provide"
};
function extensionProjectAreas(names = EXTENSION_PROJECT_CALL_NAMES) {
  const areas = new Map;
  for (const name of names) {
    const [area, call] = name.split(".");
    areas.set(area, [...areas.get(area) ?? [], call]);
  }
  return areas;
}
var EXTENSION_PROJECT_EVENTS = {
  "node.added": { client: null, server: "context.read" },
  "node.changed": { client: null, server: "context.read" },
  "node.removed": { client: null, server: "context.read" },
  "view.added": { client: null, server: "context.read" },
  "view.changed": { client: null, server: "context.read" },
  "view.removed": { client: null, server: "context.read" },
  "agent.status": { client: "agents.status", server: "agents.status" },
  "terminal.exited": { client: "terminals.control", server: "terminals.control" },
  "chat.turnFinished": { client: "chats.read", server: "chats.read" },
  "chat.event": { client: "chats.read", server: "chats.read" },
  "launch.status": { client: "launches.read", server: "launches.read" },
  "routine.finished": { client: "routines.read", server: "routines.read" },
  "artifact.published": { client: "artifacts.read", server: "artifacts.read" },
  "git.changed": { client: "git.read", server: "git.read" },
  "project.opened": { client: null, server: "projects.read" },
  "project.closed": { client: null, server: "projects.read" }
};
var NOTHING = [];
var onLaunch = (launch) => ({ launch });
var onRoutine = (routine) => ({ routine });
var onNode = (node) => ({ node });
function published(files) {
  if (!Array.isArray(files)) {
    return files;
  }
  return files.map((file) => {
    if (!plainObject(file) || !isBytes(file.bytes)) {
      return file;
    }
    const { bytes, ...rest } = file;
    return { ...rest, base64: base64Of(bytes) };
  });
}
var inFile = (path) => ({ path });
var atPlace = (path, at) => ({ path, at });
var CALL_ACTIONS = {
  "worktrees.list": { action: "worktree.list", input: () => ({}) },
  "worktrees.diff": { action: "worktree.diff", input: (worktree) => worktree },
  "chats.inspect": { action: "chat.inspect", input: (chat) => ({ chat }) },
  "launches.list": { action: "launch.list", input: () => ({}), answer: "launches" },
  "launches.read": { action: "launch.read", input: (launch, options) => ({ ...options, launch }), answer: "text" },
  "launches.start": { action: "launch.start", input: onLaunch, answer: NOTHING },
  "launches.restart": { action: "launch.restart", input: onLaunch, answer: NOTHING },
  "launches.stop": { action: "launch.stop", input: onLaunch, answer: NOTHING },
  "launches.create": { action: "launch.create", input: (launch) => launch, answer: ["id"] },
  "launches.edit": { action: "launch.edit", input: (launch, change) => ({ ...change, launch }), answer: NOTHING },
  "routines.list": { action: "routine.list", input: () => ({}), answer: "routines" },
  "routines.run": { action: "routine.run", input: onRoutine, answer: ["runId"] },
  "routines.pause": { action: "routine.pause", input: onRoutine, answer: NOTHING },
  "routines.resume": { action: "routine.resume", input: onRoutine, answer: NOTHING },
  "routines.create": { action: "routine.create", input: (routine) => routine, answer: ["id"] },
  "routines.edit": { action: "routine.edit", input: (routine, change) => ({ ...change, routine }), answer: NOTHING },
  "artifacts.list": { action: "artifact.list", input: () => ({}), answer: "artifacts" },
  "artifacts.read": { action: "artifact.read", input: (artifact, options) => ({ ...options, artifact }) },
  "artifacts.publish": { action: "artifact.publish", input: (files, options) => ({ ...options, files: published(files) }) },
  "browser.inspect": { action: "browser.inspect", input: onNode },
  "browser.navigate": { action: "browser.navigate", input: (node, url) => ({ node, url }), answer: NOTHING },
  "browser.back": { action: "browser.back", input: onNode, answer: NOTHING },
  "browser.forward": { action: "browser.forward", input: onNode, answer: NOTHING },
  "browser.reload": { action: "browser.reload", input: (node, options) => ({ ...options, node }), answer: NOTHING },
  "browser.stop": { action: "browser.stop", input: onNode, answer: NOTHING },
  "browser.screenshot": { action: "browser.screenshot", input: onNode, answer: "png" },
  "devices.list": { action: "device.list", input: () => ({}), answer: "devices" },
  "devices.inspect": { action: "device.inspect", input: onNode },
  "devices.screenshot": { action: "device.screenshot", input: onNode, answer: ["png", "width", "height"] },
  "devices.tap": { action: "device.tap", input: (node, at) => ({ ...at, node }), answer: NOTHING },
  "devices.record": { action: "device.record", input: (node, seconds) => ({ node, seconds }), answer: "mp4" },
  "devices.start": { action: "device.start", input: onNode, answer: ["state", "ready"] },
  "devices.swipe": {
    action: "device.swipe",
    input: (node, from, to, options) => ({ ...options, node, from, to }),
    answer: NOTHING
  },
  "devices.button": { action: "device.button", input: (node, button) => ({ node, button }), answer: NOTHING },
  "devices.type": { action: "device.type", input: (node, text) => ({ node, text }), answer: NOTHING },
  "devices.set": { action: "device.set", input: (node, settings) => ({ node, settings }), answer: NOTHING },
  "devices.open": { action: "device.open", input: (node, url) => ({ node, url }), answer: NOTHING },
  "devices.permission": {
    action: "device.permission",
    input: (node, app, decision, permission) => ({ node, app, decision, permission }),
    answer: NOTHING
  },
  "devices.push": { action: "device.push", input: (node, app, text) => ({ node, app, text }), answer: NOTHING },
  "devices.biometric": { action: "device.biometric", input: (node, event, options) => ({ ...options, node, event }), answer: NOTHING },
  "devices.setClipboard": { action: "device.clipboard", input: (node, text) => ({ node, text }), answer: NOTHING },
  "devices.install": { action: "device.install", input: (node, path) => ({ node, path }), answer: NOTHING },
  "devices.media": { action: "device.media", input: (node, paths) => ({ node, paths }), answer: NOTHING },
  "devices.launch": { action: "device.launch", input: (node, app) => ({ node, app }), answer: NOTHING },
  "devices.terminate": { action: "device.terminate", input: (node, app) => ({ node, app }), answer: NOTHING },
  "database.tables": { action: "database.tables", input: (connection, options) => ({ ...options, connection }) },
  "database.describe": { action: "database.describe", input: (connection, table, options) => ({ ...options, connection, table }) },
  "language.diagnostics": { action: "language.diagnostics", input: inFile },
  "language.problems": { action: "language.problems", input: () => ({}) },
  "language.hover": { action: "language.hover", input: atPlace },
  "language.definition": { action: "language.definition", input: atPlace },
  "language.references": { action: "language.references", input: atPlace },
  "language.symbols": { action: "language.symbols", input: inFile }
};
var EXTENSION_ACTION_CALLS = Object.keys(CALL_ACTIONS);
var BYTES_KEY = "$bytes";
var LIKE_BYTES_KEY = /^\$+bytes$/;
function isBytes(value) {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}
function plainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function extensionValueToJson(value) {
  if (isBytes(value)) {
    return { [BYTES_KEY]: base64Of(value) };
  }
  if (Array.isArray(value)) {
    return value.map(extensionValueToJson);
  }
  if (!plainObject(value) || typeof value.toJSON === "function") {
    return value;
  }
  const entries = Object.entries(value).map(([key, each]) => [key, extensionValueToJson(each)]);
  const [only] = entries;
  return only !== undefined && entries.length === 1 && LIKE_BYTES_KEY.test(only[0]) ? { [`$${only[0]}`]: only[1] } : Object.fromEntries(entries);
}
function extensionValueFromJson(value) {
  if (Array.isArray(value)) {
    return value.map(extensionValueFromJson);
  }
  if (!plainObject(value)) {
    return value;
  }
  const keys = Object.keys(value);
  const only = keys.length === 1 ? keys[0] : "";
  const bytes = value[BYTES_KEY];
  if (only === BYTES_KEY && typeof bytes === "string") {
    return bytesOfBase64(bytes);
  }
  if (only !== BYTES_KEY && LIKE_BYTES_KEY.test(only)) {
    return { [only.slice(1)]: extensionValueFromJson(value[only]) };
  }
  return Object.fromEntries(keys.map((key) => [key, extensionValueFromJson(value[key])]));
}
function extensionArgsToJson(args) {
  const end = args.findLastIndex((value) => value !== undefined) + 1;
  return args.slice(0, end).map(extensionValueToJson);
}
function isAbortSignal(value) {
  return typeof value === "object" && value !== null && typeof value.addEventListener === "function" && "aborted" in value;
}
function extensionCallSignal(args) {
  const at = args.findIndex((value) => plainObject(value) && isAbortSignal(value.signal));
  if (at < 0) {
    return { args: [...args], signal: undefined };
  }
  const { signal, ...rest } = args[at];
  return { args: args.map((value, index) => index === at ? rest : value), signal };
}
function extensionProjectCalls(run, names = EXTENSION_PROJECT_CALL_NAMES) {
  return Object.fromEntries([...extensionProjectAreas(names)].map(([area, calls]) => [
    area,
    Object.fromEntries(calls.map((call) => [call, (...args) => run(`${area}.${call}`, args)]))
  ]));
}

// packages/contracts/src/extension-vocabularies.generated.ts
var EXTENSION_ERROR_CODES = [
  "permission-denied",
  "no-project",
  "no-canvas",
  "not-found",
  "outside-project",
  "exists",
  "conflict",
  "refused",
  "limit",
  "timeout",
  "unavailable",
  "cancelled",
  "failed"
];

// packages/contracts/src/extension-client.ts
var EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;
var EXTENSION_CANVAS_TEXT_MAX_BYTES = 256 * 1024;
function fileExtensionsProblem(call, extensions) {
  const named = (each) => typeof each === "string" && each !== "" && !each.startsWith(".") && !/[\\/]/.test(each);
  return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
}
var EXTENSION_CLIENT_PERMISSIONS = {
  ...Object.fromEntries(Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => permission === null ? [] : [[call, permission]])),
  "agents.stream": "agents.run",
  "canvas.remove": "canvas.write",
  "views.remove": "views.write",
  useAgents: "agents.status",
  useAgent: "agents.status",
  useSubagents: "agents.status",
  useChat: "chats.read",
  useUsageLimits: "usage.read",
  useEditorSelection: "editor.read",
  Chat: "agents.start",
  FileDocument: "files.read"
};
var EXTENSION_CLIENT_EVENT_PERMISSIONS = Object.fromEntries(Object.entries(EXTENSION_PROJECT_EVENTS).flatMap(([event, { client }]) => client === null ? [] : [[event, client]]));
var EXTENSION_CALLS_WITHOUT_PERMISSION = [
  "host.busy",
  "host.notify",
  "host.pickFolder",
  "host.saveFile",
  "host.pickFile",
  "host.render",
  "host.print",
  "host.openSettings",
  "host.confirm",
  "host.prompt",
  "host.pick",
  "host.openUrl",
  "host.copy",
  "files.open",
  "artifacts.open",
  "views.open",
  "views.focus",
  "canvas.select",
  "canvas.reveal",
  ...Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => permission === null ? [call] : []),
  "inProject",
  "currentProject",
  "callerProject",
  "agents.onShow",
  ...["computer", "machine", "project"].flatMap((scope) => ["get", "set", "delete", "keys", "watch"].map((call) => `storage.${scope}.${call}`)),
  "secrets.get",
  "secrets.set",
  "secrets.delete",
  "settings.get",
  "settings.watch",
  "projectSettings.get",
  "projectSettings.watch",
  "log.info",
  "log.error"
];
var EXTENSION_SERVER_PERMISSIONS = {
  ...EXTENSION_SERVER_PROJECT_CALLS,
  "projects.list": "projects.read",
  "machine.linuxRuntime": "machineSources.provide",
  "languageServers.add": "languageServers.provide"
};
function extensionCallPermission(call) {
  for (const table of [EXTENSION_CLIENT_PERMISSIONS, EXTENSION_SERVER_PERMISSIONS]) {
    if (Object.hasOwn(table, call)) {
      return table[call] ?? null;
    }
  }
  return null;
}

class ExtensionError extends Error {
  name = "ExtensionError";
  code;
  text;
  constructor(code, text) {
    super(typeof text === "string" ? text : text.t);
    this.code = code;
    this.text = text;
  }
}
function unwrapExtensionResult(result) {
  if (result.ok) {
    return result.value;
  }
  throw new ExtensionError(result.error.code, result.error.message);
}
function isUint8Array(value) {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}
function writeBytesProblem(bytes, options) {
  if (!isUint8Array(bytes)) {
    return "files.writeBytes: bytes must be a Uint8Array";
  }
  if (options === undefined) {
    return null;
  }
  if (typeof options !== "object" || options === null) {
    return "files.writeBytes: options must be an object";
  }
  const { replace, version } = options;
  if (replace !== undefined && typeof replace !== "boolean") {
    return "files.writeBytes: replace must be a boolean";
  }
  return version === undefined || typeof version === "string" && version !== "" ? null : "files.writeBytes: version is one a read answered";
}
function missingPermissionMessage(extension, permission) {
  return `${extension} did not ask for the permission ${permission} in its manifest`;
}
var EXTENSION_FILE_MAX_BYTES = 32 * 1024 * 1024;
var EXTENSION_TEXT_MAX_BYTES = 2 * 1024 * 1024;
function runListener(listener, failed) {
  try {
    const answer = listener();
    if (answer instanceof Promise) {
      answer.catch(failed);
    }
  } catch (e) {
    failed(e);
  }
}
var FILE_NAME_BYTES = new TextEncoder;
var EXTENSION_IMAGE_MAX_PIXELS = 32 * 1000 * 1000;

// packages/contracts/src/extension-providers.ts
var EXTENSION_POINTS = {
  terminalProfiles: { define: "defineTerminalProfile", side: "server", permission: "terminalProfiles.provide", proposed: false },
  launchSources: { define: "defineLaunchSource", side: "server", permission: "launchSources.provide", proposed: false },
  problemSources: { define: "defineProblemSource", side: "server", permission: "problemSources.provide", proposed: false },
  machineSources: { define: "defineMachineSource", side: "server", permission: "machineSources.provide", proposed: false },
  notificationChannels: { define: "defineNotificationChannel", side: "server", permission: "notificationChannels.provide", proposed: false },
  uiSources: { define: "defineUiSource", side: "server", permission: "uiSources.provide", proposed: true },
  references: { define: "defineReference", side: "server", permission: "references.provide", proposed: false },
  slashCommands: { define: "defineSlashCommand", side: "server", permission: "slashCommands.provide", proposed: false },
  agentProviders: { define: "defineAgentProvider", side: "server", permission: "agentProviders.provide", proposed: true },
  projectSettings: { define: "defineProjectSettings", side: "client", permission: "projectSettings.provide", proposed: false },
  languages: { define: "defineLanguage", side: "client", permission: "languages.provide", proposed: false },
  editorDecorations: { define: "defineEditorDecoration", side: "client", permission: "editorDecorations.provide", proposed: false }
};
var MAX_AGENT_KIND = 32;
function extensionAgentKind(extension, provider) {
  const kind = `x-${`${extension}-${provider}`.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return kind.length <= MAX_AGENT_KIND ? kind : null;
}
var MAX_LANGUAGE_GRAMMAR_BYTES = 512 * 1024;
var EXTENSION_PROPOSED_CONTRACTS = {
  viewAccessory: "The viewAccessory slot",
  canvasFloors: "Reading data-canvas-floor",
  charts: "Importing @ruimte/extension/charts",
  agentsUi: "Importing @ruimte/extension/agents-ui"
};
var EXTENSION_PROPOSED_PARTS = [
  ...Object.keys(EXTENSION_POINTS).filter((kind) => EXTENSION_POINTS[kind]?.proposed === true),
  ...Object.keys(EXTENSION_PROPOSED_CONTRACTS)
];
function pointOf(kind) {
  return Object.hasOwn(EXTENSION_POINTS, kind) ? EXTENSION_POINTS[kind] ?? null : null;
}
function contractOf(kind) {
  return Object.hasOwn(EXTENSION_PROPOSED_CONTRACTS, kind) ? EXTENSION_PROPOSED_CONTRACTS[kind] ?? null : null;
}
function extensionPointOf(side, define) {
  const kind = Object.keys(EXTENSION_POINTS).find((each) => EXTENSION_POINTS[each]?.define === define && EXTENSION_POINTS[each]?.side === side);
  const point = kind === undefined ? null : pointOf(kind);
  return kind === undefined || point === null ? null : { kind, point };
}
function proposedPartRefusal(manifest, kind, proposedAllowed) {
  const point = pointOf(kind);
  const subject = point === null ? contractOf(kind) : point.proposed ? point.define : null;
  if (subject === null) {
    return null;
  }
  if (!(manifest.proposed ?? []).includes(kind)) {
    return `${subject} is still proposed; name ${kind} under proposed in manifest.json`;
  }
  return proposedAllowed ? null : `${subject} is still proposed, which an installed extension cannot use`;
}
function extensionPointRefusal(manifest, side, define, id, proposedAllowed) {
  const found = extensionPointOf(side, define);
  if (found === null) {
    return `${define} registers nothing this Ruimte takes from an extension`;
  }
  const { kind } = found;
  return proposedPartRefusal(manifest, kind, proposedAllowed) ?? ((manifest.provides?.[kind] ?? []).includes(id) ? null : `${define} got ${id}, which manifest.json does not list under provides.${kind}`);
}
// packages/contracts/src/extension-results.ts
function isExtensionErrorCode(code) {
  return EXTENSION_ERROR_CODES.includes(code);
}

// packages/contracts/src/extension-storage.ts
var EXTENSION_KEY_MAX = 256;
var EXTENSION_VALUE_MAX_BYTES = 4 * 1024 * 1024;
var EXTENSION_STORAGE_MAX_BYTES = 32 * 1024 * 1024;
var PROJECT = "project:";
var SETTING = "setting:";
var PROJECT_SETTING = "setting.";
function projectKeyPrefix(projectId) {
  return `${PROJECT}${projectId}:`;
}
function projectSettingKey(projectId, key) {
  return `${projectKeyPrefix(projectId)}${PROJECT_SETTING}${key}`;
}
function machineSettingKey(key) {
  return `${SETTING}${key}`;
}
function extensionKeysIn(keys, projectId) {
  if (projectId === null) {
    return keys.filter((key) => !key.startsWith(PROJECT) && !key.startsWith(SETTING)).toSorted();
  }
  const prefix = projectKeyPrefix(projectId);
  return keys.flatMap((key) => key.startsWith(prefix) ? [key.slice(prefix.length)] : []).filter((key) => !key.startsWith(PROJECT_SETTING)).toSorted();
}
function storageKeyProblem(call, key) {
  if (typeof key !== "string" || key === "") {
    return `${call} takes a key, such as 'drafts'`;
  }
  if (key.length > EXTENSION_KEY_MAX) {
    return `${call}: the key is at most ${EXTENSION_KEY_MAX} characters`;
  }
  return [PROJECT, SETTING, PROJECT_SETTING].some((taken) => key.startsWith(taken)) ? `${call}: a key starts with none of project:, setting: and setting., which Ruimte keeps its own under` : null;
}
function assertStorageKey(call, key) {
  const problem = storageKeyProblem(call, key);
  if (problem !== null) {
    throw new TypeError(problem);
  }
}

// apps/server/src/extensions/policy.ts
function missingPermission(id, permission, permissions) {
  if (permissions.has(permission)) {
    return null;
  }
  return { code: "permission-denied", message: missingPermissionMessage(id, permission) };
}
var STORAGE_ASKS = new Set(["storage.get", "storage.set", "storage.delete", "storage.keys"]);
var SCHEDULE_NEEDS_CLOCK = "schedule needs the permission clock in manifest.json";
var UNITS = { s: 1000, m: 60000, h: 3600000 };
var MIN_EVERY_MS = 1e4;
var MAX_EVERY_MS = 2 ** 31 - 1;
function everyMs(every) {
  const match = /^(\d+)([smh])$/.exec(every);
  const ms = match === null ? 0 : Number(match[1]) * UNITS[match[2]];
  if (!Number.isFinite(ms) || ms < MIN_EVERY_MS || ms > MAX_EVERY_MS) {
    throw new Error(`schedule takes something like 30s, 5m or 1h, of at least 10 seconds and at most 596h, not ${every}`);
  }
  return ms;
}

// apps/server/src/extensions/server-project.ts
function cancelledAsk() {
  return { ok: false, error: { code: "cancelled", message: "The call was stopped" } };
}
function heldBack({ id, permissions }, call, args) {
  if (call === "files.find") {
    const { extensions } = args[0] ?? {};
    const problem = extensions === undefined ? null : fileExtensionsProblem(call, extensions);
    if (problem !== null) {
      throw new TypeError(problem);
    }
  }
  if (call !== "files.writeBytes") {
    return null;
  }
  const [, bytes, options] = args;
  const problem = writeBytesProblem(bytes, options);
  if (problem !== null) {
    throw new TypeError(problem);
  }
  if (!isUint8Array(bytes) || bytes.byteLength <= EXTENSION_FILE_MAX_BYTES) {
    return null;
  }
  const refused = missingPermission(id, extensionCallPermission(call) ?? call, permissions);
  return { ok: false, error: refused ?? { code: "limit", message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes` } };
}
function createInProject(options) {
  const watches = new Map;
  let nextWatch = 1;
  const runs = new Map;
  let nextRun = 1;
  const call = async (projectId, name, given) => {
    const { args, signal } = extensionCallSignal(given);
    const held = heldBack(options, name, args);
    if (held !== null) {
      return held;
    }
    const answer = await options.ask("project", [projectId, name, extensionArgsToJson(args)], signal);
    return answer.ok ? { ok: true, value: extensionValueFromJson(answer.value?.value) } : answer;
  };
  const watchFiles = async (projectId, path, listener) => {
    const watch = nextWatch;
    nextWatch += 1;
    watches.set(watch, (change) => options.tell("files.watch", () => listener(change)));
    const watching = await call(projectId, "files.watch", [path, watch]);
    if (!watching.ok) {
      watches.delete(watch);
      return watching;
    }
    return {
      ok: true,
      value: () => {
        if (watches.delete(watch)) {
          options.ask("files.unwatch", [watch]);
        }
      }
    };
  };
  async function* streamAgent(projectId, prompt, { signal, ...given } = {}) {
    const run = nextRun;
    const pieces = [];
    const stop = new AbortController;
    const abort = () => stop.abort();
    let wake = () => {
      return;
    };
    let done = false;
    nextRun += 1;
    if (signal?.aborted === true) {
      abort();
    }
    signal?.addEventListener("abort", abort, { once: true });
    runs.set(run, (text) => {
      pieces.push(text);
      wake();
    });
    const finished = options.ask("project", [projectId, "agents.stream", extensionArgsToJson([prompt, given, run])], stop.signal).finally(() => {
      done = true;
      wake();
    });
    finished.catch(() => {
      return;
    });
    try {
      while (!stop.signal.aborted && (!done || pieces.length > 0)) {
        const text = pieces.shift();
        if (text !== undefined) {
          yield { ok: true, value: { text } };
        } else {
          await new Promise((resolve) => {
            wake = resolve;
          });
        }
      }
      const outcome = await finished;
      if (stop.signal.aborted) {
        yield cancelledAsk();
      } else if (!outcome.ok) {
        yield outcome;
      }
    } finally {
      signal?.removeEventListener("abort", abort);
      runs.delete(run);
      if (!done) {
        abort();
      }
    }
  }
  return {
    inProject({ id: projectId }) {
      const areas = extensionProjectCalls((name, args) => call(projectId, name, args), [...EXTENSION_PROJECT_CALL_NAMES, ...Object.keys(EXTENSION_SERVER_PROJECT_CALLS)]);
      return {
        ...areas,
        files: {
          ...areas.files,
          watch: (path, listener) => watchFiles(projectId, path, listener)
        },
        agents: {
          ...areas.agents,
          stream: (prompt, given) => streamAgent(projectId, prompt, given)
        },
        projectSettings: options.chosen((key) => projectSettingKey(projectId, key))
      };
    },
    fileChanged: (watch, paths) => watches.get(watch)?.({ paths }),
    agentPiece: (run, text) => runs.get(run)?.(text)
  };
}

// apps/server/src/extensions/server-api.ts
class MissingHandler extends Error {
}
function mapResult(result, next) {
  return result.ok ? { ok: true, value: next(result.value) } : result;
}
function parseKeyValues(text) {
  try {
    const values = JSON.parse(text);
    return typeof values === "object" && values !== null && !Array.isArray(values) ? values : null;
  } catch {
    return null;
  }
}
function ownValue(values, key) {
  return Object.hasOwn(values, key) ? values[key] : undefined;
}
var callers = new AsyncLocalStorage;
function callHandler(handlers, method, args, caller) {
  const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
  if (typeof handler !== "function") {
    throw new MissingHandler(`No method ${method}`);
  }
  return callers.run(caller, () => handler(...args));
}
function thrownFailure(e) {
  if (e instanceof MissingHandler) {
    return { code: "not-found", text: e.message };
  }
  if (e instanceof ExtensionError) {
    return { code: isExtensionErrorCode(e.code) ? e.code : "failed", text: e.text };
  }
  return { code: "failed", text: e instanceof Error ? e.message : String(e) };
}
function createServerApi(options) {
  const { ask, send, permissions, provides } = options;
  const listeners = new Map;
  const openProjects = new Map;
  const tools = new Map;
  const nodeContexts = new Map;
  const watchers = new Map;
  const profiles = new Map;
  const launchSources = new Map;
  const launchWatches = new Map;
  const machineSources = new Map;
  const machineStarts = new Map;
  const notificationChannels = new Map;
  const uiSources = new Map;
  const references = new Map;
  const slashCommands = new Map;
  let agentsDescribed = Promise.resolve();
  const disposers = [];
  const typed = (method, args, signal) => ask(method, args, signal);
  const tell = (what, listener) => runListener(listener, (e) => options.log.error(`A listener of ${what} failed:`, e));
  const watchKey = (what, key, listener) => {
    const group = watchers.get(key) ?? new Set;
    const heard = () => tell(what, listener);
    group.add(heard);
    watchers.set(key, group);
    return () => {
      group.delete(heard);
    };
  };
  const chosen = (what, keyOf) => ({
    get: async (key) => await options.storage.get(keyOf(key)),
    watch: (key, listener) => watchKey(`${what}.watch`, keyOf(key), listener)
  });
  const machineStore = {
    async get(key) {
      assertStorageKey("storage.machine.get", key);
      return await options.storage.get(key);
    },
    async set(key, value) {
      assertStorageKey("storage.machine.set", key);
      return options.storage.set(key, value);
    },
    async delete(key) {
      assertStorageKey("storage.machine.delete", key);
      return options.storage.delete(key);
    },
    keys: async () => mapResult(await options.storage.keys(), (keys) => extensionKeysIn(keys, null)),
    watch(key, listener) {
      assertStorageKey("storage.machine.watch", key);
      return watchKey("storage.machine.watch", key, listener);
    }
  };
  const project = createInProject({ id: provides.id, permissions, ask, chosen: (keyOf) => chosen("projectSettings", keyOf), tell });
  const mayDefine = (define, id) => {
    const permission = extensionPointOf("server", define)?.point.permission;
    if (permission !== undefined && !permissions.has(permission)) {
      throw new Error(missingPermissionMessage(options.provides.id, permission));
    }
    const refused = extensionPointRefusal(options.provides, "server", define, id, options.proposedAllowed);
    if (refused !== null) {
      throw new Error(refused);
    }
  };
  const server = {
    machine: {
      platform: options.platform,
      dataFolder: options.dataFolder,
      linuxRuntime: (wanted = {}) => typed("machine.linuxRuntime", [wanted])
    },
    languageServers: {
      add: async (languageServer) => mapResult(await ask("languages.add", [languageServer]), () => {
        return;
      })
    },
    projects: { list: () => typed("projects.list", []) },
    inProject: project.inProject,
    defineTerminalProfile(profile) {
      mayDefine("defineTerminalProfile", profile.id);
      profiles.set(profile.id, profile);
      send({
        type: "profile",
        id: profile.id,
        title: profile.title,
        ...profile.icon === undefined ? {} : { icon: profile.icon },
        available: profile.available !== undefined
      });
    },
    defineLaunchSource(source) {
      mayDefine("defineLaunchSource", source.id);
      launchSources.set(source.id, source);
      send({ type: "launchSource", id: source.id, title: source.title, watches: source.watch !== undefined });
    },
    defineProblemSource(source) {
      mayDefine("defineProblemSource", source.id);
      send({ type: "problemSource", id: source.id, title: source.title });
    },
    defineMachineSource(source) {
      mayDefine("defineMachineSource", source.id);
      machineSources.set(source.id, source);
      send({ type: "machineSource", id: source.id, title: source.title });
    },
    defineNotificationChannel(channel) {
      mayDefine("defineNotificationChannel", channel.id);
      notificationChannels.set(channel.id, channel);
      send({ type: "notificationChannel", id: channel.id, title: channel.title });
    },
    defineUiSource(source) {
      mayDefine("defineUiSource", source.id);
      uiSources.set(source.id, source);
      send({
        type: "uiSource",
        id: source.id,
        description: source.description,
        ...source.parameters === undefined ? {} : { parameters: source.parameters }
      });
    },
    defineReference(reference) {
      mayDefine("defineReference", reference.id);
      references.set(reference.id, reference);
      send({ type: "reference", id: reference.id, title: reference.title });
    },
    defineSlashCommand(command) {
      mayDefine("defineSlashCommand", command.name);
      slashCommands.set(command.name, command);
      send({ type: "slashCommand", name: command.name, description: command.description });
    },
    defineAgentProvider(provider) {
      mayDefine("defineAgentProvider", provider.id);
      if (extensionAgentKind(options.provides.id, provider.id) === null) {
        throw new Error(`defineAgentProvider ${provider.id}: the id of the extension and this id are together at most 29 characters`);
      }
      const spawn = provider.spawn();
      const describe = (models) => send({ type: "agentProvider", id: provider.id, description: { name: provider.name, protocol: provider.protocol, spawn, models } });
      if (provider.models === undefined) {
        describe([]);
        return;
      }
      const listed = (async () => provider.models?.() ?? [])().then(describe, (e) => {
        options.log.error(`The models of ${provider.id} could not be listed:`, e);
        describe([]);
      });
      agentsDescribed = Promise.all([agentsDescribed, listed]).then(() => {
        return;
      });
    },
    defineAgentTool(tool) {
      tools.set(tool.id, tool);
      send({ type: "tool", name: tool.id, description: tool.description, parameters: tool.parameters ?? { type: "object", properties: {} } });
    },
    schedule(task) {
      if (!permissions.has("clock")) {
        throw new Error(SCHEDULE_NEEDS_CLOCK);
      }
      let running = false;
      options.clock.every(everyMs(task.every), async () => {
        if (running) {
          return;
        }
        running = true;
        try {
          await task.run();
        } catch (e) {
          options.log.error(`${task.id} failed:`, e);
        } finally {
          running = false;
        }
      });
    },
    defineServer: (api) => api,
    onEvent(name, listener, filter) {
      const group = listeners.get(name) ?? new Set;
      const only = filter?.project?.id;
      const heard = only === undefined ? listener : (payload) => payload.project?.id === only ? listener(payload) : undefined;
      group.add(heard);
      listeners.set(name, group);
      send({ type: "subscribe", name });
      if (name === "project.opened" && openProjects.size > 0) {
        const open = [...openProjects.keys()];
        queueMicrotask(() => {
          for (const id of open) {
            const payload = openProjects.get(id);
            if (payload !== undefined && group.has(heard)) {
              tell(name, () => heard(payload));
            }
          }
        });
      }
      return () => {
        if (group.delete(heard) && group.size === 0 && name !== "project.opened" && name !== "project.closed") {
          send({ type: "unsubscribe", name });
        }
      };
    },
    emit(...[name, payload]) {
      send({ type: "emit", name, payload });
    },
    serverEvents: () => ({
      emit: (...[name, payload]) => send({ type: "emit", name, payload })
    }),
    onDispose(listener) {
      disposers.push(listener);
    },
    defineNodeContext(nodeType, read) {
      nodeContexts.set(nodeType, read);
    },
    storage: { machine: machineStore },
    settings: chosen("settings", machineSettingKey),
    secrets: {
      get: async (key) => await options.secrets.get(key),
      set: (key, value) => options.secrets.set(key, value),
      delete: (key) => options.secrets.delete(key)
    },
    callerProject: () => callers.getStore() ?? null,
    ExtensionError,
    unwrap: unwrapExtensionResult,
    log: options.log
  };
  return {
    server,
    agentsDescribed: () => agentsDescribed,
    runTool(name, input, context) {
      const tool = tools.get(name);
      if (tool === undefined) {
        throw new MissingHandler(`No tool ${name}`);
      }
      return tool.run(input, context);
    },
    readNodeContext: (node, project) => nodeContexts.get(node.type)?.(node, { project }) ?? [],
    askProfile(id, method, input) {
      const profile = profiles.get(id);
      if (profile === undefined) {
        throw new MissingHandler(`No terminal profile ${id}`);
      }
      if (method === "available") {
        return profile.available?.(input) ?? true;
      }
      return profile.spawn(input);
    },
    async askLaunchSource(id, method, project) {
      const source = launchSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No launch source ${id}`);
      }
      if (method === "list") {
        return source.list(project);
      }
      const key = `${id}
${project.id}`;
      const stop = launchWatches.get(key);
      launchWatches.delete(key);
      stop?.();
      if (method === "watch" && source.watch !== undefined) {
        let open = true;
        let ended = null;
        const end = () => {
          open = false;
          ended?.();
        };
        launchWatches.set(key, end);
        let answered;
        try {
          answered = await source.watch(project, () => {
            if (open) {
              send({ type: "launchesChanged", source: id, projectId: project.id });
            }
          });
        } catch (e) {
          open = false;
          if (launchWatches.get(key) === end) {
            launchWatches.delete(key);
          }
          throw e;
        }
        if (typeof answered !== "function") {
          options.log.error(`The watch of ${id} answered no function to stop it with`);
        } else if (open) {
          ended = answered;
        } else {
          answered();
        }
      }
      return null;
    },
    async askMachineSource(id, method, { project, candidate, run }) {
      const source = machineSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No machine source ${id}`);
      }
      if (method === "list") {
        return source.list(project);
      }
      if (candidate === undefined || run === undefined) {
        throw new TypeError("A start names a place and a number");
      }
      const abort = new AbortController;
      machineStarts.set(run, abort);
      try {
        return await source.start(candidate, {
          project,
          report: (line) => send({ type: "machineReport", run, line: String(line) }),
          signal: abort.signal
        });
      } finally {
        machineStarts.delete(run);
      }
    },
    abortMachineStart(run) {
      machineStarts.get(run)?.abort();
    },
    async deliverNotification(id, notification) {
      const channel = notificationChannels.get(id);
      if (channel === undefined) {
        throw new MissingHandler(`No notification channel ${id}`);
      }
      await channel.deliver(notification);
      return null;
    },
    readUiSource(id, args, project) {
      const source = uiSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No UI source ${id}`);
      }
      return source.read(args, { project });
    },
    askReference(id, method, { project, item }) {
      const reference = references.get(id);
      if (reference === undefined) {
        throw new MissingHandler(`No reference ${id}`);
      }
      if (method === "list") {
        return reference.list({ project });
      }
      if (item === undefined) {
        throw new TypeError("A read names the thing to read");
      }
      return reference.read(item, { project });
    },
    expandCommand(name, args, project) {
      const command = slashCommands.get(name);
      if (command === undefined) {
        throw new MissingHandler(`No slash command ${name}`);
      }
      return command.run(args, { project });
    },
    deliver(name, payload) {
      const { project } = payload;
      if (name === "project.opened" && project !== undefined) {
        openProjects.set(project.id, payload);
      } else if (name === "project.closed" && project !== undefined) {
        openProjects.delete(project.id);
      }
      for (const listener of [...listeners.get(name) ?? []]) {
        tell(name, () => listener(payload));
      }
    },
    fileChanged: project.fileChanged,
    agentPiece: project.agentPiece,
    storageChanged(key) {
      for (const listener of [...watchers.get(key) ?? []]) {
        listener();
      }
    },
    async dispose() {
      await Promise.all(disposers.map(async (dispose) => {
        try {
          await dispose();
        } catch (e) {
          options.log.error("onDispose failed:", e);
        }
      }));
    }
  };
}

// apps/server/src/extensions/server-runtime.ts
var PRINTING_METHODS = [
  "log",
  "info",
  "debug",
  "dir",
  "dirxml",
  "table",
  "count",
  "countReset",
  "group",
  "groupCollapsed",
  "groupEnd",
  "time",
  "timeLog",
  "timeEnd",
  "trace",
  "assert"
];
var [entry, dataFolder] = process.argv.slice(2);
if (entry === undefined || dataFolder === undefined) {
  throw new Error("Expected the extension entry and its data folder");
}
var folder = dataFolder;
var protocol = process.stdout.write.bind(process.stdout);
function send(message) {
  protocol(`${JSON.stringify(message)}
`);
}
var toStderr = new Console({ stdout: process.stderr, stderr: process.stderr });
for (const name of PRINTING_METHODS) {
  console[name] = toStderr[name].bind(toStderr);
}
process.stdout.write = process.stderr.write.bind(process.stderr);
var asked = new Map;
var nextAsk = 1;
function ask(method, args, signal) {
  const id = nextAsk;
  nextAsk += 1;
  if (signal?.aborted === true) {
    return Promise.resolve(cancelledAsk());
  }
  return new Promise((resolve, reject) => {
    const abandon = () => {
      asked.delete(id);
      send({ type: "abandon", id });
      resolve(cancelledAsk());
    };
    signal?.addEventListener("abort", abandon, { once: true });
    asked.set(id, {
      resolve: (value) => {
        signal?.removeEventListener("abort", abandon);
        resolve(value);
      },
      reject: (error) => {
        signal?.removeEventListener("abort", abandon);
        reject(error);
      }
    });
    send({ type: "ask", id, method, args });
  });
}
function jsonFile(name) {
  let text;
  try {
    text = readFileSync(join(folder, name), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return {};
    }
    throw e;
  }
  const values = parseKeyValues(text);
  if (values === null) {
    throw new Error(`${name} is damaged, so nothing is read or written until it is fixed or removed`);
  }
  return values;
}
function writeJsonFile(name, value) {
  const file = join(folder, name);
  const temporary = `${file}.${process.pid}.tmp`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(temporary, JSON.stringify(value), { mode: 384 });
  renameSync(temporary, file);
}
async function fileResult(run) {
  try {
    return { ok: true, value: run() };
  } catch (e) {
    return { ok: false, error: { code: "failed", message: e instanceof Error ? e.message : String(e) } };
  }
}
function secretValues() {
  const name = "secrets.json";
  return {
    get: (key) => fileResult(() => ownValue(jsonFile(name), key)),
    set: (key, value) => fileResult(() => writeJsonFile(name, { ...jsonFile(name), [key]: value })),
    delete: (key) => fileResult(() => {
      const { [key]: _gone, ...rest } = jsonFile(name);
      writeJsonFile(name, rest);
    })
  };
}
function storageValues() {
  const done = async (method, args) => {
    const answer = await ask(method, args);
    return answer.ok ? { ok: true, value: undefined } : answer;
  };
  return {
    async get(key) {
      const answer = await ask("storage.get", [key]);
      return answer.ok ? { ok: true, value: answer.value.value } : answer;
    },
    set: (key, value) => done("storage.set", [key, value]),
    delete: (key) => done("storage.delete", [key]),
    keys: async () => await ask("storage.keys", [])
  };
}
var core = createServerApi({
  dataFolder: folder,
  platform: process.platform,
  permissions: new Set(JSON.parse(process.env.RUIMTE_EXTENSION_PERMISSIONS ?? "[]")),
  provides: { id: process.env.RUIMTE_EXTENSION_ID ?? "", ...JSON.parse(process.env.RUIMTE_EXTENSION_PROVIDES ?? "{}") },
  proposedAllowed: process.env.RUIMTE_EXTENSION_PROPOSED === "1",
  ask,
  clock: { every: (ms, run) => void setInterval(run, ms) },
  send,
  storage: storageValues(),
  secrets: secretValues(),
  log: {
    info: (message) => console.error(message),
    error: (message, error) => console.error(message, error ?? "")
  }
});
globalThis.__ruimteExtension = {
  for: () => ({ server: core.server })
};
process.once("SIGTERM", () => {
  core.dispose().finally(() => process.exit(0));
});
var { promise: loaded, resolve: resolveLoaded } = Promise.withResolvers();
async function answer(id, run) {
  try {
    send({ type: "result", id, result: await run() ?? null });
  } catch (e) {
    const { code, text } = thrownFailure(e);
    send({ type: "result", id, error: text, code });
  }
}
function handle(message) {
  if (message.type === "answer") {
    const waiting = asked.get(message.id);
    const { result, error, code = "failed" } = message;
    asked.delete(message.id);
    if (error === undefined) {
      waiting?.resolve({ ok: true, value: result });
    } else if (code === "invalid-input") {
      waiting?.reject(new TypeError(error));
    } else {
      waiting?.resolve({ ok: false, error: { code, message: error } });
    }
  } else if (message.type === "call") {
    answer(message.id, async () => callHandler(await loaded, message.method, message.args, message.caller));
  } else if (message.type === "event") {
    core.deliver(message.name, message.payload);
  } else if (message.type === "tool") {
    answer(message.id, async () => {
      await loaded;
      return core.runTool(message.method, message.payload, message.context);
    });
  } else if (message.type === "profile") {
    answer(message.id, async () => {
      await loaded;
      return core.askProfile(message.profile, message.method, message.input);
    });
  } else if (message.type === "launchSource") {
    answer(message.id, async () => {
      await loaded;
      return core.askLaunchSource(message.source, message.method, message.input);
    });
  } else if (message.type === "machineSource") {
    answer(message.id, async () => {
      await loaded;
      return core.askMachineSource(message.source, message.method, message.input);
    });
  } else if (message.type === "notificationChannel") {
    answer(message.id, async () => {
      await loaded;
      return core.deliverNotification(message.channel, message.input);
    });
  } else if (message.type === "uiSource") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core.readUiSource(message.source, args, project);
    });
  } else if (message.type === "reference") {
    answer(message.id, async () => {
      await loaded;
      return core.askReference(message.source, message.method, message.input);
    });
  } else if (message.type === "slashCommand") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core.expandCommand(message.source, args, project);
    });
  } else if (message.type === "machineAbort") {
    loaded.then(() => core.abortMachineStart(message.run));
  } else if (message.type === "fileChanged") {
    core.fileChanged(message.watch, message.paths ?? null);
  } else if (message.type === "agentPiece") {
    core.agentPiece(message.run, message.text);
  } else if (message.type === "storageChanged") {
    core.storageChanged(message.key);
  } else if (message.type === "nodeContext") {
    answer(message.id, async () => {
      await loaded;
      return core.readNodeContext(message.node, message.project);
    });
  }
}
var buffered = "";
var resting = false;
function readLines() {
  for (let end = buffered.indexOf(`
`);end >= 0 && !resting; end = buffered.indexOf(`
`)) {
    const message = JSON.parse(buffered.slice(0, end));
    buffered = buffered.slice(end + 1);
    if (message.type === "answer") {
      resting = true;
      setImmediate(() => {
        resting = false;
        readLines();
      });
    }
    handle(message);
  }
}
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffered += chunk;
  readLines();
});
var module = await import(entry);
resolveLoaded(module.default ?? {});
send({ type: "ready" });
